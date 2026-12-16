import { Brain, LibraryBig, Maximize2, Moon, Tag, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface GraphNode {
  id: string;
  kind: "skill" | "memory" | "dream";
  title: string;
  category: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  weight: number;
  kind: "category" | "topic" | "dream";
  reason?: string;
}

interface Positioned extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  degree: number;
}

const WIDTH = 820;
const HEIGHT = 520;
const MIN_ZOOM = 0.65;
const MAX_ZOOM = 2.6;

function seededRandom(seed: number): () => number {
  let value = seed % 2147483647;
  if (value <= 0) value += 2147483646;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

function hashId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) + 1;
}

function layout(nodes: GraphNode[], edges: GraphEdge[]): Positioned[] {
  const rand = seededRandom(nodes.length * 97 + edges.length * 13 + 1);
  const degree = new Map<string, number>();
  for (const edge of edges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  const positioned: Positioned[] = nodes.map((node) => {
    const angle = (hashId(`${node.category}:${node.id}`) % 360) * (Math.PI / 180);
    const radius = 70 + rand() * 175;
    return {
      ...node,
      x: WIDTH / 2 + Math.cos(angle) * radius,
      y: HEIGHT / 2 + Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
      degree: degree.get(node.id) ?? 0,
    };
  });
  const index = new Map(positioned.map((node) => [node.id, node]));

  const margin = 46;
  for (let iteration = 0; iteration < 340; iteration += 1) {
    const cooling = 1 - iteration / 340;
    for (let i = 0; i < positioned.length; i += 1) {
      for (let j = i + 1; j < positioned.length; j += 1) {
        const a = positioned[i];
        const b = positioned[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 0.01) {
          dx = rand() - 0.5;
          dy = rand() - 0.5;
          distSq = 0.01;
        }
        const force = 5200 / distSq;
        const dist = Math.sqrt(distSq);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
    }
    for (const edge of edges) {
      const a = index.get(edge.source);
      const b = index.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const target = edge.kind === "dream" ? 80 : edge.kind === "topic" ? 88 : 118;
      const spring = (dist - target) * 0.017;
      const fx = (dx / dist) * spring;
      const fy = (dy / dist) * spring;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }
    const centerPull = 0.0036;
    const wallForce = 96;
    for (const node of positioned) {
      node.vx += (WIDTH / 2 - node.x) * centerPull;
      node.vy += (HEIGHT / 2 - node.y) * centerPull;
      node.vx += wallForce / Math.max(12, node.x - margin);
      node.vx -= wallForce / Math.max(12, WIDTH - margin - node.x);
      node.vy += wallForce / Math.max(12, node.y - margin);
      node.vy -= wallForce / Math.max(12, HEIGHT - margin - node.y);
      node.vx *= 0.88;
      node.vy *= 0.88;
      node.x += node.vx * cooling;
      node.y += node.vy * cooling;
      if (node.x < margin) {
        node.x = margin;
        node.vx = Math.abs(node.vx) * 0.3;
      } else if (node.x > WIDTH - margin) {
        node.x = WIDTH - margin;
        node.vx = -Math.abs(node.vx) * 0.3;
      }
      if (node.y < margin) {
        node.y = margin;
        node.vy = Math.abs(node.vy) * 0.3;
      } else if (node.y > HEIGHT - margin) {
        node.y = HEIGHT - margin;
        node.vy = -Math.abs(node.vy) * 0.3;
      }
    }
  }
  return positioned;
}

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100));
}

