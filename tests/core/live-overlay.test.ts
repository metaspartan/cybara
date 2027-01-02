import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  isCustomDecisionModelRef,
  isDecisionModelKnown,
  listDecisionModels,
} from "../../src/core/decisions/registry";
import {
  DEFAULT_LIVE_OVERLAY_SETTINGS,
  assessOverlayActionRisk,
  getLiveOverlaySettings,
  interruptLiveOverlay,
  matchInstantOverlayCommand,
  matchOverlayVoiceConfirmation,
  parsePlannerOutput,
  stopLiveOverlay,
  updateLiveOverlaySettings,
} from "../../src/core/live-overlay";
import {
  createLiveOverlaySseStream,
  liveOverlaySubscriberCount,
  publishLiveOverlayEvent,
} from "../../src/core/live-overlay-events";
import { IncrementalPlannerStreamParser } from "../../src/core/live-overlay-planner";
import {
  FrameGate,
  computeScaledDimensions,
  detectPhysicalMouseOverride,
  rescaleOverlayPoint,
} from "../../src/core/live-overlay-stream";

describe("decision model registry expansion", () => {
  test("includes kev-4b, laya, and validates custom local typesafe model refs", () => {
    const ids = listDecisionModels().map((model) => model.id);
    expect(ids).toContain("typesafe/kev-4b");
    expect(ids).toContain("typesafe/laya-latest");
    expect(ids).toContain("typesafe/laya");
    expect(isDecisionModelKnown("typesafe/kev-4b")).toBe(true);
    expect(isDecisionModelKnown("typesafe/not-a-model")).toBe(false);
    expect(isCustomDecisionModelRef("typesafe/custom-rad-decider:v2")).toBe(true);
    expect(isCustomDecisionModelRef("typesafe/bad model with spaces")).toBe(false);
    expect(isCustomDecisionModelRef("other/kev-4b")).toBe(false);
  });
});

describe("Live Overlay instant command grammar", () => {
  test("matches scroll, tab switching, zoom, hotkeys, typing, and stop", () => {
    const scroll = matchInstantOverlayCommand("scroll down 8");
    expect(scroll?.actions[0]).toMatchObject({
      action: "scroll",
      direction: "down",
      amount: 8,
      source: "instant",
    });

    const nextTab = matchInstantOverlayCommand("next tab");
    expect(nextTab?.actions[0]).toMatchObject({
      action: "key",
      keys: ["Control", "Tab"],
    });

    const press = matchInstantOverlayCommand("press Ctrl+Shift+P");
    expect(press?.actions[0]).toMatchObject({
      action: "key",
      keys: ["Ctrl", "Shift", "P"],
    });

    const typeCmd = matchInstantOverlayCommand("type hello world");
    expect(typeCmd?.actions[0]).toMatchObject({
      action: "type",
      text: "hello world",
      risky: false,
    });

    const stopCmd = matchInstantOverlayCommand("stop");
    expect(stopCmd?.isStop).toBe(true);

    const focusCmd = matchInstantOverlayCommand("open antigravity window and focus on it");
    expect(focusCmd?.actions[0]).toMatchObject({
      action: "focus_app",
      app: "antigravity",
      raiseWindow: true,
      source: "instant",
    });

    expect(matchInstantOverlayCommand("open chrome and search for GPUs")).toBeNull();
    expect(matchInstantOverlayCommand("What is open on my screen?")).toBeNull();
  });

  test("coerces legacy dry-run mode to drive and preserves focus_app planner payloads", () => {
    const previous = getLiveOverlaySettings();
    try {
      const updated = updateLiveOverlaySettings({ mode: "dry-run" });
      expect(updated.mode).toBe("drive");
      expect(getLiveOverlaySettings().mode).toBe("drive");
    } finally {
      updateLiveOverlaySettings(previous);
    }

    const parsed = parsePlannerOutput(
      '{"type":"action","action":"open_app","app":"Antigravity"}\n{"type":"done","reply":"Focused Antigravity.","done":true}',
      6
    );
    expect(parsed.actions[0]).toMatchObject({
      action: "focus_app",
      app: "Antigravity",
      raiseWindow: true,
    });
  });
});

