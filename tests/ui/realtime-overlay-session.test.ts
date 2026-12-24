import { describe, expect, test } from "bun:test";
import {
  dispatchRealtimeServerEvent,
  type RealtimeServerEventContext,
} from "../../ui/src/pages/live-overlay/realtimeServerEvents";
import {
  openWebSocketTransport,
  type WebSocketLike,
} from "../../ui/src/pages/live-overlay/realtimeTransport";

interface RecordedCalls {
  sent: Array<Record<string, unknown>>;
  audioDeltas: string[];
  flushes: number;
  speakingStates: boolean[];
  speechStarts: number;
  userTranscripts: string[];
  assistantDeltas: Array<{ delta: string; reset?: boolean }>;
  errors: string[];
  instructions: string[];
}

function createHarness(
  bargeIn: boolean,
  onExecute?: (instruction: string) => Promise<string>
): { ctx: RealtimeServerEventContext; calls: RecordedCalls } {
  const calls: RecordedCalls = {
    sent: [],
    audioDeltas: [],
    flushes: 0,
    speakingStates: [],
    speechStarts: 0,
    userTranscripts: [],
    assistantDeltas: [],
    errors: [],
    instructions: [],
  };

  const ctx: RealtimeServerEventContext = {
    bargeIn,
    sendPayload: (payload) => {
      calls.sent.push(payload);
      return true;
    },
    playAudioDelta: (delta) => {
      calls.audioDeltas.push(delta);
    },
    flushAudio: () => {
      calls.flushes += 1;
    },
    setSpeaking: (speaking) => {
      calls.speakingStates.push(speaking);
    },
    onUserSpeechStart: () => {
      calls.speechStarts += 1;
    },
    onUserTranscript: (text) => {
      calls.userTranscripts.push(text);
    },
    onAssistantTranscriptDelta: (delta, reset) => {
      calls.assistantDeltas.push({ delta, reset });
    },
    onExecuteDesktopInstruction: async (instruction) => {
      calls.instructions.push(instruction);
      if (onExecute) return onExecute(instruction);
      return "done";
    },
    onError: (message) => {
      calls.errors.push(message);
    },
  };

  return { ctx, calls };
}

describe("dispatchRealtimeServerEvent", () => {
  test("does not flush audio, cancel response, clear speaking, or interrupt when bargeIn is disabled", () => {
    const { ctx, calls } = createHarness(false);

    dispatchRealtimeServerEvent(
      JSON.stringify({ type: "response.output_audio.delta", delta: "AQID" }),
      ctx
    );
    dispatchRealtimeServerEvent(JSON.stringify({ type: "input_audio_buffer.speech_started" }), ctx);

    expect(calls.audioDeltas).toEqual(["AQID"]);
    expect(calls.flushes).toBe(0);
    expect(calls.sent).toEqual([]);
    expect(calls.speakingStates).toEqual([true]);
    expect(calls.speechStarts).toBe(0);
  });

  test("flushes audio, cancels response, clears speaking, and notifies speech start when bargeIn is enabled", () => {
    const { ctx, calls } = createHarness(true);

    dispatchRealtimeServerEvent(
      JSON.stringify({ type: "response.audio.delta", delta: "BAUG" }),
      ctx
    );
    dispatchRealtimeServerEvent(JSON.stringify({ type: "input_audio_buffer.speech_started" }), ctx);

    expect(calls.audioDeltas).toEqual(["BAUG"]);
    expect(calls.flushes).toBe(1);
    expect(calls.sent).toEqual([{ type: "response.cancel" }]);
    expect(calls.speakingStates).toEqual([true, false]);
    expect(calls.speechStarts).toBe(1);
  });

  test("handles malformed JSON, audio done, transcripts, and desktop function calls", async () => {
    const { ctx, calls } = createHarness(true, async () => "Opened browser");

    dispatchRealtimeServerEvent("not-json", ctx);
    dispatchRealtimeServerEvent(JSON.stringify({ type: "response.created" }), ctx);
    dispatchRealtimeServerEvent(
      JSON.stringify({
        type: "conversation.item.input_audio_transcription.completed",
        transcript: "open chrome",
      }),
      ctx
    );
    dispatchRealtimeServerEvent(
      JSON.stringify({
        type: "response.output_audio_transcript.delta",
        delta: "Opening Chrome now.",
      }),
      ctx
    );
    dispatchRealtimeServerEvent(
      JSON.stringify({
        type: "response.function_call_arguments.done",
        call_id: "call_1",
        arguments: JSON.stringify({ instruction: "Open Chrome" }),
      }),
      ctx
    );
    dispatchRealtimeServerEvent(JSON.stringify({ type: "response.done" }), ctx);

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(calls.assistantDeltas).toEqual([
      { delta: "", reset: true },
      { delta: "Opening Chrome now.", reset: false },
    ]);
    expect(calls.userTranscripts).toEqual(["open chrome"]);
    expect(calls.instructions).toEqual(["Open Chrome"]);
    expect(calls.speakingStates).toEqual([false]);
    expect(calls.sent).toEqual([
      {
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: "call_1",
          output: "Opened browser",
        },
      },
      { type: "response.create" },
    ]);
  });
});

