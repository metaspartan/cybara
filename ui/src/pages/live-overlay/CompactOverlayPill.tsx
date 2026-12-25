import { Button } from "@/components/ui/Button";
import type { OverlayPendingConfirmation, OverlayPlannedAction } from "@/lib/api/live-overlay";
import {
  closeLiveOverlayWindow,
  snapLiveOverlayToTopCenter,
  startLiveOverlayDrag,
} from "@/lib/tauriLiveOverlay";
import { cn } from "@/lib/utils";
import {
  AudioLines,
  Check,
  ChevronDown,
  GripVertical,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
  ShieldAlert,
  ShieldOff,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { ReactElement } from "react";

const WAVE_BAR_IDS = ["bar-a", "bar-b", "bar-c", "bar-d"] as const;

function buildActionChipKey(action: OverlayPlannedAction, seen: Map<string, number>): string {
  const base = `${action.action}:${action.label}:${action.status}`;
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count > 0 ? `${base}#${count}` : base;
}

function CompactResponseBubble({
  spokenTranscript,
  responseText,
  responseActions,
  elapsedLabel,
  submitting,
  onDismissResponse,
}: {
  spokenTranscript?: string;
  responseText?: string;
  responseActions?: OverlayPlannedAction[];
  elapsedLabel?: string;
  submitting: boolean;
  onDismissResponse?: () => void;
}): ReactElement {
  const seenKeys = new Map<string, number>();
  return (
    <div
      aria-live="polite"
      className="min-w-[260px] max-w-[388px] rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-panel)] px-3.5 py-2.5 text-[var(--text-primary)] shadow-[0_18px_52px_rgba(0,0,0,0.52)] backdrop-blur-2xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1.5">
          {spokenTranscript?.trim() && (
            <div className="flex items-start gap-1.5 text-[11px] text-[var(--text-muted)]">
              <Mic className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
              <span className="line-clamp-2 italic">“{spokenTranscript.trim()}”</span>
            </div>
          )}

          {responseText?.trim() && (
            <div className="flex items-start gap-1.5 text-xs leading-relaxed text-[var(--text-primary)]">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[rgb(var(--accent-primary))]" />
              <p className="line-clamp-4">{responseText.trim()}</p>
            </div>
          )}

          {responseActions && responseActions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              {responseActions.slice(-3).map((act) => (
                <span
                  key={buildActionChipKey(act, seenKeys)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                    act.status === "executed"
                      ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                      : act.status === "failed" || act.status === "blocked"
                        ? "border-red-500/35 bg-red-500/12 text-red-300"
                        : "border-[var(--surface-border)] bg-[var(--surface-backdrop)] text-[var(--text-secondary)]"
                  )}
                >
                  {act.status === "executed" ? (
                    <Check className="h-2.5 w-2.5" />
                  ) : (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  )}
                  <span className="max-w-[140px] truncate">{act.label}</span>
                </span>
              ))}
              {elapsedLabel && (
                <span className="text-[10px] font-medium text-[var(--text-muted)] tabular-nums">
                  {elapsedLabel}
                </span>
              )}
            </div>
          )}
        </div>

        {onDismissResponse && !submitting && (
          <button
            type="button"
            onClick={onDismissResponse}
            aria-label="Dismiss overlay response"
            className="rounded-full p-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            title="Dismiss"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}

export interface CompactOverlayPillProps {
  floatingWindow: boolean;
  listening: boolean;
  speaking: boolean;
  submitting: boolean;
  handsFree: boolean;
  autoApproveAll: boolean;
  speakReplies: boolean;
  mainMinimized: boolean;
  statusLabel: string;
  statusDotClass: string;
  tickerText: string;
  spokenTranscript?: string;
  responseText?: string;
  responseActions?: OverlayPlannedAction[];
  elapsedLabel?: string;
  liveStreamActive?: boolean;
  liveStreamFps?: number;
  waveHeights: [number, number, number, number];
  pendingConfirmation: OverlayPendingConfirmation | null;
  confirming: boolean;
  onToggleVoice: () => void;
  onStop: () => void;
  onExpand: () => void;
  onDismissResponse?: () => void;
  onToggleHandsFree: () => void;
  onToggleAutoApprove: () => void;
  onToggleSpeak: () => void;
  onToggleMinimizeMain: () => void;
  onConfirm: (approve: boolean) => void;
}

export function CompactOverlayPill(props: CompactOverlayPillProps): ReactElement {
  const {
    floatingWindow,
    listening,
    speaking,
    submitting,
    handsFree,
    autoApproveAll,
    speakReplies,
    mainMinimized,
    statusLabel,
    statusDotClass,
    tickerText,
    spokenTranscript,
    responseText,
    responseActions,
    elapsedLabel,
    liveStreamActive,
    liveStreamFps,
    waveHeights,
    pendingConfirmation,
    confirming,
    onToggleVoice,
    onStop,
    onExpand,
    onDismissResponse,
    onToggleHandsFree,
    onToggleAutoApprove,
    onToggleSpeak,
    onToggleMinimizeMain,
    onConfirm,
  } = props;

  const hasSideBubble = Boolean(
    !pendingConfirmation &&
      (spokenTranscript?.trim() || responseText?.trim() || (responseActions?.length ?? 0) > 0)
  );

  return (
    <div
      className={cn(
        "flex items-start gap-2.5 transition-all",
        floatingWindow ? "w-full" : "max-w-[860px]"
      )}
    >
      <div
        className={cn(
          "shrink-0 overflow-hidden border border-[var(--surface-border)] bg-[var(--surface-panel)] text-[var(--text-primary)] shadow-[0_18px_52px_rgba(0,0,0,0.55)] backdrop-blur-2xl transition-all",
          pendingConfirmation ? "w-[444px] rounded-2xl" : "w-[436px] rounded-full"
        )}
      >
        <div
          data-tauri-drag-region={floatingWindow ? true : undefined}
          className={cn(
            "flex items-center gap-1.5 px-2.5 py-2",
            floatingWindow && "cursor-grab active:cursor-grabbing"
          )}
        >
          {floatingWindow && (
            <button
              type="button"
              onMouseDown={() => void startLiveOverlayDrag()}
              onDoubleClick={() => void snapLiveOverlayToTopCenter()}
              aria-label="Hold and drag overlay anywhere on display (double-click to center)"
              className="cursor-grab p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] active:cursor-grabbing"
              title="Hold & drag anywhere on display · Double-click to snap top-center"
            >
              <GripVertical className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={submitting ? onStop : onToggleVoice}
            aria-label={
              submitting
                ? "Stop active overlay turn"
                : listening
                  ? "Stop listening"
                  : "Start voice command"
            }
            className={cn(
              "relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-all",
              submitting
                ? "border-red-500/60 bg-red-500/20 text-red-300"
                : listening
                  ? handsFree
                    ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-300 shadow-[0_0_22px_rgba(16,185,129,0.35)]"
                    : "border-rose-500/70 bg-rose-500/20 text-rose-300 shadow-[0_0_22px_rgba(244,63,94,0.35)]"
                  : pendingConfirmation
                    ? "border-amber-400/70 bg-amber-500/20 text-amber-300"
                    : "border-[var(--surface-border)] bg-[var(--surface-backdrop)] text-[rgb(var(--accent-primary))] hover:bg-[rgba(var(--accent-primary),0.15)]"
            )}
            title={
              submitting
                ? "Stop active run (or press Esc twice)"
                : listening
                  ? "Tap to finish speaking"
                  : "Tap to speak (Ctrl+Space)"
            }
          >
            {submitting ? (
              <Square className="h-3.5 w-3.5 fill-current" />
            ) : listening || speaking ? (
              <span className="flex items-center gap-0.5" aria-hidden="true">
                {WAVE_BAR_IDS.map((barId, idx) => (
                  <span
                    key={barId}
                    style={{ height: `${waveHeights[idx]}px` }}
                    className={cn(
                      "w-0.5 rounded-full transition-all duration-100",
                      speaking ? "bg-sky-300" : handsFree ? "bg-emerald-300" : "bg-rose-300"
                    )}
                  />
                ))}
              </span>
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onExpand}
            className="flex-1 min-w-0 text-left px-1 group"
            title="Click to expand drawer or type"
          >
            <div className="flex items-center gap-1.5">
              <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", statusDotClass)} />
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {statusLabel}
              </span>
              {liveStreamActive && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0 text-[9px] font-semibold uppercase tracking-wider text-emerald-300 tabular-nums">
                  LIVE{liveStreamFps ? ` ${liveStreamFps}fps` : ""}
                </span>
              )}
              {elapsedLabel && (
                <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                  · {elapsedLabel}
                </span>
              )}
            </div>
            <div className="truncate text-xs text-[var(--text-primary)] group-hover:text-[rgb(var(--accent-primary))] transition-colors">
              {tickerText}
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleHandsFree}
              aria-label={
                handsFree ? "Disable hands-free listening" : "Enable hands-free listening"
              }
              aria-pressed={handsFree}
              className={cn(
                "rounded-full p-1.5 transition-colors",
                handsFree
                  ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40"
                  : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              )}
              title={
                handsFree ? "Hands-free continuous listening ON" : "Turn on hands-free listening"
              }
            >
              <AudioLines className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleAutoApprove}
              aria-label={
                autoApproveAll ? "Disable auto-approve all actions" : "Always approve all actions"
              }
              aria-pressed={autoApproveAll}
              className={cn(
                "rounded-full p-1.5 transition-colors",
                autoApproveAll
                  ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50"
                  : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              )}
              title={
                autoApproveAll
                  ? "Always Approve ON — skips safety confirmation prompts"
                  : "Safety confirmations ON (click to always approve all)"
              }
            >
              <ShieldOff className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleSpeak}
              aria-label={speakReplies ? "Mute spoken replies" : "Enable spoken replies"}
              className={cn(
                "rounded-full p-1.5 transition-colors",
                speakReplies
                  ? "bg-[rgba(var(--accent-primary),0.18)] text-[rgb(var(--accent-primary))]"
                  : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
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
                className="rounded-full p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                title={
                  mainMinimized ? "Restore Cybara window" : "Minimize Cybara to keep only overlay"
                }
              >
                {mainMinimized ? (
                  <Maximize2 className="h-3.5 w-3.5" />
                ) : (
                  <Minimize2 className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onExpand}
              aria-label="Expand overlay drawer"
              className="rounded-full p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              title="Expand full overlay drawer"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {floatingWindow && (
              <button
                type="button"
                onClick={() => void closeLiveOverlayWindow()}
                aria-label="Close overlay window"
                className="rounded-full p-1.5 text-[var(--text-muted)] hover:bg-red-500/20 hover:text-red-300"
                title="Close overlay"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {pendingConfirmation && (
          <div className="flex items-center justify-between gap-2 border-t border-amber-500/30 bg-amber-500/10 px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />
              <div className="min-w-0">
                <div className="truncate text-[11px] font-medium text-amber-100">
                  {pendingConfirmation.reason}
                </div>
                <div className="text-[10px] text-amber-200/75">
                  {handsFree ? 'Say "confirm" or "cancel"' : "Approve or cancel this step"}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={confirming}
                onClick={() => onConfirm(false)}
                className="h-7 px-2 text-[11px]"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={confirming}
                onClick={() => onConfirm(true)}
                className="h-7 px-2.5 text-[11px]"
              >
                {confirming ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Check className="h-3 w-3" />
                )}
                Approve
              </Button>
            </div>
          </div>
        )}
      </div>

      {hasSideBubble && (
        <CompactResponseBubble
          spokenTranscript={spokenTranscript}
          responseText={responseText}
          responseActions={responseActions}
          elapsedLabel={elapsedLabel}
          submitting={submitting}
          onDismissResponse={onDismissResponse}
        />
      )}
    </div>
  );
}
