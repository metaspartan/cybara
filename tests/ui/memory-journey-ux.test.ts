import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const uiSrc = fileURLToPath(new URL("../../ui/src", import.meta.url));
const read = (rel: string): string => readFileSync(`${uiSrc}/${rel}`, "utf8");

describe("Memory and Journey desktop UI/UX", () => {
  const memory = read("pages/Memory.tsx");
  const journey = read("pages/Journey.tsx");
  const graph = read("pages/journey/MemoryGraph.tsx");

  test("Memory supports creating new files alongside appending, quick capture, sorting, copy, and file deletion", () => {
    expect(memory).toContain("CreateMode");
    expect(memory).toContain("New file");
    expect(memory).toContain("Existing file");
    expect(memory).toContain("handleQuickAppend");
    expect(memory).toContain("handleDeleteFile");
    expect(memory).toContain("handleCopyEntry");
    expect(memory).toContain("HighlightedText");
    expect(memory).toContain("Toggle memory sort order");
    expect(memory).toContain("No matching memory entries");
    expect(memory).not.toContain("opacity-0 group-hover:opacity-100");
  });

  test("Journey exposes 14-day momentum, topic filters, graph node inspector, and expandable timeline rows", () => {
    expect(journey).toContain("14-day momentum");
    expect(journey).toContain("buildDailyMomentum");
    expect(journey).toContain("All topics");
    expect(journey).toContain("Knowledge Hubs");
    expect(journey).toContain("View in Timeline");
    expect(journey).toContain("selectedId={activeSelectedId}");
    expect(journey).toContain("onSelect={setSelectedId}");
    expect(journey).toContain("Show more");
    expect(journey).toContain("Show less");
  });

  test("MemoryGraph supports futuristic canvas rendering, spatial hit testing, zoom, pan, and controls", () => {
    const engine = read("pages/journey/graphEngine.ts");
    expect(graph).toContain("<canvas");
    expect(graph).toContain("Zoom in graph");
    expect(graph).toContain("Zoom out graph");
    expect(graph).toContain("Reset graph view");
    expect(graph).toContain("Toggle all graph labels");
    expect(graph).toContain("Isolate selected neighborhood");
    expect(graph).toContain("Toggle neural pulse animation");
    expect(graph).toContain("onWheel=");
    expect(graph).toContain("onPointerDown=");
    expect(graph).toContain("onPointerCancel=");
    expect(graph).toContain("aria-pressed={isSelected}");
    expect(graph).toContain("Dream insight");
    expect(graph).toContain("Dream link");
    expect(engine).toContain("SpatialNodeGrid");
    expect(engine).toContain("computeLargeGalaxyLayout");
    expect(engine).toContain("drawNeuralConstellation");
  });

  test("Memory supports image attachments, lightbox, filtering, and progressive pagination", () => {
    expect(memory).toContain("Attach Image");
    expect(memory).toContain("Add Image");
    expect(memory).toContain("Filter memories with images");
    expect(memory).toContain("MEMORY_PAGE_SIZE");
    expect(memory).toContain("useDeferredValue");
    expect(memory).toContain("resolveMemoryImageUrl");
    expect(journey).toContain("resolveMemoryImageUrl");
    expect(journey).toContain("whitespace-nowrap");
    expect(journey).toContain("This week");
  });

  test("Manual Refresh buttons are removed from desktop views", () => {
    expect(journey).not.toContain('aria-label="Refresh journey"');
    expect(memory).not.toContain('aria-label="Refresh memory"');
    expect(read("pages/Metrics.tsx")).not.toContain('aria-label="Refresh metrics"');
    expect(read("pages/Logs.tsx")).not.toContain(">\n            Refresh\n          </Button>");
    expect(read("pages/Settings.tsx")).not.toContain("Refresh Sources");
    expect(read("components/LocalFolderPickerModal.tsx")).not.toContain("RefreshCw");
    expect(read("pages/chat/NearbyShareModal.tsx")).not.toContain('title="Refresh nearby devices"');
    expect(read("pages/chat/ChatWorkspaceFiles.tsx")).not.toContain('title="Refresh files"');
    expect(read("pages/ide/IDEProblemsPanel.tsx")).not.toContain('aria-label="Refresh problems"');
    expect(read("pages/ide/LSPStatus.tsx")).not.toContain(
      'aria-label="Refresh language server status"'
    );
  });

  test("Dreaming controls are integrated in Settings, Memory, and Journey", () => {
    const dreamSettings = read("pages/settings/MemoryDreamSettings.tsx");
    const behaviorSettings = read("pages/settings/MemoryBehaviorSettings.tsx");
    expect(behaviorSettings).toContain("<MemoryDreamSettings />");
    expect(dreamSettings).toContain("Memory Dreaming");
    expect(dreamSettings).toContain("Dreaming Provider");
    expect(dreamSettings).toContain("Dreaming Model");
    expect(dreamSettings).toContain("Quiet Hours Start");
    expect(dreamSettings).toContain("Dream Now");
    expect(dreamSettings).toContain("Revert");
    expect(memory).toContain("Dream Now");
    expect(journey).toContain('"Dreams"');
  });
});
