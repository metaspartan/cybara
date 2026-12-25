import { subscribeLiveOverlayEvents, type OverlayCanvasStateData } from "@/lib/api/live-overlay";
import { configureLiveOverlayCanvasWindow } from "@/lib/tauriLiveOverlay";
import { type ReactElement, useEffect, useState } from "react";

export function LiveOverlayCanvas(): ReactElement {
  const [canvasState, setCanvasState] = useState<OverlayCanvasStateData | null>(null);
  const [acting, setActing] = useState(false);

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    const root = document.getElementById("root");
    if (root) root.style.background = "transparent";
    void configureLiveOverlayCanvasWindow();

    return subscribeLiveOverlayEvents((event) => {
      if (event.type === "canvas") {
        setCanvasState(event.canvasOverlay ?? null);
        setActing(event.phase === "acting" || event.phase === "planning");
        return;
      }
      if (event.type === "state") {
        setCanvasState(event.state.canvasOverlay ?? null);
        setActing(event.state.phase === "acting" || event.state.phase === "planning");
      }
    });
  }, []);

  useEffect(() => {
    if (!canvasState?.expiresAt) return undefined;
    const remaining = canvasState.expiresAt - Date.now();
    if (remaining <= 0) {
      setCanvasState(null);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setCanvasState((prev) => (prev && prev.expiresAt <= Date.now() ? null : prev));
    }, remaining + 20);
    return () => window.clearTimeout(timer);
  }, [canvasState]);

  const width = canvasState?.screenWidth || 1920;
  const height = canvasState?.screenHeight || 1080;

  return (
    <div className="pointer-events-none fixed inset-0 h-screen w-screen overflow-hidden select-none bg-transparent">
      {acting && (
        <div
          aria-hidden="true"
          className="fixed inset-0 rounded-none border-2 border-[rgba(var(--accent-primary),0.45)] shadow-[inset_0_0_28px_rgba(var(--accent-primary),0.22)] transition-opacity duration-200"
        />
      )}

      {canvasState && (
        <>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="fixed inset-0 h-full w-full"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="cybara-ink-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="rgb(56,189,248)" />
              </marker>
            </defs>

            {(() => {
              const seenAnnKeys = new Map<string, number>();
              return canvasState.annotations.map((ann) => {
                const baseKey = `${ann.kind}:${ann.x}:${ann.y}:${ann.width ?? ""}:${ann.height ?? ""}:${ann.x2 ?? ""}:${ann.y2 ?? ""}:${ann.label ?? ""}`;
                const occurrence = seenAnnKeys.get(baseKey) ?? 0;
                seenAnnKeys.set(baseKey, occurrence + 1);
                const key = occurrence > 0 ? `${baseKey}#${occurrence}` : baseKey;
                if (ann.kind === "box" && ann.width && ann.height) {
                  return (
                    <rect
                      key={key}
                      x={ann.x}
                      y={ann.y}
                      width={ann.width}
                      height={ann.height}
                      rx={12}
                      fill="rgba(249,115,22,0.12)"
                      stroke="rgb(249,115,22)"
                      strokeWidth={3}
                    />
                  );
                }
                if (ann.kind === "arrow" && ann.x2 !== undefined && ann.y2 !== undefined) {
                  return (
                    <line
                      key={key}
                      x1={ann.x}
                      y1={ann.y}
                      x2={ann.x2}
                      y2={ann.y2}
                      stroke="rgb(56,189,248)"
                      strokeWidth={3.5}
                      strokeLinecap="round"
                      markerEnd="url(#cybara-ink-arrow)"
                    />
                  );
                }
                return (
                  <g key={key}>
                    <circle
                      cx={ann.x}
                      cy={ann.y}
                      r={28}
                      fill="rgba(249,115,22,0.14)"
                      stroke="rgb(249,115,22)"
                      strokeWidth={3}
                    />
                    <circle cx={ann.x} cy={ann.y} r={6} fill="rgb(249,115,22)" />
                  </g>
                );
              });
            })()}
          </svg>

          {(() => {
            const seenTargetKeys = new Map<string, number>();
            return canvasState.targets.map((target) => {
              const leftPct = Math.max(0, Math.min(100, (target.x / width) * 100));
              const topPct = Math.max(0, Math.min(100, (target.y / height) * 100));
              const baseKey = `target:${target.action}:${target.x}:${target.y}:${target.label}`;
              const occurrence = seenTargetKeys.get(baseKey) ?? 0;
              seenTargetKeys.set(baseKey, occurrence + 1);
              const key = occurrence > 0 ? `${baseKey}#${occurrence}` : baseKey;
              return (
                <div
                  key={key}
                  style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                  className="fixed -translate-x-1/2 -translate-y-1/2 transition-transform duration-300 ease-out"
                >
                  <span className="absolute -inset-4 rounded-full border-2 border-[rgba(var(--accent-primary),0.65)] animate-ping" />
                  <span className="relative flex h-6 w-6 items-center justify-center rounded-full border-2 border-[rgb(var(--accent-primary))] bg-[rgba(var(--accent-primary),0.25)] shadow-[0_0_24px_rgba(var(--accent-primary),0.8)]">
                    <span className="h-2 w-2 rounded-full bg-white" />
                  </span>
                  {target.label && (
                    <div className="mt-2 whitespace-nowrap rounded-full border border-[rgba(var(--accent-primary),0.5)] bg-black/80 px-2.5 py-0.5 text-[11px] font-medium text-white shadow-lg backdrop-blur-md">
                      {target.label}
                    </div>
                  )}
                </div>
              );
            });
          })()}
        </>
      )}
    </div>
  );
}
