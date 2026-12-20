import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import type { MemoryDreamApplyMode, MemoryDreamSettings } from "../config";
import { memoryDir } from "../paths";
import type { DurableMemoryEntry } from "./durable";
import { sanitizeMemoryContent } from "./sanitize";

export type DreamEntryCategory = DurableMemoryEntry["category"];
export type DreamRunStatus = "applied" | "pending_review" | "reverted" | "skipped" | "failed";
export type DreamTriggerKind = "scheduled" | "manual";

export interface DreamProposedEntry {
  category: DreamEntryCategory;
  content: string;
  source?: string;
}

export interface DreamSupersededEntry {
  match: string;
  reason: string;
}

export interface DreamInsight {
  id: string;
  runId: string;
  title: string;
  summary: string;
  category: string;
  sourceSessionIds: string[];
  createdAt: string;
}

export interface DreamSemanticLink {
  id: string;
  runId: string;
  sourceId: string;
  targetId: string;
  reason: string;
  weight: number;
  createdAt: string;
}

export interface DreamSkillDraft {
  id: string;
  runId: string;
  name: string;
  description: string;
  category: string;
  instructions: string;
  evidenceCount: number;
  status: "proposed" | "dismissed";
  createdAt: string;
}

export interface DreamProposal {
  summary: string;
  entriesToAdd: DreamProposedEntry[];
  entriesToSupersede: DreamSupersededEntry[];
  insights: Array<{
    title: string;
    summary: string;
    category: string;
  }>;
  semanticLinks: Array<{
    sourceId: string;
    targetId: string;
    reason: string;
    weight: number;
  }>;
  skillDrafts: Array<{
    name: string;
    description: string;
    category: string;
    instructions: string;
    evidenceCount: number;
  }>;
}

export interface DreamRunRecord {
  id: string;
  startedAt: string;
  completedAt: string;
  status: DreamRunStatus;
  trigger: DreamTriggerKind;
  applyMode: MemoryDreamApplyMode;
  providerId: string;
  providerName: string;
  model: string;
  sessionsScanned: number;
  memoriesAdded: number;
  memoriesSuperseded: number;
  linksDiscovered: number;
  insightsCreated: number;
  skillDraftsCreated: number;
  summary: string;
  error?: string;
  proposal?: DreamProposal;
  snapshotAvailable: boolean;
  revertedAt?: string;
  appliedAt?: string;
}

export interface DreamSnapshot {
  runId: string;
  createdAt: string;
  durableMemoryContent: string;
  durableMemoryExisted: boolean;
  archiveMemoryContent: string;
  archiveMemoryExisted: boolean;
}

export interface DreamStoreState {
  lastDreamAt: string | null;
  lastSessionCursorAt: string | null;
  runs: DreamRunRecord[];
  insights: DreamInsight[];
  links: DreamSemanticLink[];
  skillDrafts: DreamSkillDraft[];
}

export interface DreamScheduleEvaluation {
  eligible: boolean;
  reason: string;
  nextEligibleAt: string | null;
}

const MAX_RUNS = 40;
const MAX_INSIGHTS = 60;
const MAX_LINKS = 200;
const MAX_SKILL_DRAFTS = 30;
const MAX_PROPOSED_ENTRIES = 12;
const MAX_SUPERSEDED_ENTRIES = 10;
const MAX_RUN_INSIGHTS = 5;
const MAX_RUN_LINKS = 16;
const MAX_RUN_DRAFTS = 3;

const VALID_CATEGORIES = new Set<DreamEntryCategory>([
  "preference",
  "decision",
  "convention",
  "goal",
  "fact",
]);

function dreamStateDir(baseDir = memoryDir): string {
  return join(baseDir, ".dream");
}

function dreamStatePath(baseDir = memoryDir): string {
  return join(dreamStateDir(baseDir), "state.json");
}

function dreamSnapshotsDir(baseDir = memoryDir): string {
  return join(dreamStateDir(baseDir), "snapshots");
}

