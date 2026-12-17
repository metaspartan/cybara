import type { IdeCommentSyntax } from "./ideFileTypes";

export interface IdeTextEditResult {
  content: string;
  selectionStart: number;
  selectionEnd: number;
}

export type QuickOpenParsedInput =
  | { kind: "commands"; query: string }
  | { kind: "line"; line: number }
  | { kind: "file"; query: string; line: number | null };

function getSelectedLineRange(
  content: string,
  selectionStart: number,
  selectionEnd: number
): { blockStart: number; blockEnd: number } {
  const safeStart = Math.max(0, Math.min(selectionStart, content.length));
  const safeEnd = Math.max(safeStart, Math.min(selectionEnd, content.length));
  const blockStart = content.lastIndexOf("\n", safeStart - 1) + 1;
  const effectiveEnd =
    safeEnd > safeStart && content.charCodeAt(safeEnd - 1) === 10 ? safeEnd - 1 : safeEnd;
  const nextNewline = content.indexOf("\n", effectiveEnd);
  const blockEnd = nextNewline === -1 ? content.length : nextNewline;
  return { blockStart, blockEnd };
}

export function toggleLineComment(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  syntax: IdeCommentSyntax
): IdeTextEditResult | null {
  if (!syntax.line && !(syntax.blockStart && syntax.blockEnd)) {
    return null;
  }
  const { blockStart, blockEnd } = getSelectedLineRange(content, selectionStart, selectionEnd);
  const block = content.slice(blockStart, blockEnd);
  const lines = block.split("\n");

  if (syntax.line) {
    const token = syntax.line;
    const nonEmpty = lines.filter((line) => line.trim().length > 0);
    const allCommented =
      nonEmpty.length > 0 && nonEmpty.every((line) => line.trimStart().startsWith(token));
    let deltaFirstLine = 0;
    const updated = lines.map((line, index) => {
      if (line.trim().length === 0) return line;
      const indentLen = line.length - line.trimStart().length;
      const indent = line.slice(0, indentLen);
      const rest = line.slice(indentLen);
      if (allCommented) {
        const stripLen = rest.startsWith(`${token} `) ? token.length + 1 : token.length;
        if (index === 0) deltaFirstLine = -stripLen;
        return `${indent}${rest.slice(stripLen)}`;
      }
      if (index === 0) deltaFirstLine = token.length + 1;
      return `${indent}${token} ${rest}`;
    });
    const replaced = updated.join("\n");
    const nextContent = `${content.slice(0, blockStart)}${replaced}${content.slice(blockEnd)}`;
    const totalDelta = replaced.length - block.length;
    if (selectionStart === selectionEnd) {
      const nextCursor = Math.max(blockStart, selectionStart + deltaFirstLine);
      return { content: nextContent, selectionStart: nextCursor, selectionEnd: nextCursor };
    }
    return {
      content: nextContent,
      selectionStart: Math.max(blockStart, selectionStart + deltaFirstLine),
      selectionEnd: Math.max(blockStart, selectionEnd + totalDelta),
    };
  }

  const startToken = syntax.blockStart || "";
  const endToken = syntax.blockEnd || "";
  const trimmed = block.trim();
  const isWrapped = trimmed.startsWith(startToken) && trimmed.endsWith(endToken);
  let replaced: string;
  if (isWrapped) {
    const firstIdx = block.indexOf(startToken);
    const lastIdx = block.lastIndexOf(endToken);
    const inner = block.slice(firstIdx + startToken.length, lastIdx);
    const unpadded = inner.startsWith(" ") && inner.endsWith(" ") ? inner.slice(1, -1) : inner;
    replaced = `${block.slice(0, firstIdx)}${unpadded}${block.slice(lastIdx + endToken.length)}`;
  } else {
    const indentLen = block.length - block.trimStart().length;
    replaced = `${block.slice(0, indentLen)}${startToken} ${block.slice(indentLen)} ${endToken}`;
  }
  const nextContent = `${content.slice(0, blockStart)}${replaced}${content.slice(blockEnd)}`;
  return {
    content: nextContent,
    selectionStart: blockStart,
    selectionEnd: blockStart + replaced.length,
  };
}

