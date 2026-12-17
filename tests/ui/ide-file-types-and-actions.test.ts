import { describe, expect, test } from "bun:test";
import {
  applySmartEnter,
  deleteLines,
  duplicateLines,
  indentLines,
  insertLineBelow,
  moveLines,
  parseQuickOpenInput,
  resolveEditorKeyEdit,
  toggleLineComment,
} from "../../ui/src/pages/ide/ideEditorActions";
import {
  describeIdeFile,
  isIdePreviewImage,
  supportsRichTogglePreview,
} from "../../ui/src/pages/ide/ideFileTypes";
import { IDE_ACTIONS, resolveKeymap } from "../../ui/src/pages/ide/ideKeymap";
import {
  buildLineOffsetIndex,
  detectEol,
  detectIndentation,
  hasVeryLongVisibleLine,
  lineColumnAtOffset,
  offsetAtLine,
  sliceVisibleLines,
} from "../../ui/src/pages/ide/ideLargeFile";
import { parseDelimitedContent } from "../../ui/src/pages/ide/IdeRichFilePreview";

describe("ideFileTypes registry", () => {
  test("classifies broad developer, config, data, and visual file types", () => {
    expect(describeIdeFile(".tsx", "App.tsx")).toMatchObject({
      label: "TypeScript JSX",
      prismLanguage: "tsx",
      previewKind: "code",
    });
    expect(describeIdeFile(".rs", "main.rs").label).toBe("Rust");
    expect(describeIdeFile(".zig", "build.zig").label).toBe("Zig");
    expect(describeIdeFile(".tf", "infra.tf").label).toBe("Terraform");
    expect(describeIdeFile(".graphql", "schema.graphql").label).toBe("GraphQL");
    expect(describeIdeFile(".ps1", "deploy.ps1").label).toBe("PowerShell");
    expect(describeIdeFile(".svg", "logo.svg")).toMatchObject({
      label: "SVG",
      previewKind: "svg",
    });
    expect(describeIdeFile(".csv", "metrics.csv")).toMatchObject({
      label: "CSV",
      previewKind: "csv",
    });
    expect(describeIdeFile(".png", "shot.png")).toMatchObject({
      label: "PNG Image",
      previewKind: "image",
    });
  });

  test("matches extensionless and special filenames", () => {
    expect(describeIdeFile("", "/repo/Dockerfile").label).toBe("Dockerfile");
    expect(describeIdeFile("", "/repo/Dockerfile.prod").label).toBe("Dockerfile");
    expect(describeIdeFile("", "/repo/Makefile").label).toBe("Makefile");
    expect(describeIdeFile("", "/repo/Justfile").label).toBe("Justfile");
    expect(describeIdeFile("", "/repo/.env.local").label).toBe("Environment");
    expect(describeIdeFile("", "/repo/bun.lock").iconCategory).toBe("lock");
  });

  test("identifies previewable and image files", () => {
    expect(supportsRichTogglePreview(".md", "README.md")).toBe(true);
    expect(supportsRichTogglePreview(".mdx", "docs.mdx")).toBe(true);
    expect(supportsRichTogglePreview(".svg", "icon.svg")).toBe(true);
    expect(supportsRichTogglePreview(".csv", "data.csv")).toBe(true);
    expect(supportsRichTogglePreview(".tsv", "data.tsv")).toBe(true);
    expect(supportsRichTogglePreview(".ts", "index.ts")).toBe(false);
    expect(isIdePreviewImage(".webp", "hero.webp")).toBe(true);
    expect(isIdePreviewImage(".svg", "icon.svg")).toBe(false);
  });
});

describe("ideLargeFile indexing and viewport slicing", () => {
  test("computes accurate line/column offsets and viewport slices", () => {
    const content = "alpha\nbeta\ngamma\ndelta";
    const offsets = buildLineOffsetIndex(content);
    expect(offsets.length).toBe(4);
    expect(lineColumnAtOffset(offsets, 0)).toEqual({ line: 1, column: 1 });
    expect(lineColumnAtOffset(offsets, 6)).toEqual({ line: 2, column: 1 });
    expect(lineColumnAtOffset(offsets, 8)).toEqual({ line: 2, column: 3 });
    expect(lineColumnAtOffset(offsets, 17)).toEqual({ line: 4, column: 1 });
    expect(offsetAtLine(offsets, content.length, 3)).toBe(11);
    expect(offsetAtLine(offsets, content.length, 99)).toBe(17);
    expect(sliceVisibleLines(content, offsets, 1, 3)).toBe("beta\ngamma");
  });

  test("handles 100,000 lines well within interactive frame budgets", () => {
    const bigContent = "const value = 42;\n".repeat(100_000);
    const start = performance.now();
    const offsets = buildLineOffsetIndex(bigContent);
    for (let i = 0; i < 1000; i += 1) {
      lineColumnAtOffset(offsets, i * 1500);
    }
    const slice = sliceVisibleLines(bigContent, offsets, 50_000, 50_150);
    const elapsedMs = performance.now() - start;
    expect(offsets.length).toBe(100_001);
    expect(slice.split("\n").length).toBe(150);
    expect(elapsedMs).toBeLessThan(250);
  });

  test("detects EOL, indentation, and minified long lines", () => {
    expect(detectEol("a\r\nb\r\n")).toBe("CRLF");
    expect(detectEol("a\nb\n")).toBe("LF");
    expect(detectIndentation("\tfoo\n\tbar\n")).toBe("Tabs");
    expect(detectIndentation("    foo\n    bar\n")).toBe("Spaces: 4");
    expect(detectIndentation("  foo\n  bar\n")).toBe("Spaces: 2");
    expect(hasVeryLongVisibleLine(["short", "x".repeat(5000)], 0, 2)).toBe(true);
    expect(hasVeryLongVisibleLine(["short", "normal"], 0, 2)).toBe(false);
  });
});