function dreamSnapshotPath(runId: string, baseDir = memoryDir): string {
  const safeId = runId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeId) throw new Error("Invalid dream run id");
  return join(dreamSnapshotsDir(baseDir), `${safeId}.json`);
}

function ensureDreamDirs(baseDir = memoryDir): void {
  mkdirSync(dreamSnapshotsDir(baseDir), { recursive: true });
}

function emptyDreamState(): DreamStoreState {
  return {
    lastDreamAt: null,
    lastSessionCursorAt: null,
    runs: [],
    insights: [],
    links: [],
    skillDrafts: [],
  };
}

export function loadDreamState(baseDir = memoryDir): DreamStoreState {
  const path = dreamStatePath(baseDir);
  if (!existsSync(path)) return emptyDreamState();
  try {
    const raw = JSON.parse(readFileSync(path, "utf-8")) as Partial<DreamStoreState>;
    return {
      lastDreamAt: typeof raw.lastDreamAt === "string" ? raw.lastDreamAt : null,
      lastSessionCursorAt:
        typeof raw.lastSessionCursorAt === "string" ? raw.lastSessionCursorAt : null,
      runs: Array.isArray(raw.runs) ? raw.runs.slice(0, MAX_RUNS) : [],
      insights: Array.isArray(raw.insights) ? raw.insights.slice(0, MAX_INSIGHTS) : [],
      links: Array.isArray(raw.links) ? raw.links.slice(0, MAX_LINKS) : [],
      skillDrafts: Array.isArray(raw.skillDrafts) ? raw.skillDrafts.slice(0, MAX_SKILL_DRAFTS) : [],
    };
  } catch {
    return emptyDreamState();
  }
}

export function saveDreamState(state: DreamStoreState, baseDir = memoryDir): void {
  ensureDreamDirs(baseDir);
  const bounded: DreamStoreState = {
    lastDreamAt: state.lastDreamAt,
    lastSessionCursorAt: state.lastSessionCursorAt,
    runs: state.runs.slice(0, MAX_RUNS),
    insights: state.insights.slice(0, MAX_INSIGHTS),
    links: state.links.slice(0, MAX_LINKS),
    skillDrafts: state.skillDrafts.slice(0, MAX_SKILL_DRAFTS),
  };
  writeFileSync(dreamStatePath(baseDir), JSON.stringify(bounded, null, 2), "utf-8");
}

export function saveDreamSnapshot(snapshot: DreamSnapshot, baseDir = memoryDir): void {
  ensureDreamDirs(baseDir);
  writeFileSync(
    dreamSnapshotPath(snapshot.runId, baseDir),
    JSON.stringify(snapshot, null, 2),
    "utf-8"
  );
}

export function loadDreamSnapshot(runId: string, baseDir = memoryDir): DreamSnapshot | null {
  try {
    const path = dreamSnapshotPath(runId, baseDir);
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, "utf-8")) as DreamSnapshot;
  } catch {
    return null;
  }
}

export function deleteDreamSnapshot(runId: string, baseDir = memoryDir): void {
  try {
    const path = dreamSnapshotPath(runId, baseDir);
    if (existsSync(path)) rmSync(path, { force: true });
  } catch {}
}

