export interface GraphNode {
  id: string;
  kind: "skill" | "memory" | "dream";
  title: string;
  category: string;
  imageUrl?: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  weight: number;
  kind: "category" | "topic" | "dream";
  reason?: string;
}

export interface PositionedNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  degree: number;
  radius: number;
  phase: number;
}

export interface GraphViewport {
  width: number;
  height: number;
  zoom: number;
  panX: number;
  panY: number;
}

export interface ConstellationRenderState {
  nodes: PositionedNode[];
  nodeById: Map<string, PositionedNode>;
  edges: GraphEdge[];
  viewport: GraphViewport;
  selectedId: string | null;
  hoveredId: string | null;
  connectedToFocus: Set<string> | null;
  focusNeighborhoodOnly: boolean;
  showAllLabels: boolean;
  timeSec: number;
  animatePulses: boolean;
  imageCache: Map<string, HTMLImageElement>;
}

export const WORLD_WIDTH = 1200;
export const WORLD_HEIGHT = 760;

const CELL_SIZE = 54;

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

function nodeRadiusFor(node: GraphNode, degree: number, totalNodes: number): number {
  const scale = totalNodes > 1000 ? 0.68 : totalNodes > 350 ? 0.82 : 1;
  const base = node.kind === "dream" ? 10 : node.imageUrl ? 9 : node.kind === "memory" ? 7.2 : 6.2;
  return Math.min(18, (base + Math.sqrt(degree) * 2.1) * scale);
}

export function computeConstellationLayout(
  nodes: GraphNode[],
  edges: GraphEdge[]
): PositionedNode[] {
  const n = nodes.length;
  if (n === 0) return [];

  const degree = new Map<string, number>();
  for (const edge of edges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }

  const cx = WORLD_WIDTH / 2;
  const cy = WORLD_HEIGHT / 2;
  const rand = seededRandom(n * 97 + edges.length * 13 + 7);

  if (n > 220) {
    return computeLargeGalaxyLayout(nodes, edges, degree, cx, cy);
  }

  const categories = Array.from(new Set(nodes.map((node) => node.category || "general"))).sort();
  const categoryAngle = new Map<string, number>();
  categories.forEach((cat, idx) => {
    categoryAngle.set(cat, (idx / Math.max(1, categories.length)) * Math.PI * 2);
  });

  const positioned: PositionedNode[] = nodes.map((node) => {
    const deg = degree.get(node.id) ?? 0;
    const baseAngle = categoryAngle.get(node.category || "general") ?? 0;
    const jitterAngle = ((hashId(node.id) % 1000) / 1000 - 0.5) * 0.95;
    const angle = baseAngle + jitterAngle;
    const ring =
      node.kind === "dream"
        ? 55 + rand() * 85
        : node.kind === "memory"
          ? 125 + rand() * 145
          : 185 + rand() * 165;
    return {
      ...node,
      x: cx + Math.cos(angle) * ring,
      y: cy + Math.sin(angle) * ring * 0.72,
      vx: 0,
      vy: 0,
      degree: deg,
      radius: nodeRadiusFor(node, deg, n),
      phase: (hashId(node.id) % 628) / 100,
    };
  });

  const index = new Map(positioned.map((node) => [node.id, node]));
  const iterations = n > 120 ? 130 : 180;
  const maxRadiusX = WORLD_WIDTH * 0.44;
  const maxRadiusY = WORLD_HEIGHT * 0.43;

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const cooling = 1 - iteration / iterations;
    for (let i = 0; i < positioned.length; i += 1) {
      const a = positioned[i];
      for (let j = i + 1; j < positioned.length; j += 1) {
        const b = positioned[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (rand() - 0.5) * 2;
          dy = (rand() - 0.5) * 2;
          distSq = 1;
        }
        if (distSq > 90000) continue;
        const force = 3200 / distSq;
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
      const target = edge.kind === "dream" ? 95 : edge.kind === "topic" ? 115 : 148;
      const pull = (dist - target) * (edge.kind === "dream" ? 0.036 : 0.024);
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    for (const node of positioned) {
      const gravityStrength =
        node.kind === "dream" ? 0.022 : node.kind === "memory" ? 0.012 : 0.009;
      node.vx += (cx - node.x) * gravityStrength;
      node.vy += (cy - node.y) * gravityStrength;

      node.vx *= 0.82;
      node.vy *= 0.82;
      const maxStep = 20 * cooling + 1.4;
      const step = Math.hypot(node.vx, node.vy);
      if (step > maxStep) {
        node.vx = (node.vx / step) * maxStep;
        node.vy = (node.vy / step) * maxStep;
      }
      node.x += node.vx;
      node.y += node.vy;

      const rx = (node.x - cx) / maxRadiusX;
      const ry = (node.y - cy) / maxRadiusY;
      const radial = Math.hypot(rx, ry);
      if (radial > 1) {
        node.x = cx + (rx / radial) * maxRadiusX;
        node.y = cy + (ry / radial) * maxRadiusY;
      }
    }
  }

  return positioned;
}

function computeLargeGalaxyLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  degree: Map<string, number>,
  cx: number,
  cy: number
): PositionedNode[] {
  const n = nodes.length;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const dreams: GraphNode[] = [];
  const memories: GraphNode[] = [];
  const skills: GraphNode[] = [];

  for (const node of nodes) {
    if (node.kind === "dream") dreams.push(node);
    else if (node.kind === "memory") memories.push(node);
    else skills.push(node);
  }

  const ordered = [...dreams, ...memories, ...skills];
  const worldScale = Math.min(2.6, Math.max(1, Math.sqrt(n / 220)));
  const maxRx = WORLD_WIDTH * 0.44 * worldScale;
  const maxRy = WORLD_HEIGHT * 0.44 * worldScale;

  const positioned: PositionedNode[] = ordered.map((node, idx) => {
    const deg = degree.get(node.id) ?? 0;
    const t = (idx + 0.5) / n;
    const radialFactor = Math.sqrt(t);
    const angle = idx * goldenAngle + (hashId(node.category) % 12) * 0.08;
    const x = cx + Math.cos(angle) * radialFactor * maxRx;
    const y = cy + Math.sin(angle) * radialFactor * maxRy;
    return {
      ...node,
      x,
      y,
      vx: 0,
      vy: 0,
      degree: deg,
      radius: nodeRadiusFor(node, deg, n),
      phase: (hashId(node.id) % 628) / 100,
    };
  });

  const index = new Map(positioned.map((node) => [node.id, node]));
  for (let pass = 0; pass < 6; pass += 1) {
    for (const edge of edges) {
      const a = index.get(edge.source);
      const b = index.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const factor = edge.kind === "dream" ? 0.08 : 0.03;
      const pull = (dist - 88) * factor;
      a.x += (dx / dist) * pull * 0.25;
      a.y += (dy / dist) * pull * 0.25;
      b.x -= (dx / dist) * pull * 0.25;
      b.y -= (dy / dist) * pull * 0.25;
    }
  }

  return positioned;
}

