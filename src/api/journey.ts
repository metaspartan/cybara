import { statSync } from "fs";
import { getDreamJourneyArtifacts } from "../core/memory/dream";
import { getSkills } from "../core/skills";
import { handleMemoryList } from "./memory/memory-api";

export interface JourneyEvent {
  id: string;
  kind: "skill" | "memory" | "dream";
  title: string;
  detail: string;
  category: string;
  createdAt: string;
  createdAtMs: number;
  source: string;
  imageUrl?: string;
}

export interface JourneyEdge {
  source: string;
  target: string;
  weight: number;
  kind: "category" | "topic" | "dream";
  reason?: string;
}

export interface JourneyResponse {
  events: JourneyEvent[];
  edges: JourneyEdge[];
  counts: { skills: number; memories: number; dreams: number; total: number };
  firstAt: string | null;
  lastAt: string | null;
}

const EDGE_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "your",
  "you",
  "are",
  "was",
  "were",
  "has",
  "have",
  "had",
  "will",
  "not",
  "but",
  "can",
  "use",
  "using",
  "used",
  "when",
  "how",
  "why",
  "what",
  "which",
  "them",
  "they",
  "its",
  "our",
  "out",
  "get",
  "set",
  "run",
  "new",
  "one",
  "all",
  "any",
  "per",
  "via",
  "add",
  "via",
  "a",
  "an",
  "of",
  "to",
  "in",
  "on",
  "at",
  "is",
  "it",
  "or",
  "as",
  "be",
  "by",
  "do",
  "if",
  "so",
  "up",
  "we",
  "me",
  "my",
  "no",
]);

const MAX_EDGES_PER_NODE = 4;
const MIN_TOPIC_OVERLAP = 2;

function significantTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || EDGE_STOPWORDS.has(raw)) continue;
    tokens.add(raw);
  }
  return tokens;
}

function normalizeCategory(category: string): string {
  return category.trim().toLowerCase();
}

