import { chatApi } from "@/lib/api";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRealtimePcmAudioPipeline, type RealtimeAudioPipeline } from "./realtimeAudioPcm";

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

interface RealtimeServerEvent {
  type?: string;
  name?: string;
  call_id?: string;
  arguments?: string;
  delta?: string;
  transcript?: string;
  error?: { message?: string };
}

interface RealtimeTransportHandle {
  send: (payload: Record<string, unknown>) => boolean;
  playAudioDelta?: (base64Pcm16: string) => void;
  flushAudio?: () => void;
  close: () => void;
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

async function openWebRtcTransport(options: {
  endpoint: string;
  model: string;
  credential?: string;
  sessionUpdate: Record<string, unknown>;
  onMessage: (raw: string) => void;
  onDisconnected: () => void;
}): Promise<RealtimeTransportHandle> {
  if (typeof RTCPeerConnection === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("WebRTC audio is unavailable in this environment");
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const pc = new RTCPeerConnection();
  const remoteAudio = new Audio();
  remoteAudio.autoplay = true;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    dc.onmessage = null;
    dc.onopen = null;
    dc.onclose = null;
    dc.close();
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    pc.close();
    for (const track of stream.getTracks()) track.stop();
    remoteAudio.pause();
    remoteAudio.srcObject = null;
  };

  const notifyDisconnected = () => {
    if (closed) return;
    close();
    options.onDisconnected();
  };

  pc.ontrack = (event) => {
    remoteAudio.srcObject = event.streams[0] ?? null;
  };
  pc.onconnectionstatechange = () => {
    if (
      pc.connectionState === "failed" ||
      pc.connectionState === "disconnected" ||
      pc.connectionState === "closed"
    ) {
      notifyDisconnected();
    }
  };
  for (const track of stream.getTracks()) {
    pc.addTrack(track, stream);
  }

  const dc = pc.createDataChannel("oai-events");
  const send = (payload: Record<string, unknown>): boolean => {
    if (dc.readyState !== "open") return false;
    dc.send(JSON.stringify(payload));
    return true;
  };
  dc.onopen = () => {
    send(options.sessionUpdate);
  };
  dc.onmessage = (event) => {
    if (typeof event.data === "string") options.onMessage(event.data);
  };
  dc.onclose = () => {
    notifyDisconnected();
  };

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const endpointUrl = new URL(options.endpoint);
    if (options.model) endpointUrl.searchParams.set("model", options.model);
    const sdpResponse = await fetch(endpointUrl.toString(), {
      method: "POST",
      body: offer.sdp,
      headers: {
        Authorization: `Bearer ${options.credential ?? ""}`,
        "Content-Type": "application/sdp",
      },
    });
    if (!sdpResponse.ok) {
      throw new Error(`Realtime WebRTC handshake failed: HTTP ${sdpResponse.status}`);
    }
    const answerSdp = await sdpResponse.text();
    await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
    return { send, close };
  } catch (error) {
    close();
    throw error;
  }
}

