import { type MouseEvent, type ReactNode, useId, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import type { SessionRuntimeMetrics } from "@/hooks/useApi";
import { cacheReadSharePct, formatNumber } from "./metricsFormatting";

function buildMonotoneChartPath(
  points: Array<{ x: number; y: number }>,
  minBoundY: number,
  maxBoundY: number
): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  let path = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[Math.max(0, index - 1)];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[Math.min(points.length - 1, index + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    const segMinY = Math.max(minBoundY, Math.min(p1.y, p2.y));
    const segMaxY = Math.min(maxBoundY, Math.max(p1.y, p2.y));
    const clampedCp1y = Math.min(segMaxY, Math.max(segMinY, cp1y));
    const clampedCp2y = Math.min(segMaxY, Math.max(segMinY, cp2y));
    path += ` C ${cp1x.toFixed(2)} ${clampedCp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${clampedCp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return path;
}

export function MetricAreaChart({
  rows,
  strokeColor,
  fillColor,
  emptyLabel,
}: {
  rows: Array<{ label: string; value: number; detail?: string }>;
  strokeColor: string;
  fillColor: string;
  emptyLabel: string;
}) {
  const gradientId = useId();
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  if (rows.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-lg border border-[var(--surface-border)] bg-[var(--glass-surface)] text-sm text-[var(--text-muted)]">
        {emptyLabel}
      </div>
    );
  }

  const width = 640;
  const height = 196;
  const padTop = 14;
  const padBottom = 24;
  const padLeft = 48;
  const padRight = 12;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;
  const rawMax = Math.max(0, ...rows.map((row) => row.value));
  const maxValue = rawMax > 0 ? rawMax : 1;
  const avgValue = Math.round(
    rows.reduce((sum, row) => sum + Math.max(0, row.value), 0) / rows.length
  );

  const scaleX = (index: number) =>
    padLeft + (rows.length <= 1 ? plotWidth / 2 : (index / (rows.length - 1)) * plotWidth);
  const scaleY = (value: number) =>
    padTop + plotHeight - (Math.max(0, value) / maxValue) * plotHeight;

  const points = rows.map((row, index) => ({
    x: scaleX(index),
    y: scaleY(row.value),
    row,
  }));
  const linePath = buildMonotoneChartPath(points, padTop, padTop + plotHeight);
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  const areaPath =
    firstPoint && lastPoint
      ? `${linePath} L ${lastPoint.x.toFixed(2)} ${(padTop + plotHeight).toFixed(2)} L ${firstPoint.x.toFixed(2)} ${(padTop + plotHeight).toFixed(2)} Z`
      : "";

  const yTicks = [0, 0.5, 1];
  const xTickIndices =
    rows.length <= 4
      ? rows.map((_, index) => index)
      : Array.from(
          new Set([
            0,
            Math.round((rows.length - 1) * 0.25),
            Math.round((rows.length - 1) * 0.5),
            Math.round((rows.length - 1) * 0.75),
            rows.length - 1,
          ])
        );
  const hovered = hoverIndex !== null ? points[hoverIndex] : null;

  const handleMouseMove = (event: MouseEvent<SVGSVGElement>) => {
    if (rows.length === 0 || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relativeX = ((event.clientX - rect.left) / rect.width) * width;
    const ratio = Math.min(1, Math.max(0, (relativeX - padLeft) / plotWidth));
    setHoverIndex(Math.round(ratio * (rows.length - 1)));
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
        <div className="flex items-center gap-2">
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: strokeColor }}
          />
          <span className="tabular-nums">
            {hovered
              ? `${hovered.row.label}: ${formatNumber(hovered.row.value)}${hovered.row.detail ? ` · ${hovered.row.detail}` : ""}`
              : rawMax === 0
                ? "No recorded volume in this window"
                : `Peak ${formatNumber(rawMax)}`}
          </span>
        </div>
        <div className="flex items-center gap-3 tabular-nums">
          <span>
            Peak{" "}
            <strong className="font-semibold text-[var(--text-primary)]">
              {formatNumber(rawMax)}
            </strong>
          </span>
          <span>
            Avg{" "}
            <strong className="font-semibold text-[var(--text-primary)]">
              {formatNumber(avgValue)}
            </strong>
          </span>
        </div>
      </div>
      <div className="relative">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className="h-48 w-full cursor-crosshair overflow-visible"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={fillColor} stopOpacity={0.28} />
              <stop offset="100%" stopColor={fillColor} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          {yTicks.map((ratio) => {
            const y = padTop + plotHeight - ratio * plotHeight;
            const tickValue = rawMax === 0 ? 0 : Math.round(maxValue * ratio);
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={y}
                  y2={y}
                  stroke="var(--surface-border)"
                  strokeDasharray={ratio === 0 ? undefined : "3 4"}
                  strokeOpacity={ratio === 0 ? 0.85 : 0.55}
                  strokeWidth={1}
                />
                <text
                  x={padLeft - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-[var(--text-muted)] text-[10px] tabular-nums"
                >
                  {ratio === 0 ? "0" : rawMax === 0 ? "" : formatNumber(tickValue)}
                </text>
              </g>
            );
          })}
          {areaPath ? <path d={areaPath} fill={`url(#${gradientId})`} /> : null}
          <path
            d={linePath}
            fill="none"
            stroke={strokeColor}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2.5}
          />
          {!hovered && lastPoint ? (
            <circle
              cx={lastPoint.x}
              cy={lastPoint.y}
              r={3.5}
              fill={strokeColor}
              stroke="var(--surface-panel)"
              strokeWidth={1.75}
            />
          ) : null}
          {hovered ? (
            <g>
              <line
                x1={hovered.x}
                x2={hovered.x}
                y1={padTop}
                y2={padTop + plotHeight}
                stroke="var(--text-muted)"
                strokeDasharray="3 3"
                strokeOpacity={0.55}
                strokeWidth={1}
              />
              <circle cx={hovered.x} cy={hovered.y} r={7} fill={strokeColor} opacity={0.2} />
              <circle
                cx={hovered.x}
                cy={hovered.y}
                r={4}
                fill={strokeColor}
                stroke="var(--surface-panel)"
                strokeWidth={2}
              />
            </g>
          ) : null}
          {xTickIndices.map((tickIndex, order) => {
            const point = points[tickIndex];
            if (!point) return null;
            const anchor =
              order === 0 ? "start" : order === xTickIndices.length - 1 ? "end" : "middle";
            return (
              <text
                key={`${point.row.label}:${tickIndex}`}
                x={point.x}
                y={height - 6}
                textAnchor={anchor}
                className="fill-[var(--text-muted)] text-[10px] tabular-nums"
              >
                {point.row.label}
              </text>
            );
          })}
        </svg>
        {hovered ? (
          <div
            className="theme-tooltip-panel pointer-events-none absolute top-1.5 rounded-lg border px-2.5 py-1.5 text-xs shadow-lg"
            style={{
              left: `calc(${((hovered.x / width) * 100).toFixed(1)}% ${
                (hoverIndex ?? 0) > rows.length / 2 ? "- 100% - 10px" : "+ 10px"
              })`,
            }}
          >
            <p className="font-medium text-[var(--text-primary)]">{hovered.row.label}</p>
            <p className="mt-0.5 tabular-nums text-[var(--text-secondary)]">
              {formatNumber(hovered.row.value)}
              {hovered.row.detail ? ` · ${hovered.row.detail}` : ""}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function MetricShareStack({
  rows,
  total,
}: {
  rows: Array<{ label: string; value: number; color: string }>;
  total: number;
}) {
  const safeTotal =
    total > 0 ? total : rows.reduce((sum, row) => sum + Math.max(0, row.value), 0) || 1;
  return (
    <div className="space-y-4">
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-[var(--surface-raised)] p-0.5">
        {rows.map((row) => (
          <div
            key={row.label}
            className={`rounded-full transition-all duration-300 ${row.color}`}
            style={{
              width: `${Math.max(row.value > 0 ? 2 : 0, (row.value / safeTotal) * 100)}%`,
            }}
            title={`${row.label}: ${formatNumber(row.value)}`}
          />
        ))}
      </div>
      <div className="space-y-2">
        {rows.map((row) => {
          const pct = safeTotal > 0 ? (row.value / safeTotal) * 100 : 0;
          return (
            <div key={row.label} className="flex items-center justify-between gap-3 text-sm">
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${row.color}`} />
                <span className="text-[var(--text-secondary)]">{row.label}</span>
              </div>
              <span className="tabular-nums text-[var(--text-muted)]">
                {formatNumber(row.value)} · {pct.toFixed(1)}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MetricRankedRows({
  rows,
  accentClass,
}: {
  rows: Array<{ label: string; value: number; detail?: string }>;
  accentClass: string;
}) {
  const maxValue = Math.max(1, ...rows.map((row) => row.value));
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--glass-surface)] p-6 text-center text-sm text-[var(--text-muted)]">
        No ranked token data yet
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {rows.map((row) => (
        <div key={`${row.label}:${row.detail || ""}`} className="space-y-1.5">
          <div className="flex items-center justify-between gap-3 text-sm">
            <div className="min-w-0">
              <p className="truncate font-medium text-[var(--text-primary)]">{row.label}</p>
              {row.detail && (
                <p className="truncate text-xs text-[var(--text-muted)]">{row.detail}</p>
              )}
            </div>
            <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
              {formatNumber(row.value)}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-raised)]">
            <div
              className={`h-full rounded-full transition-all duration-300 ${accentClass}`}
              style={{ width: `${Math.max(3, (row.value / maxValue) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function formatLatency(value: number | null): string {
  if (value === null) return "--";
  return value < 1000 ? `${Math.round(value)}ms` : `${(value / 1000).toFixed(1)}s`;
}

export function SessionRuntimeTable({
  metrics,
  loading,
  onPageChange,
}: {
  metrics?: SessionRuntimeMetrics;
  loading: boolean;
  onPageChange: (page: number) => void;
}) {
  const totals = metrics?.totals;
  const pagination = metrics?.pagination;
  const cacheShare = cacheReadSharePct(totals?.inputTokens || 0, totals?.cachedInputTokens || 0);
  return (
    <Card className="mb-8 overflow-hidden">
      <CardHeader className="border-b border-[var(--surface-border)]">
        <CardTitle className="flex items-center gap-2">
          <Clock className="h-5 w-5 text-cyan-400" />
          Chat Runtime
        </CardTitle>
        <CardDescription>
          Per-chat tokens, cache activity, generation speed, latency, and compaction
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="p-5">
            <MetricPanelSkeleton rows={5} />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-px border-b border-[var(--surface-border)] bg-[var(--surface-border)] md:grid-cols-3 xl:grid-cols-6">
              {[
                ["Tracked chats", formatNumber(totals?.sessions || 0)],
                ["Provider calls", formatNumber(totals?.callCount || 0)],
                [
                  "Output speed",
                  totals?.tokensPerSecond ? `${totals.tokensPerSecond} tok/s` : "--",
                ],
                ["Average TTFT", formatLatency(totals?.firstTokenMs ?? null)],
                ["Cache read", `${cacheShare.toFixed(1)}%`],
                ["Compacted", formatNumber(totals?.compactedTokens || 0)],
              ].map(([label, value]) => (
                <div key={label} className="bg-[var(--surface-panel)] px-5 py-4">
                  <p className="text-xs text-[var(--text-muted)]">{label}</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-gray-100">{value}</p>
                </div>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-[900px] w-full text-left text-sm">
                <thead className="bg-[var(--surface-raised)] text-[11px] uppercase text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Chat</th>
                    <th className="px-3 py-3 font-medium">Provider / model</th>
                    <th className="px-3 py-3 text-right font-medium">Input</th>
                    <th className="px-3 py-3 text-right font-medium">Output</th>
                    <th className="px-3 py-3 text-right font-medium">Cache read / write</th>
                    <th className="px-3 py-3 text-right font-medium">Speed</th>
                    <th className="px-3 py-3 text-right font-medium">TTFT</th>
                    <th className="px-4 py-3 text-right font-medium">Compaction</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--surface-border)]">
                  {(metrics?.sessions || []).map((session) => (
                    <tr
                      key={session.sessionId}
                      className="transition-colors hover:bg-[var(--surface-hover)]"
                    >
                      <td className="max-w-[220px] px-4 py-3">
                        <p className="truncate font-medium text-gray-100">{session.title}</p>
                        <p className="mt-0.5 truncate text-xs text-gray-500">
                          {session.callCount} call
                          {session.callCount === 1 ? "" : "s"}
                        </p>
                      </td>
                      <td className="max-w-[180px] px-3 py-3">
                        <p className="truncate text-gray-300">{session.model || "Unknown model"}</p>
                        <p className="truncate text-xs text-gray-500">
                          {session.provider || "Unknown provider"}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-gray-300">
                        {formatNumber(session.inputTokens)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-gray-300">
                        {formatNumber(session.outputTokens)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-[rgb(var(--accent-primary))]">
                        {formatNumber(session.cachedInputTokens)} /{" "}
                        {formatNumber(session.cacheWriteTokens)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-gray-300">
                        {session.tokensPerSecond === null
                          ? "--"
                          : `${session.tokensPerSecond} tok/s`}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-gray-300">
                        {formatLatency(session.firstTokenMs)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-gray-300">
                        {session.compactionCount > 0
                          ? `${session.compactionCount} · ${formatNumber(session.compactedTokens)}`
                          : "--"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {metrics?.sessions.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-gray-500">
                  Runtime metrics appear after an agent completes a provider call.
                </p>
              ) : null}
            </div>
            {pagination && pagination.totalPages > 1 ? (
              <div className="flex items-center justify-between border-t border-[var(--surface-border)] px-5 py-3">
                <p className="text-xs text-[var(--text-muted)]">
                  Page {pagination.page} of {pagination.totalPages} · {pagination.totalItems} chats
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onPageChange(pagination.page - 1)}
                    disabled={!pagination.hasPreviousPage || loading}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-35"
                    aria-label="Previous chat runtime page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onPageChange(pagination.page + 1)}
                    disabled={!pagination.hasNextPage || loading}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-35"
                    aria-label="Next chat runtime page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function MetricSkeletonLine({ className = "h-3 w-full" }: { className?: string }) {
  return <div className={`rounded-full bg-white/10 ${className}`} />;
}

export function MetricPanelSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="animate-pulse space-y-3" aria-label="Loading metrics">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
          <MetricSkeletonLine className="h-3 w-2/5" />
          <MetricSkeletonLine className="mt-3 h-5 w-3/4" />
          <MetricSkeletonLine className="mt-3 h-2 w-full" />
        </div>
      ))}
    </div>
  );
}

export function MetricRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="animate-pulse space-y-3" aria-label="Loading metrics rows">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <MetricSkeletonLine className="h-3 w-2/3" />
              <MetricSkeletonLine className="mt-2 h-2 w-1/2" />
            </div>
            <MetricSkeletonLine className="h-3 w-12" />
          </div>
          <MetricSkeletonLine className="h-2 w-full" />
        </div>
      ))}
    </div>
  );
}

export function MetricChartSkeleton() {
  return (
    <div
      className="h-48 animate-pulse rounded-lg border border-white/10 bg-white/[0.02] p-4"
      aria-label="Loading metrics chart"
    >
      <div className="flex h-full items-end gap-2">
        {Array.from({ length: 18 }).map((_, index) => (
          <div
            key={index}
            className="flex-1 rounded-t bg-white/10"
            style={{ height: `${18 + ((index * 17) % 68)}%` }}
          />
        ))}
      </div>
    </div>
  );
}

export function MetricHeatmapSkeleton() {
  return (
    <div className="animate-pulse space-y-2" aria-label="Loading token heatmap">
      {Array.from({ length: 7 }).map((_, rowIndex) => (
        <div key={rowIndex} className="grid grid-cols-[64px,1fr] gap-2 items-center">
          <MetricSkeletonLine className="h-3 w-10" />
          <div className="grid gap-1" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
            {Array.from({ length: 24 }).map((_, index) => (
              <div key={index} className="h-3 rounded-sm bg-white/10" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function MetricCloudSkeleton() {
  const widths = ["w-16", "w-24", "w-20", "w-28", "w-14", "w-32", "w-20", "w-24"];
  return (
    <div className="flex animate-pulse flex-wrap gap-2" aria-label="Loading token cloud">
      {widths.map((width, index) => (
        <MetricSkeletonLine key={`${width}:${index}`} className={`h-8 ${width}`} />
      ))}
    </div>
  );
}

export function StatCard({
  icon,
  label,
  value,
  color,
  bgColor,
  loading,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  color: string;
  bgColor: string;
  loading?: boolean;
}) {
  return (
    <Card className="transition-colors hover:border-[rgba(var(--accent-primary),0.3)]">
      <CardContent className="p-3.5">
        <div className="mb-2 flex items-center gap-2">
          <div className={`shrink-0 rounded-lg p-1.5 ${bgColor}`}>{icon}</div>
          <span className="min-w-0 truncate text-xs font-medium text-[var(--text-muted)]">
            {label}
          </span>
        </div>
        {loading ? (
          <div className="h-7 w-24 animate-pulse rounded bg-white/10" />
        ) : (
          <p className={`text-xl font-bold tracking-tight tabular-nums ${color}`}>{value}</p>
        )}
      </CardContent>
    </Card>
  );
}

export function TokenBar({
  label,
  value,
  total,
  color,
}: {
  label: string;
  value: number;
  total: number;
  color: string;
}) {
  const percentage = total > 0 ? (value / total) * 100 : 0;

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-sm text-gray-400">{label}</span>
        <span className="text-sm text-gray-500">
          {formatNumber(value)} ({percentage.toFixed(1)}%)
        </span>
      </div>
      <div className="h-2 bg-white/10 rounded-full overflow-hidden">
        <div className={`h-full ${color} rounded-full`} style={{ width: `${percentage}%` }} />
      </div>
    </div>
  );
}

export function FileStat({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="text-center p-3 rounded-lg bg-white/5">
      <div className="text-gray-400 mb-1">{icon}</div>
      <p className="text-xl font-bold text-white">{value}</p>
      <p className="text-xs text-gray-500">{label}</p>
    </div>
  );
}

export function ActivityStat({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-3 p-3 rounded-lg bg-white/5">
      <div className="text-gray-400">{icon}</div>
      <div>
        <p className="text-2xl font-bold text-white">{value}</p>
        <p className="text-xs text-gray-500">{label}</p>
      </div>
    </div>
  );
}
