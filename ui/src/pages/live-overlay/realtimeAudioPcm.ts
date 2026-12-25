const REALTIME_SAMPLE_RATE = 24_000;

export function encodePcm16Base64(floatSamples: Float32Array, inputSampleRate: number): string {
  const ratio = inputSampleRate / REALTIME_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(floatSamples.length / ratio));
  const pcm = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i += 1) {
    const srcIndex = Math.min(floatSamples.length - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, floatSamples[srcIndex] ?? 0));
    pcm[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const chunkSize = 0x4000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function decodePcm16Base64(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLength = binary.length - (binary.length % 2);
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(byteLength / 2);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return samples;
}

export interface RealtimeAudioPipeline {
  enqueueAudioDelta: (base64Pcm16: string) => void;
  flushPlayback: () => void;
  close: () => void;
}

export async function createRealtimePcmAudioPipeline(options: {
  onMicPcmChunk: (base64Pcm16: string) => void;
}): Promise<RealtimeAudioPipeline> {
  const AudioCtx =
    typeof window !== "undefined"
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    return {
      enqueueAudioDelta: () => undefined,
      flushPlayback: () => undefined,
      close: () => undefined,
    };
  }

  let closed = false;
  const ctx = new AudioCtx({ sampleRate: REALTIME_SAMPLE_RATE });
  const activeSources = new Set<AudioBufferSourceNode>();
  let nextStartTime = 0;
  let micStream: MediaStream | null = null;
  let micSource: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let silentSink: GainNode | null = null;

  if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (closed) {
        for (const track of micStream.getTracks()) track.stop();
        micStream = null;
      } else {
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => undefined);
        }
        micSource = ctx.createMediaStreamSource(micStream);
        processor = ctx.createScriptProcessor(2048, 1, 1);
        silentSink = ctx.createGain();
        silentSink.gain.value = 0;
        processor.onaudioprocess = (event) => {
          if (closed) return;
          const channelData = event.inputBuffer.getChannelData(0);
          if (channelData.length === 0) return;
          options.onMicPcmChunk(encodePcm16Base64(channelData, ctx.sampleRate));
        };
        micSource.connect(processor);
        processor.connect(silentSink);
        silentSink.connect(ctx.destination);
      }
    } catch {
      micStream = null;
    }
  }

  const flushPlayback = () => {
    for (const source of activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        void 0;
      }
    }
    activeSources.clear();
    nextStartTime = ctx.currentTime;
  };

  const enqueueAudioDelta = (base64Pcm16: string) => {
    if (closed || !base64Pcm16) return;
    try {
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => undefined);
      }
      const samples = decodePcm16Base64(base64Pcm16);
      if (samples.length === 0) return;
      const audioBuffer = ctx.createBuffer(1, samples.length, REALTIME_SAMPLE_RATE);
      audioBuffer.copyToChannel(new Float32Array(samples), 0);
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime + 0.005, nextStartTime);
      nextStartTime = startAt + audioBuffer.duration;
      activeSources.add(source);
      source.onended = () => {
        activeSources.delete(source);
      };
      source.start(startAt);
    } catch {
      void 0;
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    flushPlayback();
    if (processor) {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {
        void 0;
      }
      processor = null;
    }
    if (silentSink) {
      try {
        silentSink.disconnect();
      } catch {
        void 0;
      }
      silentSink = null;
    }
    if (micSource) {
      try {
        micSource.disconnect();
      } catch {
        void 0;
      }
      micSource = null;
    }
    if (micStream) {
      for (const track of micStream.getTracks()) track.stop();
      micStream = null;
    }
    void ctx.close().catch(() => undefined);
  };

  return {
    enqueueAudioDelta,
    flushPlayback,
    close,
  };
}
