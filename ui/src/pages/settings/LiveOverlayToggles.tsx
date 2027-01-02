import { Input } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import type { LiveOverlaySettingsData } from "@/lib/api/live-overlay";
import {
  AudioLines,
  Hand,
  Keyboard,
  Layers,
  ListChecks,
  Mic,
  Minimize2,
  MonitorPlay,
  PanelTopClose,
  Radio,
  Repeat,
  ShieldCheck,
  ShieldOff,
  Volume2,
} from "lucide-react";
import type { ReactElement } from "react";

export function LiveOverlayToggles({
  draft,
  onUpdate,
}: {
  draft: LiveOverlaySettingsData;
  onUpdate: (patch: Partial<LiveOverlaySettingsData>) => void;
}): ReactElement {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <AudioLines className="h-3.5 w-3.5 text-emerald-400" />
            Hands-free continuous listening (auto-VAD)
          </span>
          <Switch
            checked={draft.handsFreeEnabled}
            onChange={(handsFreeEnabled) => onUpdate({ handsFreeEnabled })}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <PanelTopClose className="h-3.5 w-3.5 text-[rgb(var(--accent-primary))]" />
            Start collapsed at top-center
          </span>
          <Switch
            checked={draft.compactByDefault}
            onChange={(compactByDefault) => onUpdate({ compactByDefault })}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <Minimize2 className="h-3.5 w-3.5 text-sky-400" />
            Minimize Cybara when launching floating HUD
          </span>
          <Switch
            checked={draft.minimizeMainOnLaunch}
            onChange={(minimizeMainOnLaunch) => onUpdate({ minimizeMainOnLaunch })}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <Mic className="h-3.5 w-3.5 text-[rgb(var(--accent-primary))]" />
            Voice input (Push-to-Talk)
          </span>
          <Switch
            checked={draft.voiceInputEnabled}
            onChange={(voiceInputEnabled) => onUpdate({ voiceInputEnabled })}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <Volume2 className="h-3.5 w-3.5 text-[rgb(var(--accent-primary))]" />
            Speak replies aloud (TTS)
          </span>
          <Switch
            checked={draft.speakReplies}
            onChange={(speakReplies) => onUpdate({ speakReplies })}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <Radio className="h-3.5 w-3.5 text-emerald-400" />
            Continuous live video stream (adaptive FrameGate)
          </span>
          <Switch
            checked={draft.liveStreamEnabled}
            onChange={(liveStreamEnabled) => onUpdate({ liveStreamEnabled })}
          />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <MonitorPlay className="h-3.5 w-3.5 text-sky-400" />
            Live stream target FPS (1-6)
          </span>
          <Input
            type="number"
            min={1}
            max={6}
            value={String(draft.liveStreamFps)}
            onChange={(event) => {
              const parsed = Number.parseInt(event.target.value, 10);
              if (Number.isFinite(parsed)) {
                onUpdate({ liveStreamFps: Math.max(1, Math.min(6, parsed)) });
              }
            }}
            aria-label="Live stream target FPS"
            className="w-16 text-center"
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <Layers className="h-3.5 w-3.5 text-[rgb(var(--accent-primary))]" />
            Click-through desktop ink canvas (compositor-excluded)
          </span>
          <Switch
            checked={draft.desktopCanvasEnabled}
            onChange={(desktopCanvasEnabled) => onUpdate({ desktopCanvasEnabled })}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <Hand className="h-3.5 w-3.5 text-amber-400" />
            Mouse-wins physical takeover guard
          </span>
          <Switch
            checked={draft.mouseOverrideEnabled}
            onChange={(mouseOverrideEnabled) => onUpdate({ mouseOverrideEnabled })}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <MonitorPlay className="h-3.5 w-3.5 text-sky-400" />
            Capture screen frames for VLM
          </span>
          <Switch
            checked={draft.captureScreen}
            onChange={(captureScreen) => onUpdate({ captureScreen })}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Confirm risky actions (sends, deletes, payments)
          </span>
          <Switch
            checked={draft.confirmRiskyActions && !draft.autoApproveAll}
            onChange={(confirmRiskyActions) =>
              onUpdate({
                confirmRiskyActions,
                ...(confirmRiskyActions ? { autoApproveAll: false } : {}),
              })
            }
          />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <Repeat className="h-3.5 w-3.5 text-sky-400" />
            Max multi-step Drive rounds
          </span>
          <Input
            type="number"
            min={1}
            max={8}
            value={String(draft.maxRoundsPerTurn)}
            onChange={(event) => {
              const parsed = Number.parseInt(event.target.value, 10);
              if (Number.isFinite(parsed)) {
                onUpdate({ maxRoundsPerTurn: Math.max(1, Math.min(8, parsed)) });
              }
            }}
            aria-label="Max multi-step Drive rounds"
            className="w-16 text-center"
          />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <ListChecks className="h-3.5 w-3.5 text-emerald-400" />
            Max actions per round (1-12)
          </span>
          <Input
            type="number"
            min={1}
            max={12}
            value={String(draft.maxStepsPerTurn)}
            onChange={(event) => {
              const parsed = Number.parseInt(event.target.value, 10);
              if (Number.isFinite(parsed)) {
                onUpdate({ maxStepsPerTurn: Math.max(1, Math.min(12, parsed)) });
              }
            }}
            aria-label="Max actions per round"
            className="w-16 text-center"
          />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2">
          <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
            <Keyboard className="h-3.5 w-3.5 text-[rgb(var(--accent-primary))]" />
            Push-to-talk hotkey
          </span>
          <Input
            value={draft.pushToTalkHotkey}
            onChange={(event) => onUpdate({ pushToTalkHotkey: event.target.value })}
            placeholder="Ctrl+Space"
            aria-label="Push-to-talk hotkey"
            className="w-32 text-center"
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <ShieldOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-amber-100">
              Always allow / approve everything (no confirmation prompts)
            </div>
            <div className="mt-0.5 text-[11px] text-amber-200/80">
              Executes every planned Drive step immediately without pausing for confirmation. Press
              Esc twice anytime for emergency stop.
            </div>
          </div>
        </div>
        <Switch
          checked={draft.autoApproveAll}
          onChange={(autoApproveAll) => onUpdate({ autoApproveAll })}
        />
      </div>
    </div>
  );
}