class FakeWebSocket implements WebSocketLike {
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  sent: string[] = [];
  closeCalls = 0;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closeCalls += 1;
    this.readyState = 3;
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  emitClose(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

describe("openWebSocketTransport", () => {
  test("rejects and closes audio pipeline if socket closes during audio setup", async () => {
    const socket = new FakeWebSocket();
    let disconnectedCount = 0;
    let pipelineClosed = false;

    const connectPromise = openWebSocketTransport({
      endpoint: "ws://127.0.0.1:8080/v1/realtime",
      sessionUpdate: { type: "session.update" },
      onMessage: () => undefined,
      onDisconnected: () => {
        disconnectedCount += 1;
      },
      createSocket: () => socket,
      createAudioPipeline: async () => {
        socket.emitClose();
        return {
          enqueueAudioDelta: () => undefined,
          flushPlayback: () => undefined,
          close: () => {
            pipelineClosed = true;
          },
        };
      },
    });

    socket.emitOpen();

    await expect(connectPromise).rejects.toThrow(/closed during audio setup/i);
    expect(disconnectedCount).toBe(1);
    expect(pipelineClosed).toBe(true);
    expect(socket.closeCalls).toBeGreaterThanOrEqual(1);
  });

  test("closes socket and rejects when audio pipeline startup throws", async () => {
    const socket = new FakeWebSocket();

    const connectPromise = openWebSocketTransport({
      endpoint: "ws://127.0.0.1:8080/v1/realtime",
      sessionUpdate: { type: "session.update" },
      onMessage: () => undefined,
      onDisconnected: () => undefined,
      createSocket: () => socket,
      createAudioPipeline: async () => {
        throw new Error("Microphone permission denied");
      },
    });

    socket.emitOpen();

    await expect(connectPromise).rejects.toThrow("Microphone permission denied");
    expect(socket.closeCalls).toBe(1);
  });

  test("returns a live transport handle when socket remains open", async () => {
    const socket = new FakeWebSocket();
    const played: string[] = [];
    let flushed = 0;

    const connectPromise = openWebSocketTransport({
      endpoint: "ws://127.0.0.1:8080/v1/realtime",
      sessionUpdate: { type: "session.update" },
      onMessage: () => undefined,
      onDisconnected: () => undefined,
      createSocket: () => socket,
      createAudioPipeline: async () => ({
        enqueueAudioDelta: (delta) => {
          played.push(delta);
        },
        flushPlayback: () => {
          flushed += 1;
        },
        close: () => undefined,
      }),
    });

    socket.emitOpen();

    const handle = await connectPromise;
    expect(handle.send({ type: "response.create" })).toBe(true);
    handle.playAudioDelta?.("AQID");
    handle.flushAudio?.();
    expect(played).toEqual(["AQID"]);
    expect(flushed).toBe(1);
    handle.close();
    expect(handle.send({ type: "response.create" })).toBe(false);
  });
});
