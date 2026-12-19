import { Button } from "@/components/ui/Button";
import type { LiveOverlayMode, OverlayPendingConfirmation } from "@/lib/api/live-overlay";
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
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { ReactElement } from "react";

const WAVE_BAR_IDS = ["bar-a", "bar-b", "bar-c", "bar-d"] as const;

export interface CompactOverlayPillProps {
  floatingWindow: boolean;
  listening: boolean;
  speaking: boolean;
  submitting: boolean;
  handsFree: boolean;
  autoApproveAll: boolean;
  speakReplies: boolean;
  mainMinimized: boolean;
  mode: LiveOverlayMode;
  modeLabel: string;
  modeShort: string;
  modeHint: string;
  statusLabel: string;
  statusDotClass: string;
  tickerText: string;
  elapsedLabel?: string;
  liveStreamActive?: boolean;
  liveStreamFps?: number;
  waveHeights: [number, number, number, number];
  pendingConfirmation: OverlayPendingConfirmation | null;
  confirming: boolean;
  onToggleVoice: () => void;
  onStop: () => void;
  onExpand: () => void;
  onToggleHandsFree: () => void;
  onCycleMode: () => void;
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
    mode,
    modeLabel,
    modeShort,
    modeHint,
    statusLabel,
    statusDotClass,
    tickerText,
    elapsedLabel,
    liveStreamActive,
    liveStreamFps,
    waveHeights,
    pendingConfirmation,
    confirming,
    onToggleVoice,
    onStop,
    onExpand,
    onToggleHandsFree,
    onCycleMode,
    onToggleAutoApprove,
    onToggleSpeak,
    onToggleMinimizeMain,
    onConfirm,
  } = props;

  return (
    <div
      className={cn(
        "w-full overflow-hidden border border-[var(--surface-border)] bg-[var(--surface-panel)] text-[var(--text-primary)] shadow-[0_18px_52px_rgba(0,0,0,0.55)] backdrop-blur-2xl transition-all",
        pendingConfirmation ? "rounded-2xl" : "rounded-full",
        !floatingWindow && "max-w-[496px]"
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
            aria-label={handsFree ? "Disable hands-free listening" : "Enable hands-free listening"}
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
            onClick={onCycleMode}
            aria-label={`Switch execution mode (current: ${modeLabel})`}
            className={cn(
              "rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors",
              mode === "drive"
                ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                : "border-[var(--surface-border)] bg-[var(--surface-backdrop)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            )}
            title={`${modeLabel}: ${modeHint} (click to cycle)`}
          >
            {modeShort}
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
  );
}