function parseClockMinutes(clock: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isWithinQuietWindow(now: Date, startClock: string, endClock: string): boolean {
  const current = now.getHours() * 60 + now.getMinutes();
  const start = parseClockMinutes(startClock);
  const end = parseClockMinutes(endClock);
  if (start === end) return true;
  if (start < end) {
    return current >= start && current < end;
  }
  return current >= start || current < end;
}

export function evaluateDreamScheduleGate(input: {
  settings: MemoryDreamSettings;
  lastDreamAt: string | null;
  newSessionCount: number;
  activeSessionCount: number;
  lastActivityAtMs: number;
  now?: Date;
}): DreamScheduleEvaluation {
  const now = input.now ?? new Date();
  const { settings } = input;
  if (!settings.enabled) {
    return { eligible: false, reason: "Dreaming is disabled", nextEligibleAt: null };
  }
  if (settings.scheduleMode === "manual") {
    return { eligible: false, reason: "Manual trigger only", nextEligibleAt: null };
  }
  if (input.activeSessionCount > 0) {
    return {
      eligible: false,
      reason: "Waiting for active chats to finish",
      nextEligibleAt: null,
    };
  }
  const idleMs = settings.idleMinutes * 60_000;
  if (input.lastActivityAtMs > 0 && now.getTime() - input.lastActivityAtMs < idleMs) {
    const nextAt = new Date(input.lastActivityAtMs + idleMs).toISOString();
    return {
      eligible: false,
      reason: `Waiting for ${settings.idleMinutes}m idle window`,
      nextEligibleAt: nextAt,
    };
  }
  if (input.lastDreamAt) {
    const lastMs = Date.parse(input.lastDreamAt);
    const intervalMs = settings.minIntervalHours * 3_600_000;
    if (Number.isFinite(lastMs) && now.getTime() - lastMs < intervalMs) {
      return {
        eligible: false,
        reason: `Next cycle after ${settings.minIntervalHours}h cooldown`,
        nextEligibleAt: new Date(lastMs + intervalMs).toISOString(),
      };
    }
  }
  if (input.newSessionCount < settings.minNewSessions) {
    return {
      eligible: false,
      reason: `Needs ${settings.minNewSessions - input.newSessionCount} more completed session(s)`,
      nextEligibleAt: null,
    };
  }
  if (
    settings.scheduleMode === "quiet_hours" &&
    !isWithinQuietWindow(now, settings.quietHoursStart, settings.quietHoursEnd)
  ) {
    return {
      eligible: false,
      reason: `Outside quiet hours (${settings.quietHoursStart}–${settings.quietHoursEnd})`,
      nextEligibleAt: null,
    };
  }
  return { eligible: true, reason: "Ready to dream", nextEligibleAt: now.toISOString() };
}

function extractJsonObject(raw: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    throw new Error("Dream model output did not contain a valid JSON object");
  }
  return candidate.slice(firstBrace, lastBrace + 1);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return sanitizeMemoryContent(value).trim().slice(0, maxLen);
}

