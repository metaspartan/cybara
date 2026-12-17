import {
  ArrowUpRight,
  Brain,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  LibraryBig,
  Link2,
  Moon,
  Network,
  Rows3,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { PageLayout } from "@/components/layout";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { resolveMemoryImageUrl } from "@/lib/api/memory-images";
import { apiFetch } from "@/lib/auth";
import { type GraphEdge, MemoryGraph } from "./journey/MemoryGraph";

interface JourneyEvent {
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

interface JourneyResponse {
  events: JourneyEvent[];
  edges?: GraphEdge[];
  counts: { skills: number; memories: number; dreams?: number; total: number };
  firstAt: string | null;
  lastAt: string | null;
}

type JourneyFilter = "all" | JourneyEvent["kind"];
type JourneyView = "graph" | "timeline";

interface DailyMomentumBucket {
  key: string;
  label: string;
  skills: number;
  memories: number;
  total: number;
}

interface NeighborLink {
  event: JourneyEvent;
  kind: GraphEdge["kind"];
  reason?: string;
}

function relativeTime(ms: number): string {
  if (!ms) return "unknown";
  const diff = Date.now() - ms;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function fullTimestamp(ms: number): string {
  if (!ms) return "Unknown time";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function dayKey(ms: number): string {
  if (!ms) return "Undated";
  return new Date(ms).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function timeSpan(firstAt: string | null, lastAt: string | null): string {
  if (!firstAt || !lastAt) return "No history yet";
  const first = Date.parse(firstAt);
  const last = Date.parse(lastAt);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return "History available";
  const days = Math.max(1, Math.ceil((last - first) / 86_400_000));
  return days === 1 ? "1 day" : `${days} days`;
}

function buildDailyMomentum(events: JourneyEvent[], days = 14): DailyMomentumBucket[] {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const buckets: DailyMomentumBucket[] = [];
  const byKey = new Map<string, DailyMomentumBucket>();
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getTime() - offset * 86_400_000);
    const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    const bucket: DailyMomentumBucket = {
      key,
      label: date.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      skills: 0,
      memories: 0,
      total: 0,
    };
    buckets.push(bucket);
    byKey.set(key, bucket);
  }
  for (const event of events) {
    if (!event.createdAtMs) continue;
    const date = new Date(event.createdAtMs);
    const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    const bucket = byKey.get(key);
    if (!bucket) continue;
    if (event.kind === "skill") bucket.skills += 1;
    else bucket.memories += 1;
    bucket.total += 1;
  }
  return buckets;
}

function buildConnectionMap(
  edges: GraphEdge[],
  eventsById: Map<string, JourneyEvent>
): Map<string, NeighborLink[]> {
  const map = new Map<string, NeighborLink[]>();
  for (const edge of edges) {
    const sourceEvent = eventsById.get(edge.source);
    const targetEvent = eventsById.get(edge.target);
    if (!sourceEvent || !targetEvent) continue;
    const sourceList = map.get(edge.source) ?? [];
    sourceList.push({ event: targetEvent, kind: edge.kind, reason: edge.reason });
    map.set(edge.source, sourceList);
    const targetList = map.get(edge.target) ?? [];
    targetList.push({ event: sourceEvent, kind: edge.kind, reason: edge.reason });
    map.set(edge.target, targetList);
  }
  return map;
}

export function Journey() {
  const [data, setData] = useState<JourneyResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<JourneyFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [view, setView] = useState<JourneyView>("graph");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [timelineLimit, setTimelineLimit] = useState(80);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);

  const loadJourney = useCallback(async () => {
    try {
      const res = await apiFetch("/api/journey");
      if (!res.ok) throw new Error(`Gateway returned ${res.status}`);
      const json = (await res.json()) as JourneyResponse;
      setData(json);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load journey");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadJourney();
    const onFocus = () => {
      if (!document.hidden) void loadJourney();
    };
    window.addEventListener("focus", onFocus);
    const interval = setInterval(() => {
      if (!document.hidden) void loadJourney();
    }, 15_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(interval);
    };
  }, [loadJourney]);

  const events = useMemo(() => data?.events ?? [], [data?.events]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of events) {
      const category = event.category.trim();
      if (!category) continue;
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8);
  }, [events]);

  const filteredEvents = useMemo(() => {
    const normalizedQuery = deferredQuery.trim().toLowerCase();
    return events.filter((event) => {
      if (filter !== "all" && event.kind !== filter) return false;
      if (categoryFilter !== "all" && event.category.trim() !== categoryFilter) return false;
      if (!normalizedQuery) return true;
      return `${event.title} ${event.detail} ${event.category} ${event.source}`
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [categoryFilter, deferredQuery, events, filter]);

  const eventsById = useMemo(() => new Map(events.map((event) => [event.id, event])), [events]);

  const visibleTimelineEvents = useMemo(
    () => filteredEvents.slice(0, timelineLimit),
    [filteredEvents, timelineLimit]
  );

  const grouped = useMemo(() => {
    const groups = new Map<string, JourneyEvent[]>();
    for (const event of visibleTimelineEvents) {
      const key = dayKey(event.createdAtMs);
      const list = groups.get(key) ?? [];
      list.push(event);
      groups.set(key, list);
    }
    return Array.from(groups.entries());
  }, [visibleTimelineEvents]);

  const recentCount = useMemo(() => {
    const threshold = Date.now() - 7 * 86_400_000;
    return events.filter((event) => event.createdAtMs >= threshold).length;
  }, [events]);

  const momentum = useMemo(() => buildDailyMomentum(events, 14), [events]);

  const graphNodes = useMemo(
    () =>
      filteredEvents.map((event) => ({
        id: event.id,
        kind: event.kind,
        title: event.title,
        category: event.category,
        imageUrl: event.imageUrl,
      })),
    [filteredEvents]
  );

  const graphEdges = useMemo(() => {
    const visible = new Set(filteredEvents.map((event) => event.id));
    return (data?.edges ?? []).filter(
      (edge) => visible.has(edge.source) && visible.has(edge.target)
    );
  }, [data?.edges, filteredEvents]);

  const connectionMap = useMemo(
    () => buildConnectionMap(graphEdges, eventsById),
    [eventsById, graphEdges]
  );

  const topHubs = useMemo(() => {
    return [...filteredEvents]
      .sort(
        (a, b) =>
          (connectionMap.get(b.id)?.length ?? 0) - (connectionMap.get(a.id)?.length ?? 0) ||
          b.createdAtMs - a.createdAtMs
      )
      .slice(0, 6);
  }, [connectionMap, filteredEvents]);

  const activeSelectedId =
    selectedId && filteredEvents.some((e) => e.id === selectedId) ? selectedId : null;
  const selectedEvent = activeSelectedId ? (eventsById.get(activeSelectedId) ?? null) : null;
  const selectedNeighbors = activeSelectedId ? (connectionMap.get(activeSelectedId) ?? []) : [];

  const handleCopy = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 1800);
    } catch {}
  }, []);

  const resetFilters = useCallback(() => {
    setFilter("all");
    setCategoryFilter("all");
    setQuery("");
  }, []);

  const hasActiveFilters = filter !== "all" || categoryFilter !== "all" || query.trim().length > 0;

  return (
    <PageLayout
      title="Journey"
      subtitle="Neural map of skills, memories, and dream insights learned over time"
    >
      <div className="space-y-4">
        <JourneyOverviewStrip
          skills={data?.counts.skills ?? 0}
          memories={data?.counts.memories ?? 0}
          dreams={data?.counts.dreams ?? 0}
          recentCount={recentCount}
          spanLabel={timeSpan(data?.firstAt ?? null, data?.lastAt ?? null)}
          momentum={momentum}
        />

        <JourneyControlsBar
          view={view}
          filter={filter}
          categoryFilter={categoryFilter}
          query={query}
          counts={{
            skills: data?.counts.skills ?? 0,
            memories: data?.counts.memories ?? 0,
            dreams: data?.counts.dreams ?? 0,
            total: data?.counts.total ?? 0,
          }}
          categories={categories}
          hasActiveFilters={hasActiveFilters}
          onChangeView={setView}
          onChangeFilter={setFilter}
          onChangeCategory={setCategoryFilter}
          onChangeQuery={setQuery}
          onResetFilters={resetFilters}
        />

        {isLoading && !data ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="h-[480px] animate-pulse rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-panel)] lg:col-span-2" />
            <div className="h-[480px] animate-pulse rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-panel)]" />
          </div>
        ) : null}

        {view === "graph" && filteredEvents.length > 0 && !error ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="space-y-2 lg:col-span-8">
              <MemoryGraph
                nodes={graphNodes}
                edges={graphEdges}
                selectedId={activeSelectedId}
                onSelect={setSelectedId}
              />
              <p className="text-center text-[11px] text-[var(--text-muted)]">
                {graphNodes.length} {graphNodes.length === 1 ? "node" : "nodes"} ·{" "}
                {graphEdges.length} {graphEdges.length === 1 ? "connection" : "connections"}
              </p>
            </div>

            <JourneyInspector
              selectedEvent={selectedEvent}
              selectedNeighbors={selectedNeighbors}
              topHubs={topHubs}
              connectionMap={connectionMap}
              copiedId={copiedId}
              onSelect={setSelectedId}
              onCopy={handleCopy}
              onOpenImage={(url, title) => setLightboxImage({ url, title })}
              onJumpToTimeline={(id) => {
                const targetIndex = filteredEvents.findIndex((event) => event.id === id);
                if (targetIndex >= 0) {
                  setTimelineLimit((current) => Math.max(current, targetIndex + 1));
                }
                setHighlightedId(id);
                setView("timeline");
              }}
            />
          </div>
        ) : null}

        {error ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-300">
            <span>{error}</span>
            <Button variant="ghost" size="sm" onClick={() => void loadJourney()}>
              Retry
            </Button>
          </div>
        ) : null}

        {data && filteredEvents.length === 0 && !error ? (
          <JourneyEmptyState
            hasAnyEvents={data.events.length > 0}
            hasActiveFilters={hasActiveFilters}
            onResetFilters={resetFilters}
          />
        ) : null}

        <div className={`space-y-8 ${view === "graph" ? "hidden" : ""}`}>
          {grouped.map(([day, dayEvents]) => (
            <section key={day}>
              <div className="sticky top-0 z-10 mb-3 flex items-center gap-2 bg-[var(--surface-backdrop)]/95 py-2 backdrop-blur-sm">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {day}
                </span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] tabular-nums text-[var(--text-secondary)]">
                  {dayEvents.length}
                </span>
              </div>
              <div className="relative ml-3 space-y-3 border-l border-[var(--surface-border)] pl-6">
                {dayEvents.map((event) => (
                  <JourneyRow
                    key={event.id}
                    event={event}
                    linkCount={connectionMap.get(event.id)?.length ?? 0}
                    highlighted={highlightedId === event.id}
                    copied={copiedId === event.id}
                    onCopy={() => void handleCopy(event.id, event.detail || event.title)}
                    onOpenImage={(url, title) => setLightboxImage({ url, title })}
                    onInspectGraph={() => {
                      setSelectedId(event.id);
                      setView("graph");
                    }}
                  />
                ))}
              </div>
            </section>
          ))}
          {filteredEvents.length > visibleTimelineEvents.length ? (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setTimelineLimit((current) => current + 80)}
              >
                Load more ({filteredEvents.length - visibleTimelineEvents.length} remaining)
              </Button>
            </div>
          ) : null}
        </div>

        <Modal
          isOpen={!!lightboxImage}
          onClose={() => setLightboxImage(null)}
          title={lightboxImage?.title ?? "Visual Memory"}
          size="xl"
        >
          {lightboxImage ? (
            <div className="flex justify-center">
              <img
                src={resolveMemoryImageUrl(lightboxImage.url)}
                alt={lightboxImage.title}
                className="max-h-[76vh] w-auto rounded-xl object-contain"
              />
            </div>
          ) : null}
        </Modal>
      </div>
    </PageLayout>
  );
}

