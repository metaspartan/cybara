export interface TerminalInlineSegment {
  text: string;
  bold?: boolean;
  code?: boolean;
  dim?: boolean;
  italic?: boolean;
  strikethrough?: boolean;
}

export type TerminalListItem =
  | { kind: "task"; indent: string; content: string; checked: boolean }
  | { kind: "bullet"; indent: string; content: string }
  | { kind: "ordered"; indent: string; content: string; number: string };

export interface TerminalMarkdownCacheStats {
  entries: number;
  maxEntries: number;
  hits: number;
  misses: number;
}

const INLINE_PATTERN =
  /(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\)|(?<!\*)\*[^*]+\*(?!\*)|(?<![\w])_[^_\n]+_(?![\w]))/g;
const LINK_PATTERN = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/;
const TASK_PATTERN = /^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/;
const BULLET_PATTERN = /^(\s*)[-*]\s+(.*)$/;
const ORDERED_PATTERN = /^(\s*)(\d+)[.)]\s+(.*)$/;
const HORIZONTAL_RULE_PATTERN = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const TABLE_ROW_PATTERN = /^\s*\|.+\|\s*$/;
const TABLE_SEPARATOR_PATTERN = /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/;

const INLINE_CACHE_MAX_ENTRIES = 512;
const INLINE_CACHE_MAX_LINE_LENGTH = 2048;
const inlineCache = new Map<string, readonly TerminalInlineSegment[]>();
let inlineCacheHits = 0;
let inlineCacheMisses = 0;

function computeTerminalInline(line: string): TerminalInlineSegment[] {
  const parts: TerminalInlineSegment[] = [];
  let offset = 0;
  for (const match of line.matchAll(INLINE_PATTERN)) {
    if (match.index === undefined) continue;
    if (match.index > offset) parts.push({ text: line.slice(offset, match.index) });
    const token = match[0];
    if (token.startsWith("***")) parts.push({ text: token.slice(3, -3), bold: true, italic: true });
    else if (token.startsWith("**")) parts.push({ text: token.slice(2, -2), bold: true });
    else if (token.startsWith("~~")) parts.push({ text: token.slice(2, -2), strikethrough: true });
    else if (token.startsWith("`")) parts.push({ text: token.slice(1, -1), code: true });
    else if (token.startsWith("[")) {
      const link = LINK_PATTERN.exec(token);
      if (link) {
        parts.push({ text: link[1] || "link", bold: true });
        parts.push({ text: ` (${link[2]})`, dim: true });
      }
    } else parts.push({ text: token.slice(1, -1), italic: true });
    offset = match.index + token.length;
  }
  if (offset < line.length) parts.push({ text: line.slice(offset) });
  return parts.length ? parts : [{ text: line || " " }];
}

export function splitTerminalInline(line: string): TerminalInlineSegment[] {
  if (line.length <= INLINE_CACHE_MAX_LINE_LENGTH) {
    const cached = inlineCache.get(line);
    if (cached) {
      inlineCacheHits += 1;
      inlineCache.delete(line);
      inlineCache.set(line, cached);
      return [...cached];
    }
    inlineCacheMisses += 1;
    const computed = computeTerminalInline(line);
    if (inlineCache.size >= INLINE_CACHE_MAX_ENTRIES) {
      const oldestKey = inlineCache.keys().next().value;
      if (oldestKey !== undefined) inlineCache.delete(oldestKey);
    }
    inlineCache.set(line, computed);
    return [...computed];
  }
  inlineCacheMisses += 1;
  return computeTerminalInline(line);
}

export function getTerminalMarkdownCacheStats(): TerminalMarkdownCacheStats {
  return {
    entries: inlineCache.size,
    maxEntries: INLINE_CACHE_MAX_ENTRIES,
    hits: inlineCacheHits,
    misses: inlineCacheMisses,
  };
}

export function isTerminalHorizontalRule(line: string): boolean {
  return HORIZONTAL_RULE_PATTERN.test(line);
}

export function isTerminalTableRow(line: string): boolean {
  return TABLE_ROW_PATTERN.test(line);
}

export function isTerminalTableSeparator(line: string): boolean {
  return TABLE_SEPARATOR_PATTERN.test(line);
}

export function parseTerminalListItem(line: string): TerminalListItem | null {
  const task = TASK_PATTERN.exec(line);
  if (task) {
    return {
      kind: "task",
      indent: task[1] || "",
      checked: task[2]?.toLowerCase() === "x",
      content: task[3] || "",
    };
  }
  const bullet = BULLET_PATTERN.exec(line);
  if (bullet) {
    return { kind: "bullet", indent: bullet[1] || "", content: bullet[2] || "" };
  }
  const ordered = ORDERED_PATTERN.exec(line);
  if (ordered) {
    return {
      kind: "ordered",
      indent: ordered[1] || "",
      number: ordered[2] || "1",
      content: ordered[3] || "",
    };
  }
  return null;
}