export function moveLines(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  direction: -1 | 1
): IdeTextEditResult | null {
  const { blockStart, blockEnd } = getSelectedLineRange(content, selectionStart, selectionEnd);
  const block = content.slice(blockStart, blockEnd);

  if (direction === -1) {
    if (blockStart === 0) return null;
    const prevLineEnd = blockStart - 1;
    const prevLineStart = content.lastIndexOf("\n", prevLineEnd - 1) + 1;
    const prevLine = content.slice(prevLineStart, prevLineEnd);
    const nextContent = `${content.slice(0, prevLineStart)}${block}\n${prevLine}${content.slice(blockEnd)}`;
    const shift = -(prevLine.length + 1);
    return {
      content: nextContent,
      selectionStart: Math.max(0, selectionStart + shift),
      selectionEnd: Math.max(0, selectionEnd + shift),
    };
  }

  if (blockEnd >= content.length) return null;
  const nextLineStart = blockEnd + 1;
  const nextNewline = content.indexOf("\n", nextLineStart);
  const nextLineEnd = nextNewline === -1 ? content.length : nextNewline;
  const nextLine = content.slice(nextLineStart, nextLineEnd);
  const nextContent = `${content.slice(0, blockStart)}${nextLine}\n${block}${content.slice(nextLineEnd)}`;
  const shift = nextLine.length + 1;
  return {
    content: nextContent,
    selectionStart: selectionStart + shift,
    selectionEnd: selectionEnd + shift,
  };
}

export function duplicateLines(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  direction: -1 | 1
): IdeTextEditResult {
  const { blockStart, blockEnd } = getSelectedLineRange(content, selectionStart, selectionEnd);
  const block = content.slice(blockStart, blockEnd);
  const nextContent = `${content.slice(0, blockEnd)}\n${block}${content.slice(blockEnd)}`;
  if (direction === -1) {
    return {
      content: nextContent,
      selectionStart,
      selectionEnd,
    };
  }
  const shift = block.length + 1;
  return {
    content: nextContent,
    selectionStart: selectionStart + shift,
    selectionEnd: selectionEnd + shift,
  };
}

export function deleteLines(
  content: string,
  selectionStart: number,
  selectionEnd: number
): IdeTextEditResult {
  const { blockStart, blockEnd } = getSelectedLineRange(content, selectionStart, selectionEnd);
  let removeStart = blockStart;
  let removeEnd = blockEnd;
  if (removeEnd < content.length && content.charCodeAt(removeEnd) === 10) {
    removeEnd += 1;
  } else if (removeStart > 0 && content.charCodeAt(removeStart - 1) === 10) {
    removeStart -= 1;
  }
  const nextContent = `${content.slice(0, removeStart)}${content.slice(removeEnd)}`;
  const cursor = Math.min(blockStart, nextContent.length);
  return {
    content: nextContent,
    selectionStart: cursor,
    selectionEnd: cursor,
  };
}

export function insertLineBelow(content: string, selectionStart: number): IdeTextEditResult {
  const { blockStart, blockEnd } = getSelectedLineRange(content, selectionStart, selectionStart);
  const currentLine = content.slice(blockStart, blockEnd);
  const indentMatch = currentLine.match(/^[ \t]*/);
  const indent = indentMatch?.[0] ?? "";
  const insertion = `\n${indent}`;
  const nextContent = `${content.slice(0, blockEnd)}${insertion}${content.slice(blockEnd)}`;
  const cursor = blockEnd + insertion.length;
  return {
    content: nextContent,
    selectionStart: cursor,
    selectionEnd: cursor,
  };
}