export function parseDreamModelOutput(
  rawText: string,
  validNodeIds: ReadonlySet<string>,
  allowSkillDrafts: boolean
): DreamProposal {
  const jsonText = extractJsonObject(rawText);
  const parsed = asRecord(JSON.parse(jsonText) as unknown);
  if (!parsed) throw new Error("Dream model output must be a JSON object");

  const summary =
    cleanText(parsed.summary, 600) || "Consolidated recent sessions and memory notes.";

  const rawAdds = Array.isArray(parsed.entries_to_add)
    ? parsed.entries_to_add
    : Array.isArray(parsed.entriesToAdd)
      ? parsed.entriesToAdd
      : [];
  const entriesToAdd: DreamProposedEntry[] = [];
  const seenContent = new Set<string>();
  for (const item of rawAdds) {
    if (entriesToAdd.length >= MAX_PROPOSED_ENTRIES) break;
    const rec = asRecord(item);
    if (!rec) continue;
    const rawCat = typeof rec.category === "string" ? rec.category.trim().toLowerCase() : "fact";
    const category: DreamEntryCategory = VALID_CATEGORIES.has(rawCat as DreamEntryCategory)
      ? (rawCat as DreamEntryCategory)
      : "fact";
    const content = cleanText(rec.content, 1000);
    if (content.length < 8) continue;
    const dedupeKey = content.toLowerCase();
    if (seenContent.has(dedupeKey)) continue;
    seenContent.add(dedupeKey);
    const source = cleanText(rec.source, 120) || "dream";
    entriesToAdd.push({ category, content, source });
  }

  const rawSupersede = Array.isArray(parsed.entries_to_supersede)
    ? parsed.entries_to_supersede
    : Array.isArray(parsed.entriesToSupersede)
      ? parsed.entriesToSupersede
      : [];
  const entriesToSupersede: DreamSupersededEntry[] = [];
  for (const item of rawSupersede) {
    if (entriesToSupersede.length >= MAX_SUPERSEDED_ENTRIES) break;
    const rec = asRecord(item);
    if (!rec) continue;
    const match = cleanText(rec.match, 300);
    const reason = cleanText(rec.reason, 240) || "Superseded by newer decision";
    if (match.length < 12) continue;
    entriesToSupersede.push({ match, reason });
  }

  const rawInsights = Array.isArray(parsed.insights) ? parsed.insights : [];
  const insights: DreamProposal["insights"] = [];
  for (const item of rawInsights) {
    if (insights.length >= MAX_RUN_INSIGHTS) break;
    const rec = asRecord(item);
    if (!rec) continue;
    const title = cleanText(rec.title, 120);
    const insightSummary = cleanText(rec.summary, 600);
    const category = cleanText(rec.category, 48) || "synthesis";
    if (!title || !insightSummary) continue;
    insights.push({ title, summary: insightSummary, category });
  }

  const rawLinks = Array.isArray(parsed.semantic_links)
    ? parsed.semantic_links
    : Array.isArray(parsed.semanticLinks)
      ? parsed.semanticLinks
      : [];
  const semanticLinks: DreamProposal["semanticLinks"] = [];
  const seenPairs = new Set<string>();
  for (const item of rawLinks) {
    if (semanticLinks.length >= MAX_RUN_LINKS) break;
    const rec = asRecord(item);
    if (!rec) continue;
    const sourceId =
      typeof rec.source_id === "string"
        ? rec.source_id.trim()
        : typeof rec.sourceId === "string"
          ? rec.sourceId.trim()
          : "";
    const targetId =
      typeof rec.target_id === "string"
        ? rec.target_id.trim()
        : typeof rec.targetId === "string"
          ? rec.targetId.trim()
          : "";
    if (!sourceId || !targetId || sourceId === targetId) continue;
    if (!validNodeIds.has(sourceId) || !validNodeIds.has(targetId)) continue;
    const pairKey = sourceId < targetId ? `${sourceId}::${targetId}` : `${targetId}::${sourceId}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    const reason = cleanText(rec.reason, 180) || "Related concept";
    const rawWeight =
      typeof rec.weight === "number" && Number.isFinite(rec.weight) ? rec.weight : 2;
    const weight = Math.max(1, Math.min(5, Math.round(rawWeight * 10) / 10));
    semanticLinks.push({ sourceId, targetId, reason, weight });
  }

  const rawDrafts = allowSkillDrafts
    ? Array.isArray(parsed.skill_drafts)
      ? parsed.skill_drafts
      : Array.isArray(parsed.skillDrafts)
        ? parsed.skillDrafts
        : []
    : [];
  const skillDrafts: DreamProposal["skillDrafts"] = [];
  for (const item of rawDrafts) {
    if (skillDrafts.length >= MAX_RUN_DRAFTS) break;
    const rec = asRecord(item);
    if (!rec) continue;
    const name = cleanText(rec.name, 80);
    const description = cleanText(rec.description, 240);
    const instructions = cleanText(rec.instructions, 1200);
    const category = cleanText(rec.category, 48) || "workflow";
    const evidenceCount =
      typeof rec.evidence_count === "number" && Number.isFinite(rec.evidence_count)
        ? Math.max(1, Math.min(50, Math.round(rec.evidence_count)))
        : typeof rec.evidenceCount === "number" && Number.isFinite(rec.evidenceCount)
          ? Math.max(1, Math.min(50, Math.round(rec.evidenceCount)))
          : 2;
    if (!name || !description || !instructions) continue;
    skillDrafts.push({ name, description, category, instructions, evidenceCount });
  }

  return {
    summary,
    entriesToAdd,
    entriesToSupersede,
    insights,
    semanticLinks,
    skillDrafts,
  };
}
