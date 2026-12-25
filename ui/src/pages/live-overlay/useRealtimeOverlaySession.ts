import { chatApi } from "@/lib/api";
import { useCallback, useEffect, useRef, useState } from "react";
import { dispatchRealtimeServerEvent } from "./realtimeServerEvents";
import {
  openWebRtcTransport,
  openWebSocketTransport,
  type RealtimeTransportHandle,
} from "./realtimeTransport";

export interface RealtimeOverlayConfig {
  provider: "managed" | "openai" | "gemini" | "local" | "moshi";
  ready: boolean;
  model: string;
  voice: string;
  silenceDurationMs: number;
  bargeIn: boolean;
}

export interface RealtimeOverlaySessionControls {
  supported: boolean;
  connected: boolean;
  connecting: boolean;
  speaking: boolean;
  providerLabel: string;
  connect: () => Promise<boolean>;
  disconnect: () => void;
  sendText: (text: string) => boolean;
}

function buildRealtimeSessionUpdate(config: RealtimeOverlayConfig): Record<string, unknown> {
  return {
    type: "session.update",
    session: {
      instructions:
        "You are Cybara Live Overlay, a real-time full-duplex desktop voice assistant. Whenever the user asks to inspect their screen, click, scroll, type, switch tabs, or control their computer, immediately call the `desktop_control` tool with their exact instruction, then summarize the result concisely aloud.",
      input_audio_format: "pcm16",
      output_audio_format: "pcm16",
      turn_detection: {
        type: "server_vad",
        silence_duration_ms: Math.max(300, Math.min(2000, config.silenceDurationMs || 700)),
        interrupt_response: config.bargeIn,
      },
      tools: [
        {
          type: "function",
          name: "desktop_control",
          description:
            "Inspect the user's live desktop or execute foreground mouse, keyboard, and scroll actions through Cybara computer use.",
          parameters: {
            type: "object",
            properties: {
              instruction: {
                type: "string",
                description: "The user's desktop command or screen inspection request.",
              },
            },
            required: ["instruction"],
          },
        },
      ],
      tool_choice: "auto",
    },
  };
}

