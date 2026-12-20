import { apiFetch } from "@/lib/auth";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  Grid,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Search,
  Table2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { type ReactElement, useEffect, useMemo, useState } from "react";
import { formatSize } from "./ideUtils";

const MAX_CSV_PREVIEW_ROWS = 1000;

export interface ParsedDelimitedTable {
  headers: string[];
  rows: string[][];
  truncated: boolean;
  totalRows: number;
}

export function parseDelimitedContent(
  content: string,
  delimiter: "," | "\t" = ","
): ParsedDelimitedTable {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;
  let totalRows = 0;
  let truncated = false;

  const pushRow = () => {
    if (currentRow.length === 1 && currentRow[0] === "" && currentCell === "") {
      currentRow = [];
      return;
    }
    currentRow.push(currentCell);
    totalRows += 1;
    if (rows.length <= MAX_CSV_PREVIEW_ROWS) {
      rows.push(currentRow);
    } else {
      truncated = true;
    }
    currentRow = [];
    currentCell = "";
  };

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentCell);
      currentCell = "";
    } else if (ch === "\r") {
      if (content[i + 1] === "\n") i += 1;
      pushRow();
    } else if (ch === "\n") {
      pushRow();
    } else {
      currentCell += ch;
    }
  }
  if (currentCell.length > 0 || currentRow.length > 0) {
    pushRow();
  }

  const headers = rows[0] ?? [];
  const dataRows = rows.slice(1);
  return {
    headers,
    rows: dataRows,
    truncated,
    totalRows: Math.max(0, totalRows - 1),
  };
}

