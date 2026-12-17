export interface IdeCursorPosition {
  line: number;
  column: number;
}

export function buildLineOffsetIndex(text: string): Int32Array {
  let lineCount = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lineCount += 1;
    }
  }
  const offsets = new Int32Array(lineCount);
  offsets[0] = 0;
  let lineIndex = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      offsets[lineIndex] = i + 1;
      lineIndex += 1;
    }
  }
  return offsets;
}

export function lineColumnAtOffset(offsets: Int32Array, rawOffset: number): IdeCursorPosition {
  const count = offsets.length;
  if (count === 0) return { line: 1, column: 1 };
  const offset = Math.max(0, rawOffset);
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if ((offsets[mid] ?? 0) <= offset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  const lineStart = offsets[low] ?? 0;
  return {
    line: low + 1,
    column: Math.max(1, offset - lineStart + 1),
  };
}

export function offsetAtLine(
  offsets: Int32Array,
  textLength: number,
  requestedLine: number
): number {
  const count = offsets.length;
  if (count === 0) return 0;
  const clampedLine = Math.min(Math.max(Math.floor(requestedLine), 1), count);
  const start = offsets[clampedLine - 1] ?? 0;
  return Math.min(Math.max(start, 0), textLength);
}

export function sliceVisibleLines(
  text: string,
  offsets: Int32Array,
  startLineZeroBased: number,
  endLineZeroBased: number
): string {
  const count = offsets.length;
  if (count === 0) return "";
  const safeStart = Math.min(Math.max(startLineZeroBased, 0), count - 1);
  const safeEnd = Math.min(Math.max(endLineZeroBased, safeStart), count);
  if (safeEnd <= safeStart) return "";
  const charStart = offsets[safeStart] ?? 0;
  const charEnd =
    safeEnd < count ? Math.max(charStart, (offsets[safeEnd] ?? text.length) - 1) : text.length;
  return text.slice(charStart, charEnd);
}

export function hasVeryLongVisibleLine(
  lines: string[],
  startLineZeroBased: number,
  endLineZeroBased: number,
  maxLineLength = 4000
): boolean {
  const end = Math.min(endLineZeroBased, lines.length);
  for (let i = Math.max(0, startLineZeroBased); i < end; i += 1) {
    if ((lines[i]?.length ?? 0) > maxLineLength) {
      return true;
    }
  }
  return false;
}

export function detectEol(text: string): "CRLF" | "LF" {
  const sample = text.length > 16384 ? text.slice(0, 16384) : text;
  const crlfIndex = sample.indexOf("\r\n");
  return crlfIndex >= 0 ? "CRLF" : "LF";
}

export function detectIndentation(text: string): string {
  const sample = text.length > 16384 ? text.slice(0, 16384) : text;
  const lines = sample.split("\n");
  let tabLines = 0;
  let twoSpaceLines = 0;
  let fourSpaceLines = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.startsWith("\t")) {
      tabLines += 1;
    } else if (line.startsWith("    ")) {
      fourSpaceLines += 1;
    } else if (line.startsWith("  ") && !line.startsWith("   ")) {
      twoSpaceLines += 1;
    }
  }
  if (tabLines > twoSpaceLines && tabLines > fourSpaceLines && tabLines >= 2) {
    return "Tabs";
  }
  if (fourSpaceLines > twoSpaceLines && twoSpaceLines === 0 && fourSpaceLines >= 2) {
    return "Spaces: 4";
  }
  return "Spaces: 2";
}
