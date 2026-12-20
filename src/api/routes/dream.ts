import { config, type MemoryDreamApplyMode, type MemoryDreamSettings } from "../../core/config";
import {
  applyPendingDreamRun,
  dismissDreamSkillDraft,
  type DreamRunRecord,
  type DreamSkillDraft,
  getDreamStatus,
  revertDreamRun,
  runMemoryDream,
} from "../../core/memory";
import type { RouteHandler } from "./_shared";

interface DreamSettingsApi {
  enabled: boolean;
  provider_id: string;
  model: string;
  schedule_mode: MemoryDreamSettings["scheduleMode"];
  quiet_hours_start: string;
  quiet_hours_end: string;
  min_interval_hours: number;
  min_new_sessions: number;
  idle_minutes: number;
  max_sessions_per_dream: number;
  apply_mode: MemoryDreamApplyMode;
  extract_skill_drafts: boolean;
  max_memory_lines: number;
}

interface DreamRunApi {
  id: string;
  started_at: string;
  completed_at: string;
  status: DreamRunRecord["status"];
  trigger: DreamRunRecord["trigger"];
  apply_mode: DreamRunRecord["applyMode"];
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
  proposal?: {
    summary: string;
    entries_to_add: Array<{ category: string; content: string; source?: string }>;
    entries_to_supersede: Array<{ match: string; reason: string }>;
    insights: Array<{ title: string; summary: string; category: string }>;
    semantic_links: Array<{ source_id: string; target_id: string; reason: string; weight: number }>;
    skill_drafts: Array<{
      name: string;
      description: string;
      category: string;
      instructions: string;
      evidence_count: number;
    }>;
  };
}

