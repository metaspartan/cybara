import { describe, expect, test } from "bun:test";
import {
  getTerminalMarkdownCacheStats,
  isTerminalHorizontalRule,
  isTerminalTableRow,
  isTerminalTableSeparator,
  parseTerminalListItem,
  splitTerminalInline,
} from "../../src/cli/tui/markdown";

describe("CLI TUI markdown", () => {
  test("formats common inline Markdown without dropping surrounding text", () => {
    expect(
      splitTerminalInline(
        "Use **bold**, *italic*, ~~old~~, `bun test`, and [docs](https://example.com)."
      )
    ).toEqual([
      { text: "Use " },
      { text: "bold", bold: true },
      { text: ", " },
      { text: "italic", italic: true },
      { text: ", " },
      { text: "old", strikethrough: true },
      { text: ", " },
      { text: "bun test", code: true },
      { text: ", and " },
      { text: "docs", bold: true },
      { text: " (https://example.com)", dim: true },
      { text: "." },
    ]);
  });

  test("recognizes task, bullet, and numbered list rows", () => {
    expect(parseTerminalListItem("- [x] shipped")).toEqual({
      kind: "task",
      indent: "",
      checked: true,
      content: "shipped",
    });
    expect(parseTerminalListItem("  - pending")).toEqual({
      kind: "bullet",
      indent: "  ",
      content: "pending",
    });
    expect(parseTerminalListItem("12) verify")).toEqual({
      kind: "ordered",
      indent: "",
      number: "12",
      content: "verify",
    });
    expect(parseTerminalListItem("plain text")).toBeNull();
  });

  test("keeps malformed markup readable", () => {
    expect(splitTerminalInline("**unclosed")).toEqual([{ text: "**unclosed" }]);
    expect(splitTerminalInline("")).toEqual([{ text: " " }]);
  });

  test("preserves underscores inside identifiers and session markers", () => {
    expect(splitTerminalInline("GLM_E2E_1783775771")).toEqual([{ text: "GLM_E2E_1783775771" }]);
    expect(splitTerminalInline("Use _italic_ text")).toEqual([
      { text: "Use " },
      { text: "italic", italic: true },
      { text: " text" },
    ]);
  });

  test("parses bold-italic, horizontal rules, tables, and caches repeated inline parses", () => {
    expect(splitTerminalInline("Status: ***critical*** now")).toEqual([
      { text: "Status: " },
      { text: "critical", bold: true, italic: true },
      { text: " now" },
    ]);
    expect(isTerminalHorizontalRule("---")).toBe(true);
    expect(isTerminalHorizontalRule(" * * * ")).toBe(true);
    expect(isTerminalHorizontalRule("--")).toBe(false);
    expect(isTerminalTableRow("| Key | Value |")).toBe(true);
    expect(isTerminalTableSeparator("| --- | ---: |")).toBe(true);
    expect(isTerminalTableSeparator("| Key | Value |")).toBe(false);

    const uniqueLine = "Cached **inline** line `unique-cache-probe-123`";
    const before = getTerminalMarkdownCacheStats();
    splitTerminalInline(uniqueLine);
    splitTerminalInline(uniqueLine);
    const after = getTerminalMarkdownCacheStats();
    expect(after.hits).toBeGreaterThan(before.hits);
    expect(after.entries).toBeGreaterThan(0);
  });
});