export function indentLines(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  outdent: boolean,
  indentUnit = "  "
): IdeTextEditResult {
  if (!outdent && selectionStart === selectionEnd) {
    const nextContent = `${content.slice(0, selectionStart)}${indentUnit}${content.slice(selectionEnd)}`;
    const cursor = selectionStart + indentUnit.length;
    return { content: nextContent, selectionStart: cursor, selectionEnd: cursor };
  }
  const { blockStart, blockEnd } = getSelectedLineRange(content, selectionStart, selectionEnd);
  const block = content.slice(blockStart, blockEnd);
  const lines = block.split("\n");
  let firstLineDelta = 0;
  const updated = lines.map((line, index) => {
    if (!outdent) {
      if (index === 0) firstLineDelta = indentUnit.length;
      return `${indentUnit}${line}`;
    }
    if (line.startsWith(indentUnit)) {
      if (index === 0) firstLineDelta = -indentUnit.length;
      return line.slice(indentUnit.length);
    }
    if (line.startsWith("\t") || line.startsWith(" ")) {
      if (index === 0) firstLineDelta = -1;
      return line.slice(1);
    }
    return line;
  });
  const replaced = updated.join("\n");
  const nextContent = `${content.slice(0, blockStart)}${replaced}${content.slice(blockEnd)}`;
  const totalDelta = replaced.length - block.length;
  return {
    content: nextContent,
    selectionStart: Math.max(blockStart, selectionStart + firstLineDelta),
    selectionEnd: Math.max(blockStart, selectionEnd + totalDelta),
  };
}

export function applySmartEnter(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  indentUnit = "  "
): IdeTextEditResult {
  const lineStart = content.lastIndexOf("\n", selectionStart - 1) + 1;
  const beforeCursor = content.slice(lineStart, selectionStart);
  const indentMatch = beforeCursor.match(/^[ \t]*/);
  const baseIndent = indentMatch?.[0] ?? "";
  const trimmedBefore = beforeCursor.trimEnd();
  const opensBlock =
    trimmedBefore.endsWith("{") ||
    trimmedBefore.endsWith("[") ||
    trimmedBefore.endsWith("(") ||
    trimmedBefore.endsWith(":");
  const nextIndent = opensBlock ? `${baseIndent}${indentUnit}` : baseIndent;
  const insertion = `\n${nextIndent}`;
  const nextContent = `${content.slice(0, selectionStart)}${insertion}${content.slice(selectionEnd)}`;
  const cursor = selectionStart + insertion.length;
  return {
    content: nextContent,
    selectionStart: cursor,
    selectionEnd: cursor,
  };
}

export interface EditorKeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export function resolveEditorKeyEdit(
  event: EditorKeyLike,
  content: string,
  selectionStart: number,
  selectionEnd: number,
  commentSyntax: IdeCommentSyntax
): IdeTextEditResult | null {
  const mod = event.metaKey || event.ctrlKey;
  if (mod && !event.altKey && event.key === "/") {
    return toggleLineComment(content, selectionStart, selectionEnd, commentSyntax);
  }
  if (event.altKey && !mod && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    const direction: -1 | 1 = event.key === "ArrowUp" ? -1 : 1;
    return event.shiftKey
      ? duplicateLines(content, selectionStart, selectionEnd, direction)
      : moveLines(content, selectionStart, selectionEnd, direction);
  }
  if (mod && event.shiftKey && event.key.toLowerCase() === "k") {
    return deleteLines(content, selectionStart, selectionEnd);
  }
  if (mod && !event.shiftKey && !event.altKey && event.key === "Enter") {
    return insertLineBelow(content, selectionStart);
  }
  if (event.key === "Enter" && !mod && !event.altKey && !event.shiftKey) {
    return applySmartEnter(content, selectionStart, selectionEnd);
  }
  if (event.key === "Tab") {
    return indentLines(content, selectionStart, selectionEnd, event.shiftKey);
  }
  return null;
}

export function parseQuickOpenInput(rawQuery: string): QuickOpenParsedInput {
  const trimmed = rawQuery.trim();
  if (trimmed.startsWith(">")) {
    return { kind: "commands", query: trimmed.slice(1).trim() };
  }
  const lineOnly = trimmed.match(/^:(\d+)$/);
  if (lineOnly?.[1]) {
    const parsed = Number.parseInt(lineOnly[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return { kind: "line", line: parsed };
    }
  }
  const fileWithLine = trimmed.match(/^(.+):(\d+)$/);
  if (fileWithLine?.[1] && fileWithLine[2]) {
    const parsed = Number.parseInt(fileWithLine[2], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return { kind: "file", query: fileWithLine[1].trim(), line: parsed };
    }
  }
  return { kind: "file", query: trimmed, line: null };
}