export class SpatialNodeGrid {
  private cells = new Map<string, PositionedNode[]>();

  constructor(nodes: PositionedNode[]) {
    for (const node of nodes) {
      const gx = Math.floor(node.x / CELL_SIZE);
      const gy = Math.floor(node.y / CELL_SIZE);
      const key = `${gx}:${gy}`;
      let list = this.cells.get(key);
      if (!list) {
        list = [];
        this.cells.set(key, list);
      }
      list.push(node);
    }
  }

  findAt(worldX: number, worldY: number, zoom: number): PositionedNode | null {
    const gx = Math.floor(worldX / CELL_SIZE);
    const gy = Math.floor(worldY / CELL_SIZE);
    const hitPadding = Math.max(8, 12 / Math.max(0.35, zoom));
    let best: PositionedNode | null = null;
    let bestDistSq = Number.POSITIVE_INFINITY;

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const list = this.cells.get(`${gx + dx}:${gy + dy}`);
        if (!list) continue;
        for (const node of list) {
          const distSq = (node.x - worldX) ** 2 + (node.y - worldY) ** 2;
          const threshold = (node.radius + hitPadding) ** 2;
          if (distSq <= threshold && distSq < bestDistSq) {
            best = node;
            bestDistSq = distSq;
          }
        }
      }
    }
    return best;
  }
}

export function screenToWorld(
  screenX: number,
  screenY: number,
  viewport: GraphViewport
): { x: number; y: number } {
  const worldX = (screenX - viewport.width / 2 - viewport.panX) / viewport.zoom + WORLD_WIDTH / 2;
  const worldY = (screenY - viewport.height / 2 - viewport.panY) / viewport.zoom + WORLD_HEIGHT / 2;
  return { x: worldX, y: worldY };
}

