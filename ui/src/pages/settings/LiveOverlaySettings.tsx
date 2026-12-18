import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import {
  liveOverlayApi,
  type LiveOverlayMode,
  type LiveOverlaySettingsData,
  type LiveOverlaySettingsResponse,
  type OverlayDecisionTelemetry,
} from "@/lib/api/live-overlay";
import { closeLiveOverlayWindow, ensureLiveOverlayWindow } from "@/lib/tauriLiveOverlay";
import { isTauriRuntime } from "@/lib/tauriPet";
import { cn } from "@/lib/utils";
import { useUIStore } from "@/stores/uiStore";
import {
  AudioLines,
  Brain,
  ExternalLink,
  Loader2,
  Mic,
  Minimize2,
  MonitorPlay,
  PanelTopClose,
  Play,
  Save,
  ShieldCheck,
  Sparkles,
  Volume2,
} from "lucide-react";
import { type ReactElement, useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";

const MODE_OPTIONS: ReadonlyArray<{
  id: LiveOverlayMode;
  label: string;
  description: string;
}> = [
  {
    id: "dry-run",
    label: "Dry-run",
    description: "Plans steps on your live screen and previews targets without clicking.",
  },
  {
    id: "guide",
    label: "Guide",
    description: "Explains what to do and highlights screen targets without injecting input.",
  },
  {
    id: "drive",
    label: "Drive",
    description: "Executes mouse and keyboard steps directly through Cybara computer use.",
  },
];

export function LiveOverlaySettings(): ReactElement {
  const navigate = useNavigate();
  const { addToast } = useUIStore();
  const [data, setData] = useState<LiveOverlaySettingsResponse | null>(null);
  const [draft, setDraft] = useState<LiveOverlaySettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingDecision, setTestingDecision] = useState(false);
  const [decisionProbe, setDecisionProbe] = useState<OverlayDecisionTelemetry | null>(null);
  const isDesktop = isTauriRuntime();

  const load = useCallback(async () => {
    setLoading(true);
    const res = await liveOverlayApi.getSettings();
    if (res.success && res.data) {
      setData(res.data);
      setDraft(res.data.settings);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updateDraft = useCallback((patch: Partial<LiveOverlaySettingsData>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const handleSave = useCallback(async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await liveOverlayApi.updateSettings(draft);
      if (!res.success || !res.data) {
        throw new Error(res.error || "Failed to save Live Overlay settings");
      }
      setData(res.data);
      setDraft(res.data.settings);
      if (isDesktop) {
        if (res.data.settings.enabled && res.data.settings.autoLaunchWindow) {
          await ensureLiveOverlayWindow({
            compact: res.data.settings.compactByDefault,
            minimizeMain: res.data.settings.minimizeMainOnLaunch,
          });
        } else if (!res.data.settings.enabled) {
          await closeLiveOverlayWindow();
        }
      }
      addToast("success", "Live Overlay settings saved");
    } catch (error) {
      addToast(
        "error",
        error instanceof Error ? error.message : "Failed to save Live Overlay settings"
      );
    } finally {
      setSaving(false);
    }
  }, [addToast, draft, isDesktop]);

  const handleTestDecision = useCallback(async () => {
    setTestingDecision(true);
    setDecisionProbe(null);
    try {
      const res = await liveOverlayApi.testDecision(draft?.decisionModel);
      if (res.success && res.data) {
        setDecisionProbe(res.data.decision);
        if (res.data.decision.used) {
          addToast(
            "success",
            `Decision model responded in ${res.data.decision.elapsedMs}ms (${res.data.decision.model})`
          );
        } else {
          addToast("error", res.data.decision.error || "Decision model test failed");
        }
      } else {
        addToast("error", res.error || "Decision model test failed");
      }
    } finally {
      setTestingDecision(false);
    }
  }, [addToast, draft?.decisionModel]);

  const handleLaunchOverlay = useCallback(async () => {
    if (isDesktop) {
      await ensureLiveOverlayWindow({
        compact: draft?.compactByDefault ?? true,
        minimizeMain: draft?.minimizeMainOnLaunch ?? false,
      });
      return;
    }
    navigate("/live-overlay");
  }, [draft?.compactByDefault, draft?.minimizeMainOnLaunch, isDesktop, navigate]);

  if (loading || !draft || !data) {
    return (
      <Card variant="liquid">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MonitorPlay className="h-5 w-5" /> Live Desktop Overlay
          </CardTitle>
          <CardDescription>Loading Live Overlay configuration...</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card variant="liquid">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <MonitorPlay className="h-5 w-5 text-[rgb(var(--accent-primary))]" />
              Live Desktop Overlay (Voice + Vision Computer Use)
            </CardTitle>
            <CardDescription className="mt-1">
              Compact always-on-top overlay HUD with push-to-talk speech, fast decision-model
              gating, and VLM/LLM desktop action planning.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={draft.enabled ? "success" : "default"}>
              {draft.enabled ? "Enabled" : "Disabled"}
            </Badge>
            <Button variant="outline" size="sm" onClick={() => void handleLaunchOverlay()}>
              <ExternalLink className="h-3.5 w-3.5" />
              {isDesktop ? "Launch Floating HUD" : "Open Overlay"}
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-muted)]">Decision Model</span>
              <Badge variant={data.readiness.decision_ready ? "success" : "default"}>
                {data.readiness.decision_ready ? "Ready" : "Off"}
              </Badge>
            </div>
            <div className="mt-1 truncate text-xs font-medium text-[var(--text-primary)]">
              {draft.decisionEnabled ? draft.decisionModel || "Not selected" : "Bypassed"}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-muted)]">Computer Use</span>
              <Badge variant={data.readiness.computer_use_ready ? "success" : "default"}>
                {data.readiness.computer_use_ready ? "Ready" : "Check"}
              </Badge>
            </div>
            <div className="mt-1 truncate text-xs text-[var(--text-secondary)]">
              {data.readiness.computer_use_message}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-muted)]">Configured Models</span>
              <Badge variant="default">
                {data.readiness.providers_count}P · {data.readiness.agents_count}A
              </Badge>
            </div>
            <div className="mt-1 truncate text-xs font-medium text-[var(--text-primary)]">
              {draft.plannerSource === "agent"
                ? data.agents.find((a) => a.id === draft.plannerAgentId)?.name || "Default Agent"
                : draft.plannerModel || "Default Provider Model"}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3.5 py-3">
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">
              Enable Live Desktop Overlay
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              Allow voice and visual desktop sessions from the compact floating HUD.
            </div>
          </div>
          <Switch checked={draft.enabled} onChange={(enabled) => updateDraft({ enabled })} />
        </div>

        <div className="space-y-2">
          <div className="text-sm font-medium text-[var(--text-primary)]">Execution Mode</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {MODE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => updateDraft({ mode: option.id })}
                className={cn(
                  "rounded-xl border p-3 text-left transition-colors",
                  draft.mode === option.id
                    ? "border-[rgba(var(--accent-primary),0.6)] bg-[rgba(var(--accent-primary),0.12)]"
                    : "border-[var(--surface-border)] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)]"
                )}
              >
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  {option.label}
                </div>
                <div className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                  {option.description}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-subtle)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-[rgb(var(--accent-primary))]" />
              <div>
                <div className="text-sm font-medium text-[var(--text-primary)]">
                  Fast Decision Model Gate
                </div>
                <div className="text-xs text-[var(--text-muted)]">
                  Routes quick judgments (actionable, needs vision, safety risk) to a calibrated
                  decision model before invoking the planner.
                </div>
              </div>
            </div>
            <Switch
              checked={draft.decisionEnabled}
              onChange={(decisionEnabled) => updateDraft({ decisionEnabled })}
            />
          </div>

          {draft.decisionEnabled && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Preset Decision Model
                </span>
                <Select
                  value={
                    data.decision_models.some((m) => m.id === draft.decisionModel)
                      ? draft.decisionModel
                      : ""
                  }
                  onChange={(value) => {
                    if (value) updateDraft({ decisionModel: value });
                  }}
                  aria-label="Overlay decision model preset"
                >
                  <option value="">Custom model ID</option>
                  {data.decision_models.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name} ({model.id})
                    </option>
                  ))}
                </Select>
              </label>

              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Model Reference (e.g. typesafe/kev-4b, typesafe/laya)
                </span>
                <div className="flex items-center gap-2">
                  <Input
                    value={draft.decisionModel}
                    onChange={(event) => updateDraft({ decisionModel: event.target.value })}
                    placeholder="typesafe/kev-4b"
                    aria-label="Overlay decision model reference"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={testingDecision}
                    onClick={() => void handleTestDecision()}
                  >
                    {testingDecision ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    Test
                  </Button>
                </div>
              </label>
            </div>
          )}

          {decisionProbe && (
            <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              {decisionProbe.used ? (
                <span>
                  Verified <strong>{decisionProbe.model}</strong> in{" "}
                  <strong>{decisionProbe.elapsedMs}ms</strong> — actionable:{" "}
                  {Math.round((decisionProbe.actionableProbability ?? 0) * 100)}%, risk:{" "}
                  {decisionProbe.riskLevel ?? "safe"}.
                </span>
              ) : (
                <span className="text-red-300">
                  Decision probe failed: {decisionProbe.error || "Provider unavailable"}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-subtle)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-sky-400" />
              <div>
                <div className="text-sm font-medium text-[var(--text-primary)]">
                  Planner VLM / LLM
                </div>
                <div className="text-xs text-[var(--text-muted)]">
                  Choose any configured Cybara provider + vision model (such as RAD) or an existing
                  Cybara agent.
                </div>
              </div>
            </div>
            <div className="flex items-center rounded-lg border border-[var(--surface-border)] bg-[var(--surface-backdrop)] p-0.5 text-xs">
              {(["provider", "agent"] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => updateDraft({ plannerSource: src })}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors",
                    draft.plannerSource === src
                      ? "bg-[rgba(var(--accent-primary),0.2)] text-[rgb(var(--accent-primary))]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  )}
                >
                  {src}
                </button>
              ))}
            </div>
          </div>

          {draft.plannerSource === "provider" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-[var(--text-secondary)]">Provider</span>
                <Select
                  value={draft.plannerProviderId}
                  onChange={(plannerProviderId) => updateDraft({ plannerProviderId })}
                  aria-label="Overlay planner provider"
                >
                  <option value="">Default Provider</option>
                  {data.providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name} ({provider.provider})
                    </option>
                  ))}
                </Select>
              </label>

              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  VLM / LLM Model ID
                </span>
                <Input
                  value={draft.plannerModel}
                  onChange={(event) => updateDraft({ plannerModel: event.target.value })}
                  placeholder="e.g. qwen4-35b-a3b-luce, deepseek-v4-flash-vision-exp"
                  aria-label="Overlay planner model"
                />
              </label>
            </div>
          ) : (
            <label className="grid gap-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">Cybara Agent</span>
              <Select
                value={draft.plannerAgentId}
                onChange={(plannerAgentId) => updateDraft({ plannerAgentId })}
                aria-label="Overlay planner agent"
              >
                <option value="">Primary Default Agent</option>
                {data.agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} — {agent.model}
                  </option>
                ))}
              </Select>
            </label>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
              <AudioLines className="h-3.5 w-3.5 text-emerald-400" />
              Hands-free continuous listening (auto-VAD)
            </span>
            <Switch
              checked={draft.handsFreeEnabled}
              onChange={(handsFreeEnabled) => updateDraft({ handsFreeEnabled })}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
              <PanelTopClose className="h-3.5 w-3.5 text-[rgb(var(--accent-primary))]" />
              Compact floating pill view by default
            </span>
            <Switch
              checked={draft.compactByDefault}
              onChange={(compactByDefault) => updateDraft({ compactByDefault })}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
              <Minimize2 className="h-3.5 w-3.5 text-sky-400" />
              Minimize Cybara when launching floating HUD
            </span>
            <Switch
              checked={draft.minimizeMainOnLaunch}
              onChange={(minimizeMainOnLaunch) => updateDraft({ minimizeMainOnLaunch })}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
              <Mic className="h-3.5 w-3.5 text-[rgb(var(--accent-primary))]" />
              Voice input (Push-to-Talk)
            </span>
            <Switch
              checked={draft.voiceInputEnabled}
              onChange={(voiceInputEnabled) => updateDraft({ voiceInputEnabled })}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
              <Volume2 className="h-3.5 w-3.5 text-[rgb(var(--accent-primary))]" />
              Speak replies aloud (TTS)
            </span>
            <Switch
              checked={draft.speakReplies}
              onChange={(speakReplies) => updateDraft({ speakReplies })}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Confirm risky actions (sends, deletes, payments)
            </span>
            <Switch
              checked={draft.confirmRiskyActions}
              onChange={(confirmRiskyActions) => updateDraft({ confirmRiskyActions })}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <span className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
              <MonitorPlay className="h-3.5 w-3.5 text-sky-400" />
              Capture screen frames for VLM
            </span>
            <Switch
              checked={draft.captureScreen}
              onChange={(captureScreen) => updateDraft({ captureScreen })}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button size="sm" onClick={() => void handleSave()} disabled={saving}>
            <Save className="h-4 w-4" />
            {saving ? "Saving..." : "Save Overlay Settings"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