function JourneyOverviewStrip({
  skills,
  memories,
  dreams,
  recentCount,
  spanLabel,
  momentum,
}: {
  skills: number;
  memories: number;
  dreams: number;
  recentCount: number;
  spanLabel: string;
  momentum: DailyMomentumBucket[];
}) {
  const maxDailyTotal = Math.max(1, ...momentum.map((bucket) => bucket.total));
  const totalRecent = momentum.reduce((sum, bucket) => sum + bucket.total, 0);

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--surface-panel)] xl:flex-row">
      <div className="grid flex-1 grid-cols-2 divide-x divide-y divide-white/[0.06] sm:grid-cols-5 sm:divide-y-0">
        <JourneyStat
          icon={LibraryBig}
          label="Skills"
          value={skills.toLocaleString()}
          accentClass="text-indigo-400"
        />
        <JourneyStat
          icon={Brain}
          label="Memories"
          value={memories.toLocaleString()}
          accentClass="text-emerald-400"
        />
        <JourneyStat
          icon={Moon}
          label="Dreams"
          value={dreams.toLocaleString()}
          accentClass="text-fuchsia-400"
        />
        <JourneyStat
          icon={Sparkles}
          label="This week"
          value={recentCount.toLocaleString()}
          accentClass="text-amber-400"
        />
        <JourneyStat
          icon={CalendarDays}
          label="Span"
          value={spanLabel}
          accentClass="text-sky-400"
        />
      </div>

      <div className="flex flex-col justify-between border-t border-white/[0.06] px-4 py-3 xl:w-[270px] xl:shrink-0 xl:border-l xl:border-t-0">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="whitespace-nowrap font-medium text-slate-200">14-day momentum</span>
          <span className="whitespace-nowrap tabular-nums text-[var(--text-muted)]">
            {totalRecent} learned
          </span>
        </div>
        <div className="mt-2.5 flex h-9 items-end gap-1" aria-label="14-day learning activity">
          {momentum.map((bucket) => {
            const heightPct =
              bucket.total === 0
                ? 10
                : Math.max(20, Math.round((bucket.total / maxDailyTotal) * 100));
            const skillPct =
              bucket.total > 0 ? Math.round((bucket.skills / bucket.total) * 100) : 0;
            return (
              <div
                key={bucket.key}
                title={`${bucket.label}: ${bucket.skills} skills, ${bucket.memories} memories`}
                className="flex h-full flex-1 flex-col justify-end"
              >
                <div
                  style={{ height: `${heightPct}%` }}
                  className={`w-full overflow-hidden rounded-sm transition-all ${
                    bucket.total === 0 ? "bg-white/10" : "bg-emerald-400/80"
                  }`}
                >
                  {bucket.skills > 0 ? (
                    <div style={{ height: `${skillPct}%` }} className="w-full bg-indigo-400/90" />
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function JourneyControlsBar({
  view,
  filter,
  categoryFilter,
  query,
  counts,
  categories,
  hasActiveFilters,
  onChangeView,
  onChangeFilter,
  onChangeCategory,
  onChangeQuery,
  onResetFilters,
}: {
  view: JourneyView;
  filter: JourneyFilter;
  categoryFilter: string;
  query: string;
  counts: { skills: number; memories: number; dreams: number; total: number };
  categories: Array<[string, number]>;
  hasActiveFilters: boolean;
  onChangeView: (view: JourneyView) => void;
  onChangeFilter: (filter: JourneyFilter) => void;
  onChangeCategory: (category: string) => void;
  onChangeQuery: (query: string) => void;
  onResetFilters: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-panel)] p-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex w-fit rounded-xl bg-[var(--surface-raised)] p-1">
            {(
              [
                ["graph", Network, "Graph"],
                ["timeline", Rows3, "Timeline"],
              ] as const
            ).map(([option, Icon, label]) => (
              <button
                key={option}
                type="button"
                onClick={() => onChangeView(option)}
                aria-label={`${option} view`}
                aria-pressed={view === option}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  view === option
                    ? "bg-[rgb(var(--accent-primary))] text-white shadow-sm"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
          <div className="inline-flex w-fit rounded-xl bg-[var(--surface-raised)] p-1">
            {(
              [
                ["all", "All", counts.total],
                ["skill", "Skills", counts.skills],
                ["memory", "Memories", counts.memories],
                ["dream", "Dreams", counts.dreams],
              ] as const
            ).map(([option, label, count]) => (
              <button
                key={option}
                type="button"
                onClick={() => onChangeFilter(option)}
                aria-pressed={filter === option}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  filter === option
                    ? "bg-[rgb(var(--accent-primary))] text-white shadow-sm"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                <span>{label}</span>
                <span
                  className={`rounded-full px-1.5 text-[10px] tabular-nums ${
                    filter === option
                      ? "bg-white/20 text-white"
                      : "bg-white/5 text-[var(--text-subtle)]"
                  }`}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 sm:max-w-xs sm:flex-1">
          <label className="flex h-9 flex-1 items-center gap-2 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-backdrop)]/70 px-3">
            <Search className="h-4 w-4 shrink-0 text-[var(--icon-muted)]" />
            <input
              aria-label="Search learning history"
              value={query}
              onChange={(event) => onChangeQuery(event.target.value)}
              placeholder="Search learning history..."
              className="min-w-0 flex-1 border-0 bg-transparent text-sm text-gray-100 outline-none placeholder:text-[var(--text-subtle)]"
            />
            {query ? (
              <button
                type="button"
                onClick={() => onChangeQuery("")}
                aria-label="Clear search"
                className="rounded p-0.5 text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </label>
        </div>
      </div>

      {categories.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/5 pt-2.5">
          <span className="mr-1 text-[11px] font-medium text-[var(--text-muted)]">Topics:</span>
          <button
            type="button"
            onClick={() => onChangeCategory("all")}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              categoryFilter === "all"
                ? "bg-white/15 text-white"
                : "bg-white/[0.04] text-[var(--text-muted)] hover:bg-white/10 hover:text-gray-200"
            }`}
          >
            All topics
          </button>
          {categories.map(([category, count]) => (
            <button
              key={category}
              type="button"
              onClick={() => onChangeCategory(categoryFilter === category ? "all" : category)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                categoryFilter === category
                  ? "bg-[rgba(var(--accent-primary),0.25)] text-indigo-200 ring-1 ring-indigo-400/40"
                  : "bg-white/[0.04] text-[var(--text-muted)] hover:bg-white/10 hover:text-gray-200"
              }`}
            >
              {category}
              <span className="ml-1.5 text-[10px] opacity-70">{count}</span>
            </button>
          ))}
          {hasActiveFilters ? (
            <button
              type="button"
              onClick={onResetFilters}
              className="ml-auto text-[11px] text-indigo-300 hover:text-indigo-200"
            >
              Reset filters
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function JourneyInspector({
  selectedEvent,
  selectedNeighbors,
  topHubs,
  connectionMap,
  copiedId,
  onSelect,
  onCopy,
  onOpenImage,
  onJumpToTimeline,
}: {
  selectedEvent: JourneyEvent | null;
  selectedNeighbors: NeighborLink[];
  topHubs: JourneyEvent[];
  connectionMap: Map<string, NeighborLink[]>;
  copiedId: string | null;
  onSelect: (id: string | null) => void;
  onCopy: (id: string, text: string) => Promise<void>;
  onOpenImage: (url: string, title: string) => void;
  onJumpToTimeline: (id: string) => void;
}) {
  if (!selectedEvent) {
    return (
      <aside className="flex h-[608px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--surface-panel)] lg:col-span-4">
        <div className="border-b border-white/10 p-4">
          <h3 className="text-sm font-semibold text-white">Knowledge Hubs</h3>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Select any node in the graph or below to inspect its context and links.
          </p>
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          {topHubs.map((hub) => {
            const links = connectionMap.get(hub.id)?.length ?? 0;
            return (
              <button
                key={hub.id}
                type="button"
                onClick={() => onSelect(hub.id)}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-left transition-colors hover:border-indigo-400/30 hover:bg-white/10"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {hub.kind === "dream" ? (
                    <Moon className="h-4 w-4 shrink-0 text-purple-400" />
                  ) : hub.kind === "skill" ? (
                    <LibraryBig className="h-4 w-4 shrink-0 text-indigo-400" />
                  ) : (
                    <Brain className="h-4 w-4 shrink-0 text-teal-400" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-gray-100">{hub.title}</p>
                    <p className="truncate text-[11px] text-[var(--text-muted)]">
                      {hub.category || hub.kind} · {relativeTime(hub.createdAtMs)}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] tabular-nums text-gray-300">
                  {links} {links === 1 ? "link" : "links"}
                </span>
              </button>
            );
          })}
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex h-[608px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--surface-panel)] lg:col-span-4">
      <div className="flex items-start justify-between gap-2 border-b border-white/10 p-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                selectedEvent.kind === "dream"
                  ? "bg-purple-500/20 text-purple-300"
                  : selectedEvent.kind === "skill"
                    ? "bg-indigo-500/20 text-indigo-300"
                    : "bg-teal-500/20 text-teal-300"
              }`}
            >
              {selectedEvent.kind === "dream" ? (
                <Moon className="h-3 w-3" />
              ) : selectedEvent.kind === "skill" ? (
                <LibraryBig className="h-3 w-3" />
              ) : (
                <Brain className="h-3 w-3" />
              )}
              {selectedEvent.kind}
            </span>
            {selectedEvent.category ? (
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-gray-300">
                {selectedEvent.category}
              </span>
            ) : null}
          </div>
          <h3 className="mt-2 text-sm font-semibold text-white">{selectedEvent.title}</h3>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            {fullTimestamp(selectedEvent.createdAtMs)} · {relativeTime(selectedEvent.createdAtMs)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onSelect(null)}
          aria-label="Close node inspector"
          className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {selectedEvent.imageUrl ? (
          <button
            type="button"
            onClick={() => onOpenImage(selectedEvent.imageUrl ?? "", selectedEvent.title)}
            className="group relative block w-full overflow-hidden rounded-xl border border-white/10 bg-black/30"
          >
            <img
              src={resolveMemoryImageUrl(selectedEvent.imageUrl)}
              alt={selectedEvent.title}
              loading="lazy"
              className="max-h-48 w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            />
          </button>
        ) : null}
        {selectedEvent.detail ? (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Detail
              </span>
              <button
                type="button"
                onClick={() => void onCopy(selectedEvent.id, selectedEvent.detail)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
              >
                {copiedId === selectedEvent.id ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" /> Copy
                  </>
                )}
              </button>
            </div>
            <p className="whitespace-pre-wrap rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs leading-5 text-gray-200">
              {selectedEvent.detail}
            </p>
          </div>
        ) : null}

        {selectedEvent.source ? (
          <div className="text-[11px] text-[var(--text-muted)]">
            Source: <span className="text-gray-300">{selectedEvent.source}</span>
          </div>
        ) : null}

        <div>
          <span className="mb-2 block text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Connected ({selectedNeighbors.length})
          </span>
          {selectedNeighbors.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/10 p-3 text-xs text-[var(--text-muted)]">
              No linked skills or memories in the current filter.
            </p>
          ) : (
            <div className="space-y-1.5">
              {selectedNeighbors.map(({ event: neighbor, kind, reason }) => (
                <button
                  key={`${neighbor.id}-${kind}`}
                  type="button"
                  onClick={() => onSelect(neighbor.id)}
                  className="flex w-full flex-col gap-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left transition-colors hover:bg-white/10"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {neighbor.kind === "dream" ? (
                        <Moon className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                      ) : neighbor.kind === "skill" ? (
                        <LibraryBig className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                      ) : (
                        <Brain className="h-3.5 w-3.5 shrink-0 text-teal-400" />
                      )}
                      <span className="truncate text-xs text-gray-200">{neighbor.title}</span>
                    </div>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] capitalize ${
                        kind === "dream"
                          ? "bg-purple-500/20 text-purple-200"
                          : "bg-white/10 text-[var(--text-muted)]"
                      }`}
                    >
                      {kind}
                    </span>
                  </div>
                  {reason ? (
                    <span className="line-clamp-2 text-[11px] text-[var(--text-muted)]">
                      {reason}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-white/10 p-3">
        <Button
          variant="secondary"
          size="sm"
          className="w-full"
          onClick={() => onJumpToTimeline(selectedEvent.id)}
        >
          View in Timeline
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </aside>
  );
}

function JourneyEmptyState({
  hasAnyEvents,
  hasActiveFilters,
  onResetFilters,
}: {
  hasAnyEvents: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
}) {
  return (
    <div className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-panel)] p-10 text-center">
      <Sparkles className="mx-auto h-6 w-6 text-[rgb(var(--accent-primary))]" />
      <p className="mt-3 text-sm font-medium text-gray-100">
        {hasAnyEvents ? "No matching learning" : "No learning yet"}
      </p>
      <p className="mt-1 text-xs text-[var(--text-muted)]">
        {hasAnyEvents
          ? "Try adjusting your search query or topic filters."
          : "Skills and durable memories appear here as agents learn."}
      </p>
      {hasActiveFilters ? (
        <Button variant="secondary" size="sm" className="mt-4" onClick={onResetFilters}>
          Reset filters
        </Button>
      ) : null}
    </div>
  );
}

function JourneyStat({
  icon: Icon,
  label,
  value,
  accentClass,
}: {
  icon: typeof Brain;
  label: string;
  value: number | string;
  accentClass: string;
}) {
  return (
    <div className="flex min-w-0 flex-col justify-between px-4 py-3">
      <div className="flex items-center gap-1.5">
        <Icon className={`h-3.5 w-3.5 shrink-0 ${accentClass}`} />
        <span className="whitespace-nowrap text-[11px] font-medium text-[var(--text-muted)]">
          {label}
        </span>
      </div>
      <p className="mt-1 whitespace-nowrap text-xl font-semibold tracking-tight tabular-nums text-slate-100">
        {value}
      </p>
    </div>
  );
}

function JourneyRow({
  event,
  linkCount,
  highlighted,
  copied,
  onCopy,
  onOpenImage,
  onInspectGraph,
}: {
  event: JourneyEvent;
  linkCount: number;
  highlighted: boolean;
  copied: boolean;
  onCopy: () => void;
  onOpenImage: (url: string, title: string) => void;
  onInspectGraph: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const isSkill = event.kind === "skill";
  const isDream = event.kind === "dream";
  const Icon = isDream ? Moon : isSkill ? LibraryBig : Brain;
  const iconTone = isDream ? "text-purple-400" : isSkill ? "text-indigo-400" : "text-teal-400";
  const dotTone = isDream ? "bg-purple-400" : isSkill ? "bg-indigo-400" : "bg-teal-400";
  const badgeTone = isDream
    ? "bg-purple-500/15 text-purple-300"
    : isSkill
      ? "bg-indigo-500/15 text-indigo-300"
      : "bg-teal-500/15 text-teal-300";
  const showDetail = Boolean(event.detail && event.detail !== event.title);
  const hasLongDetail =
    showDetail && (event.detail.length > 220 || event.detail.split("\n").length > 3);
  const linkLabel =
    linkCount > 0 ? `${linkCount} ${linkCount === 1 ? "link" : "links"}` : "Inspect";

  return (
    <article
      className={`relative rounded-xl border p-4 transition-colors ${
        highlighted
          ? "border-indigo-400/50 bg-indigo-500/10"
          : "border-[var(--surface-border)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]"
      }`}
    >
      <span
        className={`absolute -left-[31px] top-5 h-3 w-3 rounded-full border-2 border-[var(--surface-backdrop)] ${dotTone}`}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Icon className={`h-4 w-4 shrink-0 ${iconTone}`} />
          <span className="truncate text-sm font-medium text-gray-100">{event.title}</span>
        </div>
        <span
          className="shrink-0 text-xs text-[var(--text-subtle)]"
          title={fullTimestamp(event.createdAtMs)}
        >
          {relativeTime(event.createdAtMs)}
        </span>
      </div>
      {event.imageUrl ? (
        <button
          type="button"
          onClick={() => onOpenImage(event.imageUrl ?? "", event.title)}
          className="mt-2.5 block overflow-hidden rounded-xl border border-white/10 bg-black/25"
        >
          <img
            src={resolveMemoryImageUrl(event.imageUrl)}
            alt={event.title}
            loading="lazy"
            className="max-h-44 w-auto max-w-full object-cover transition-opacity hover:opacity-90"
          />
        </button>
      ) : null}
      {showDetail ? (
        <div className="mt-2">
          <p
            className={`whitespace-pre-wrap text-xs leading-5 text-[var(--text-secondary)] ${
              expanded ? "" : "line-clamp-3"
            }`}
          >
            {event.detail}
          </p>
          {hasLongDetail ? (
            <button
              type="button"
              onClick={() => setExpanded((current) => !current)}
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
            >
              {expanded ? (
                <>
                  Show less <ChevronUp className="h-3 w-3" />
                </>
              ) : (
                <>
                  Show more <ChevronDown className="h-3 w-3" />
                </>
              )}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[10px] font-medium uppercase">
          <span className={`rounded px-1.5 py-0.5 ${badgeTone}`}>{event.kind}</span>
          {event.category ? (
            <span className="rounded bg-white/5 px-1.5 py-0.5 text-[var(--text-muted)]">
              {event.category}
            </span>
          ) : null}
          {event.source ? (
            <span className="normal-case text-[var(--text-subtle)]">{event.source}</span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onInspectGraph}
            className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-white/10 hover:text-white"
          >
            <Link2 className="h-3 w-3 text-indigo-400" />
            {linkLabel}
          </button>
          <button
            type="button"
            onClick={onCopy}
            aria-label={`Copy ${event.title}`}
            className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-white/10 hover:text-white"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" /> Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" /> Copy
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}