function worldToScreen(
  worldX: number,
  worldY: number,
  viewport: GraphViewport
): { x: number; y: number } {
  return {
    x: (worldX - WORLD_WIDTH / 2) * viewport.zoom + viewport.width / 2 + viewport.panX,
    y: (worldY - WORLD_HEIGHT / 2) * viewport.zoom + viewport.height / 2 + viewport.panY,
  };
}

function edgeControlPoint(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  curveFactor: number
): { cx: number; cy: number } {
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const dx = bx - ax;
  const dy = by - ay;
  return {
    cx: mx - dy * curveFactor,
    cy: my + dx * curveFactor,
  };
}

function pointOnQuadratic(
  ax: number,
  ay: number,
  cx: number,
  cy: number,
  bx: number,
  by: number,
  t: number
): { x: number; y: number } {
  const mt = 1 - t;
  return {
    x: mt * mt * ax + 2 * mt * t * cx + t * t * bx,
    y: mt * mt * ay + 2 * mt * t * cy + t * t * by,
  };
}

function nodeColors(node: PositionedNode): { core: string; glow: string; ring: string } {
  if (node.kind === "dream") {
    return { core: "#e879f9", glow: "rgba(192, 132, 252, 0.52)", ring: "#c084fc" };
  }
  if (node.kind === "memory" && node.imageUrl) {
    return { core: "#38bdf8", glow: "rgba(56, 189, 248, 0.45)", ring: "#fbbf24" };
  }
  if (node.kind === "memory") {
    return { core: "#34d399", glow: "rgba(16, 185, 129, 0.42)", ring: "#10b981" };
  }
  return { core: "#818cf8", glow: "rgba(99, 102, 241, 0.36)", ring: "#6366f1" };
}

function drawBackdrop(ctx: CanvasRenderingContext2D, viewport: GraphViewport): void {
  const { width, height } = viewport;
  const bg = ctx.createRadialGradient(
    width * 0.5,
    height * 0.46,
    24,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.78
  );
  bg.addColorStop(0, "#10172d");
  bg.addColorStop(0.45, "#090d1b");
  bg.addColorStop(1, "#05070e");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const nebulaA = ctx.createRadialGradient(
    width * 0.25,
    height * 0.3,
    10,
    width * 0.25,
    height * 0.3,
    width * 0.38
  );
  nebulaA.addColorStop(0, "rgba(168, 85, 247, 0.11)");
  nebulaA.addColorStop(1, "rgba(168, 85, 247, 0)");
  ctx.fillStyle = nebulaA;
  ctx.fillRect(0, 0, width, height);

  const nebulaB = ctx.createRadialGradient(
    width * 0.78,
    height * 0.68,
    10,
    width * 0.78,
    height * 0.68,
    width * 0.35
  );
  nebulaB.addColorStop(0, "rgba(16, 185, 129, 0.08)");
  nebulaB.addColorStop(1, "rgba(16, 185, 129, 0)");
  ctx.fillStyle = nebulaB;
  ctx.fillRect(0, 0, width, height);

  const center = worldToScreen(WORLD_WIDTH / 2, WORLD_HEIGHT / 2, viewport);
  ctx.save();
  ctx.strokeStyle = "rgba(148, 163, 184, 0.065)";
  ctx.lineWidth = 1;
  for (const radius of [120, 240, 360, 480]) {
    ctx.beginPath();
    ctx.arc(center.x, center.y, radius * viewport.zoom, 0, Math.PI * 2);
    ctx.stroke();
  }

  const gridStep = Math.max(28, 48 * viewport.zoom);
  const offsetX = ((center.x % gridStep) + gridStep) % gridStep;
  const offsetY = ((center.y % gridStep) + gridStep) % gridStep;
  ctx.fillStyle = "rgba(148, 163, 184, 0.12)";
  for (let x = offsetX; x < width; x += gridStep) {
    for (let y = offsetY; y < height; y += gridStep) {
      ctx.fillRect(x, y, 1.2, 1.2);
    }
  }
  ctx.restore();
}

