import React from "react";
import { Components } from "react-markdown";
import {
  AlertCircle,
  AlertTriangle,
  Database,
  File,
  FileCode,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  Info,
  Lock,
  Settings,
  Terminal,
} from "lucide-react";
import { describeIdeFile } from "./ideFileTypes";
import type { FileEntry, FlattenedOutlineSymbol, IdeOutlineSymbol } from "./ideTypes";

export function getFileIcon(entry: FileEntry): React.ReactElement | null {
  if (entry.type === "directory") return null;

  const descriptor = describeIdeFile(entry.extension, entry.name || entry.path);
  switch (descriptor.iconCategory) {
    case "code":
      return <FileCode className="w-4 h-4 text-sky-400" />;
    case "markup":
      return <FileCode className="w-4 h-4 text-orange-400" />;
    case "style":
      return <FileCode className="w-4 h-4 text-fuchsia-400" />;
    case "data":
      return descriptor.previewKind === "csv" ? (
        <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
      ) : (
        <FileJson className="w-4 h-4 text-amber-400" />
      );
    case "config":
      return <Settings className="w-4 h-4 text-violet-400" />;
    case "shell":
      return <Terminal className="w-4 h-4 text-emerald-400" />;
    case "database":
      return <Database className="w-4 h-4 text-cyan-400" />;
    case "image":
      return <FileImage className="w-4 h-4 text-pink-400" />;
    case "doc":
      return <FileText className="w-4 h-4 text-blue-300" />;
    case "lock":
      return <Lock className="w-4 h-4 text-amber-500/80" />;
    case "binary":
      return <File className="w-4 h-4 text-[var(--text-muted)]" />;
    default:
      return <FileText className="w-4 h-4 text-[var(--text-secondary)]" />;
  }
}

export function formatSize(bytes?: number): string {
  if (bytes === undefined) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDurationMs(durationMs?: number | null): string {
  if (!Number.isFinite(durationMs || 0) || !durationMs || durationMs <= 0) return "0s";
  const seconds = Math.floor(durationMs / 1000);
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes <= 0) return `${Math.max(1, remainingSeconds)}s`;
  return `${minutes}m ${remainingSeconds}s`;
}