export function useRealtimeOverlaySession(options: {
  realtimeConfig: RealtimeOverlayConfig | null;
  onExecuteDesktopInstruction: (instruction: string) => Promise<string>;
  onUserSpeechStart?: () => void;
  onUserTranscript?: (text: string) => void;
  onAssistantTranscriptDelta?: (delta: string, reset?: boolean) => void;
  onTranscriptDelta?: (text: string) => void;
  onError: (message: string) => void;
}): RealtimeOverlaySessionControls {
  const {
    realtimeConfig,
    onExecuteDesktopInstruction,
    onUserSpeechStart,
    onUserTranscript,
    onAssistantTranscriptDelta,
    onTranscriptDelta,
    onError,
  } = options;

  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const transportRef = useRef<RealtimeTransportHandle | null>(null);
  const connectTokenRef = useRef(0);

  const executeRef = useRef(onExecuteDesktopInstruction);
  const speechStartRef = useRef(onUserSpeechStart);
  const userTranscriptRef = useRef(onUserTranscript);
  const assistantDeltaRef = useRef(onAssistantTranscriptDelta);
  const transcriptRef = useRef(onTranscriptDelta);
  const errorRef = useRef(onError);
  const configRef = useRef(realtimeConfig);

  useEffect(() => {
    executeRef.current = onExecuteDesktopInstruction;
  }, [onExecuteDesktopInstruction]);

  useEffect(() => {
    speechStartRef.current = onUserSpeechStart;
  }, [onUserSpeechStart]);

  useEffect(() => {
    userTranscriptRef.current = onUserTranscript;
  }, [onUserTranscript]);

  useEffect(() => {
    assistantDeltaRef.current = onAssistantTranscriptDelta;
  }, [onAssistantTranscriptDelta]);

  useEffect(() => {
    transcriptRef.current = onTranscriptDelta;
  }, [onTranscriptDelta]);

  useEffect(() => {
    errorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    configRef.current = realtimeConfig;
  }, [realtimeConfig]);

  const sendPayload = useCallback((payload: Record<string, unknown>): boolean => {
    return transportRef.current?.send(payload) ?? false;
  }, []);

  const disconnect = useCallback(() => {
    connectTokenRef.current += 1;
    transportRef.current?.close();
    transportRef.current = null;
    setConnected(false);
    setConnecting(false);
    setSpeaking(false);
  }, []);

  const handleServerEvent = useCallback(
    (raw: string) => {
      dispatchRealtimeServerEvent(raw, {
        bargeIn: Boolean(configRef.current?.bargeIn),
        sendPayload,
        playAudioDelta: (delta) => {
          transportRef.current?.playAudioDelta?.(delta);
        },
        flushAudio: () => {
          transportRef.current?.flushAudio?.();
        },
        setSpeaking,
        onUserSpeechStart: () => {
          speechStartRef.current?.();
        },
        onUserTranscript: (text) => {
          userTranscriptRef.current?.(text);
        },
        onAssistantTranscriptDelta: (delta, reset) => {
          assistantDeltaRef.current?.(delta, reset);
        },
        onTranscriptDelta: (text) => {
          transcriptRef.current?.(text);
        },
        onExecuteDesktopInstruction: (instruction) => executeRef.current(instruction),
        onError: (message) => {
          errorRef.current(message);
        },
      });
    },
    [sendPayload]
  );

  const supported = Boolean(
    realtimeConfig &&
      realtimeConfig.ready &&
      (realtimeConfig.provider === "openai" || realtimeConfig.provider === "local")
  );

  const connect = useCallback(async (): Promise<boolean> => {
    const activeConfig = configRef.current;
    if (!activeConfig?.ready) return false;
    if (activeConfig.provider !== "openai" && activeConfig.provider !== "local") return false;
    disconnect();
    const token = ++connectTokenRef.current;
    setConnecting(true);
    try {
      const sessionRes = await chatApi.createRealtimeVoiceSession();
      if (connectTokenRef.current !== token) return false;
      if (!sessionRes.success || !sessionRes.data?.session) {
        throw new Error(sessionRes.error || "Failed to initialize realtime session");
      }
      const session = sessionRes.data.session;
      const sessionUpdate = buildRealtimeSessionUpdate(activeConfig);
      let disconnected = false;
      const onDisconnected = () => {
        disconnected = true;
        if (connectTokenRef.current !== token) return;
        transportRef.current?.close();
        transportRef.current = null;
        setConnected(false);
        setConnecting(false);
        setSpeaking(false);
      };
      const handle =
        session.transport === "webrtc"
          ? await openWebRtcTransport({
              endpoint: session.endpoint,
              model: session.model,
              credential: session.credential,
              sessionUpdate,
              onMessage: handleServerEvent,
              onDisconnected,
            })
          : await openWebSocketTransport({
              endpoint: session.endpoint,
              credential: session.credential,
              sessionUpdate,
              onMessage: handleServerEvent,
              onDisconnected,
            });
      if (connectTokenRef.current !== token || disconnected) {
        handle.close();
        return false;
      }
      transportRef.current = handle;
      setConnected(true);
      setConnecting(false);
      return true;
    } catch (error) {
      if (connectTokenRef.current === token) {
        disconnect();
        errorRef.current(
          error instanceof Error ? error.message : "Failed to connect Realtime voice session"
        );
      }
      return false;
    }
  }, [disconnect, handleServerEvent]);

  const sendText = useCallback(
    (text: string): boolean => {
      const trimmed = text.trim();
      if (!trimmed) return false;
      const sentItem = sendPayload({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: trimmed }],
        },
      });
      if (!sentItem) return false;
      return sendPayload({ type: "response.create" });
    },
    [sendPayload]
  );

  useEffect(() => {
    return () => {
      disconnect();
    };
  }, [disconnect]);

  const providerLabel =
    realtimeConfig?.provider === "openai"
      ? `OpenAI RT · ${realtimeConfig.model || "gpt-realtime-2"}`
      : realtimeConfig?.provider === "local"
        ? `Local RT · ${realtimeConfig.model || "local"}`
        : "";

  return {
    supported,
    connected,
    connecting,
    speaking,
    providerLabel,
    connect,
    disconnect,
    sendText,
  };
}
