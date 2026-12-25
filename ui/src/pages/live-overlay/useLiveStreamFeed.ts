import {
  liveOverlayApi,
  type LiveStreamFramePayload,
  type LiveStreamStatusData,
} from "@/lib/api/live-overlay";
import { useEffect, useState } from "react";

export function useLiveStreamFeed(options: {
  enabled: boolean;
  fps: number;
  fetchPreviewFrames: boolean;
}): {
  streamStatus: LiveStreamStatusData | null;
  liveFrame: LiveStreamFramePayload | null;
} {
  const { enabled, fps, fetchPreviewFrames } = options;
  const [streamStatus, setStreamStatus] = useState<LiveStreamStatusData | null>(null);
  const [liveFrame, setLiveFrame] = useState<LiveStreamFramePayload | null>(null);

  useEffect(() => {
    if (!enabled) {
      setStreamStatus(null);
      setLiveFrame(null);
      void liveOverlayApi.stopStream().catch(() => undefined);
      return undefined;
    }

    let disposed = false;
    void liveOverlayApi
      .startStream(fps)
      .then((res) => {
        if (!disposed && res.success && res.data) {
          setStreamStatus(res.data.stream);
        }
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      void liveOverlayApi.stopStream().catch(() => undefined);
    };
  }, [enabled, fps]);

  useEffect(() => {
    if (!enabled || !fetchPreviewFrames) return undefined;
    let disposed = false;
    let inFlight = false;
    const intervalMs = Math.max(250, Math.round(1000 / Math.max(1, Math.min(6, fps))));

    const pull = () => {
      if (disposed || inFlight) return;
      inFlight = true;
      void liveOverlayApi
        .getStreamFrame()
        .then((res) => {
          if (!disposed && res.success && res.data?.frame) {
            setLiveFrame(res.data.frame);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    };

    pull();
    const timer = window.setInterval(pull, intervalMs);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [enabled, fetchPreviewFrames, fps]);

  return { streamStatus, liveFrame };
}