export function getLineAndColumn(content: string, index: number): { line: number; column: number } {
  const safeIndex = Math.max(0, Math.min(index, content.length));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < safeIndex; i += 1) {
    if (content.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return {
    line,
    column: safeIndex - lineStart + 1,
  };
}

export function getPrismLanguage(ext?: string, filePathOrName?: string): string {
  return describeIdeFile(ext, filePathOrName).prismLanguage;
}

export function splitPathForBreadcrumbs(pathValue: string): string[] {
  const normalized = pathValue.replace(/\\/g, "/");
  return normalized.split("/").filter((segment) => segment.length > 0);
}

export function flattenOutlineSymbols(
  symbols: IdeOutlineSymbol[],
  depth = 0,
  prefix = "root"
): FlattenedOutlineSymbol[] {
  const rows: FlattenedOutlineSymbol[] = [];
  symbols.forEach((symbol, index) => {
    const key = `${prefix}:${index}:${symbol.name}:${symbol.line}:${symbol.character}`;
    rows.push({
      ...symbol,
      depth,
      key,
    });
    if (Array.isArray(symbol.children) && symbol.children.length > 0) {
      rows.push(...flattenOutlineSymbols(symbol.children, depth + 1, key));
    }
  });
  return rows;
}

export function getSymbolKindLabel(kind: number): string {
  const labels: Record<number, string> = {
    1: "File",
    2: "Module",
    3: "Namespace",
    4: "Package",
    5: "Class",
    6: "Method",
    7: "Property",
    8: "Field",
    9: "Ctor",
    10: "Enum",
    11: "Interface",
    12: "Function",
    13: "Variable",
    14: "Const",
    22: "Enum Member",
    26: "Type",
  };
  return labels[kind] || `Kind ${kind}`;
}

export function fileEntryFromPath(filePath: string): FileEntry {
  const separatorIndex = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const fileName = separatorIndex >= 0 ? filePath.slice(separatorIndex + 1) : filePath;
  const extensionMatch = fileName.match(/(\.[^.\\/]+)$/);
  return {
    name: fileName,
    path: filePath,
    type: "file",
    extension: extensionMatch?.[1],
  };
}

export function isMarkdownExtension(extension?: string): boolean {
  const ext = (extension || "").toLowerCase();
  return ext === ".md" || ext === ".markdown" || ext === ".mdx";
}

export const ideMarkdownComponents: Components = {
  h1: ({ children }) => (
    <h1 className="mb-3 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-2.5 mt-5 text-xl font-semibold tracking-tight text-[var(--text-primary)]">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-2 mt-4 text-lg font-semibold text-[var(--text-primary)]">{children}</h3>
  ),
  p: ({ children }) => (
    <p className="mb-3 leading-7 text-[var(--text-secondary)] last:mb-0">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="mb-3 list-disc pl-5 text-[var(--text-secondary)]">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-3 list-decimal pl-5 text-[var(--text-secondary)]">{children}</ol>
  ),
  li: ({ children }) => <li className="mb-1">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-4 border-l-2 border-[rgba(var(--accent-primary),0.55)] pl-3 text-[var(--text-secondary)]">
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto rounded-xl border border-[var(--surface-border)] bg-[var(--surface-panel)]">
      <table className="w-full border-collapse text-[12px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-[var(--surface-elevated)]">{children}</thead>,
  tr: ({ children }) => (
    <tr className="border-b border-[var(--surface-border)] last:border-b-0">{children}</tr>
  ),
  th: ({ children }) => (
    <th className="px-3 py-2 text-left font-semibold text-[var(--text-primary)]">{children}</th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-2 align-top text-[var(--text-secondary)]">{children}</td>
  ),
  code: ({ className, children }) => {
    const raw = String(children ?? "");
    const isInline = !className && !raw.includes("\n");
    if (isInline) {
      return (
        <code className="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[12px] text-[rgb(var(--accent-primary))]">
          {children}
        </code>
      );
    }
    return <code className="font-mono text-[12px] text-[var(--text-primary)]">{children}</code>;
  },
  pre: ({ children }) => (
    <pre className="my-4 overflow-x-auto rounded-xl border border-[var(--surface-border)] bg-[var(--surface-panel)] p-3 text-[12px] leading-6 text-[var(--text-primary)]">
      {children}
    </pre>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      className="text-[rgb(var(--accent-primary))] underline decoration-[rgba(var(--accent-primary),0.5)] underline-offset-2 hover:opacity-85"
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  ),
};

export function formatBlameStamp(value?: string): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function formatBlameDateTime(value?: string): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function scoreQuickOpenResult(relativePath: string, query: string): number {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return 0;
  const normalizedPath = relativePath.toLowerCase();
  const fileName = normalizedPath.split("/").pop() || normalizedPath;

  if (fileName === normalizedQuery) return 0;
  if (fileName.startsWith(normalizedQuery)) return 1;
  const fileNameIndex = fileName.indexOf(normalizedQuery);
  if (fileNameIndex >= 0) return 2 + fileNameIndex / 1000;
  if (normalizedPath.includes(`/${normalizedQuery}`)) return 3;
  const pathIndex = normalizedPath.indexOf(normalizedQuery);
  if (pathIndex >= 0) return 4 + pathIndex / 10000;
  return 10;
}

export function getSeverityIcon(severity: "error" | "warning" | "info") {
  switch (severity) {
    case "error":
      return <AlertCircle className="w-3 h-3 text-red-400" />;
    case "warning":
      return <AlertTriangle className="w-3 h-3 text-yellow-400" />;
    default:
      return <Info className="w-3 h-3 text-blue-400" />;
  }
}
