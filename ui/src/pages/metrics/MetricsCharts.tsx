import { type MouseEvent, useId, useMemo, useRef, useState } from "react";
import { BarChart3, TrendingUp } from "lucide-react";
import { formatNumber } from "./metricsFormatting";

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

const SHARE_SWATCH_COLORS: Record<string, string> = {
  "bg-blue-400": "#60a5fa",
  "bg-emerald-400": "#34d399",
  "bg-violet-400": "#a78bfa",
  "bg-cyan-400": "#22d3ee",
  "bg-amber-400": "#fbbf24",
  "bg-rose-400": "#fb7185",
};

function resolveShareStrokeColor(colorClass: string): string {
  return SHARE_SWATCH_COLORS[colorClass] ?? "rgb(var(--accent-primary))";
}

function tooltipOffsetStyle(xRatio: number): { left: string; transform: string } {
  const clamped = Math.min(0.92, Math.max(0.08, xRatio));
  if (clamped > 0.66) {
    return { left: `${(clamped * 100).toFixed(1)}%`, transform: "translateX(calc(-100% - 12px))" };
  }
  if (clamped < 0.24) {
    return { left: `${(clamped * 100).toFixed(1)}%`, transform: "translateX(12px)" };
  }
  return { left: `${(clamped * 100).toFixed(1)}%`, transform: "translateX(-50%)" };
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
  const barGradientId = useId();
  const glowId = useId();
  const [chartMode, setChartMode] = useState<"area" | "bars">("area");
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  if (rows.length === 0) {
    return (
      <div className="flex h-56 items-center justify-center rounded-xl border border-[var(--surface-border)] bg-[var(--glass-surface)] text-sm text-[var(--text-muted)]">
        {emptyLabel}
      </div>
    );
  }

  const width = 640;
  const height = 212;
  const padTop = 18;
  const padBottom = 28;
  const padLeft = 50;
  const padRight = 14;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;
  const totalValue = rows.reduce((sum, row) => sum + Math.max(0, row.value), 0);
  const rawMax = Math.max(0, ...rows.map((row) => row.value));
  const maxValue = rawMax > 0 ? rawMax * 1.08 : 1;
  const avgValue = Math.round(totalValue / rows.length);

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
  const baselineY = padTop + plotHeight;
  const areaPath =
    firstPoint && lastPoint
      ? `${linePath} L ${lastPoint.x.toFixed(2)} ${baselineY.toFixed(2)} L ${firstPoint.x.toFixed(2)} ${baselineY.toFixed(2)} Z`
      : "";
  const avgY = scaleY(avgValue);

  const yTicks = [0, 0.33, 0.66, 1];
  const xTickIndices =
    rows.length <= 5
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
  const hoveredDeltaPct =
    hovered && avgValue > 0 ? Math.round(((hovered.row.value - avgValue) / avgValue) * 100) : null;
  const hoveredSharePct =
    hovered && totalValue > 0 ? ((hovered.row.value / totalValue) * 100).toFixed(1) : null;

  const barStep = plotWidth / Math.max(1, rows.length);
  const barWidth = Math.max(5, Math.min(20, barStep * 0.62));

  const handleMouseMove = (event: MouseEvent<SVGSVGElement>) => {
    if (rows.length === 0 || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relativeX = ((event.clientX - rect.left) / rect.width) * width;
    const ratio = Math.min(1, Math.max(0, (relativeX - padLeft) / plotWidth));
    setHoverIndex(Math.round(ratio * (rows.length - 1)));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--surface-border)] bg-[var(--glass-surface)] px-2.5 py-1 text-[var(--text-muted)]">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: strokeColor }}
              aria-hidden
            />
            Peak
            <strong className="font-semibold text-[var(--text-primary)]">
              {formatNumber(rawMax)}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--surface-border)] bg-[var(--glass-surface)] px-2.5 py-1 text-[var(--text-muted)]">
            Avg
            <strong className="font-semibold text-[var(--text-primary)]">
              {formatNumber(avgValue)}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--surface-border)] bg-[var(--glass-surface)] px-2.5 py-1 text-[var(--text-muted)]">
            Total
            <strong className="font-semibold text-[var(--text-primary)]">
              {formatNumber(totalValue)}
            </strong>
          </span>
        </div>
        <div
          className="inline-flex items-center rounded-lg border border-[var(--surface-border)] bg-[var(--surface-backdrop)]/60 p-0.5"
          role="group"
          aria-label="Chart style"
        >
          <button
            type="button"
            onClick={() => setChartMode("area")}
            aria-pressed={chartMode === "area"}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
              chartMode === "area"
                ? "bg-[var(--surface-raised)] text-[var(--text-primary)] shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
            }`}
          >
            <TrendingUp className="h-3 w-3" />
            Area
          </button>
          <button
            type="button"
            onClick={() => setChartMode("bars")}
            aria-pressed={chartMode === "bars"}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
              chartMode === "bars"
                ? "bg-[var(--surface-raised)] text-[var(--text-primary)] shadow-sm"
                : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
            }`}
          >
            <BarChart3 className="h-3 w-3" />
            Bars
          </button>
        </div>
      </div>

      <div className="relative rounded-xl border border-[var(--surface-border)]/70 bg-[var(--glass-surface)] px-2 pt-2 pb-1">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className="h-52 w-full cursor-crosshair overflow-visible"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={fillColor} stopOpacity={0.34} />
              <stop offset="55%" stopColor={fillColor} stopOpacity={0.11} />
              <stop offset="100%" stopColor={fillColor} stopOpacity={0.0} />
            </linearGradient>
            <linearGradient id={barGradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity={0.95} />
              <stop offset="100%" stopColor={fillColor} stopOpacity={0.28} />
            </linearGradient>
            <filter id={glowId} x="-10%" y="-20%" width="120%" height="150%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {yTicks.map((ratio) => {
            const y = baselineY - ratio * plotHeight;
            const tickValue = rawMax === 0 ? 0 : Math.round(maxValue * ratio);
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={y}
                  y2={y}
                  stroke="var(--surface-border)"
                  strokeDasharray={ratio === 0 ? undefined : "2 4"}
                  strokeOpacity={ratio === 0 ? 0.9 : 0.55}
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

          {rawMax > 0 && avgValue > 0 ? (
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={avgY}
              y2={avgY}
              stroke={strokeColor}
              strokeDasharray="4 4"
              strokeOpacity={0.32}
              strokeWidth={1}
            />
          ) : null}

          {chartMode === "bars" ? (
            <g>
              {points.map((point, index) => {
                const barHeight = Math.max(rawMax > 0 ? 2 : 0, baselineY - point.y);
                const x = padLeft + index * barStep + (barStep - barWidth) / 2;
                const dimmed = hoverIndex !== null && hoverIndex !== index;
                return (
                  <rect
                    key={`${point.row.label}:${index}`}
                    x={x}
                    y={baselineY - barHeight}
                    width={barWidth}
                    height={barHeight}
                    rx={4}
                    fill={`url(#${barGradientId})`}
                    opacity={dimmed ? 0.35 : 0.96}
                    style={{ transition: "opacity 140ms ease" }}
                  />
                );
              })}
            </g>
          ) : (
            <g>
              {areaPath ? <path d={areaPath} fill={`url(#${gradientId})`} /> : null}
              <path
                d={linePath}
                fill="none"
                stroke={strokeColor}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2.5}
                filter={`url(#${glowId})`}
              />
              {!hovered && lastPoint && rawMax > 0 ? (
                <g>
                  <circle
                    cx={lastPoint.x}
                    cy={lastPoint.y}
                    r={6.5}
                    fill={strokeColor}
                    opacity={0.18}
                  />
                  <circle
                    cx={lastPoint.x}
                    cy={lastPoint.y}
                    r={3.5}
                    fill={strokeColor}
                    stroke="var(--surface-panel)"
                    strokeWidth={1.75}
                  />
                </g>
              ) : null}
            </g>
          )}

          {hovered ? (
            <g>
              <line
                x1={hovered.x}
                x2={hovered.x}
                y1={padTop}
                y2={baselineY}
                stroke={strokeColor}
                strokeDasharray="3 3"
                strokeOpacity={0.5}
                strokeWidth={1.25}
              />
              <circle cx={hovered.x} cy={hovered.y} r={9} fill={strokeColor} opacity={0.18} />
              <circle
                cx={hovered.x}
                cy={hovered.y}
                r={4.25}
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
                y={height - 7}
                textAnchor={anchor}
                className="fill-[var(--text-muted)] text-[10px] tabular-nums"
              >
                {point.row.label}
              </text>
            );
          })}
        </svg>

        {rawMax === 0 ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="rounded-full border border-[var(--surface-border)] bg-[var(--surface-panel)]/90 px-3 py-1 text-xs text-[var(--text-muted)] shadow-sm backdrop-blur-sm">
              No recorded volume in this window
            </span>
          </div>
        ) : null}

        {hovered ? (
          <div
            className="theme-tooltip-panel pointer-events-none absolute top-2.5 z-20 min-w-[172px] rounded-xl border px-3 py-2.5 text-xs shadow-xl backdrop-blur-md"
            style={tooltipOffsetStyle((hovered.x - padLeft) / plotWidth)}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 font-medium text-[var(--text-muted)]">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: strokeColor }}
                />
                {hovered.row.label}
              </span>
              {hoveredSharePct ? (
                <span className="rounded bg-[var(--surface-raised)] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--text-muted)]">
                  {hoveredSharePct}%
                </span>
              ) : null}
            </div>
            <p className="mt-1.5 text-base font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
              {formatNumber(hovered.row.value)}
            </p>
            <div className="mt-1 flex items-center justify-between gap-2 text-[11px] tabular-nums">
              <span className="text-[var(--text-muted)]">{hovered.row.detail || "tokens"}</span>
              {hoveredDeltaPct !== null ? (
                <span
                  className="font-medium"
                  style={{
                    color:
                      hoveredDeltaPct >= 0
                        ? "var(--context-ring-ok, #34d399)"
                        : "var(--text-muted)",
                  }}
                >
                  {hoveredDeltaPct >= 0 ? `+${hoveredDeltaPct}%` : `${hoveredDeltaPct}%`} vs avg
                </span>
              ) : null}
            </div>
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
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);
  const safeTotal =
    total > 0 ? total : rows.reduce((sum, row) => sum + Math.max(0, row.value), 0) || 1;

  const segments = useMemo(() => {
    const radius = 54;
    const circumference = 2 * Math.PI * radius;
    const activeRows = rows.filter((row) => row.value > 0);
    const minSweep = activeRows.length > 1 ? 0.04 : 0;
    const rawFractions = rows.map((row) => (row.value > 0 ? row.value / safeTotal : 0));
    const adjusted = rawFractions.map((fraction) =>
      fraction > 0 ? Math.max(minSweep, fraction) : 0
    );
    const adjustedSum = adjusted.reduce((sum, item) => sum + item, 0) || 1;

    let offset = 0;
    return rows.map((row, index) => {
      const pct = safeTotal > 0 ? (row.value / safeTotal) * 100 : 0;
      const visualFraction = adjusted[index] / adjustedSum;
      const dashLength =
        visualFraction > 0
          ? Math.max(4, visualFraction * circumference - (activeRows.length > 1 ? 5 : 0))
          : 0;
      const startOffset = offset;
      offset += visualFraction * circumference;
      return {
        ...row,
        pct,
        strokeColor: resolveShareStrokeColor(row.color),
        dashArray: `${dashLength.toFixed(2)} ${(circumference - dashLength).toFixed(2)}`,
        dashOffset: -startOffset,
      };
    });
  }, [rows, safeTotal]);

  const activeSegment = segments.find((segment) => segment.label === hoveredLabel) ?? null;

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative flex h-36 w-36 items-center justify-center">
        <svg viewBox="0 0 140 140" className="h-36 w-36 -rotate-90 overflow-visible">
          <circle
            cx="70"
            cy="70"
            r="54"
            fill="none"
            stroke="var(--surface-raised)"
            strokeWidth="11"
          />
          {segments.map((segment) => {
            if (segment.value <= 0) return null;
            const isHovered = hoveredLabel === segment.label;
            const isDimmed = hoveredLabel !== null && !isHovered;
            return (
              <circle
                key={segment.label}
                cx="70"
                cy="70"
                r="54"
                fill="none"
                stroke={segment.strokeColor}
                strokeWidth={isHovered ? 14 : 11}
                strokeDasharray={segment.dashArray}
                strokeDashoffset={segment.dashOffset}
                strokeLinecap="round"
                opacity={isDimmed ? 0.3 : 1}
                className="cursor-pointer transition-all duration-200"
                onMouseEnter={() => setHoveredLabel(segment.label)}
                onMouseLeave={() => setHoveredLabel(null)}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
            {activeSegment ? activeSegment.label : "Total"}
          </span>
          <span className="mt-0.5 text-base font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
            {activeSegment ? `${activeSegment.pct.toFixed(1)}%` : formatNumber(safeTotal)}
          </span>
          {activeSegment ? (
            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
              {formatNumber(activeSegment.value)}
            </span>
          ) : null}
        </div>
      </div>

      <div className="w-full space-y-1.5">
        {segments.map((segment) => {
          const isHovered = hoveredLabel === segment.label;
          return (
            <div
              key={segment.label}
              onMouseEnter={() => setHoveredLabel(segment.label)}
              onMouseLeave={() => setHoveredLabel(null)}
              className={`flex cursor-default items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                isHovered
                  ? "border-[var(--surface-border)] bg-[var(--surface-hover)]"
                  : "border-transparent bg-[var(--glass-surface)]"
              }`}
            >
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${segment.color}`} />
                <span className="font-medium text-[var(--text-primary)]">{segment.label}</span>
              </div>
              <div className="flex items-center gap-2 tabular-nums">
                <span className="text-[var(--text-muted)]">{formatNumber(segment.value)}</span>
                <span className="min-w-[44px] rounded bg-[var(--surface-raised)] px-1.5 py-0.5 text-right text-[11px] font-semibold text-[var(--text-secondary)]">
                  {segment.pct.toFixed(1)}%
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TokenHeatmapGrid({
  days,
  hottestHour,
}: {
  days: Array<{
    date: string;
    dayLabel: string;
    hours: Array<{ hour: number; tokens: number; calls: number; intensity: number }>;
  }>;
  hottestHour?: { dayLabel: string; hour: number; tokens: number } | null;
}) {
  const [hoveredCell, setHoveredCell] = useState<{
    date: string;
    dayLabel: string;
    hour: number;
    tokens: number;
    calls: number;
    intensity: number;
  } | null>(null);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--glass-surface)] px-3 py-2 text-xs">
        {hoveredCell ? (
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <span className="inline-block h-2 w-2 rounded-full bg-[rgb(var(--accent-primary))]" />
            <span className="font-medium text-[var(--text-primary)]">
              {hoveredCell.dayLabel} · {String(hoveredCell.hour).padStart(2, "0")}:00–
              {String((hoveredCell.hour + 1) % 24).padStart(2, "0")}:00
            </span>
            <span className="text-[var(--text-secondary)]">
              {formatNumber(hoveredCell.tokens)} tokens
            </span>
            <span className="text-[var(--text-muted)]">
              ({formatNumber(hoveredCell.calls)} calls)
            </span>
          </div>
        ) : hottestHour ? (
          <div className="flex flex-wrap items-center gap-2 tabular-nums text-[var(--text-muted)]">
            <span className="inline-block h-2 w-2 rounded-full bg-[rgb(var(--accent-primary))]" />
            <span>
              Peak window:{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                {hottestHour.dayLabel} {String(hottestHour.hour).padStart(2, "0")}:00
              </strong>{" "}
              ({formatNumber(hottestHour.tokens)} tokens)
            </span>
          </div>
        ) : (
          <span className="text-[var(--text-muted)]">Hover any hour cell to inspect usage</span>
        )}
        <div className="flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
          <span>Less</span>
          {[0.08, 0.28, 0.52, 0.76, 1].map((level) => (
            <span
              key={level}
              className="h-2.5 w-2.5 rounded-[3px] border border-[var(--surface-border)]"
              style={{ backgroundColor: `rgba(var(--accent-primary), ${level})` }}
            />
          ))}
          <span>More</span>
        </div>
      </div>

      <div className="space-y-1.5">
        {days.map((day) => (
          <div key={day.date} className="grid grid-cols-[54px_1fr] items-center gap-2">
            <p className="text-[11px] font-medium text-[var(--text-muted)]">{day.dayLabel}</p>
            <div
              className="grid gap-1"
              style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
            >
              {day.hours.map((hour) => {
                const active = hoveredCell?.date === day.date && hoveredCell?.hour === hour.hour;
                return (
                  <button
                    key={`${day.date}-${hour.hour}`}
                    type="button"
                    onMouseEnter={() =>
                      setHoveredCell({
                        date: day.date,
                        dayLabel: day.dayLabel,
                        ...hour,
                      })
                    }
                    onMouseLeave={() => setHoveredCell(null)}
                    aria-label={`${day.date} ${String(hour.hour).padStart(2, "0")}:00 ${formatNumber(hour.tokens)} tokens`}
                    className={`h-4 rounded-[3px] border transition-transform ${
                      active
                        ? "z-10 scale-125 border-[var(--text-primary)]"
                        : "border-[var(--surface-border)]/50"
                    }`}
                    style={{
                      backgroundColor:
                        hour.intensity > 0
                          ? `rgba(var(--accent-primary), ${0.14 + hour.intensity * 0.84})`
                          : "var(--surface-raised)",
                    }}
                  />
                );
              })}
            </div>
          </div>
        ))}
        <div className="grid grid-cols-[54px_1fr] gap-2 pt-0.5 text-[10px] tabular-nums text-[var(--text-muted)]">
          <span />
          <div className="flex justify-between">
            <span>00:00</span>
            <span>06:00</span>
            <span>12:00</span>
            <span>18:00</span>
            <span>23:00</span>
          </div>
        </div>
      </div>
    </div>
  );
}