async function openWebSocketTransport(options: {
  endpoint: string;
  credential?: string;
  sessionUpdate: Record<string, unknown>;
  onMessage: (raw: string) => void;
  onDisconnected: () => void;
}): Promise<RealtimeTransportHandle> {
  const token = options.credential?.trim();
  const protocols =
    token && /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(token)
      ? ["realtime", `openai-insecure-api-key.${token}`, "openai-beta.realtime-v1"]
      : undefined;
  const ws = protocols
    ? new WebSocket(options.endpoint, protocols)
    : new WebSocket(options.endpoint);
  let closed = false;
  let settled = false;
  let opened = false;
  let audioPipeline: RealtimeAudioPipeline | null = null;

  const close = () => {
    if (closed) return;
    closed = true;
    audioPipeline?.close();
    audioPipeline = null;
    ws.onopen = null;
    ws.onerror = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.close();
  };

  const notifyDisconnected = () => {
    if (closed) return;
    close();
    options.onDisconnected();
  };

  const send = (payload: Record<string, unknown>): boolean => {
    if (ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  };

  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => {
      opened = true;
      settled = true;
      send(options.sessionUpdate);
      resolve();
    };
    ws.onerror = () => {
      if (!settled) {
        close();
        settled = true;
        reject(new Error(`Unable to connect to local realtime endpoint (${options.endpoint})`));
        return;
      }
      notifyDisconnected();
    };
    ws.onmessage = (event) => {
      if (typeof event.data === "string") options.onMessage(event.data);
    };
    ws.onclose = () => {
      if (!settled) {
        close();
        settled = true;
        reject(new Error(`Local realtime connection closed before opening (${options.endpoint})`));
        return;
      }
      if (opened) {
        notifyDisconnected();
      }
    };
  });

  audioPipeline = await createRealtimePcmAudioPipeline({
    onMicPcmChunk: (audio) => {
      send({ type: "input_audio_buffer.append", audio });
    },
  });
  if (closed) {
    audioPipeline.close();
    audioPipeline = null;
  }

  return {
    send,
    playAudioDelta: (base64Pcm16) => {
      audioPipeline?.enqueueAudioDelta(base64Pcm16);
    },
    flushAudio: () => {
      audioPipeline?.flushPlayback();
    },
    close,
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
      let event: RealtimeServerEvent;
      try {
        event = JSON.parse(raw) as RealtimeServerEvent;
      } catch {
        return;
      }
      if (event.type === "input_audio_buffer.speech_started") {
        transportRef.current?.flushAudio?.();
        if (configRef.current?.bargeIn) {
          sendPayload({ type: "response.cancel" });
        }
        setSpeaking(false);
        speechStartRef.current?.();
        return;
      }
      if (event.type === "response.audio.delta" || event.type === "response.output_audio.delta") {
        setSpeaking(true);
        if (typeof event.delta === "string" && event.delta.length > 0) {
          transportRef.current?.playAudioDelta?.(event.delta);
        }
        return;
      }
      if (
        event.type === "response.audio.done" ||
        event.type === "response.output_audio.done" ||
        event.type === "response.done"
      ) {
        setSpeaking(false);
        return;
      }
      if (event.type === "response.created") {
        assistantDeltaRef.current?.("", true);
        return;
      }
      if (
        event.type === "conversation.item.input_audio_transcription.completed" &&
        typeof event.transcript === "string"
      ) {
        userTranscriptRef.current?.(event.transcript);
        transcriptRef.current?.(event.transcript);
        return;
      }
      if (
        (event.type === "response.audio_transcript.delta" ||
          event.type === "response.output_audio_transcript.delta") &&
        typeof event.delta === "string"
      ) {
        assistantDeltaRef.current?.(event.delta, false);
        transcriptRef.current?.(event.delta);
        return;
      }
      if (event.type === "response.function_call_arguments.done" && event.call_id) {
        let instruction = "";
        try {
          const parsed = JSON.parse(event.arguments || "{}") as { instruction?: unknown };
          if (typeof parsed.instruction === "string") instruction = parsed.instruction.trim();
        } catch {
          instruction = "";
        }
        const callId = event.call_id;
        void executeRef
          .current(instruction || "Inspect the screen")
          .then((output) => {
            sendPayload({
              type: "conversation.item.create",
              item: {
                type: "function_call_output",
                call_id: callId,
                output,
              },
            });
            sendPayload({ type: "response.create" });
          })
          .catch((error) => {
            sendPayload({
              type: "conversation.item.create",
              item: {
                type: "function_call_output",
                call_id: callId,
                output: error instanceof Error ? error.message : "Desktop command failed",
              },
            });
            sendPayload({ type: "response.create" });
          });
        return;
      }
      if (event.type === "error" && event.error?.message) {
        errorRef.current(event.error.message);
      }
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
      const onDisconnected = () => {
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
      if (connectTokenRef.current !== token) {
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