describe("Live Overlay safety gate and planner parser", () => {
  test("flags destructive, send, payment, and decision-flagged actions for confirmation", () => {
    const riskyUtterance = assessOverlayActionRisk("delete all files in downloads", []);
    expect(riskyUtterance.requiresConfirmation).toBe(true);

    const riskyDecision = assessOverlayActionRisk("click the blue button", [], {
      used: true,
      model: "typesafe/kev-4b",
      elapsedMs: 120,
      riskLevel: "confirm",
    });
    expect(riskyDecision.requiresConfirmation).toBe(true);

    const safeAction = assessOverlayActionRisk(
      "scroll down",
      [
        {
          action: "scroll",
          label: "Scroll down",
          direction: "down",
          amount: 5,
          source: "instant",
          status: "planned",
        },
      ],
      {
        used: true,
        model: "typesafe/kev-4b",
        elapsedMs: 110,
        riskLevel: "safe",
      }
    );
    expect(safeAction.requiresConfirmation).toBe(false);
  });

  test("extracts structured JSON action plans and falls back cleanly on plain text", () => {
    const fenced = [
      "```json",
      JSON.stringify({
        reply: "Clicking the search bar.",
        done: false,
        actions: [
          { action: "click", label: "Click search", x: 420.4, y: 120.7, risky: false },
          { action: "type", label: "Type query", text: "Cybara", risky: false },
        ],
        annotations: [{ kind: "box", x: 400, y: 100, width: 120, height: 40, label: "Search" }],
      }),
      "```",
    ].join("\n");

    const parsed = parsePlannerOutput(fenced, 6);
    expect(parsed.reply).toBe("Clicking the search bar.");
    expect(parsed.done).toBe(false);
    expect(parsed.actions).toHaveLength(2);
    expect(parsed.actions[0]).toMatchObject({ action: "click", x: 420, y: 121, source: "planner" });
    expect(parsed.actions[1]).toMatchObject({ action: "type", text: "Cybara" });
    expect(parsed.annotations).toEqual([
      { kind: "box", x: 400, y: 100, width: 120, height: 40, label: "Search" },
    ]);

    const fallback = parsePlannerOutput("You currently have your IDE open.", 6);
    expect(fallback).toEqual({
      reply: "You currently have your IDE open.",
      done: true,
      actions: [],
      annotations: [],
    });
  });

  test("stopLiveOverlay resets phase to idle", () => {
    const state = stopLiveOverlay();
    expect(state.phase).toBe("idle");
    expect(state.pendingConfirmation).toBeNull();
  });

  test("matches hands-free voice confirmations, expanded grammar, and compact defaults", () => {
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.mode).toBe("drive");
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.compactByDefault).toBe(true);
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.autoLaunchWindow).toBe(true);
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.autoApproveAll).toBe(false);
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.maxRoundsPerTurn).toBe(4);
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.handsFreeEnabled).toBe(false);
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.minimizeMainOnLaunch).toBe(false);

    expect(matchOverlayVoiceConfirmation("confirm")).toBe("approve");
    expect(matchOverlayVoiceConfirmation("Yes!")).toBe("approve");
    expect(matchOverlayVoiceConfirmation("go ahead.")).toBe("approve");
    expect(matchOverlayVoiceConfirmation("cancel")).toBe("cancel");
    expect(matchOverlayVoiceConfirmation("No, stop")).toBeNull();
    expect(matchOverlayVoiceConfirmation("never mind")).toBe("cancel");
    expect(matchOverlayVoiceConfirmation("open settings")).toBeNull();

    expect(matchInstantOverlayCommand("switch to drive mode")?.settingsPatch).toEqual({
      mode: "drive",
    });
    expect(matchInstantOverlayCommand("always approve")?.settingsPatch).toEqual({
      autoApproveAll: true,
    });
    expect(matchInstantOverlayCommand("require confirmation")?.settingsPatch).toEqual({
      autoApproveAll: false,
    });
    expect(matchInstantOverlayCommand("new tab")?.actions[0]?.label).toBe("New tab");
    expect(matchInstantOverlayCommand("scroll to top")?.actions[0]?.label).toBe("Scroll to top");
  });

  test("Tauri capability grants live-overlay and canvas compositor exclusion, click-through, and cursor", () => {
    const capPath = resolve(process.cwd(), "src-tauri/capabilities/default.json");
    const cap = JSON.parse(readFileSync(capPath, "utf8")) as {
      windows: string[];
      permissions: string[];
    };
    expect(cap.windows).toContain("live-overlay");
    expect(cap.windows).toContain("live-overlay-canvas");
    expect(cap.permissions).toContain("core:window:allow-start-dragging");
    expect(cap.permissions).toContain("core:window:allow-set-always-on-top");
    expect(cap.permissions).toContain("core:window:allow-set-content-protected");
    expect(cap.permissions).toContain("core:window:allow-set-ignore-cursor-events");
    expect(cap.permissions).toContain("core:window:allow-set-focusable");
    expect(cap.permissions).toContain("core:window:allow-cursor-position");
    expect(cap.permissions).toContain("core:window:allow-set-visible-on-all-workspaces");
    expect(cap.permissions).toContain("core:window:allow-minimize");
    expect(cap.permissions).toContain("core:window:allow-unminimize");
    expect(cap.permissions).toContain("core:window:allow-available-monitors");
    expect(cap.permissions).toContain("core:window:allow-primary-monitor");
  });

  test("FrameGate detects localized pixel changes and skips static frames", () => {
    const gate = new FrameGate(8);
    const frameA = new Uint8Array(64 * 36).fill(100);
    const first = gate.feedGrid(frameA, 1920, 1080);
    expect(first.changed).toBe(true);
    expect(first.changedRect).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });

    const staticNext = gate.feedGrid(new Uint8Array(frameA), 1920, 1080);
    expect(staticNext.changed).toBe(false);
    expect(staticNext.changeRatio).toBe(0);
    expect(staticNext.changedRect).toBeNull();

    const frameB = new Uint8Array(frameA);
    frameB[10 * 64 + 20] = 200;
    frameB[11 * 64 + 21] = 210;
    const diff = gate.feedGrid(frameB, 1920, 1080);
    expect(diff.changed).toBe(true);
    expect(diff.changeRatio).toBeGreaterThan(0);
    expect(diff.changeRatio).toBeLessThan(0.01);
    expect(diff.changedRect).not.toBeNull();
    expect(diff.changedRect?.x).toBe(600);
    expect(diff.changedRect?.y).toBe(300);

    gate.reset();
    expect(gate.feedGrid(frameB, 1920, 1080).changed).toBe(true);
  });

  test("detectPhysicalMouseOverride respects synthetic cursor grace and catches manual takeover", () => {
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.liveStreamEnabled).toBe(true);
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.liveStreamFps).toBe(3);
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.desktopCanvasEnabled).toBe(true);
    expect(DEFAULT_LIVE_OVERLAY_SETTINGS.mouseOverrideEnabled).toBe(true);

    const syntheticMove = detectPhysicalMouseOverride({
      current: { x: 500, y: 300, at: 1000 },
      previous: { x: 100, y: 100, at: 930 },
      lastSynthetic: { x: 505, y: 298, at: 900 },
    });
    expect(syntheticMove.overridden).toBe(false);

    const smallJitter = detectPhysicalMouseOverride({
      current: { x: 520, y: 310, at: 2000 },
      previous: { x: 500, y: 300, at: 1930 },
      lastSynthetic: null,
    });
    expect(smallJitter.overridden).toBe(false);

    const manualTakeover = detectPhysicalMouseOverride({
      current: { x: 820, y: 310, at: 2000 },
      previous: { x: 500, y: 300, at: 1930 },
      lastSynthetic: { x: 500, y: 300, at: 1900 },
    });
    expect(manualTakeover.overridden).toBe(true);
    expect(manualTakeover.travelPx).toBeGreaterThan(300);

    const interrupted = interruptLiveOverlay("manual_mouse_override");
    expect(interrupted.phase).toBe("idle");
    expect(interrupted.canvasOverlay).toBeNull();
  });

  test("Live Overlay UI hooks settle interrupted playback, retry failed interrupts, and close disabled canvas", () => {
    const voiceSrc = readFileSync(
      resolve(process.cwd(), "ui/src/pages/live-overlay/useLiveOverlayVoice.ts"),
      "utf8"
    );
    expect(voiceSrc).toContain("playbackFinishRef");
    expect(voiceSrc).toContain("playbackTokenRef");
    expect(voiceSrc).toContain("captureTokenRef");

    const watchdogSrc = readFileSync(
      resolve(process.cwd(), "ui/src/pages/live-overlay/useMouseOverrideWatchdog.ts"),
      "utf8"
    );
    expect(watchdogSrc).toContain("interruptInFlight");
    expect(watchdogSrc).toContain(".catch(() => undefined)");

    const tauriSrc = readFileSync(resolve(process.cwd(), "ui/src/lib/tauriLiveOverlay.ts"), "utf8");
    expect(tauriSrc).toContain("options.withCanvas === false");
    expect(tauriSrc).toContain("closeLiveOverlayCanvasWindow()");

    const settingsSrc = readFileSync(
      resolve(process.cwd(), "ui/src/pages/settings/LiveOverlaySettings.tsx"),
      "utf8"
    );
    expect(settingsSrc).toContain("draft?.desktopCanvasEnabled");
    expect(settingsSrc).toContain("loadError");
    expect(voiceSrc).toContain("BARGE_IN_STOP_PATTERN");
    expect(voiceSrc).toContain("bargeInRecognitionRef");

    const canvasSrc = readFileSync(
      resolve(process.cwd(), "ui/src/pages/LiveOverlayCanvas.tsx"),
      "utf8"
    );
    expect(canvasSrc).toContain("subscribeLiveOverlayEvents");
    expect(canvasSrc).not.toContain("setInterval");
  });

  test("scales 5K frames to 1280px space and rescales VLM coordinates losslessly back to screen pixels", () => {
    const scaled = computeScaledDimensions(5120, 2880, 1280);
    expect(scaled).toEqual({ width: 1280, height: 720 });
    expect(rescaleOverlayPoint(640, 360, 1280, 720, 5120, 2880)).toEqual({ x: 2560, y: 1440 });
    expect(rescaleOverlayPoint(1280, 720, 1280, 720, 5120, 2880)).toEqual({ x: 5120, y: 2880 });
    expect(rescaleOverlayPoint(300, 200, 1280, 720, 1280, 720)).toEqual({ x: 300, y: 200 });
  });

  test("IncrementalPlannerStreamParser fires streamed NDJSON actions immediately on line 1 with rescaled coordinates", () => {
    const streamedActions: string[] = [];
    const streamedAnnotations: string[] = [];
    const parser = new IncrementalPlannerStreamParser({
      maxSteps: 6,
      scale: { vlmWidth: 1280, vlmHeight: 720, screenWidth: 2560, screenHeight: 1440 },
      onAction: (action) =>
        streamedActions.push(`${action.action}@${action.x ?? 0},${action.y ?? 0}`),
      onAnnotation: (ann) => streamedAnnotations.push(`${ann.kind}@${ann.x},${ann.y}`),
    });

    parser.push('{"type":"annotation","kind":"ring","x":100,"y":50,"label":"Search"}\n');
    expect(streamedAnnotations).toEqual(["ring@200,100"]);
    expect(streamedActions).toEqual([]);

    parser.push('{"type":"action","action":"click","x":100,"y":50,"label":"Click search"');
    expect(streamedActions).toEqual([]);
    parser.push('}\n{"type":"action","action":"type","text":"hello"}\n');
    expect(streamedActions).toEqual(["click@200,100", "type@0,0"]);

    parser.push('{"type":"done","reply":"Typed hello.","done":true}');
    const { parsed, streamedCount } = parser.finalize();
    expect(streamedCount).toBe(2);
    expect(parsed.reply).toBe("Typed hello.");
    expect(parsed.done).toBe(true);
    expect(parsed.actions).toHaveLength(2);
    expect(parsed.actions[0]).toMatchObject({ action: "click", x: 200, y: 100 });
  });

  test("SSE push bus delivers live canvas updates immediately and cleans up on abort", async () => {
    const controller = new AbortController();
    const before = liveOverlaySubscriberCount();
    const stream = createLiveOverlaySseStream(
      () => ({ phase: "idle" }),
      () => null,
      controller.signal
    );
    const reader = stream.getReader();
    const decoder = new TextDecoder();

    const initialChunk = await reader.read();
    expect(decoder.decode(initialChunk.value)).toContain("event: state");
    expect(liveOverlaySubscriberCount()).toBe(before + 1);

    publishLiveOverlayEvent({
      type: "canvas",
      canvasOverlay: {
        mode: "drive",
        screenWidth: 1920,
        screenHeight: 1080,
        annotations: [],
        targets: [],
      },
      phase: "acting",
      ts: Date.now(),
    });
    const canvasChunk = await reader.read();
    const decoded = decoder.decode(canvasChunk.value);
    expect(decoded).toContain("event: canvas");
    expect(decoded).toContain('"phase":"acting"');

    controller.abort();
    await reader.cancel();
    expect(liveOverlaySubscriberCount()).toBe(before);
  });
});