export function IdeImagePreview({
  path,
  svgSource,
  fileSize,
}: {
  path: string;
  svgSource?: string | null;
  fileSize?: number;
}): ReactElement {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(!svgSource);
  const [error, setError] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [fitToView, setFitToView] = useState<boolean>(true);
  const [checkerboard, setCheckerboard] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setDimensions(null);
    setError(null);

    if (typeof svgSource === "string") {
      const blob = new Blob([svgSource], { type: "image/svg+xml;charset=utf-8" });
      createdUrl = URL.createObjectURL(blob);
      setObjectUrl(createdUrl);
      setLoading(false);
      return () => {
        if (createdUrl) URL.revokeObjectURL(createdUrl);
      };
    }

    const controller = new AbortController();
    setLoading(true);
    apiFetch(`/api/ide/raw?path=${encodeURIComponent(path)}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Unable to load image (${res.status})`);
        }
        const blob = await res.blob();
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [path, svgSource]);

  const adjustZoom = (delta: number) => {
    setFitToView(false);
    setZoom((prev) => Math.max(0.25, Math.min(4, Math.round((prev + delta) * 100) / 100)));
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--surface-backdrop)]">
      <div className="px-4 py-2 border-b border-[var(--surface-border)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <ImageIcon className="w-3.5 h-3.5 text-[rgb(var(--accent-primary))]" />
          <span className="font-medium text-[var(--text-primary)]">
            {svgSource !== undefined ? "SVG Preview" : "Image Preview"}
          </span>
          {dimensions && (
            <span className="text-[var(--text-muted)] tabular-nums">
              {dimensions.width} × {dimensions.height}px
            </span>
          )}
          {typeof fileSize === "number" && (
            <span className="text-[var(--text-muted)] tabular-nums">{formatSize(fileSize)}</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => adjustZoom(-0.25)}
            className="p-1.5 rounded border border-[var(--surface-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[48px] text-center tabular-nums text-[var(--text-secondary)]">
            {fitToView ? "Fit" : `${Math.round(zoom * 100)}%`}
          </span>
          <button
            type="button"
            onClick={() => adjustZoom(0.25)}
            className="p-1.5 rounded border border-[var(--surface-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            title="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setFitToView(true);
              setZoom(1);
            }}
            className={cn(
              "px-2 py-1 rounded border text-[11px] transition-colors flex items-center gap-1",
              fitToView
                ? "border-[rgba(var(--accent-primary),0.45)] bg-[rgba(var(--accent-primary),0.14)] text-[rgb(var(--accent-primary))]"
                : "border-[var(--surface-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            )}
            title="Fit to viewport"
          >
            <Maximize2 className="w-3 h-3" />
            Fit
          </button>
          <button
            type="button"
            onClick={() => {
              setFitToView(false);
              setZoom(1);
            }}
            className={cn(
              "px-2 py-1 rounded border text-[11px] transition-colors",
              !fitToView && zoom === 1
                ? "border-[rgba(var(--accent-primary),0.45)] bg-[rgba(var(--accent-primary),0.14)] text-[rgb(var(--accent-primary))]"
                : "border-[var(--surface-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            )}
            title="Actual size (100%)"
          >
            100%
          </button>
          <button
            type="button"
            onClick={() => setCheckerboard((prev) => !prev)}
            className={cn(
              "p-1.5 rounded border transition-colors",
              checkerboard
                ? "border-[rgba(var(--accent-primary),0.45)] bg-[rgba(var(--accent-primary),0.14)] text-[rgb(var(--accent-primary))]"
                : "border-[var(--surface-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            )}
            title="Toggle transparency grid"
          >
            <Grid className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-8">
        {loading ? (
          <Loader2 className="w-6 h-6 animate-spin text-[var(--text-muted)]" />
        ) : error ? (
          <div className="text-center text-red-400 text-sm">
            <AlertCircle className="w-7 h-7 mx-auto mb-2" />
            <p>{error}</p>
          </div>
        ) : objectUrl ? (
          <div
            className="rounded-lg border border-[var(--surface-border)] p-3 shadow-lg"
            style={
              checkerboard
                ? {
                    backgroundImage:
                      "linear-gradient(45deg, rgba(128,128,128,0.16) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.16) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.16) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.16) 75%)",
                    backgroundSize: "16px 16px",
                    backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
                  }
                : undefined
            }
          >
            <img
              src={objectUrl}
              alt={path}
              onLoad={(event) => {
                const img = event.currentTarget;
                setDimensions({ width: img.naturalWidth, height: img.naturalHeight });
              }}
              className={cn(
                "block select-none",
                fitToView ? "max-h-[70vh] max-w-[78vw] object-contain" : "max-w-none"
              )}
              style={
                !fitToView && dimensions
                  ? {
                      width: `${Math.round(dimensions.width * zoom)}px`,
                      height: `${Math.round(dimensions.height * zoom)}px`,
                    }
                  : !fitToView
                    ? { transform: `scale(${zoom})`, transformOrigin: "center" }
                    : undefined
              }
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function IdeCsvTablePreview({
  content,
  extension,
}: {
  content: string;
  extension: string;
}): ReactElement {
  const [filter, setFilter] = useState("");
  const delimiter: "," | "\t" = extension.toLowerCase() === ".tsv" ? "\t" : ",";
  const parsed = useMemo(() => parseDelimitedContent(content, delimiter), [content, delimiter]);

  const filteredRows = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return parsed.rows;
    return parsed.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(query)));
  }, [filter, parsed.rows]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--surface-backdrop)]">
      <div className="px-4 py-2 border-b border-[var(--surface-border)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <Table2 className="w-3.5 h-3.5 text-[rgb(var(--accent-primary))]" />
          <span className="font-medium text-[var(--text-primary)]">
            {delimiter === "\t" ? "TSV Table" : "CSV Table"}
          </span>
          <span className="text-[var(--text-muted)] tabular-nums">
            {parsed.headers.length} cols · {filteredRows.length.toLocaleString()}
            {parsed.truncated ? ` / ${parsed.totalRows.toLocaleString()}` : ""} rows
          </span>
          {parsed.truncated && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]">
              Showing first {MAX_CSV_PREVIEW_ROWS.toLocaleString()} rows
            </span>
          )}
        </div>
        <div className="relative w-56">
          <Search className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter rows..."
            className="w-full pl-6 pr-2 py-1 rounded border border-[var(--surface-border)] bg-[var(--surface-backdrop)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] !outline-none focus:border-[rgba(var(--accent-primary),0.5)]"
          />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
        <table className="w-full border-collapse text-xs font-mono">
          <thead className="sticky top-0 z-10 bg-[var(--surface-elevated)] border-b border-[var(--surface-border)]">
            <tr>
              <th className="w-12 px-2 py-2 text-right font-medium text-[var(--text-muted)] border-r border-[var(--surface-border)]">
                #
              </th>
              {parsed.headers.map((header, idx) => (
                <th
                  key={`h:${idx}`}
                  className="px-3 py-2 text-left font-semibold text-[var(--text-primary)] border-r border-[var(--surface-border)] whitespace-nowrap"
                >
                  {header || `Column ${idx + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--surface-border)]">
            {filteredRows.map((row, rowIndex) => (
              <tr key={`r:${rowIndex}`} className="hover:bg-[var(--surface-hover)]">
                <td className="px-2 py-1.5 text-right text-[var(--text-muted)] border-r border-[var(--surface-border)] tabular-nums">
                  {rowIndex + 1}
                </td>
                {parsed.headers.map((_, colIndex) => (
                  <td
                    key={`c:${rowIndex}:${colIndex}`}
                    className="px-3 py-1.5 text-[var(--text-secondary)] border-r border-[var(--surface-border)] max-w-[360px] truncate"
                    title={row[colIndex] ?? ""}
                  >
                    {row[colIndex] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