export function buildJourneyEdges(events: JourneyEvent[]): JourneyEdge[] {
  const n = events.length;
  if (n < 2) return [];

  const nodes = events.map((event) => ({
    id: event.id,
    category: normalizeCategory(event.category),
    tokens: significantTokens(`${event.title} ${event.detail}`),
  }));

  const tokenBuckets = new Map<string, number[]>();
  const categoryBuckets = new Map<string, number[]>();

  for (let i = 0; i < n; i += 1) {
    const node = nodes[i];
    for (const token of node.tokens) {
      let bucket = tokenBuckets.get(token);
      if (!bucket) {
        bucket = [];
        tokenBuckets.set(token, bucket);
      }
      bucket.push(i);
    }
    if (node.category.length > 0 && node.category !== "note") {
      let bucket = categoryBuckets.get(node.category);
      if (!bucket) {
        bucket = [];
        categoryBuckets.set(node.category, bucket);
      }
      bucket.push(i);
    }
  }

  const maxTokenBucket = n > 200 ? Math.max(40, Math.min(120, Math.floor(n * 0.12))) : n;
  const pairOverlaps = new Map<number, number>();
  const pairKey = (a: number, b: number): number => (a < b ? a * n + b : b * n + a);

  for (const bucket of tokenBuckets.values()) {
    if (bucket.length < 2 || bucket.length > maxTokenBucket) continue;
    const limit = Math.min(bucket.length, 64);
    for (let x = 0; x < limit; x += 1) {
      const i = bucket[x];
      for (let y = x + 1; y < limit; y += 1) {
        const j = bucket[y];
        const key = pairKey(i, j);
        pairOverlaps.set(key, (pairOverlaps.get(key) ?? 0) + 1);
      }
    }
  }

  const scored: Array<JourneyEdge & { score: number }> = [];
  const seenPairs = new Set<number>();

  for (const [key, overlap] of pairOverlaps.entries()) {
    if (overlap < MIN_TOPIC_OVERLAP) continue;
    const i = Math.floor(key / n);
    const j = key - i * n;
    const a = nodes[i];
    const b = nodes[j];
    const sameCategory =
      a.category.length > 0 && a.category !== "note" && a.category === b.category;
    const score = overlap + (sameCategory ? 1.5 : 0);
    seenPairs.add(key);
    scored.push({ source: a.id, target: b.id, weight: score, kind: "topic", score });
  }

  const categoryNeighborWindow = n > 500 ? 3 : 6;
  for (const bucket of categoryBuckets.values()) {
    if (bucket.length < 2) continue;
    for (let x = 0; x < bucket.length; x += 1) {
      const i = bucket[x];
      const maxY = Math.min(bucket.length, x + 1 + categoryNeighborWindow);
      for (let y = x + 1; y < maxY; y += 1) {
        const j = bucket[y];
        const key = pairKey(i, j);
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        const a = nodes[i];
        const b = nodes[j];
        let overlap = 0;
        for (const token of a.tokens) {
          if (b.tokens.has(token)) overlap += 1;
        }
        const kind: JourneyEdge["kind"] = overlap >= MIN_TOPIC_OVERLAP ? "topic" : "category";
        const score = overlap + 1.5;
        scored.push({ source: a.id, target: b.id, weight: score, kind, score });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const degree = new Map<string, number>();
  const edges: JourneyEdge[] = [];
  const maxTotalEdges = Math.max(250, Math.min(8000, n * 3));
  for (const edge of scored) {
    if (edges.length >= maxTotalEdges) break;
    const sourceDegree = degree.get(edge.source) ?? 0;
    const targetDegree = degree.get(edge.target) ?? 0;
    if (sourceDegree >= MAX_EDGES_PER_NODE || targetDegree >= MAX_EDGES_PER_NODE) continue;
    degree.set(edge.source, sourceDegree + 1);
    degree.set(edge.target, targetDegree + 1);
    edges.push({
      source: edge.source,
      target: edge.target,
      weight: Math.round(edge.weight * 100) / 100,
      kind: edge.kind,
    });
  }
  return edges;
}

function fileCreatedMs(location: string): number {
  try {
    const stat = statSync(location);
    const birth = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
    return Math.floor(birth || stat.mtimeMs);
  } catch {
    return 0;
  }
}

function parseMemoryMs(date: string, timestamp: string): number {
  const combined = Date.parse(`${date} ${timestamp}`.trim());
  if (Number.isFinite(combined)) return combined;
  const dateOnly = Date.parse(date);
  if (Number.isFinite(dateOnly)) return dateOnly;
  return 0;
}

export function journeyDisplayText(value: string, maxLength: number): string {
  const plain = value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/[*_`~>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxLength) return plain;
  return `${plain.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export async function buildJourney(): Promise<JourneyResponse> {
  const events: JourneyEvent[] = [];

  for (const skill of getSkills()) {
    const createdAtMs = fileCreatedMs(skill.location);
    events.push({
      id: `skill:${skill.location}`,
      kind: "skill",
      title: skill.name,
      detail: skill.description || "",
      category: skill.category || "custom",
      createdAtMs,
      createdAt: createdAtMs > 0 ? new Date(createdAtMs).toISOString() : "",
      source: skill.location,
    });
  }

  let fallbackMs = 0;
  const { memories } = await handleMemoryList();
  for (const entry of memories) {
    fallbackMs = fileCreatedMs(entry.file) || fallbackMs;
    for (const item of entry.entries) {
      const parsed = parseMemoryMs(item.date, item.timestamp);
      const createdAtMs = parsed > 0 ? parsed : fallbackMs;
      const title = journeyDisplayText(item.content.split("\n")[0], 120);
      const imageUrl = item.images[0]?.url;
      events.push({
        id: `memory:${entry.file}:${item.index}`,
        kind: "memory",
        title: title || (imageUrl ? "Visual Memory" : item.type || "Memory"),
        detail: journeyDisplayText(item.content, 800),
        category: item.type || "note",
        createdAtMs,
        createdAt: createdAtMs > 0 ? new Date(createdAtMs).toISOString() : "",
        source: entry.file,
        ...(imageUrl ? { imageUrl } : {}),
      });
    }
  }

  const { insights: dreamInsights, links: dreamLinks } = getDreamJourneyArtifacts();
  for (const insight of dreamInsights) {
    const parsedMs = Date.parse(insight.createdAt);
    const createdAtMs = Number.isFinite(parsedMs) ? parsedMs : 0;
    events.push({
      id: insight.id,
      kind: "dream",
      title: journeyDisplayText(insight.title, 120) || "Dream synthesis",
      detail: journeyDisplayText(insight.summary, 800),
      category: insight.category || "synthesis",
      createdAtMs,
      createdAt: createdAtMs > 0 ? new Date(createdAtMs).toISOString() : "",
      source: `dream:${insight.runId}`,
    });
  }

  events.sort((a, b) => b.createdAtMs - a.createdAtMs);
  const withTime = events.filter((event) => event.createdAtMs > 0);
  const skillsCount = events.filter((event) => event.kind === "skill").length;
  const dreamsCount = events.filter((event) => event.kind === "dream").length;
  const memoriesCount = events.length - skillsCount - dreamsCount;

  const eventIds = new Set(events.map((event) => event.id));
  const mergedEdges: JourneyEdge[] = [];
  const seenPairs = new Set<string>();
  for (const link of dreamLinks) {
    if (!eventIds.has(link.sourceId) || !eventIds.has(link.targetId)) continue;
    const pairKey =
      link.sourceId < link.targetId
        ? `${link.sourceId}::${link.targetId}`
        : `${link.targetId}::${link.sourceId}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    mergedEdges.push({
      source: link.sourceId,
      target: link.targetId,
      weight: link.weight,
      kind: "dream",
      reason: link.reason,
    });
  }
  for (const edge of buildJourneyEdges(events)) {
    const pairKey =
      edge.source < edge.target
        ? `${edge.source}::${edge.target}`
        : `${edge.target}::${edge.source}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    mergedEdges.push(edge);
  }

  return {
    events,
    edges: mergedEdges,
    counts: {
      skills: skillsCount,
      memories: memoriesCount,
      dreams: dreamsCount,
      total: events.length,
    },
    firstAt: withTime.length
      ? new Date(withTime[withTime.length - 1].createdAtMs).toISOString()
      : null,
    lastAt: withTime.length ? new Date(withTime[0].createdAtMs).toISOString() : null,
  };
}
