import { liveOverlayApi, type LiveOverlayStateResponse } from "@/lib/api/live-overlay";
import { readDesktopCursorPosition } from "@/lib/tauriLiveOverlay";
import { useEffect, useRef } from "react";

interface CursorSample {
  x: number;
  y: number;
  at: number;
}

const MOUSE_OVERRIDE_TOLERANCE_PX = 56;
const SYNTHETIC_GRACE_MS = 450;

export function useMouseOverrideWatchdog(options: {
  enabled: boolean;
  active: boolean;
  lastSyntheticCursor: CursorSample | null;
  onInterrupted: (state: LiveOverlayStateResponse) => void;
}): void {
  const { enabled, active, lastSyntheticCursor, onInterrupted } = options;
  const syntheticRef = useRef<CursorSample | null>(lastSyntheticCursor);
  const onInterruptedRef = useRef(onInterrupted);

  useEffect(() => {
    syntheticRef.current = lastSyntheticCursor;
  }, [lastSyntheticCursor]);

  useEffect(() => {
    onInterruptedRef.current = onInterrupted;
  }, [onInterrupted]);

  useEffect(() => {
    if (!enabled || !active) return undefined;
    let disposed = false;
    let previous: CursorSample | null = null;
    let triggered = false;
    let interruptInFlight = false;

    const timer = window.setInterval(() => {
      if (disposed || triggered || interruptInFlight) return;
      void readDesktopCursorPosition()
        .then((pos) => {
          if (!pos || disposed || triggered || interruptInFlight) return;
          const now = Date.now();
          const current: CursorSample = { x: pos.x, y: pos.y, at: now };
          const synthetic = syntheticRef.current;

          if (synthetic && now - synthetic.at <= SYNTHETIC_GRACE_MS) {
            const distSynthetic = Math.hypot(current.x - synthetic.x, current.y - synthetic.y);
            if (distSynthetic <= MOUSE_OVERRIDE_TOLERANCE_PX * 1.4) {
              previous = current;
              return;
            }
          }

          if (previous) {
            const travel = Math.hypot(current.x - previous.x, current.y - previous.y);
            if (travel > MOUSE_OVERRIDE_TOLERANCE_PX) {
              interruptInFlight = true;
              void liveOverlayApi
                .interrupt("manual_mouse_override")
                .then((res) => {
                  if (!disposed && res.success && res.data) {
                    triggered = true;
                    onInterruptedRef.current(res.data);
                  }
                })
                .catch(() => undefined)
                .finally(() => {
                  interruptInFlight = false;
                });
              return;
            }
          }
          previous = current;
        })
        .catch(() => undefined);
    }, 70);

    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [active, enabled]);
}
