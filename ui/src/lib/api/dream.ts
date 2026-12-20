import { fetchApi } from "@/lib/api-client";

export type DreamScheduleMode = "quiet_hours" | "interval" | "manual";
export type DreamApplyMode = "auto_with_snapshot" | "review_only";

export interface DreamSettingsPayload {
  enabled: boolean;
  provider_id: string;
  model: string;
  schedule_mode: DreamScheduleMode;
  quiet_hours_start: string;
  quiet_hours_end: string;
  min_interval_hours: number;
  min_new_sessions: number;
  idle_minutes: number;
  max_sessions_per_dream: number;
  apply_mode: DreamApplyMode;
  extract_skill_drafts: boolean;
  max_memory_lines: number;
}

export interface DreamRunItem {
  id: string;
  started_at: string;
  completed_at: string;
  status: "applied" | "pending_review" | "reverted" | "skipped" | "failed";
  trigger: "scheduled" | "manual";
  apply_mode: DreamApplyMode;
  provider_id: string;
  provider_name: string;
  model: string;
  sessions_scanned: number;
  memories_added: number;
  memories_superseded: number;
  links_discovered: number;
  insights_created: number;
  skill_drafts_created: number;
  summary: string;
  error?: string;
  snapshot_available: boolean;
  reverted_at?: string;
  applied_at?: string;
}

export interface DreamSkillDraftItem {
  id: string;
  run_id: string;
  name: string;
  description: string;
  category: string;
  instructions: string;
  evidence_count: number;
  status: "proposed" | "dismissed";
  created_at: string;
}

export interface DreamStatusResponse {
  success: boolean;
  settings: DreamSettingsPayload;
  running: boolean;
  last_dream_at: string | null;
  schedule: {
    eligible: boolean;
    reason: string;
    next_eligible_at: string | null;
  };
  runs: DreamRunItem[];
  skill_drafts: DreamSkillDraftItem[];
  stats: {
    total_runs: number;
    applied_runs: number;
    pending_reviews: number;
    total_insights: number;
    total_links: number;
    proposed_drafts: number;
  };
}

export const dreamApi = {
  status: () => fetchApi<DreamStatusResponse>("/memory/dream/status"),
  updateSettings: (settings: Partial<DreamSettingsPayload>) =>
    fetchApi<{ success: boolean; settings: DreamSettingsPayload }>("/memory/dream/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),
  runNow: (options?: {
    apply_mode?: DreamApplyMode;
    provider_id?: string;
    model?: string;
    force?: boolean;
  }) =>
    fetchApi<{ success: boolean; run: DreamRunItem; error?: string }>("/memory/dream/run", {
      method: "POST",
      body: JSON.stringify(options ?? { force: true }),
    }),
  applyRun: (runId: string) =>
    fetchApi<{ success: boolean; run: DreamRunItem }>(
      `/memory/dream/runs/${encodeURIComponent(runId)}/apply`,
      { method: "POST" }
    ),
  revertRun: (runId: string) =>
    fetchApi<{ success: boolean; run: DreamRunItem }>(
      `/memory/dream/runs/${encodeURIComponent(runId)}/revert`,
      { method: "POST" }
    ),
  dismissDraft: (draftId: string) =>
    fetchApi<{ success: boolean }>(`/memory/dream/drafts/${encodeURIComponent(draftId)}`, {
      method: "DELETE",
    }),
};
