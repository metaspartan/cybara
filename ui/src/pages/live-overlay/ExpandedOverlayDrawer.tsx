import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type {
  LiveOverlayMode,
  LiveStreamFramePayload,
  LiveStreamStatusData,
  OverlayAnnotation,
  OverlayPendingConfirmation,
  OverlayTurnRecord,
} from "@/lib/api/live-overlay";
import {
  closeLiveOverlayWindow,
  snapLiveOverlayToTopCenter,
  startLiveOverlayDrag,
} from "@/lib/tauriLiveOverlay";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  AudioLines,
  Brain,
  Check,
  ChevronUp,
  Crosshair,
  Eye,
  GripVertical,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MousePointerClick,
  Send,
  Settings,
  ShieldAlert,
  ShieldOff,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { OVERLAY_MODE_META } from "./overlayMeta";
import type { ReactElement, RefObject } from "react";

function AnnotationSvgOverlay({
  annotations,
  width,
  height,
}: {
  annotations: OverlayAnnotation[];
  width: number;
  height: number;
}): ReactElement | null {
  if (annotations.length === 0 || width <= 0 || height <= 0) return null;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      {annotations.map((ann) => {
        const key = `${ann.kind}:${ann.x}:${ann.y}:${ann.label ?? ""}`;
        if (ann.kind === "box" && ann.width && ann.height) {
          return (
            <g key={key}>
              <rect
                x={ann.x}
                y={ann.y}
                width={ann.width}
                height={ann.height}
                rx={12}
                fill="rgba(249,115,22,0.14)"
                stroke="rgb(249,115,22)"
                strokeWidth={Math.max(4, Math.round(width / 320))}
              />
            </g>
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
              strokeWidth={Math.max(5, Math.round(width / 260))}
              strokeLinecap="round"
            />
          );
        }
        return (
          <circle
            key={key}
            cx={ann.x}
            cy={ann.y}
            r={Math.max(24, Math.round(width / 48))}
            fill="rgba(249,115,22,0.16)"
            stroke="rgb(249,115,22)"
            strokeWidth={Math.max(4, Math.round(width / 300))}
          />
        );
      })}
    </svg>
  );
}

export interface ExpandedOverlayDrawerProps {
  floatingWindow: boolean;
  listening: boolean;
  submitting: boolean;
  handsFree: boolean;
  autoApproveAll: boolean;
  speakReplies: boolean;
  mainMinimized: boolean;
  mode: LiveOverlayMode;
  statusLabel: string;
  statusDotClass: string;
  phaseDetail: string;
  prompt: string;
  interimTranscript: string;
  decisionLabel: string;
  plannerLabel: string;
  errorText: string | null;
  pendingConfirmation: OverlayPendingConfirmation | null;
  confirming: boolean;
  latestTurn: OverlayTurnRecord | null;
  previewBlobUrl: string | null;
  liveFrame: LiveStreamFramePayload | null;
  liveStreamStatus: LiveStreamStatusData | null;
  liveStreamEnabled: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onPromptChange: (value: string) => void;
  onSubmitPrompt: (text: string) => void;
  onToggleVoice: () => void;
  onStop: () => void;
  onCollapse: () => void;
  onModeChange: (mode: LiveOverlayMode) => void;
  onToggleHandsFree: () => void;
  onToggleAutoApprove: () => void;
  onToggleSpeak: () => void;
  onToggleMinimizeMain: () => void;
  onOpenSettings?: () => void;
  onConfirm: (approve: boolean) => void;
}