describe("ideEditorActions", () => {
  test("toggles single-line, multi-line, and block comments", () => {
    const commented = toggleLineComment("  const a = 1;\n  const b = 2;", 2, 20, { line: "//" });
    expect(commented?.content).toBe("  // const a = 1;\n  // const b = 2;");

    const uncommented = toggleLineComment(commented?.content || "", 2, 26, { line: "//" });
    expect(uncommented?.content).toBe("  const a = 1;\n  const b = 2;");

    const htmlCommented = toggleLineComment("<div>hi</div>", 0, 5, {
      blockStart: "<!--",
      blockEnd: "-->",
    });
    expect(htmlCommented?.content).toBe("<!-- <div>hi</div> -->");

    const htmlUncommented = toggleLineComment(htmlCommented?.content || "", 0, 10, {
      blockStart: "<!--",
      blockEnd: "-->",
    });
    expect(htmlUncommented?.content).toBe("<div>hi</div>");
  });

  test("moves, duplicates, deletes, indents, and inserts lines cleanly", () => {
    const movedDown = moveLines("one\ntwo\nthree", 0, 0, 1);
    expect(movedDown?.content).toBe("two\none\nthree");
    expect(moveLines("one\ntwo", 0, 0, -1)).toBeNull();

    const dup = duplicateLines("one\ntwo", 0, 0, 1);
    expect(dup.content).toBe("one\none\ntwo");

    const deleted = deleteLines("one\ntwo\nthree", 4, 4);
    expect(deleted.content).toBe("one\nthree");

    const inserted = insertLineBelow("  const x = 1;\nnext", 5);
    expect(inserted.content).toBe("  const x = 1;\n  \nnext");

    const indented = indentLines("a\nb", 0, 3, false);
    expect(indented.content).toBe("  a\n  b");
    const outdented = indentLines("  a\n  b", 0, 7, true);
    expect(outdented.content).toBe("a\nb");

    const enterBlock = applySmartEnter("if (ok) {", 9, 9);
    expect(enterBlock.content).toBe("if (ok) {\n  ");
  });

  test("dispatches keyboard shortcuts via resolveEditorKeyEdit", () => {
    const result = resolveEditorKeyEdit(
      { key: "/", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
      "let x = 1;",
      0,
      0,
      { line: "//" }
    );
    expect(result?.content).toBe("// let x = 1;");
  });

  test("parses Quick Open prefixes for commands, line jumps, and file:line", () => {
    expect(parseQuickOpenInput(">Toggle Word Wrap")).toEqual({
      kind: "commands",
      query: "Toggle Word Wrap",
    });
    expect(parseQuickOpenInput(":120")).toEqual({ kind: "line", line: 120 });
    expect(parseQuickOpenInput("src/app.ts:42")).toEqual({
      kind: "file",
      query: "src/app.ts",
      line: 42,
    });
    expect(parseQuickOpenInput("README.md")).toEqual({
      kind: "file",
      query: "README.md",
      line: null,
    });
  });
});

describe("parseDelimitedContent CSV/TSV parser", () => {
  test("handles quoted commas, escaped quotes, and TSV", () => {
    const csv = 'name,note\n"Alice, Jr.","Says ""hi"""\nBob,ok\n';
    const parsed = parseDelimitedContent(csv, ",");
    expect(parsed.headers).toEqual(["name", "note"]);
    expect(parsed.rows).toEqual([
      ["Alice, Jr.", 'Says "hi"'],
      ["Bob", "ok"],
    ]);
    expect(parsed.truncated).toBe(false);

    const tsv = "k\tv\n1\t2";
    expect(parseDelimitedContent(tsv, "\t").rows).toEqual([["1", "2"]]);
  });
});

describe("ideKeymap extended bindings", () => {
  test("includes modern IDE default bindings", () => {
    const resolved = resolveKeymap({});
    expect(resolved.closeTab).toBe("mod+w");
    expect(resolved.toggleSidebar).toBe("mod+b");
    expect(resolved.toggleWordWrap).toBe("alt+z");
    expect(resolved.toggleMinimap).toBe("mod+shift+m");
    expect(resolved.goToLine).toBe("mod+g");
    expect(resolved.zoomIn).toBe("mod+=");
    expect(resolved.zoomOut).toBe("mod+-");
    expect(resolved.resetZoom).toBe("mod+0");
    expect(IDE_ACTIONS.length).toBeGreaterThanOrEqual(19);
  });
});