export function MemoryGraph({
  nodes,
  edges,
  selectedId = null,
  onSelect,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showAllLabels, setShowAllLabels] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const movedDuringDragRef = useRef(false);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  const positioned = useMemo(() => layout(nodes, edges), [nodes, edges]);
  const index = useMemo(() => new Map(positioned.map((node) => [node.id, node])), [positioned]);

  const activeFocusId = hovered ?? selectedId;

  const connectedIds = useMemo(() => {
    if (!activeFocusId) return null;
    const set = new Set<string>([activeFocusId]);
    for (const edge of edges) {
      if (edge.source === activeFocusId) set.add(edge.target);
      if (edge.target === activeFocusId) set.add(edge.source);
    }
    return set;
  }, [activeFocusId, edges]);

  const resetViewport = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onSelectRef.current?.(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId]);

  if (nodes.length === 0) return null;

  const focusedNode = activeFocusId ? index.get(activeFocusId) : null;
  const focusedNeighborCount = connectedIds ? Math.max(0, connectedIds.size - 1) : 0;

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-panel)] shadow-inner"
      onWheel={(event) => {
        event.preventDefault();
        const delta = event.deltaY < 0 ? 0.16 : -0.16;
        setZoom((current) => clampZoom(current + delta));
      }}
      onPointerDown={(event) => {
        if ((event.target as HTMLElement | null)?.closest("[data-graph-node='true']")) return;
        if ((event.target as HTMLElement | null)?.closest("button")) return;
        dragOriginRef.current = {
          x: event.clientX,
          y: event.clientY,
          panX: pan.x,
          panY: pan.y,
        };
        movedDuringDragRef.current = false;
        setIsDragging(true);
      }}
      onPointerMove={(event) => {
        const origin = dragOriginRef.current;
        if (!origin) return;
        const dx = event.clientX - origin.x;
        const dy = event.clientY - origin.y;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          movedDuringDragRef.current = true;
        }
        setPan({ x: origin.panX + dx / zoom, y: origin.panY + dy / zoom });
      }}
      onPointerUp={() => {
        if (!movedDuringDragRef.current && dragOriginRef.current && selectedId) {
          onSelect?.(null);
        }
        dragOriginRef.current = null;
        setIsDragging(false);
      }}
      onPointerLeave={() => {
        dragOriginRef.current = null;
        setIsDragging(false);
      }}
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className={`h-[480px] w-full select-none ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
        aria-label="Memory and skill relationship graph"
      >
        <defs>
          <radialGradient id="graph-glow" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="rgba(124,123,240,0.18)" />
            <stop offset="60%" stopColor="rgba(56,189,180,0.06)" />
            <stop offset="100%" stopColor="rgba(124,123,240,0)" />
          </radialGradient>
          <pattern id="graph-grid" width="32" height="32" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.8" fill="rgba(148,163,184,0.14)" />
          </pattern>
        </defs>
        <rect x={0} y={0} width={WIDTH} height={HEIGHT} fill="url(#graph-grid)" />
        <rect x={0} y={0} width={WIDTH} height={HEIGHT} fill="url(#graph-glow)" />

        <g
          transform={`translate(${WIDTH / 2}, ${HEIGHT / 2}) scale(${zoom}) translate(${-WIDTH / 2 + pan.x}, ${-HEIGHT / 2 + pan.y})`}
        >
          {edges.map((edge) => {
            const a = index.get(edge.source);
            const b = index.get(edge.target);
            if (!a || !b) return null;
            const active =
              !connectedIds || (connectedIds.has(edge.source) && connectedIds.has(edge.target));
            const isDream = edge.kind === "dream";
            const isTopic = edge.kind === "topic";
            const strokeColor = isDream
              ? "rgb(192,132,252)"
              : isTopic
                ? "rgb(129,140,248)"
                : "rgb(148,163,184)";
            const strokeWidth = isDream
              ? Math.min(3, 1.6 + Math.max(0, edge.weight - 1) * 0.35)
              : isTopic
                ? Math.min(2.6, 1.2 + Math.max(0, edge.weight - 1) * 0.35)
                : 1;
            return (
              <line
                key={`${edge.source}->${edge.target}:${edge.kind}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={strokeColor}
                strokeDasharray={isTopic || isDream ? undefined : "3 3"}
                strokeOpacity={active ? (isDream ? 0.78 : isTopic ? 0.62 : 0.34) : 0.07}
                strokeWidth={active && activeFocusId ? strokeWidth + 0.4 : strokeWidth}
              />
            );
          })}
          {positioned.map((node) => {
            const isSelected = node.id === selectedId;
            const isHovered = node.id === hovered;
            const active = !connectedIds || connectedIds.has(node.id);
            const radius = 5.5 + Math.min(7, node.degree * 0.9);
            const isSkill = node.kind === "skill";
            const isDream = node.kind === "dream";
            const fill = isDream
              ? "rgb(192,132,252)"
              : isSkill
                ? "rgb(129,140,248)"
                : "rgb(45,212,191)";
            const showLabel =
              showAllLabels ||
              isSelected ||
              isHovered ||
              (activeFocusId !== null && active && (connectedIds?.size ?? 0) <= 10) ||
              node.degree >= 5;
            const labelText = node.title.length > 26 ? `${node.title.slice(0, 25)}…` : node.title;
            const pillWidth = Math.max(44, labelText.length * 6.3 + 12);

            return (
              <g
                key={node.id}
                data-graph-node="true"
                transform={`translate(${node.x}, ${node.y})`}
                opacity={active ? 1 : 0.2}
                onMouseEnter={() => setHovered(node.id)}
                onMouseLeave={() => setHovered(null)}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect?.(isSelected ? null : node.id);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect?.(isSelected ? null : node.id);
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label={`${node.kind}: ${node.title}`}
                aria-pressed={isSelected}
                className="cursor-pointer outline-none"
              >
                {(isSelected || isHovered) && (
                  <circle
                    r={radius + 6}
                    fill={fill}
                    fillOpacity={isSelected ? 0.22 : 0.14}
                    stroke={fill}
                    strokeOpacity={isSelected ? 0.85 : 0.45}
                    strokeWidth={1.2}
                  />
                )}
                <circle
                  r={radius}
                  fill={fill}
                  stroke={isSelected ? "#ffffff" : "var(--surface-panel)"}
                  strokeWidth={isSelected ? 2 : 1.5}
                />
                {showLabel && (
                  <g
                    transform={`translate(${radius + 6}, -9)`}
                    className="pointer-events-none select-none"
                  >
                    <rect
                      x={0}
                      y={0}
                      width={pillWidth}
                      height={18}
                      rx={5}
                      fill="rgba(10,12,20,0.82)"
                      stroke={isSelected ? fill : "rgba(255,255,255,0.12)"}
                      strokeWidth={0.8}
                    />
                    <text
                      x={6}
                      y={12.5}
                      fontSize={10.5}
                      fill="#e2e8f0"
                      fontWeight={isSelected ? 600 : 400}
                    >
                      {labelText}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-1.5 rounded-xl border border-white/10 bg-[var(--surface-backdrop)]/85 px-3 py-2 text-[11px] backdrop-blur-md">
        <span className="flex items-center gap-2 text-[var(--text-secondary)]">
          <LibraryBig className="h-3.5 w-3.5 text-indigo-400" /> Skill
        </span>
        <span className="flex items-center gap-2 text-[var(--text-secondary)]">
          <Brain className="h-3.5 w-3.5 text-teal-400" /> Memory
        </span>
        <span className="flex items-center gap-2 text-[var(--text-secondary)]">
          <Moon className="h-3.5 w-3.5 text-purple-400" /> Dream insight
        </span>
        <span className="mt-0.5 flex items-center gap-2 border-t border-white/10 pt-1.5 text-[10px] text-[var(--text-muted)]">
          <span className="inline-block h-0.5 w-3.5 rounded bg-purple-400" /> Dream link
        </span>
        <span className="flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
          <span className="inline-block h-0.5 w-3.5 rounded bg-indigo-400" /> Topic link
        </span>
        <span className="flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
          <span className="inline-block w-3.5 border-t border-dashed border-slate-400" /> Category
          link
        </span>
      </div>

      <div className="absolute right-3 top-3 flex items-center gap-1 rounded-xl border border-white/10 bg-[var(--surface-backdrop)]/85 p-1 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setZoom((current) => clampZoom(current + 0.25))}
          aria-label="Zoom in graph"
          title="Zoom in"
          className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-white/10 hover:text-white"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[40px] text-center text-[11px] tabular-nums text-[var(--text-secondary)]">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((current) => clampZoom(current - 0.25))}
          aria-label="Zoom out graph"
          title="Zoom out"
          className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-white/10 hover:text-white"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={resetViewport}
          aria-label="Reset graph view"
          title="Reset view"
          className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-white/10 hover:text-white"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setShowAllLabels((current) => !current)}
          aria-label="Toggle all graph labels"
          aria-pressed={showAllLabels}
          title={showAllLabels ? "Show key labels only" : "Show all labels"}
          className={`rounded-lg p-1.5 transition-colors ${
            showAllLabels
              ? "bg-[rgba(var(--accent-primary),0.25)] text-indigo-300"
              : "text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
          }`}
        >
          <Tag className="h-3.5 w-3.5" />
        </button>
      </div>

      {focusedNode ? (
        <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[var(--surface-backdrop)]/90 px-3 py-2 text-xs backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2">
            {focusedNode.kind === "dream" ? (
              <Moon className="h-3.5 w-3.5 shrink-0 text-purple-400" />
            ) : focusedNode.kind === "skill" ? (
              <LibraryBig className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
            ) : (
              <Brain className="h-3.5 w-3.5 shrink-0 text-teal-400" />
            )}
            <span className="truncate font-medium text-gray-100">{focusedNode.title}</span>
            {focusedNode.category ? (
              <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                {focusedNode.category}
              </span>
            ) : null}
          </div>
          <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
            {focusedNeighborCount} {focusedNeighborCount === 1 ? "connection" : "connections"}
          </span>
        </div>
      ) : (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-[var(--surface-backdrop)]/75 px-2.5 py-1 text-[11px] text-[var(--text-muted)] backdrop-blur">
          Click a node to inspect · Drag to pan · Scroll to zoom
        </div>
      )}
    </div>
  );
}