export function ExpandedOverlayDrawer(props: ExpandedOverlayDrawerProps): ReactElement {
  const {
    floatingWindow,
    listening,
    submitting,
    handsFree,
    autoApproveAll,
    speakReplies,
    mainMinimized,
    mode,
    statusLabel,
    statusDotClass,
    phaseDetail,
    prompt,
    interimTranscript,
    decisionLabel,
    plannerLabel,
    errorText,
    pendingConfirmation,
    confirming,
    latestTurn,
    previewBlobUrl,
    liveFrame,
    liveStreamStatus,
    liveStreamEnabled,
    inputRef,
    onPromptChange,
    onSubmitPrompt,
    onToggleVoice,
    onStop,
    onCollapse,
    onModeChange,
    onToggleHandsFree,
    onToggleAutoApprove,
    onToggleSpeak,
    onToggleMinimizeMain,
    onOpenSettings,
    onConfirm,
  } = props;

  return (
    <div
      className={cn(
        "w-full overflow-hidden rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-panel)] text-[var(--text-primary)] shadow-[0_20px_60px_rgba(0,0,0,0.5)] backdrop-blur-xl",
        !floatingWindow && "max-w-xl"
      )}
    >
      <div
        data-tauri-drag-region={floatingWindow ? true : undefined}
        className={cn(
          "flex items-center justify-between gap-2 border-b border-[var(--surface-border)] bg-[var(--surface-elevated)] px-3 py-2",
          floatingWindow && "cursor-grab active:cursor-grabbing"
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          {floatingWindow && (
            <button
              type="button"
              onMouseDown={() => void startLiveOverlayDrag()}
              onDoubleClick={() => void snapLiveOverlayToTopCenter()}
              aria-label="Hold and drag overlay window"
              className="cursor-grab p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] active:cursor-grabbing"
              title="Hold & drag anywhere · Double-click to snap top-center"
            >
              <GripVertical className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
          <span className={cn("h-2.5 w-2.5 rounded-full shrink-0", statusDotClass)} />
          <span className="text-xs font-semibold tracking-tight truncate">Cybara Live Overlay</span>
          <Badge variant="default" className="text-[10px]">
            {statusLabel}
          </Badge>
        </div>

        <div className="flex items-center gap-1">
          <div className="flex items-center rounded-lg border border-[var(--surface-border)] bg-[var(--surface-backdrop)] p-0.5">
            {OVERLAY_MODE_META.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onModeChange(item.id)}
                title={item.hint}
                className={cn(
                  "rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors",
                  mode === item.id
                    ? "bg-[rgba(var(--accent-primary),0.22)] text-[rgb(var(--accent-primary))]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleAutoApprove}
            aria-label={autoApproveAll ? "Disable always approve all" : "Enable always approve all"}
            aria-pressed={autoApproveAll}
            className={cn(
              "rounded-md p-1.5 transition-colors",
              autoApproveAll
                ? "bg-amber-500/20 text-amber-300"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            )}
            title={
              autoApproveAll
                ? "Always Approve ON — skips safety confirmation prompts"
                : "Safety confirmations ON (click to auto-approve all)"
            }
          >
            <ShieldOff className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleHandsFree}
            aria-label={handsFree ? "Disable hands-free listening" : "Enable hands-free listening"}
            aria-pressed={handsFree}
            className={cn(
              "rounded-md p-1.5 transition-colors",
              handsFree
                ? "bg-emerald-500/20 text-emerald-300"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            )}
            title={handsFree ? "Hands-free ON" : "Enable hands-free listening"}
          >
            <AudioLines className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleSpeak}
            aria-label={speakReplies ? "Mute spoken replies" : "Enable spoken replies"}
            className={cn(
              "rounded-md p-1.5 transition-colors",
              speakReplies
                ? "bg-[rgba(var(--accent-primary),0.16)] text-[rgb(var(--accent-primary))]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            )}
            title={speakReplies ? "Spoken replies on" : "Spoken replies off"}
          >
            {speakReplies ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
          </button>

          {floatingWindow && (
            <button
              type="button"
              onClick={onToggleMinimizeMain}
              aria-label={mainMinimized ? "Restore Cybara window" : "Minimize Cybara window"}
              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              title={mainMinimized ? "Restore Cybara window" : "Minimize Cybara window"}
            >
              {mainMinimized ? (
                <Maximize2 className="h-3.5 w-3.5" />
              ) : (
                <Minimize2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {!floatingWindow && onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Open Live Overlay settings"
              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              title="Overlay Settings"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onCollapse}
            aria-label="Switch to compact pill view"
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            title="Collapse to compact pill"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>

          {floatingWindow && (
            <button
              type="button"
              onClick={() => void closeLiveOverlayWindow()}
              aria-label="Close overlay window"
              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-red-500/20 hover:text-red-300"
              title="Close overlay"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmitPrompt(prompt);
        }}
        className="flex items-center gap-2 px-3 py-2.5 bg-[var(--surface-panel)]"
      >
        <button
          type="button"
          onClick={onToggleVoice}
          aria-label={listening ? "Stop voice input" : "Start voice input"}
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-all",
            listening
              ? "border-rose-500/60 bg-rose-500/20 text-rose-300 shadow-[0_0_20px_rgba(244,63,94,0.3)]"
              : "border-[var(--surface-border)] bg-[var(--surface-backdrop)] text-[rgb(var(--accent-primary))] hover:bg-[rgba(var(--accent-primary),0.14)]"
          )}
          title="Push to talk (Ctrl+Space)"
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>

        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(event) => onPromptChange(event.target.value)}
          aria-label="Live Overlay command input"
          placeholder={
            listening
              ? interimTranscript || "Listening... speak your command"
              : "Talk or type a desktop command (e.g. scroll down, inspect screen)..."
          }
          className="flex-1 min-w-0 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-backdrop)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] !outline-none focus:border-[rgba(var(--accent-primary),0.6)]"
        />

        {submitting ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onStop}
            className="h-9 px-2.5 border-red-500/40 text-red-300 hover:bg-red-500/15"
            title="Stop (Esc twice)"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
          </Button>
        ) : (
          <Button
            type="submit"
            size="sm"
            disabled={!prompt.trim()}
            className="h-9 px-3"
            title="Run command"
          >
            <Send className="h-3.5 w-3.5" />
          </Button>
        )}
      </form>

      <div className="border-t border-[var(--surface-border)] bg-[var(--surface-backdrop)] px-3 py-2.5 space-y-2.5 max-h-[410px] overflow-y-auto">
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--surface-border)] bg-[var(--surface-panel)] px-2 py-0.5 text-[var(--text-secondary)]">
            <Brain className="h-3 w-3 text-[rgb(var(--accent-primary))]" />
            Decision: {decisionLabel}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--surface-border)] bg-[var(--surface-panel)] px-2 py-0.5 text-[var(--text-secondary)]">
            <Sparkles className="h-3 w-3 text-sky-400" />
            Planner: {plannerLabel}
          </span>
          {liveStreamEnabled && (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-300 tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live{" "}
              {liveStreamStatus?.effectiveFps ? `${liveStreamStatus.effectiveFps}fps` : "Stream"}
              {liveFrame && liveFrame.changeRatio > 0
                ? ` · Δ${Math.round(liveFrame.changeRatio * 100)}%`
                : ""}
            </span>
          )}
          {autoApproveAll && (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-medium text-amber-200">
              <ShieldOff className="h-3 w-3" />
              Auto-Approve All
            </span>
          )}
          <span className="ml-auto text-[var(--text-muted)]">
            {submitting && phaseDetail ? phaseDetail : "Esc ×2 to stop"}
          </span>
        </div>

        {errorText && (
          <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-xs text-red-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 break-words">{errorText}</span>
          </div>
        )}

        {pendingConfirmation && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>Confirmation Required</span>
            </div>
            <p className="text-xs text-amber-100/90">{pendingConfirmation.reason}</p>
            <div className="flex flex-wrap gap-1">
              {pendingConfirmation.actions.map((action) => (
                <span
                  key={`pending:${action.action}:${action.label}`}
                  className="rounded border border-amber-400/30 bg-black/25 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
                >
                  {action.label}
                </span>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={confirming}
                onClick={() => onConfirm(false)}
              >
                Cancel
              </Button>
              <Button type="button" size="sm" disabled={confirming} onClick={() => onConfirm(true)}>
                {confirming ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Approve & Run
              </Button>
            </div>
          </div>
        )}

        {latestTurn && (
          <div className="rounded-xl border border-[var(--surface-border)] bg-[var(--surface-panel)] p-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  “{latestTurn.utterance}”
                </div>
                <div className="mt-1 text-xs text-[var(--text-primary)] leading-relaxed">
                  {latestTurn.reply}
                </div>
              </div>
              <Badge
                variant={
                  latestTurn.status === "error"
                    ? "error"
                    : latestTurn.status === "completed"
                      ? "success"
                      : "default"
                }
                className="shrink-0 text-[10px]"
              >
                {latestTurn.status}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1 rounded bg-[var(--surface-backdrop)] px-1.5 py-0.5 tabular-nums">
                <Zap className="h-2.5 w-2.5 text-amber-400" />
                {latestTurn.source === "instant" ? "Instant" : "VLM/LLM"} ·{" "}
                {latestTurn.totalElapsedMs}ms
              </span>
              {latestTurn.decision?.used && (
                <span className="inline-flex items-center gap-1 rounded bg-[rgba(var(--accent-primary),0.12)] px-1.5 py-0.5 text-[rgb(var(--accent-primary))] tabular-nums">
                  <Brain className="h-2.5 w-2.5" />
                  {latestTurn.decision.model} · {latestTurn.decision.elapsedMs}ms ·{" "}
                  {latestTurn.decision.riskLevel || "safe"}
                  {latestTurn.decision.actionableProbability !== undefined
                    ? ` · ${Math.round(latestTurn.decision.actionableProbability * 100)}%`
                    : ""}
                </span>
              )}
              {latestTurn.plannerModel && (
                <span className="inline-flex items-center gap-1 rounded bg-[var(--surface-backdrop)] px-1.5 py-0.5 tabular-nums">
                  <Eye className="h-2.5 w-2.5 text-sky-400" />
                  {latestTurn.plannerModel}
                  {latestTurn.plannerElapsedMs ? ` · ${latestTurn.plannerElapsedMs}ms` : ""}
                </span>
              )}
            </div>

            {latestTurn.actions.length > 0 && (
              <div className="space-y-1 pt-1">
                {latestTurn.actions.map((step) => (
                  <div
                    key={`${latestTurn.id}:${step.action}:${step.label}:${step.x ?? ""}:${step.y ?? ""}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-backdrop)] px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="flex items-center gap-1.5 min-w-0 truncate text-[var(--text-primary)]">
                      <MousePointerClick className="h-3 w-3 shrink-0 text-[rgb(var(--accent-primary))]" />
                      <span className="truncate font-mono">{step.label}</span>
                    </span>
                    <span className="shrink-0 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      {step.status}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {(liveFrame?.dataUrl || previewBlobUrl) && (
              <div className="relative mt-2 overflow-hidden rounded-lg border border-[var(--surface-border)] bg-black/40">
                <img
                  src={liveFrame?.dataUrl || previewBlobUrl || ""}
                  alt={liveFrame ? "Live continuous desktop stream" : "Captured desktop preview"}
                  className="block w-full max-h-44 object-contain"
                />
                {liveFrame && (
                  <div className="pointer-events-none absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-emerald-300 backdrop-blur-sm">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    LIVE · #{liveFrame.seq}
                  </div>
                )}
                {latestTurn.screenshotWidth &&
                  latestTurn.screenshotHeight &&
                  latestTurn.annotations &&
                  latestTurn.annotations.length > 0 && (
                    <AnnotationSvgOverlay
                      annotations={latestTurn.annotations}
                      width={latestTurn.screenshotWidth}
                      height={latestTurn.screenshotHeight}
                    />
                  )}
                {latestTurn.screenshotWidth &&
                  latestTurn.screenshotHeight &&
                  latestTurn.actions
                    .filter((step) => step.x !== undefined && step.y !== undefined)
                    .map((step) => {
                      const leftPct = Math.max(
                        0,
                        Math.min(100, ((step.x ?? 0) / (latestTurn.screenshotWidth ?? 1)) * 100)
                      );
                      const topPct = Math.max(
                        0,
                        Math.min(100, ((step.y ?? 0) / (latestTurn.screenshotHeight ?? 1)) * 100)
                      );
                      return (
                        <div
                          key={`pin:${step.action}:${step.x}:${step.y}:${step.label}`}
                          style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                          title={step.label}
                        >
                          <Crosshair className="h-5 w-5 text-[rgb(var(--accent-primary))] drop-shadow-[0_0_8px_rgba(var(--accent-primary),0.9)]" />
                        </div>
                      );
                    })}
              </div>
            )}
          </div>
        )}

        {!latestTurn && (
          <div className="rounded-xl border border-dashed border-[var(--surface-border)] bg-[var(--surface-panel)] px-3 py-4 text-center space-y-2">
            <p className="text-xs text-[var(--text-secondary)]">
              Enable Hands-Free, press{" "}
              <kbd className="rounded border border-[var(--surface-border)] px-1 py-0.5 font-mono text-[10px]">
                Ctrl+Space
              </kbd>
              , or try a quick command:
            </p>
            <div className="flex flex-wrap justify-center gap-1.5">
              {["scroll down", "What is on my screen right now?", "next tab"].map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => onSubmitPrompt(example)}
                  className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-backdrop)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[rgba(var(--accent-primary),0.45)] hover:text-[var(--text-primary)]"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