interface DreamSkillDraftApi {
  id: string;
  run_id: string;
  name: string;
  description: string;
  category: string;
  instructions: string;
  evidence_count: number;
  status: DreamSkillDraft["status"];
  created_at: string;
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function serializeSettings(settings: MemoryDreamSettings): DreamSettingsApi {
  return {
    enabled: settings.enabled,
    provider_id: settings.providerId,
    model: settings.model,
    schedule_mode: settings.scheduleMode,
    quiet_hours_start: settings.quietHoursStart,
    quiet_hours_end: settings.quietHoursEnd,
    min_interval_hours: settings.minIntervalHours,
    min_new_sessions: settings.minNewSessions,
    idle_minutes: settings.idleMinutes,
    max_sessions_per_dream: settings.maxSessionsPerDream,
    apply_mode: settings.applyMode,
    extract_skill_drafts: settings.extractSkillDrafts,
    max_memory_lines: settings.maxMemoryLines,
  };
}

function serializeRun(run: DreamRunRecord): DreamRunApi {
  return {
    id: run.id,
    started_at: run.startedAt,
    completed_at: run.completedAt,
    status: run.status,
    trigger: run.trigger,
    apply_mode: run.applyMode,
    provider_id: run.providerId,
    provider_name: run.providerName,
    model: run.model,
    sessions_scanned: run.sessionsScanned,
    memories_added: run.memoriesAdded,
    memories_superseded: run.memoriesSuperseded,
    links_discovered: run.linksDiscovered,
    insights_created: run.insightsCreated,
    skill_drafts_created: run.skillDraftsCreated,
    summary: run.summary,
    ...(run.error ? { error: run.error } : {}),
    snapshot_available: run.snapshotAvailable,
    ...(run.revertedAt ? { reverted_at: run.revertedAt } : {}),
    ...(run.appliedAt ? { applied_at: run.appliedAt } : {}),
    ...(run.proposal
      ? {
          proposal: {
            summary: run.proposal.summary,
            entries_to_add: run.proposal.entriesToAdd,
            entries_to_supersede: run.proposal.entriesToSupersede,
            insights: run.proposal.insights,
            semantic_links: run.proposal.semanticLinks.map((link) => ({
              source_id: link.sourceId,
              target_id: link.targetId,
              reason: link.reason,
              weight: link.weight,
            })),
            skill_drafts: run.proposal.skillDrafts.map((draft) => ({
              name: draft.name,
              description: draft.description,
              category: draft.category,
              instructions: draft.instructions,
              evidence_count: draft.evidenceCount,
            })),
          },
        }
      : {}),
  };
}

function serializeDraft(draft: DreamSkillDraft): DreamSkillDraftApi {
  return {
    id: draft.id,
    run_id: draft.runId,
    name: draft.name,
    description: draft.description,
    category: draft.category,
    instructions: draft.instructions,
    evidence_count: draft.evidenceCount,
    status: draft.status,
    created_at: draft.createdAt,
  };
}

function parseSettingsInput(body: unknown): Record<string, unknown> {
  const input = asObject(body) ?? {};
  const mapped: Record<string, unknown> = {};
  const pairs: Array<[string, string]> = [
    ["enabled", "enabled"],
    ["provider_id", "providerId"],
    ["providerId", "providerId"],
    ["model", "model"],
    ["schedule_mode", "scheduleMode"],
    ["scheduleMode", "scheduleMode"],
    ["quiet_hours_start", "quietHoursStart"],
    ["quietHoursStart", "quietHoursStart"],
    ["quiet_hours_end", "quietHoursEnd"],
    ["quietHoursEnd", "quietHoursEnd"],
    ["min_interval_hours", "minIntervalHours"],
    ["minIntervalHours", "minIntervalHours"],
    ["min_new_sessions", "minNewSessions"],
    ["minNewSessions", "minNewSessions"],
    ["idle_minutes", "idleMinutes"],
    ["idleMinutes", "idleMinutes"],
    ["max_sessions_per_dream", "maxSessionsPerDream"],
    ["maxSessionsPerDream", "maxSessionsPerDream"],
    ["apply_mode", "applyMode"],
    ["applyMode", "applyMode"],
    ["extract_skill_drafts", "extractSkillDrafts"],
    ["extractSkillDrafts", "extractSkillDrafts"],
    ["max_memory_lines", "maxMemoryLines"],
    ["maxMemoryLines", "maxMemoryLines"],
  ];
  for (const [sourceKey, targetKey] of pairs) {
    if (input[sourceKey] !== undefined) {
      mapped[targetKey] = input[sourceKey];
    }
  }
  return mapped;
}

export const dreamRoutes: Record<string, RouteHandler> = {
  "GET /api/memory/dream/status": () => {
    const status = getDreamStatus();
    return {
      success: true,
      settings: serializeSettings(status.settings),
      running: status.running,
      last_dream_at: status.lastDreamAt,
      schedule: {
        eligible: status.schedule.eligible,
        reason: status.schedule.reason,
        next_eligible_at: status.schedule.nextEligibleAt,
      },
      runs: status.runs.map(serializeRun),
      skill_drafts: status.skillDrafts.map(serializeDraft),
      stats: {
        total_runs: status.stats.totalRuns,
        applied_runs: status.stats.appliedRuns,
        pending_reviews: status.stats.pendingReviews,
        total_insights: status.stats.totalInsights,
        total_links: status.stats.totalLinks,
        proposed_drafts: status.stats.proposedDrafts,
      },
    };
  },

  "PUT /api/memory/dream/settings": (body) => {
    const updated = config.setMemoryDreamSettings(parseSettingsInput(body));
    return {
      success: true,
      settings: serializeSettings(updated),
    };
  },

  "POST /api/memory/dream/run": async (body) => {
    const input = asObject(body) ?? {};
    const rawApply = input.apply_mode ?? input.applyMode;
    const applyMode: MemoryDreamApplyMode | undefined =
      rawApply === "auto_with_snapshot" || rawApply === "review_only" ? rawApply : undefined;
    const providerId =
      typeof input.provider_id === "string"
        ? input.provider_id.trim()
        : typeof input.providerId === "string"
          ? input.providerId.trim()
          : undefined;
    const model = typeof input.model === "string" ? input.model.trim() : undefined;
    const force = input.force === true;

    const run = await runMemoryDream({
      trigger: "manual",
      applyMode,
      providerId,
      model,
      force,
    });
    return {
      success: run.status !== "failed",
      run: serializeRun(run),
      ...(run.error ? { error: run.error } : {}),
    };
  },

  "POST /api/memory/dream/runs/:id/apply": async (_body, params) => {
    const id = params?.id?.trim() ?? "";
    if (!id) throw new Error("Dream run id is required");
    const run = await applyPendingDreamRun(id);
    return { success: true, run: serializeRun(run) };
  },

  "POST /api/memory/dream/runs/:id/revert": async (_body, params) => {
    const id = params?.id?.trim() ?? "";
    if (!id) throw new Error("Dream run id is required");
    const run = await revertDreamRun(id);
    return { success: true, run: serializeRun(run) };
  },

  "DELETE /api/memory/dream/drafts/:id": (_body, params) => {
    const id = params?.id?.trim() ?? "";
    if (!id) throw new Error("Skill draft id is required");
    const dismissed = dismissDreamSkillDraft(id);
    if (!dismissed) throw new Error("Skill draft not found");
    return { success: true };
  },
};
