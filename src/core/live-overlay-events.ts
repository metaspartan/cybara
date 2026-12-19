import type { LiveStreamFrame } from "./live-overlay-stream";

interface LiveOverlayFramePushData {
  dataUrl: string;
  seq: number;
  changed: boolean;
  changeRatio: number;
  width: number;
  height: number;
}

type LiveOverlayPushEvent =
  | { type: "state"; state: unknown; ts: number }
  | { type: "canvas"; canvasOverlay: unknown; phase: string; ts: number }
  | { type: "frame"; frame: LiveOverlayFramePushData; ts: number };

type EventListener = (event: LiveOverlayPushEvent) => void;

const listeners = new Set<EventListener>();

function subscribeLiveOverlayEvents(listener: EventListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishLiveOverlayEvent(event: LiveOverlayPushEvent): void {
  if (listeners.size === 0) return;
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      void 0;
    }
  }
}

export function liveOverlaySubscriberCount(): number {
  return listeners.size;
}

export function frameToPushPayload(frame: LiveStreamFrame): LiveOverlayFramePushData {
  const body = frame.previewJpeg ?? Buffer.from(frame.base64, "base64");
  const contentType = frame.previewJpeg ? "image/jpeg" : frame.mimeType || "image/png";
  return {
    dataUrl: `data:${contentType};base64,${body.toString("base64")}`,
    seq: frame.seq,
    changed: frame.changed,
    changeRatio: frame.changeRatio,
    width: frame.width,
    height: frame.height,
  };
}

export function createLiveOverlaySseStream(
  getInitialState: () => unknown,
  getInitialFrame: () => LiveOverlayFramePushData | null,
  signal?: AbortSignal
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };

  return new ReadableStream<Uint8Array>({
    start(controller) {
      const enqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      const sendEvent = (event: LiveOverlayPushEvent) => {
        enqueue(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      };

      sendEvent({ type: "state", state: getInitialState(), ts: Date.now() });
      const initialFrame = getInitialFrame();
      if (initialFrame) {
        sendEvent({ type: "frame", frame: initialFrame, ts: Date.now() });
      }

      unsubscribe = subscribeLiveOverlayEvents(sendEvent);
      heartbeat = setInterval(() => {
        enqueue(": ping\n\n");
      }, 15_000);

      if (signal) {
        if (signal.aborted) {
          cleanup();
          try {
            controller.close();
          } catch {
            void 0;
          }
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            cleanup();
            try {
              controller.close();
            } catch {
              void 0;
            }
          },
          { once: true }
        );
      }
    },
    cancel() {
      cleanup();
    },
  });
}
