import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import { chatApi } from "@/lib/api";
import {
  liveOverlayApi,
  type LiveOverlaySettingsData,
  type LiveOverlaySettingsResponse,
  type OverlayDecisionTelemetry,
} from "@/lib/api/live-overlay";
import { closeLiveOverlayWindow, ensureLiveOverlayWindow } from "@/lib/tauriLiveOverlay";
import { isTauriRuntime } from "@/lib/tauriPet";
import { cn } from "@/lib/utils";
import { useUIStore } from "@/stores/uiStore";
import {
  AlertCircle,
  Brain,
  ExternalLink,
  Loader2,
  MonitorPlay,
  Play,
  RotateCw,
  Save,
  Sparkles,
  Zap,
} from "lucide-react";
import { LiveOverlayToggles } from "./LiveOverlayToggles";
import { type ReactElement, useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";

export function LiveOverlaySettings(): ReactElement {
  const navigate = useNavigate();
  const { addToast } = useUIStore();
  const [data, setData] = useState<LiveOverlaySettingsResponse | null>(null);
  const [draft, setDraft] = useState<LiveOverlaySettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingDecision, setTestingDecision] = useState(false);
  const [decisionProbe, setDecisionProbe] = useState<OverlayDecisionTelemetry | null>(null);
  const [realtimeInfo, setRealtimeInfo] = useState<{
    provider: string;
    model: string;
    ready: boolean;
  } | null>(null);
  const isDesktop = isTauriRuntime();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, speechRes] = await Promise.all([
        liveOverlayApi.getSettings(),
        chatApi.getSpeechStatus().catch(() => null),
      ]);
      if (speechRes?.success && speechRes.data?.realtime) {
        setRealtimeInfo({
          provider: speechRes.data.realtime.provider,
          model: speechRes.data.realtime.model,
          ready: speechRes.data.realtime.ready,
        });
      }
      if (res.success && res.data) {
        setData(res.data);
        setDraft(res.data.settings);
      } else {
        const message = res.error || "Failed to load Live Overlay configuration";
        setLoadError(message);
        addToast("error", message);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load Live Overlay configuration";
      setLoadError(message);
      addToast("error", message);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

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
      const res = await liveOverlayApi.updateSettings({
        ...draft,
        mode: draft.mode === "guide" ? "guide" : "drive",
      });
      if (!res.success || !res.data) {
        throw new Error(res.error || "Failed to save Live Overlay settings");
      }
      setData(res.data);
      setDraft(res.data.settings);
      if (isDesktop) {
        if (res.data.settings.enabled) {
          await ensureLiveOverlayWindow({
            compact: res.data.settings.compactByDefault,
            minimizeMain: res.data.settings.minimizeMainOnLaunch,
            withCanvas: res.data.settings.desktopCanvasEnabled,
          });
        } else {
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
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Decision model test failed");
    } finally {
      setTestingDecision(false);
    }
  }, [addToast, draft?.decisionModel]);

  const handleLaunchOverlay = useCallback(async () => {
    if (isDesktop) {
      await ensureLiveOverlayWindow({
        compact: draft?.compactByDefault ?? true,
        minimizeMain: draft?.minimizeMainOnLaunch ?? false,
        withCanvas: draft?.desktopCanvasEnabled ?? true,
      });
      return;
    }
    navigate("/live-overlay");
  }, [
    draft?.compactByDefault,
    draft?.desktopCanvasEnabled,
    draft?.minimizeMainOnLaunch,
    isDesktop,
    navigate,
  ]);

  if (loading) {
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

  if (loadError || !draft || !data) {
    return (
      <Card variant="liquid">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MonitorPlay className="h-5 w-5" /> Live Desktop Overlay
          </CardTitle>
          <CardDescription>Unable to load Live Overlay configuration.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2.5">
            <span className="flex items-center gap-2 text-sm text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {loadError || "Live Overlay settings are unavailable."}
            </span>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RotateCw className="h-4 w-4" />
              Retry
            </Button>
          </div>
        </CardContent>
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
              Always-on-top floating HUD with hands-free voice, live video stream, and full desktop
              control.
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3 py-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-muted)]">Realtime Voice</span>
              <Badge variant={realtimeInfo?.ready ? "success" : "default"}>
                {realtimeInfo?.provider === "openai"
                  ? "OpenAI RT"
                  : realtimeInfo?.provider === "local"
                    ? "Local RT"
                    : realtimeInfo?.provider === "gemini"
                      ? "Gemini Live"
                      : "Managed"}
              </Badge>
            </div>
            <button
              type="button"
              onClick={() => navigate("/settings?section=voice")}
              className="mt-1 block w-full truncate text-left text-xs font-medium text-[var(--text-primary)] hover:text-[rgb(var(--accent-primary))]"
            >
              {realtimeInfo?.model || "Configure in Voice settings →"}
            </button>
          </div>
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

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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

          <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-subtle)] px-3.5 py-3">
            <div>
              <div className="text-sm font-medium text-[var(--text-primary)]">Control Mode</div>
              <div className="text-xs text-[var(--text-muted)]">
                Drive executes desktop actions; Guide highlights targets only.
              </div>
            </div>
            <div className="flex shrink-0 items-center rounded-lg border border-[var(--surface-border)] bg-[var(--surface-backdrop)] p-0.5 text-xs">
              {(["drive", "guide"] as const).map((modeOption) => (
                <button
                  key={modeOption}
                  type="button"
                  onClick={() => updateDraft({ mode: modeOption })}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors",
                    draft.mode === modeOption
                      ? "bg-[rgba(var(--accent-primary),0.2)] text-[rgb(var(--accent-primary))]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  )}
                >
                  {modeOption}
                </button>
              ))}
            </div>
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
                  placeholder="e.g. qwen4-35b-a3b, gpt-5.4"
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

        <div className="space-y-3 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-subtle)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-amber-400" />
              <div>
                <div className="text-sm font-medium text-[var(--text-primary)]">
                  Dual-Speed Fast / Slow Collaboration
                </div>
                <div className="text-xs text-[var(--text-muted)]">
                  Executes direct UI actions on a single-pass fast policy without reasoning overhead
                  and escalates complex or stalled steps to the slow planner with plan handover.
                </div>
              </div>
            </div>
            <Switch
              checked={draft.fastSlowRoutingEnabled}
              onChange={(fastSlowRoutingEnabled) => updateDraft({ fastSlowRoutingEnabled })}
            />
          </div>

          {draft.fastSlowRoutingEnabled && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Dedicated Fast Policy Provider (Optional)
                </span>
                <Select
                  value={draft.fastPolicyProviderId}
                  onChange={(fastPolicyProviderId) => updateDraft({ fastPolicyProviderId })}
                  aria-label="Overlay fast policy provider"
                >
                  <option value="">Reuse Primary Planner Provider (Zero-Thinking Mode)</option>
                  {data.providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name} ({provider.provider})
                    </option>
                  ))}
                </Select>
              </label>

              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Fast Action Model ID (Optional)
                </span>
                <Input
                  value={draft.fastPolicyModel}
                  onChange={(event) => updateDraft({ fastPolicyModel: event.target.value })}
                  placeholder="Leave blank to reuse planner model with fast mode"
                  aria-label="Overlay fast policy model"
                />
              </label>
            </div>
          )}
        </div>

        <LiveOverlayToggles draft={draft} onUpdate={updateDraft} />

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
