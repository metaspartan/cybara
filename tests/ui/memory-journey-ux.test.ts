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

  test("MemoryGraph supports interactive zoom, pan, label toggling, and accessible click-to-select", () => {
    expect(graph).toContain("Zoom in graph");
    expect(graph).toContain("Zoom out graph");
    expect(graph).toContain("Reset graph view");
    expect(graph).toContain("Toggle all graph labels");
    expect(graph).toContain("onWheel=");
    expect(graph).toContain("onPointerDown=");
    expect(graph).toContain('role="button"');
    expect(graph).toContain("aria-pressed={isSelected}");
    expect(graph).toContain("Dream insight");
    expect(graph).toContain("Dream link");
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