function drawEdges(ctx: CanvasRenderingContext2D, state: ConstellationRenderState): void {
  const {
    edges,
    nodeById,
    viewport,
    selectedId,
    hoveredId,
    focusNeighborhoodOnly,
    timeSec,
    animatePulses,
  } = state;
  const activeId = hoveredId ?? selectedId;
  const margin = 90;

  ctx.save();
  for (let idx = 0; idx < edges.length; idx += 1) {
    const edge = edges[idx];
    const a = nodeById.get(edge.source);
    const b = nodeById.get(edge.target);
    if (!a || !b) continue;

    const pA = worldToScreen(a.x, a.y, viewport);
    const pB = worldToScreen(b.x, b.y, viewport);
    if (
      (pA.x < -margin && pB.x < -margin) ||
      (pA.x > viewport.width + margin && pB.x > viewport.width + margin) ||
      (pA.y < -margin && pB.y < -margin) ||
      (pA.y > viewport.height + margin && pB.y > viewport.height + margin)
    ) {
      continue;
    }

    const touchesActive =
      activeId !== null && (edge.source === activeId || edge.target === activeId);
    if (focusNeighborhoodOnly && activeId && !touchesActive) continue;

    const dimmed = activeId !== null && !touchesActive;
    const curve = edge.kind === "dream" ? 0.14 : 0.08;
    const cp = edgeControlPoint(pA.x, pA.y, pB.x, pB.y, idx % 2 === 0 ? curve : -curve);

    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y);
    ctx.quadraticCurveTo(cp.cx, cp.cy, pB.x, pB.y);

    if (edge.kind === "dream") {
      ctx.setLineDash([]);
      ctx.strokeStyle = dimmed
        ? "rgba(192, 132, 252, 0.14)"
        : touchesActive
          ? "rgba(232, 121, 249, 0.92)"
          : "rgba(192, 132, 252, 0.56)";
      ctx.lineWidth = touchesActive ? 2.4 : 1.5;
      ctx.stroke();

      if (animatePulses && !dimmed) {
        const t = (timeSec * 0.34 + idx * 0.19) % 1;
        const pulse = pointOnQuadratic(pA.x, pA.y, cp.cx, cp.cy, pB.x, pB.y, t);
        const grad = ctx.createRadialGradient(pulse.x, pulse.y, 0.5, pulse.x, pulse.y, 6);
        grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
        grad.addColorStop(0.45, "rgba(232, 121, 249, 0.78)");
        grad.addColorStop(1, "rgba(192, 132, 252, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(pulse.x, pulse.y, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (edge.kind === "topic") {
      ctx.setLineDash([]);
      ctx.strokeStyle = dimmed
        ? "rgba(129, 140, 248, 0.06)"
        : touchesActive
          ? "rgba(56, 189, 248, 0.85)"
          : "rgba(129, 140, 248, 0.24)";
      ctx.lineWidth = touchesActive ? 1.9 : 1;
      ctx.stroke();
    } else {
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = dimmed
        ? "rgba(148, 163, 184, 0.04)"
        : touchesActive
          ? "rgba(165, 180, 252, 0.65)"
          : "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = touchesActive ? 1.4 : 0.85;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawRoundedLabel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  accent: string,
  prominent: boolean
): void {
  ctx.save();
  ctx.font = prominent
    ? "600 11.5px ui-sans-serif, system-ui, sans-serif"
    : "500 10.5px ui-sans-serif, system-ui, sans-serif";
  const label = text.length > 32 ? `${text.slice(0, 31)}…` : text;
  const metrics = ctx.measureText(label);
  const padX = 8;
  const boxW = metrics.width + padX * 2;
  const boxH = prominent ? 22 : 19;
  const rx = x - boxW / 2;
  const ry = y - boxH;

  ctx.fillStyle = prominent ? "rgba(9, 13, 27, 0.94)" : "rgba(9, 13, 27, 0.78)";
  ctx.strokeStyle = prominent ? accent : "rgba(148, 163, 184, 0.28)";
  ctx.lineWidth = prominent ? 1.2 : 0.8;
  ctx.beginPath();
  ctx.roundRect(rx, ry, boxW, boxH, 7);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = prominent ? "#f8fafc" : "#cbd5e1";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x, ry + boxH / 2 + 0.5);
  ctx.restore();
}

function drawNodes(ctx: CanvasRenderingContext2D, state: ConstellationRenderState): void {
  const {
    nodes,
    viewport,
    selectedId,
    hoveredId,
    connectedToFocus,
    focusNeighborhoodOnly,
    showAllLabels,
    timeSec,
    animatePulses,
    imageCache,
  } = state;
  const activeId = hoveredId ?? selectedId;
  const margin = 48;
  const labelQueue: Array<{
    node: PositionedNode;
    x: number;
    y: number;
    r: number;
    prominent: boolean;
    accent: string;
  }> = [];
  const largeGraph = nodes.length > 400;

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    const p = worldToScreen(node.x, node.y, viewport);
    if (
      p.x < -margin ||
      p.x > viewport.width + margin ||
      p.y < -margin ||
      p.y > viewport.height + margin
    ) {
      continue;
    }

    const isSelected = node.id === selectedId;
    const isHovered = node.id === hoveredId;
    const isConnected = connectedToFocus === null || connectedToFocus.has(node.id);
    if (focusNeighborhoodOnly && activeId && !isConnected) continue;

    const dimmed = activeId !== null && !isConnected;
    const colors = nodeColors(node);
    const r = Math.max(2.6, node.radius * Math.pow(viewport.zoom, 0.55));

    ctx.save();
    ctx.globalAlpha = dimmed ? 0.14 : 1;

    if (!largeGraph || isSelected || isHovered || node.kind === "dream" || node.imageUrl) {
      const haloRadius = r * (isSelected || isHovered ? 3.2 : node.kind === "dream" ? 2.6 : 2.1);
      const glow = ctx.createRadialGradient(p.x, p.y, r * 0.25, p.x, p.y, haloRadius);
      glow.addColorStop(0, colors.glow);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, haloRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    if (node.kind === "dream" && !dimmed) {
      const pulseR = r + 4 + (animatePulses ? Math.sin(timeSec * 2.4 + node.phase) * 2.2 : 1.5);
      ctx.strokeStyle = "rgba(232, 121, 249, 0.55)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, pulseR, 0, Math.PI * 2);
      ctx.stroke();
    }

    const img = node.imageUrl ? imageCache.get(node.imageUrl) : undefined;
    if (img && img.complete && img.naturalWidth > 0 && r >= 5.5) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, p.x - r, p.y - r, r * 2, r * 2);
      ctx.restore();
      ctx.strokeStyle = colors.ring;
      ctx.lineWidth = isSelected || isHovered ? 2.4 : 1.7;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = colors.core;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
      ctx.beginPath();
      ctx.arc(p.x - r * 0.25, p.y - r * 0.25, Math.max(1, r * 0.28), 0, Math.PI * 2);
      ctx.fill();
    }

    if (isSelected || isHovered) {
      const reticleR = r + 7.5;
      const rot = animatePulses ? timeSec * 0.7 : 0;
      ctx.strokeStyle = isSelected ? "#f8fafc" : colors.ring;
      ctx.lineWidth = 1.6;
      for (let seg = 0; seg < 4; seg += 1) {
        const start = rot + seg * (Math.PI / 2) + 0.22;
        const end = start + Math.PI / 2 - 0.44;
        ctx.beginPath();
        ctx.arc(p.x, p.y, reticleR, start, end);
        ctx.stroke();
      }
    }

    ctx.restore();

    const shouldLabel =
      isSelected ||
      isHovered ||
      (activeId !== null && isConnected && nodes.length <= 160) ||
      (showAllLabels && nodes.length <= 260) ||
      (!largeGraph &&
        activeId === null &&
        (node.kind === "dream" || node.imageUrl || node.degree >= 3));

    if (shouldLabel) {
      labelQueue.push({
        node,
        x: p.x,
        y: p.y,
        r,
        prominent: isSelected || isHovered,
        accent: colors.ring,
      });
    }
  }

  labelQueue.sort((a, b) => Number(a.prominent) - Number(b.prominent));
  const maxLabels = showAllLabels ? 80 : 28;
  const trimmed = labelQueue.slice(-maxLabels);
  for (const item of trimmed) {
    drawRoundedLabel(
      ctx,
      item.x,
      item.y - item.r - 8,
      item.node.title,
      item.accent,
      item.prominent
    );
  }
}

export function drawNeuralConstellation(
  ctx: CanvasRenderingContext2D,
  state: ConstellationRenderState
): void {
  drawBackdrop(ctx, state.viewport);
  drawEdges(ctx, state);
  drawNodes(ctx, state);
}
