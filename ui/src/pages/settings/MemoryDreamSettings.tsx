import { Check, Moon, Play, RefreshCw, RotateCcw, Save, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import { providersApi } from "@/lib/api";
import {
  dreamApi,
  type DreamApplyMode,
  type DreamRunItem,
  type DreamScheduleMode,
  type DreamSettingsPayload,
  type DreamSkillDraftItem,
  type DreamStatusResponse,
} from "@/lib/api/dream";
import { useUIStore } from "@/stores/uiStore";
import type { Provider } from "@/types";
import { readIntegerSetting } from "./settingsValueReaders";

const DEFAULT_DREAM_SETTINGS: DreamSettingsPayload = {
  enabled: false,
  provider_id: "",
  model: "",
  schedule_mode: "quiet_hours",
  quiet_hours_start: "02:00",
  quiet_hours_end: "05:00",
  min_interval_hours: 24,
  min_new_sessions: 3,
  idle_minutes: 15,
  max_sessions_per_dream: 12,
  apply_mode: "auto_with_snapshot",
  extract_skill_drafts: true,
  max_memory_lines: 240,
};

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function statusPillClass(status: DreamRunItem["status"]): string {
  if (status === "applied") return "bg-emerald-500/15 text-emerald-300";
  if (status === "pending_review") return "bg-amber-500/15 text-amber-300";
  if (status === "reverted") return "bg-slate-500/20 text-slate-300";
  if (status === "failed") return "bg-red-500/15 text-red-300";
  return "bg-white/10 text-gray-300";
}

function DreamRunsList({
  runs,
  busyRunId,
  onApply,
  onRevert,
}: {
  runs: DreamRunItem[];
  busyRunId: string | null;
  onApply: (runId: string) => void;
  onRevert: (runId: string) => void;
}) {
  if (runs.length === 0) return null;
  return (
    <div className="space-y-2 border-t border-white/10 pt-4">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
          Recent Dream Cycles
        </h4>
        <span className="text-[11px] text-gray-500">{runs.length} recorded</span>
      </div>
      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {runs.slice(0, 8).map((run) => (
          <div
            key={run.id}
            className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${statusPillClass(run.status)}`}
                >
                  {run.status.replace("_", " ")}
                </span>
                <span className="text-gray-300">
                  {run.provider_name || "Default"}
                  {run.model ? ` · ${run.model}` : ""}
                </span>
                <span className="text-gray-500">{formatShortTime(run.completed_at)}</span>
              </div>
              <div className="flex items-center gap-1.5">
                {run.status === "pending_review" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    isLoading={busyRunId === run.id}
                    onClick={() => onApply(run.id)}
                  >
                    <Check className="h-3 w-3" />
                    Apply
                  </Button>
                ) : null}
                {run.status === "applied" && run.snapshot_available ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    isLoading={busyRunId === run.id}
                    onClick={() => onRevert(run.id)}
                  >
                    <RotateCcw className="h-3 w-3" />
                    Revert
                  </Button>
                ) : null}
              </div>
            </div>
            <p className="mt-1.5 text-gray-300">{run.error ? run.error : run.summary}</p>
            <p className="mt-1 text-[11px] text-gray-500">
              {run.sessions_scanned} sessions · +{run.memories_added} added ·{" "}
              {run.memories_superseded} archived · {run.links_discovered} links ·{" "}
              {run.insights_created} insights
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

function DreamSkillDraftsList({
  drafts,
  onDismiss,
}: {
  drafts: DreamSkillDraftItem[];
  onDismiss: (draftId: string) => void;
}) {
  if (drafts.length === 0) return null;
  return (
    <div className="space-y-2 border-t border-white/10 pt-4">
      <div className="flex items-center gap-2">
        <Sparkles className="h-3.5 w-3.5 text-violet-300" />
        <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
          Proposed Skill Drafts ({drafts.length})
        </h4>
      </div>
      <div className="space-y-2">
        {drafts.slice(0, 5).map((draft) => (
          <div
            key={draft.id}
            className="flex items-start justify-between gap-3 rounded-xl border border-violet-400/20 bg-violet-500/5 p-3 text-xs"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-violet-200">{draft.name}</span>
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-gray-300">
                  {draft.category}
                </span>
                <span className="text-[11px] text-gray-500">seen {draft.evidence_count}x</span>
              </div>
              <p className="text-gray-300">{draft.description}</p>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(draft.id)}
              aria-label={`Dismiss skill draft ${draft.name}`}
              className="rounded-lg p-1 text-gray-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MemoryDreamSettings() {
  const { addToast } = useUIStore();
  const [status, setStatus] = useState<DreamStatusResponse | null>(null);
  const [settings, setSettings] = useState<DreamSettingsPayload>(DEFAULT_DREAM_SETTINGS);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [busyRunId, setBusyRunId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [dreamRes, providersRes] = await Promise.all([dreamApi.status(), providersApi.list()]);
      if (dreamRes.success && dreamRes.data?.success) {
        setStatus(dreamRes.data);
        setSettings(dreamRes.data.settings);
      }
      if (providersRes.success && Array.isArray(providersRes.data)) {
        setProviders(providersRes.data);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateSettings = (patch: Partial<DreamSettingsPayload>) => {
    setSettings((current) => ({ ...current, ...patch }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await dreamApi.updateSettings(settings);
      if (!res.success || !res.data?.success) {
        throw new Error(res.error || "Failed to save dreaming settings");
      }
      setSettings(res.data.settings);
      addToast("success", "Memory dreaming settings saved");
      await loadAll();
    } catch (error) {
      addToast(
        "error",
        error instanceof Error ? error.message : "Failed to save dreaming settings"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRunNow = async () => {
    setRunning(true);
    try {
      const res = await dreamApi.runNow({
        apply_mode: settings.apply_mode,
        provider_id: settings.provider_id,
        model: settings.model,
        force: true,
      });
      if (!res.success || !res.data?.run) {
        throw new Error(res.error || res.data?.error || "Dream cycle failed");
      }
      const run = res.data.run;
      if (run.status === "failed") {
        throw new Error(run.error || "Dream cycle failed");
      }
      addToast(
        "success",
        run.status === "pending_review"
          ? `Dream proposal ready: +${run.memories_added} memories, ${run.links_discovered} links`
          : `Dream applied: +${run.memories_added} memories, ${run.links_discovered} links, ${run.insights_created} insights`
      );
      await loadAll();
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to run dream cycle");
    } finally {
      setRunning(false);
    }
  };

  const handleApplyRun = async (runId: string) => {
    setBusyRunId(runId);
    try {
      const res = await dreamApi.applyRun(runId);
      if (!res.success || !res.data?.success) {
        throw new Error(res.error || "Failed to apply dream run");
      }
      addToast("success", "Dream proposal applied with rollback snapshot");
      await loadAll();
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to apply dream run");
    } finally {
      setBusyRunId(null);
    }
  };

  const handleRevertRun = async (runId: string) => {
    setBusyRunId(runId);
    try {
      const res = await dreamApi.revertRun(runId);
      if (!res.success || !res.data?.success) {
        throw new Error(res.error || "Failed to revert dream run");
      }
      addToast("success", "Dream cycle reverted from snapshot");
      await loadAll();
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to revert dream run");
    } finally {
      setBusyRunId(null);
    }
  };

  const handleDismissDraft = async (draftId: string) => {
    try {
      await dreamApi.dismissDraft(draftId);
      await loadAll();
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to dismiss draft");
    }
  };

  const providerOptions = [
    { value: "", label: "Default active provider" },
    ...providers.map((provider) => ({
      value: provider.id,
      label: `${provider.name} (${provider.provider})`,
    })),
  ];

  return (
    <Card variant="liquid">
      <CardHeader>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Moon className="h-5 w-5 text-violet-300" />
              Memory Dreaming (Offline Consolidation)
            </CardTitle>
            <CardDescription>
              Optionally consolidate recent chats and daily notes during quiet hours on a dedicated
              provider/model — deduplicating MEMORY.md, archiving superseded facts, and enriching
              Journey with conceptual links and insights.
            </CardDescription>
          </div>
          {status ? (
            <div className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-gray-300">
              {status.schedule.reason}
            </div>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
          <div>
            <p className="text-sm font-medium text-white">Enable Scheduled Dreaming</p>
            <p className="text-xs text-gray-400">
              Off by default so background consolidation only runs when you opt in.
            </p>
          </div>
          <Switch
            checked={settings.enabled}
            disabled={loading || saving}
            onChange={(checked) => updateSettings({ enabled: checked })}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Select
            label="Dreaming Provider"
            value={settings.provider_id}
            disabled={loading || saving}
            options={providerOptions}
            onChange={(value) => updateSettings({ provider_id: value })}
          />
          <Input
            label="Dreaming Model (optional)"
            placeholder="e.g., deepseek-v4.1-flash, claude-haiku, qwen4-35b-a3b"
            value={settings.model}
            disabled={loading || saving}
            onChange={(event) => updateSettings({ model: event.target.value })}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Select
            label="Schedule Mode"
            value={settings.schedule_mode}
            disabled={loading || saving}
            options={[
              { value: "quiet_hours", label: "Quiet hours window (recommended)" },
              { value: "interval", label: "Any time after interval + idle" },
              { value: "manual", label: "Manual only (Dream Now button)" },
            ]}
            onChange={(value) => updateSettings({ schedule_mode: value as DreamScheduleMode })}
          />
          <Select
            label="Apply Behavior"
            value={settings.apply_mode}
            disabled={loading || saving}
            options={[
              { value: "auto_with_snapshot", label: "Auto-apply with 1-click revert snapshot" },
              { value: "review_only", label: "Review proposals before touching MEMORY.md" },
            ]}
            onChange={(value) => updateSettings({ apply_mode: value as DreamApplyMode })}
          />
        </div>

        {settings.schedule_mode === "quiet_hours" ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Quiet Hours Start (local 24h)"
              type="time"
              value={settings.quiet_hours_start}
              disabled={loading || saving}
              onChange={(event) => updateSettings({ quiet_hours_start: event.target.value })}
            />
            <Input
              label="Quiet Hours End (local 24h)"
              type="time"
              value={settings.quiet_hours_end}
              disabled={loading || saving}
              onChange={(event) => updateSettings({ quiet_hours_end: event.target.value })}
            />
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Input
            label="Min Interval (hrs)"
            type="number"
            min={1}
            max={168}
            value={settings.min_interval_hours}
            disabled={loading || saving}
            onChange={(event) =>
              updateSettings({
                min_interval_hours: readIntegerSetting(event.target.value, 24, 1, 168),
              })
            }
          />
          <Input
            label="Min New Sessions"
            type="number"
            min={1}
            max={100}
            value={settings.min_new_sessions}
            disabled={loading || saving}
            onChange={(event) =>
              updateSettings({
                min_new_sessions: readIntegerSetting(event.target.value, 3, 1, 100),
              })
            }
          />
          <Input
            label="Idle Wait (min)"
            type="number"
            min={1}
            max={240}
            value={settings.idle_minutes}
            disabled={loading || saving}
            onChange={(event) =>
              updateSettings({
                idle_minutes: readIntegerSetting(event.target.value, 15, 1, 240),
              })
            }
          />
          <Input
            label="Max Sessions / Run"
            type="number"
            min={1}
            max={50}
            value={settings.max_sessions_per_dream}
            disabled={loading || saving}
            onChange={(event) =>
              updateSettings({
                max_sessions_per_dream: readIntegerSetting(event.target.value, 12, 1, 50),
              })
            }
          />
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-white">Suggest Reusable Skill Drafts</p>
            <p className="text-xs text-gray-400">
              Propose workflow skill drafts when similar multi-step patterns repeat across sessions.
            </p>
          </div>
          <Switch
            checked={settings.extract_skill_drafts}
            disabled={loading || saving}
            onChange={(checked) => updateSettings({ extract_skill_drafts: checked })}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-gray-500">
            Last dream: {formatShortTime(status?.last_dream_at)}
            {status?.stats
              ? ` · ${status.stats.total_insights} insights · ${status.stats.total_links} semantic links`
              : ""}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              leftIcon={
                running ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )
              }
              onClick={() => void handleRunNow()}
              disabled={loading || running}
            >
              Dream Now
            </Button>
            <Button
              leftIcon={
                saving ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )
              }
              onClick={() => void handleSave()}
              disabled={loading || saving}
            >
              Save Dream Settings
            </Button>
          </div>
        </div>

        <DreamSkillDraftsList
          drafts={status?.skill_drafts ?? []}
          onDismiss={(id) => void handleDismissDraft(id)}
        />

        <DreamRunsList
          runs={status?.runs ?? []}
          busyRunId={busyRunId}
          onApply={(id) => void handleApplyRun(id)}
          onRevert={(id) => void handleRevertRun(id)}
        />
      </CardContent>
    </Card>
  );
}
