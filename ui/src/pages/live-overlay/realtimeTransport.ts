import { createRealtimePcmAudioPipeline, type RealtimeAudioPipeline } from "./realtimeAudioPcm";

export interface RealtimeTransportHandle {
  send: (payload: Record<string, unknown>) => boolean;
  playAudioDelta?: (base64Pcm16: string) => void;
  flushAudio?: () => void;
  close: () => void;
}

export async function openWebRtcTransport(options: {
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
    if (closed) {
      throw new Error("Realtime WebRTC connection closed during setup");
    }
    return { send, close };
  } catch (error) {
    close();
    throw error;
  }
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  send: (data: string) => void;
  close: () => void;
}

export async function openWebSocketTransport(options: {
  endpoint: string;
  credential?: string;
  sessionUpdate: Record<string, unknown>;
  onMessage: (raw: string) => void;
  onDisconnected: () => void;
  createSocket?: (endpoint: string, protocols?: string[]) => WebSocketLike;
  createAudioPipeline?: (opts: {
    onMicPcmChunk: (base64Pcm16: string) => void;
  }) => Promise<RealtimeAudioPipeline>;
}): Promise<RealtimeTransportHandle> {
  const token = options.credential?.trim();
  const protocols =
    token && /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(token)
      ? ["realtime", `openai-insecure-api-key.${token}`, "openai-beta.realtime-v1"]
      : undefined;
  const socketFactory =
    options.createSocket ??
    ((endpoint: string, subprotocols?: string[]) =>
      subprotocols ? new WebSocket(endpoint, subprotocols) : new WebSocket(endpoint));
  const ws = socketFactory(options.endpoint, protocols);
  const openState = typeof WebSocket !== "undefined" ? WebSocket.OPEN : 1;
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
    if (closed || ws.readyState !== openState) return false;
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

  const pipelineFactory = options.createAudioPipeline ?? createRealtimePcmAudioPipeline;
  try {
    audioPipeline = await pipelineFactory({
      onMicPcmChunk: (audio) => {
        send({ type: "input_audio_buffer.append", audio });
      },
    });
  } catch (error) {
    close();
    throw error;
  }
  if (closed || ws.readyState !== openState) {
    audioPipeline.close();
    audioPipeline = null;
    close();
    throw new Error(`Local realtime connection closed during audio setup (${options.endpoint})`);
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
