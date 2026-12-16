import {
  Brain,
  Crosshair,
  Image as ImageIcon,
  LibraryBig,
  Maximize2,
  Moon,
  Sparkles,
  Tag,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveMemoryImageUrl } from "@/lib/api/memory-images";
import {
  computeConstellationLayout,
  drawNeuralConstellation,
  type GraphEdge,
  type GraphNode,
  type GraphViewport,
  screenToWorld,
  SpatialNodeGrid,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "./graphEngine";

export type { GraphEdge, GraphNode };

const MIN_ZOOM = 0.28;
const MAX_ZOOM = 3.8;

export function MemoryGraph({
  nodes,
  edges,
  selectedId,
  onSelect,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  const [size, setSize] = useState({ width: 900, height: 540 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [showAllLabels, setShowAllLabels] = useState(false);
  const [focusNeighborhoodOnly, setFocusNeighborhoodOnly] = useState(false);
  const [animatePulses, setAnimatePulses] = useState(() => {
    if (typeof window === "undefined") return true;
    return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  const dragRef = useRef<{
    startX: number;
    startY: number;
    panX: number;
    panY: number;
    moved: boolean;
  } | null>(null);

  const positioned = useMemo(() => computeConstellationLayout(nodes, edges), [nodes, edges]);
  const nodeById = useMemo(() => new Map(positioned.map((node) => [node.id, node])), [positioned]);
  const spatialGrid = useMemo(() => new SpatialNodeGrid(positioned), [positioned]);

  const connectedToFocus = useMemo(() => {
    const focus = hoveredId ?? selectedId;
    if (!focus) return null;
    const set = new Set<string>([focus]);
    for (const edge of edges) {
      if (edge.source === focus) set.add(edge.target);
      if (edge.target === focus) set.add(edge.source);
    }
    return set;
  }, [edges, hoveredId, selectedId]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const updateSize = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const cache = imageCacheRef.current;
    for (const node of nodes) {
      if (!node.imageUrl || cache.has(node.imageUrl)) continue;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = resolveMemoryImageUrl(node.imageUrl);
      cache.set(node.imageUrl, img);
    }
  }, [nodes]);

  const viewport = useMemo<GraphViewport>(
    () => ({
      width: size.width,
      height: size.height,
      zoom,
      panX: pan.x,
      panY: pan.y,
    }),
    [pan.x, pan.y, size.height, size.width, zoom]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.floor(size.width * dpr));
    canvas.height = Math.max(1, Math.floor(size.height * dpr));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let frameId = 0;
    const renderFrame = (nowMs: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawNeuralConstellation(ctx, {
        nodes: positioned,
        nodeById,
        edges,
        viewport,
        selectedId,
        hoveredId,
        connectedToFocus,
        focusNeighborhoodOnly,
        showAllLabels,
        timeSec: nowMs / 1000,
        animatePulses,
        imageCache: imageCacheRef.current,
      });
      if (animatePulses) {
        frameId = window.requestAnimationFrame(renderFrame);
      }
    };

    frameId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(frameId);
  }, [
    animatePulses,
    connectedToFocus,
    edges,
    focusNeighborhoodOnly,
    hoveredId,
    nodeById,
    positioned,
    selectedId,
    showAllLabels,
    size.height,
    size.width,
    viewport,
  ]);

  const zoomBy = useCallback((factor: number) => {
    setZoom((prev) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((prev * factor).toFixed(3)))));
  }, []);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setFocusNeighborhoodOnly(false);
  }, []);

  const focusNode = useCallback(
    (id: string) => {
      const target = nodeById.get(id);
      if (!target) return;
      const nextZoom = Math.max(zoom, 1.55);
      setZoom(nextZoom);
      setPan({
        x: -(target.x - WORLD_WIDTH / 2) * nextZoom,
        y: -(target.y - WORLD_HEIGHT / 2) * nextZoom,
      });
    },
    [nodeById, zoom]
  );

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLCanvasElement>) => {
      event.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = event.clientX - rect.left;
      const sy = event.clientY - rect.top;
      const before = screenToWorld(sx, sy, viewport);
      const factor = event.deltaY < 0 ? 1.14 : 0.88;
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((zoom * factor).toFixed(3))));
      const nextPanX = sx - size.width / 2 - (before.x - WORLD_WIDTH / 2) * nextZoom;
      const nextPanY = sy - size.height / 2 - (before.y - WORLD_HEIGHT / 2) * nextZoom;
      setZoom(nextZoom);
      setPan({ x: nextPanX, y: nextPanY });
    },
    [size.height, size.width, viewport, zoom]
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setIsPanning(true);
      dragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        panX: pan.x,
        panY: pan.y,
        moved: false,
      };
    },
    [pan.x, pan.y]
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = event.clientX - rect.left;
      const sy = event.clientY - rect.top;

      if (dragRef.current) {
        const dx = event.clientX - dragRef.current.startX;
        const dy = event.clientY - dragRef.current.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          dragRef.current.moved = true;
        }
        setPan({
          x: dragRef.current.panX + dx,
          y: dragRef.current.panY + dy,
        });
        return;
      }

      const world = screenToWorld(sx, sy, viewport);
      const hit = spatialGrid.findAt(world.x, world.y, zoom);
      const nextId = hit?.id ?? null;
      setHoveredId((prev) => (prev === nextId ? prev : nextId));
    },
    [spatialGrid, viewport, zoom]
  );

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      dragRef.current = null;
      setIsPanning(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (!drag || drag.moved) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const world = screenToWorld(event.clientX - rect.left, event.clientY - rect.top, viewport);
      const hit = spatialGrid.findAt(world.x, world.y, zoom);
      if (hit) {
        onSelectRef.current(hit.id);
      }
    },
    [spatialGrid, viewport, zoom]
  );

  const handleDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const world = screenToWorld(event.clientX - rect.left, event.clientY - rect.top, viewport);
      const hit = spatialGrid.findAt(world.x, world.y, zoom);
      if (hit) {
        onSelectRef.current(hit.id);
        focusNode(hit.id);
      } else {
        resetView();
      }
    },
    [focusNode, resetView, spatialGrid, viewport, zoom]
  );

  const activeNode = useMemo(
    () =>
      (hoveredId ? nodeById.get(hoveredId) : selectedId ? nodeById.get(selectedId) : null) ?? null,
    [hoveredId, nodeById, selectedId]
  );

  const hasImageNodes = useMemo(() => nodes.some((node) => Boolean(node.imageUrl)), [nodes]);
  const isSelected = Boolean(activeNode && activeNode.id === selectedId);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-indigo-500/20 bg-[#05070e] shadow-[0_0_50px_rgba(99,102,241,0.08)]">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-fuchsia-400/50 to-transparent" />

      <div className="pointer-events-none absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#090d1b]/85 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur-md">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-2 w-2 rounded-full bg-indigo-400 shadow-[0_0_8px_#818cf8]" />
            <LibraryBig className="h-3 w-3 text-indigo-400" />
            Skill
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            <Brain className="h-3 w-3 text-emerald-400" />
            Memory
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-2 w-2 rounded-full bg-fuchsia-400 shadow-[0_0_8px_#e879f9]" />
            <Moon className="h-3 w-3 text-fuchsia-400" />
            Dream insight
          </span>
          {hasImageNodes ? (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="h-2 w-2 rounded-full border border-amber-400 bg-sky-400" />
              <ImageIcon className="h-3 w-3 text-amber-300" />
              Visual
            </span>
          ) : null}
          <span className="h-3 w-px bg-white/10" />
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-fuchsia-300">
            <span className="h-0.5 w-3 rounded-full bg-fuchsia-400 shadow-[0_0_6px_#e879f9]" />
            Dream link
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sky-300">
            <span className="h-0.5 w-3 rounded-full bg-sky-400/80" />
            Topic link
          </span>
        </div>
      </div>

      <div className="absolute right-3 top-3 z-20 flex items-center gap-1 rounded-xl border border-white/10 bg-[#090d1b]/88 p-1 backdrop-blur-md">
        <span className="hidden px-2 text-[11px] font-medium tabular-nums text-slate-400 sm:inline">
          {nodes.length.toLocaleString()} nodes · {edges.length.toLocaleString()} links
        </span>
        <span className="hidden h-4 w-px bg-white/10 sm:inline-block" />
        <button
          type="button"
          onClick={() => zoomBy(1.22)}
          aria-label="Zoom in graph"
          title="Zoom in"
          className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[3.1rem] text-center text-[11px] font-medium tabular-nums text-slate-300">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => zoomBy(0.82)}
          aria-label="Zoom out graph"
          title="Zoom out"
          className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          aria-label="Reset graph view"
          title="Reset constellation view"
          className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setFocusNeighborhoodOnly((prev) => !prev)}
          disabled={!selectedId}
          aria-label="Isolate selected neighborhood"
          aria-pressed={focusNeighborhoodOnly}
          title={
            selectedId
              ? "Isolate selected neighborhood"
              : "Select a node to isolate its neighborhood"
          }
          className={`rounded-lg p-1.5 transition-colors disabled:opacity-40 ${
            focusNeighborhoodOnly
              ? "bg-fuchsia-500/25 text-fuchsia-200"
              : "text-slate-300 hover:bg-white/10 hover:text-white"
          }`}
        >
          <Crosshair className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setAnimatePulses((prev) => !prev)}
          aria-label="Toggle neural pulse animation"
          aria-pressed={animatePulses}
          title="Toggle neural pulses"
          className={`rounded-lg p-1.5 transition-colors ${
            animatePulses
              ? "bg-indigo-500/25 text-indigo-200"
              : "text-slate-300 hover:bg-white/10 hover:text-white"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setShowAllLabels((prev) => !prev)}
          aria-label="Toggle all graph labels"
          aria-pressed={showAllLabels}
          title="Toggle labels"
          className={`rounded-lg p-1.5 transition-colors ${
            showAllLabels
              ? "bg-sky-500/25 text-sky-200"
              : "text-slate-300 hover:bg-white/10 hover:text-white"
          }`}
        >
          <Tag className="h-3.5 w-3.5" />
        </button>
      </div>

      <div ref={containerRef} className="relative h-[560px] w-full">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="Neural memory and skill constellation graph"
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            if (!dragRef.current) setHoveredId(null);
          }}
          onDoubleClick={handleDoubleClick}
          className={`block h-full w-full select-none ${
            isPanning ? "cursor-grabbing" : hoveredId ? "cursor-pointer" : "cursor-grab"
          }`}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#080b16]/90 px-4 py-2.5 text-xs">
        {activeNode ? (
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-pressed={isSelected}
              onClick={() => focusNode(activeNode.id)}
              className="inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-white/5"
              title="Click to center and zoom on node"
            >
              {activeNode.kind === "dream" ? (
                <Moon className="h-3.5 w-3.5 shrink-0 text-fuchsia-400" />
              ) : activeNode.kind === "memory" ? (
                <Brain className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <LibraryBig className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
              )}
              <span className="truncate font-medium text-slate-100">{activeNode.title}</span>
            </button>
            <span className="shrink-0 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300">
              {activeNode.category}
            </span>
          </div>
        ) : (
          <span className="text-slate-400">
            Click a node to inspect · Double-click to zoom in · Drag to pan · Scroll to zoom
          </span>
        )}
        <span className="shrink-0 tabular-nums text-slate-400">
          {activeNode
            ? `${activeNode.degree} ${activeNode.degree === 1 ? "connection" : "connections"}`
            : `${nodes.length.toLocaleString()} nodes · ${edges.length.toLocaleString()} links`}
        </span>
      </div>
    </div>
  );
}
