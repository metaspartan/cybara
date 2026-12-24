export interface RealtimeServerEvent {
  type?: string;
  name?: string;
  call_id?: string;
  arguments?: string;
  delta?: string;
  transcript?: string;
  error?: { message?: string };
}

export interface RealtimeServerEventContext {
  bargeIn: boolean;
  sendPayload: (payload: Record<string, unknown>) => boolean;
  playAudioDelta?: (base64Pcm16: string) => void;
  flushAudio?: () => void;
  setSpeaking: (speaking: boolean) => void;
  onUserSpeechStart?: () => void;
  onUserTranscript?: (text: string) => void;
  onAssistantTranscriptDelta?: (delta: string, reset?: boolean) => void;
  onTranscriptDelta?: (text: string) => void;
  onExecuteDesktopInstruction: (instruction: string) => Promise<string>;
  onError: (message: string) => void;
}

export function dispatchRealtimeServerEvent(raw: string, ctx: RealtimeServerEventContext): void {
  let event: RealtimeServerEvent;
  try {
    event = JSON.parse(raw) as RealtimeServerEvent;
  } catch {
    return;
  }

  if (event.type === "input_audio_buffer.speech_started") {
    if (ctx.bargeIn) {
      ctx.flushAudio?.();
      ctx.sendPayload({ type: "response.cancel" });
      ctx.setSpeaking(false);
      ctx.onUserSpeechStart?.();
    }
    return;
  }

  if (event.type === "response.audio.delta" || event.type === "response.output_audio.delta") {
    ctx.setSpeaking(true);
    if (typeof event.delta === "string" && event.delta.length > 0) {
      ctx.playAudioDelta?.(event.delta);
    }
    return;
  }

  if (
    event.type === "response.audio.done" ||
    event.type === "response.output_audio.done" ||
    event.type === "response.done"
  ) {
    ctx.setSpeaking(false);
    return;
  }

  if (event.type === "response.created") {
    ctx.onAssistantTranscriptDelta?.("", true);
    return;
  }

  if (
    event.type === "conversation.item.input_audio_transcription.completed" &&
    typeof event.transcript === "string"
  ) {
    ctx.onUserTranscript?.(event.transcript);
    ctx.onTranscriptDelta?.(event.transcript);
    return;
  }

  if (
    (event.type === "response.audio_transcript.delta" ||
      event.type === "response.output_audio_transcript.delta") &&
    typeof event.delta === "string"
  ) {
    ctx.onAssistantTranscriptDelta?.(event.delta, false);
    ctx.onTranscriptDelta?.(event.delta);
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
    void ctx
      .onExecuteDesktopInstruction(instruction || "Inspect the screen")
      .then((output) => {
        ctx.sendPayload({
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: callId,
            output,
          },
        });
        ctx.sendPayload({ type: "response.create" });
      })
      .catch((error) => {
        ctx.sendPayload({
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: callId,
            output: error instanceof Error ? error.message : "Desktop command failed",
          },
        });
        ctx.sendPayload({ type: "response.create" });
      });
    return;
  }

  if (event.type === "error" && event.error?.message) {
    ctx.onError(event.error.message);
  }
}
