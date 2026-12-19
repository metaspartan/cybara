import { readFileSync } from "fs";
import { randomUUID } from "crypto";
import { agentManager } from "./agent";
import { computerUseDoctor, handleComputerUse } from "./computer-use";
import { screenshotDimensions } from "./computer-use-screenshot";
import { config } from "./config";
import {
  decisionProviderById,
  evaluateWithDecisionModel,
  getDefaultDecisionModel,
  listDecisionModels,
  parseDecisionModelRef,
} from "./decisions/registry";
import type { DecisionBatch } from "./decisions/types";
import {
  liveOverlayFrameStream,
  type CursorPoint,
  type FrameChangedRect,
  type LiveStreamStatusSnapshot,
} from "./live-overlay-stream";
import { providerManager } from "./providers";

export type LiveOverlayMode = "dry-run" | "guide" | "drive";
export type LiveOverlayPlannerSource = "provider" | "agent";
export type LiveOverlayPhase =
  | "idle"
  | "listening"
  | "deciding"
  | "planning"
  | "acting"
  | "awaiting_confirmation";

export interface LiveOverlaySettings {
  enabled: boolean;
  mode: LiveOverlayMode;
  decisionEnabled: boolean;
  decisionModel: string;
  plannerSource: LiveOverlayPlannerSource;
  plannerAgentId: string;
  plannerProviderId: string;
  plannerModel: string;
  voiceInputEnabled: boolean;
  handsFreeEnabled: boolean;
  speakReplies: boolean;
  pushToTalkHotkey: string;
  confirmRiskyActions: boolean;
  autoApproveAll: boolean;
  maxStepsPerTurn: number;
  maxRoundsPerTurn: number;
  captureScreen: boolean;
  liveStreamEnabled: boolean;
  liveStreamFps: number;
  desktopCanvasEnabled: boolean;
  mouseOverrideEnabled: boolean;
  compactByDefault: boolean;
  minimizeMainOnLaunch: boolean;
  autoLaunchWindow: boolean;
}

export interface OverlayAnnotation {
  kind: "ring" | "box" | "arrow" | "label";
  x: number;
  y: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
  label?: string;
}

export interface OverlayPlannedAction {
  action: string;
  label: string;
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  keys?: string[];
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
  risky?: boolean;
  source: "instant" | "planner";
  status: "planned" | "dry-run" | "guide" | "executed" | "blocked" | "failed";
  detail?: string;
}

export interface OverlayDecisionTelemetry {
  used: boolean;
  model: string;
  elapsedMs: number;
  actionableProbability?: number;
  needsVisionProbability?: number;
  riskLevel?: "safe" | "confirm" | "block";
  confidence?: number;
  error?: string;
}

export interface OverlayScreenCapture {
  filePath?: string;
  width?: number;
  height?: number;
  elapsedMs: number;
  elementsSummary?: string;
  base64?: string;
  changedRect?: FrameChangedRect | null;
  fromStream?: boolean;
}

export interface OverlayCanvasState {
  mode: LiveOverlayMode;
  screenWidth: number;
  screenHeight: number;
  annotations: OverlayAnnotation[];
  targets: Array<{ x: number; y: number; label: string; action: string }>;
  updatedAt: number;
  expiresAt: number;
}

export interface OverlayPendingConfirmation {
  id: string;
  turnId: string;
  utterance: string;
  reason: string;
  mode: LiveOverlayMode;
  actions: OverlayPlannedAction[];
  createdAt: string;
}

export interface OverlayTurnRecord {
  id: string;
  createdAt: string;
  utterance: string;
  mode: LiveOverlayMode;
  source: "instant" | "planner" | "decision-only";
  status: "completed" | "dry-run" | "guide" | "awaiting_confirmation" | "cancelled" | "error";
  reply: string;
  plannerModel?: string;
  plannerProvider?: string;
  decision?: OverlayDecisionTelemetry;
  actions: OverlayPlannedAction[];
  annotations?: OverlayAnnotation[];
  roundsExecuted?: number;
  screenshotPath?: string;
  screenshotWidth?: number;
  screenshotHeight?: number;
  totalElapsedMs: number;
  plannerElapsedMs?: number;
  executionElapsedMs?: number;
  confirmationId?: string;
  error?: string;
}

export interface LiveOverlayStateSnapshot {
  phase: LiveOverlayPhase;
  phaseDetail: string;
  currentRound: number;
  maxRounds: number;
  activeTurnId: string | null;
  pendingConfirmation: OverlayPendingConfirmation | null;
  turns: OverlayTurnRecord[];
  latestScreenshotPath: string | null;
  lastSyntheticCursor: CursorPoint | null;
  canvasOverlay: OverlayCanvasState | null;
  stream: LiveStreamStatusSnapshot;
}

export interface LiveOverlayTurnInput {
  text: string;
  mode?: LiveOverlayMode;
  captureScreen?: boolean;
  approvedRisk?: boolean;
}

const LIVE_OVERLAY_CONFIG_KEY = "live_overlay";
const MAX_TURN_HISTORY = 20;

export const DEFAULT_LIVE_OVERLAY_SETTINGS: LiveOverlaySettings = {
  enabled: false,
  mode: "dry-run",
  decisionEnabled: true,
  decisionModel: "typesafe/kev-4b",
  plannerSource: "provider",
  plannerAgentId: "",
  plannerProviderId: "",
  plannerModel: "",
  voiceInputEnabled: true,
  handsFreeEnabled: false,
  speakReplies: false,
  pushToTalkHotkey: "Ctrl+Space",
  confirmRiskyActions: true,
  autoApproveAll: false,
  maxStepsPerTurn: 6,
  maxRoundsPerTurn: 4,
  captureScreen: true,
  liveStreamEnabled: true,
  liveStreamFps: 3,
  desktopCanvasEnabled: true,
  mouseOverrideEnabled: true,
  compactByDefault: true,
  minimizeMainOnLaunch: false,
  autoLaunchWindow: true,
};

let currentPhase: LiveOverlayPhase = "idle";
let currentPhaseDetail = "";
let currentRound = 0;
let currentMaxRounds = 1;
let activeTurnId: string | null = null;
let activeAbortController: AbortController | null = null;
let pendingConfirmation: OverlayPendingConfirmation | null = null;
let latestScreenshotPath: string | null = null;
let lastSyntheticCursor: CursorPoint | null = null;
let activeCanvasOverlay: OverlayCanvasState | null = null;
const turnHistory: OverlayTurnRecord[] = [];

const RISKY_TEXT_PATTERN =
  /\b(send|email|submit|delete|remove|erase|rm\s+-rf|purchase|buy|pay|checkout|transfer|wire|password|secret|token|credential|api[\s_-]?key|format\s+disk|shutdown|reboot)\b/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function clampSteps(value: unknown, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(12, Math.round(num)));
}

function clampRounds(value: unknown, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(8, Math.round(num)));
}

function clampFps(value: unknown, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(6, Math.round(num)));
}

function normalizeMode(value: unknown, fallback: LiveOverlayMode): LiveOverlayMode {
  if (value === "dry-run" || value === "guide" || value === "drive") return value;
  return fallback;
}

function normalizePlannerSource(
  value: unknown,
  fallback: LiveOverlayPlannerSource
): LiveOverlayPlannerSource {
  if (value === "provider" || value === "agent") return value;
  return fallback;
}

export function getLiveOverlaySettings(): LiveOverlaySettings {
  const raw = config.get<Partial<LiveOverlaySettings>>(LIVE_OVERLAY_CONFIG_KEY);
  const globalDecisionModel = getDefaultDecisionModel();
  if (!raw || !isRecord(raw)) {
    return {
      ...DEFAULT_LIVE_OVERLAY_SETTINGS,
      decisionModel: globalDecisionModel || DEFAULT_LIVE_OVERLAY_SETTINGS.decisionModel,
    };
  }
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_LIVE_OVERLAY_SETTINGS.enabled,
    mode: normalizeMode(raw.mode, DEFAULT_LIVE_OVERLAY_SETTINGS.mode),
    decisionEnabled:
      typeof raw.decisionEnabled === "boolean"
        ? raw.decisionEnabled
        : DEFAULT_LIVE_OVERLAY_SETTINGS.decisionEnabled,
    decisionModel:
      typeof raw.decisionModel === "string" && raw.decisionModel.trim()
        ? raw.decisionModel.trim()
        : globalDecisionModel || DEFAULT_LIVE_OVERLAY_SETTINGS.decisionModel,
    plannerSource: normalizePlannerSource(
      raw.plannerSource,
      DEFAULT_LIVE_OVERLAY_SETTINGS.plannerSource
    ),
    plannerAgentId: typeof raw.plannerAgentId === "string" ? raw.plannerAgentId.trim() : "",
    plannerProviderId:
      typeof raw.plannerProviderId === "string" ? raw.plannerProviderId.trim() : "",
    plannerModel: typeof raw.plannerModel === "string" ? raw.plannerModel.trim() : "",
    voiceInputEnabled:
      typeof raw.voiceInputEnabled === "boolean"
        ? raw.voiceInputEnabled
        : DEFAULT_LIVE_OVERLAY_SETTINGS.voiceInputEnabled,
    handsFreeEnabled:
      typeof raw.handsFreeEnabled === "boolean"
        ? raw.handsFreeEnabled
        : DEFAULT_LIVE_OVERLAY_SETTINGS.handsFreeEnabled,
    speakReplies:
      typeof raw.speakReplies === "boolean"
        ? raw.speakReplies
        : DEFAULT_LIVE_OVERLAY_SETTINGS.speakReplies,
    pushToTalkHotkey:
      typeof raw.pushToTalkHotkey === "string" && raw.pushToTalkHotkey.trim()
        ? raw.pushToTalkHotkey.trim()
        : DEFAULT_LIVE_OVERLAY_SETTINGS.pushToTalkHotkey,
    confirmRiskyActions:
      typeof raw.confirmRiskyActions === "boolean"
        ? raw.confirmRiskyActions
        : DEFAULT_LIVE_OVERLAY_SETTINGS.confirmRiskyActions,
    autoApproveAll:
      typeof raw.autoApproveAll === "boolean"
        ? raw.autoApproveAll
        : DEFAULT_LIVE_OVERLAY_SETTINGS.autoApproveAll,
    maxStepsPerTurn: clampSteps(raw.maxStepsPerTurn, DEFAULT_LIVE_OVERLAY_SETTINGS.maxStepsPerTurn),
    maxRoundsPerTurn: clampRounds(
      raw.maxRoundsPerTurn,
      DEFAULT_LIVE_OVERLAY_SETTINGS.maxRoundsPerTurn
    ),
    captureScreen:
      typeof raw.captureScreen === "boolean"
        ? raw.captureScreen
        : DEFAULT_LIVE_OVERLAY_SETTINGS.captureScreen,
    liveStreamEnabled:
      typeof raw.liveStreamEnabled === "boolean"
        ? raw.liveStreamEnabled
        : DEFAULT_LIVE_OVERLAY_SETTINGS.liveStreamEnabled,
    liveStreamFps: clampFps(raw.liveStreamFps, DEFAULT_LIVE_OVERLAY_SETTINGS.liveStreamFps),
    desktopCanvasEnabled:
      typeof raw.desktopCanvasEnabled === "boolean"
        ? raw.desktopCanvasEnabled
        : DEFAULT_LIVE_OVERLAY_SETTINGS.desktopCanvasEnabled,
    mouseOverrideEnabled:
      typeof raw.mouseOverrideEnabled === "boolean"
        ? raw.mouseOverrideEnabled
        : DEFAULT_LIVE_OVERLAY_SETTINGS.mouseOverrideEnabled,
    compactByDefault:
      typeof raw.compactByDefault === "boolean"
        ? raw.compactByDefault
        : DEFAULT_LIVE_OVERLAY_SETTINGS.compactByDefault,
    minimizeMainOnLaunch:
      typeof raw.minimizeMainOnLaunch === "boolean"
        ? raw.minimizeMainOnLaunch
        : DEFAULT_LIVE_OVERLAY_SETTINGS.minimizeMainOnLaunch,
    autoLaunchWindow:
      typeof raw.autoLaunchWindow === "boolean"
        ? raw.autoLaunchWindow
        : DEFAULT_LIVE_OVERLAY_SETTINGS.autoLaunchWindow,
  };
}

export function updateLiveOverlaySettings(patch: unknown): LiveOverlaySettings {
  const current = getLiveOverlaySettings();
  const data = isRecord(patch) ? patch : {};
  const next: LiveOverlaySettings = {
    enabled: typeof data.enabled === "boolean" ? data.enabled : current.enabled,
    mode: normalizeMode(data.mode, current.mode),
    decisionEnabled:
      typeof data.decisionEnabled === "boolean" ? data.decisionEnabled : current.decisionEnabled,
    decisionModel:
      typeof data.decisionModel === "string" ? data.decisionModel.trim() : current.decisionModel,
    plannerSource: normalizePlannerSource(data.plannerSource, current.plannerSource),
    plannerAgentId:
      typeof data.plannerAgentId === "string" ? data.plannerAgentId.trim() : current.plannerAgentId,
    plannerProviderId:
      typeof data.plannerProviderId === "string"
        ? data.plannerProviderId.trim()
        : current.plannerProviderId,
    plannerModel:
      typeof data.plannerModel === "string" ? data.plannerModel.trim() : current.plannerModel,
    voiceInputEnabled:
      typeof data.voiceInputEnabled === "boolean"
        ? data.voiceInputEnabled
        : current.voiceInputEnabled,
    handsFreeEnabled:
      typeof data.handsFreeEnabled === "boolean" ? data.handsFreeEnabled : current.handsFreeEnabled,
    speakReplies: typeof data.speakReplies === "boolean" ? data.speakReplies : current.speakReplies,
    pushToTalkHotkey:
      typeof data.pushToTalkHotkey === "string" && data.pushToTalkHotkey.trim()
        ? data.pushToTalkHotkey.trim()
        : current.pushToTalkHotkey,
    confirmRiskyActions:
      typeof data.confirmRiskyActions === "boolean"
        ? data.confirmRiskyActions
        : current.confirmRiskyActions,
    autoApproveAll:
      typeof data.autoApproveAll === "boolean" ? data.autoApproveAll : current.autoApproveAll,
    maxStepsPerTurn: clampSteps(data.maxStepsPerTurn, current.maxStepsPerTurn),
    maxRoundsPerTurn: clampRounds(data.maxRoundsPerTurn, current.maxRoundsPerTurn),
    captureScreen:
      typeof data.captureScreen === "boolean" ? data.captureScreen : current.captureScreen,
    liveStreamEnabled:
      typeof data.liveStreamEnabled === "boolean"
        ? data.liveStreamEnabled
        : current.liveStreamEnabled,
    liveStreamFps: clampFps(data.liveStreamFps, current.liveStreamFps),
    desktopCanvasEnabled:
      typeof data.desktopCanvasEnabled === "boolean"
        ? data.desktopCanvasEnabled
        : current.desktopCanvasEnabled,
    mouseOverrideEnabled:
      typeof data.mouseOverrideEnabled === "boolean"
        ? data.mouseOverrideEnabled
        : current.mouseOverrideEnabled,
    compactByDefault:
      typeof data.compactByDefault === "boolean" ? data.compactByDefault : current.compactByDefault,
    minimizeMainOnLaunch:
      typeof data.minimizeMainOnLaunch === "boolean"
        ? data.minimizeMainOnLaunch
        : current.minimizeMainOnLaunch,
    autoLaunchWindow:
      typeof data.autoLaunchWindow === "boolean" ? data.autoLaunchWindow : current.autoLaunchWindow,
  };
  config.set(LIVE_OVERLAY_CONFIG_KEY, next);
  return next;
}

export function matchOverlayVoiceConfirmation(utterance: string): "approve" | "cancel" | null {
  const cleaned = utterance
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+$/g, "")
    .trim();
  if (!cleaned) return null;
  if (
    /^(yes|yeah|yep|confirm|confirmed|approve|approved|proceed|go ahead|do it|run it|ok|okay)$/.test(
      cleaned
    )
  ) {
    return "approve";
  }
  if (/^(no|nope|cancel|abort|deny|reject|stop|don't|do not|never mind|nevermind)$/.test(cleaned)) {
    return "cancel";
  }
  return null;
}

export function matchInstantOverlayCommand(utterance: string): {
  reply: string;
  actions: OverlayPlannedAction[];
  isStop?: boolean;
  settingsPatch?: Partial<LiveOverlaySettings>;
} | null {
  const normalized = utterance.trim();
  const lower = normalized
    .toLowerCase()
    .replace(/[.!?]+$/g, "")
    .trim();
  if (!lower) return null;

  if (/^(stop|cancel|abort|halt|never mind|nevermind)$/.test(lower)) {
    return {
      reply: "Stopped active overlay actions.",
      actions: [],
      isStop: true,
    };
  }

  if (/^(switch to |enable )?drive mode$/.test(lower)) {
    return {
      reply: "Switched to Drive mode.",
      actions: [],
      settingsPatch: { mode: "drive" },
    };
  }
  if (/^(switch to |enable )?guide mode$/.test(lower)) {
    return {
      reply: "Switched to Guide mode.",
      actions: [],
      settingsPatch: { mode: "guide" },
    };
  }
  if (/^(switch to |enable )?dry[- ]?run( mode)?$/.test(lower)) {
    return {
      reply: "Switched to Dry-run mode.",
      actions: [],
      settingsPatch: { mode: "dry-run" },
    };
  }
  if (/^(always approve|enable auto[- ]?approve|turn on auto[- ]?approve)$/.test(lower)) {
    return {
      reply: "Auto-approve enabled for all overlay actions.",
      actions: [],
      settingsPatch: { autoApproveAll: true },
    };
  }
  if (/^(require confirmation|disable auto[- ]?approve|turn off auto[- ]?approve)$/.test(lower)) {
    return {
      reply: "Safety confirmations re-enabled.",
      actions: [],
      settingsPatch: { autoApproveAll: false },
    };
  }

  const mod = process.platform === "darwin" ? "Meta" : "Control";

  const simpleShortcuts: Record<
    string,
    { reply: string; label: string; keys: string[]; risky?: boolean }
  > = {
    "new tab": { reply: "Opening a new tab.", label: "New tab", keys: [mod, "t"] },
    "close tab": { reply: "Closing current tab.", label: "Close tab", keys: [mod, "w"] },
    "reopen tab": {
      reply: "Reopening closed tab.",
      label: "Reopen tab",
      keys: [mod, "Shift", "t"],
    },
    "go back": {
      reply: "Navigating back.",
      label: "Navigate back",
      keys: process.platform === "darwin" ? ["Meta", "BracketLeft"] : ["Alt", "ArrowLeft"],
    },
    "go forward": {
      reply: "Navigating forward.",
      label: "Navigate forward",
      keys: process.platform === "darwin" ? ["Meta", "BracketRight"] : ["Alt", "ArrowRight"],
    },
    refresh: { reply: "Refreshing page.", label: "Refresh", keys: [mod, "r"] },
    reload: { reply: "Reloading page.", label: "Reload", keys: [mod, "r"] },
    "reset zoom": { reply: "Resetting zoom.", label: "Reset zoom", keys: [mod, "0"] },
    copy: { reply: "Copied selection.", label: "Copy", keys: [mod, "c"] },
    paste: { reply: "Pasted clipboard.", label: "Paste", keys: [mod, "v"] },
    cut: { reply: "Cut selection.", label: "Cut", keys: [mod, "x"] },
    "select all": { reply: "Selected all.", label: "Select all", keys: [mod, "a"] },
    undo: { reply: "Undid last action.", label: "Undo", keys: [mod, "z"] },
    redo: { reply: "Redid action.", label: "Redo", keys: [mod, "Shift", "z"] },
    save: { reply: "Saved.", label: "Save", keys: [mod, "s"] },
    find: { reply: "Opened find bar.", label: "Find", keys: [mod, "f"] },
    "switch app": {
      reply: "Switching application.",
      label: "Switch app",
      keys: process.platform === "darwin" ? ["Meta", "Tab"] : ["Alt", "Tab"],
    },
    "switch window": {
      reply: "Switching window.",
      label: "Switch window",
      keys: process.platform === "darwin" ? ["Meta", "Tab"] : ["Alt", "Tab"],
    },
    "scroll to top": {
      reply: "Scrolling to top.",
      label: "Scroll to top",
      keys: process.platform === "darwin" ? ["Meta", "ArrowUp"] : ["Control", "Home"],
    },
    "scroll to bottom": {
      reply: "Scrolling to bottom.",
      label: "Scroll to bottom",
      keys: process.platform === "darwin" ? ["Meta", "ArrowDown"] : ["Control", "End"],
    },
    "page down": { reply: "Paging down.", label: "Page Down", keys: ["PageDown"] },
    "page up": { reply: "Paging up.", label: "Page Up", keys: ["PageUp"] },
  };
  const shortcut = simpleShortcuts[lower];
  if (shortcut) {
    return {
      reply: shortcut.reply,
      actions: [
        {
          action: "key",
          label: shortcut.label,
          keys: shortcut.keys,
          risky: shortcut.risky === true,
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  const scrollMatch = lower.match(/^scroll\s+(up|down|left|right)(?:\s+(\d+))?$/);
  if (scrollMatch?.[1]) {
    const direction = scrollMatch[1] as "up" | "down" | "left" | "right";
    const amount = scrollMatch[2]
      ? Math.max(1, Math.min(20, Number.parseInt(scrollMatch[2], 10)))
      : 5;
    return {
      reply: `Scrolling ${direction}.`,
      actions: [
        {
          action: "scroll",
          label: `Scroll ${direction} (${amount})`,
          direction,
          amount,
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  if (lower === "next tab") {
    return {
      reply: "Switching to the next tab.",
      actions: [
        {
          action: "key",
          label: "Press Ctrl+Tab",
          keys: ["Control", "Tab"],
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  if (lower === "previous tab" || lower === "prev tab") {
    return {
      reply: "Switching to the previous tab.",
      actions: [
        {
          action: "key",
          label: "Press Ctrl+Shift+Tab",
          keys: ["Control", "Shift", "Tab"],
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  if (lower === "zoom in") {
    return {
      reply: "Zooming in.",
      actions: [
        {
          action: "key",
          label: "Zoom in",
          keys: [process.platform === "darwin" ? "Meta" : "Control", "Equal"],
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  if (lower === "zoom out") {
    return {
      reply: "Zooming out.",
      actions: [
        {
          action: "key",
          label: "Zoom out",
          keys: [process.platform === "darwin" ? "Meta" : "Control", "Minus"],
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  const pressMatch = normalized.match(/^press\s+([a-zA-Z0-9+_ -]{1,40})$/i);
  if (pressMatch?.[1]) {
    const parts = pressMatch[1]
      .split("+")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 1) {
      return {
        reply: `Pressing ${parts.join("+")}.`,
        actions: [
          {
            action: "key",
            label: `Press ${parts.join("+")}`,
            keys: parts,
            source: "instant",
            status: "planned",
          },
        ],
      };
    }
    if (parts[0]) {
      return {
        reply: `Pressing ${parts[0]}.`,
        actions: [
          {
            action: "key",
            label: `Press ${parts[0]}`,
            key: parts[0],
            source: "instant",
            status: "planned",
          },
        ],
      };
    }
  }

  const typeMatch = normalized.match(/^type\s+(.+)$/i);
  if (typeMatch?.[1]) {
    const textToType = typeMatch[1];
    return {
      reply: `Typing "${textToType.slice(0, 60)}".`,
      actions: [
        {
          action: "type",
          label: `Type "${textToType.slice(0, 48)}"`,
          text: textToType,
          risky: RISKY_TEXT_PATTERN.test(textToType),
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  return null;
}

export function assessOverlayActionRisk(
  utterance: string,
  actions: OverlayPlannedAction[],
  decision?: OverlayDecisionTelemetry
): { requiresConfirmation: boolean; reason: string } {
  if (decision?.riskLevel === "block" || decision?.riskLevel === "confirm") {
    return {
      requiresConfirmation: true,
      reason: `Decision model (${decision.model}) flagged this request as "${decision.riskLevel}".`,
    };
  }
  if (RISKY_TEXT_PATTERN.test(utterance)) {
    return {
      requiresConfirmation: true,
      reason: "Safety gate requires confirmation before sends, deletes, payments, or credentials.",
    };
  }
  const flaggedAction = actions.find(
    (item) => item.risky || (item.text && RISKY_TEXT_PATTERN.test(item.text))
  );
  if (flaggedAction) {
    return {
      requiresConfirmation: true,
      reason: `Action "${flaggedAction.label}" was flagged for user confirmation.`,
    };
  }
  return { requiresConfirmation: false, reason: "" };
}

export function parsePlannerOutput(
  rawText: string,
  maxSteps: number
): {
  reply: string;
  done: boolean;
  actions: OverlayPlannedAction[];
  annotations: OverlayAnnotation[];
} {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch?.[1]?.trim() || trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as unknown;
      if (isRecord(parsed)) {
        const reply =
          typeof parsed.reply === "string" && parsed.reply.trim()
            ? parsed.reply.trim()
            : "Planned desktop actions.";
        const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
        const actions: OverlayPlannedAction[] = [];
        for (const item of rawActions.slice(0, maxSteps)) {
          if (!isRecord(item) || typeof item.action !== "string" || !item.action.trim()) continue;
          const action = item.action.trim().toLowerCase();
          const x =
            typeof item.x === "number" && Number.isFinite(item.x) ? Math.round(item.x) : undefined;
          const y =
            typeof item.y === "number" && Number.isFinite(item.y) ? Math.round(item.y) : undefined;
          const direction =
            item.direction === "up" ||
            item.direction === "down" ||
            item.direction === "left" ||
            item.direction === "right"
              ? item.direction
              : undefined;
          const amount =
            typeof item.amount === "number" && Number.isFinite(item.amount)
              ? Math.max(1, Math.min(30, Math.round(item.amount)))
              : undefined;
          const text = typeof item.text === "string" ? item.text : undefined;
          const key = typeof item.key === "string" ? item.key : undefined;
          const keys = Array.isArray(item.keys)
            ? item.keys.filter(
                (value): value is string => typeof value === "string" && value.length > 0
              )
            : undefined;
          const label =
            typeof item.label === "string" && item.label.trim()
              ? item.label.trim()
              : x !== undefined && y !== undefined
                ? `${action} (${x}, ${y})`
                : text
                  ? `${action} "${text.slice(0, 36)}"`
                  : action;
          actions.push({
            action,
            label,
            ...(x !== undefined ? { x } : {}),
            ...(y !== undefined ? { y } : {}),
            ...(text !== undefined ? { text } : {}),
            ...(key !== undefined ? { key } : {}),
            ...(keys && keys.length > 0 ? { keys } : {}),
            ...(direction ? { direction } : {}),
            ...(amount !== undefined ? { amount } : {}),
            risky: item.risky === true,
            source: "planner",
            status: "planned",
          });
        }
        const rawAnnotations = Array.isArray(parsed.annotations) ? parsed.annotations : [];
        const annotations: OverlayAnnotation[] = [];
        for (const ann of rawAnnotations.slice(0, 8)) {
          if (!isRecord(ann)) continue;
          const kind =
            ann.kind === "ring" ||
            ann.kind === "box" ||
            ann.kind === "arrow" ||
            ann.kind === "label"
              ? ann.kind
              : "ring";
          const x = typeof ann.x === "number" && Number.isFinite(ann.x) ? Math.round(ann.x) : null;
          const y = typeof ann.y === "number" && Number.isFinite(ann.y) ? Math.round(ann.y) : null;
          if (x === null || y === null) continue;
          const width =
            typeof ann.width === "number" && Number.isFinite(ann.width)
              ? Math.round(ann.width)
              : undefined;
          const height =
            typeof ann.height === "number" && Number.isFinite(ann.height)
              ? Math.round(ann.height)
              : undefined;
          const x2 =
            typeof ann.x2 === "number" && Number.isFinite(ann.x2) ? Math.round(ann.x2) : undefined;
          const y2 =
            typeof ann.y2 === "number" && Number.isFinite(ann.y2) ? Math.round(ann.y2) : undefined;
          const label =
            typeof ann.label === "string" && ann.label.trim() ? ann.label.trim() : undefined;
          annotations.push({
            kind,
            x,
            y,
            ...(width !== undefined ? { width } : {}),
            ...(height !== undefined ? { height } : {}),
            ...(x2 !== undefined ? { x2 } : {}),
            ...(y2 !== undefined ? { y2 } : {}),
            ...(label ? { label } : {}),
          });
        }
        const done = typeof parsed.done === "boolean" ? parsed.done : true;
        return { reply, done, actions, annotations };
      }
    } catch {
      void 0;
    }
  }
  return {
    reply: trimmed || "Done.",
    done: true,
    actions: [],
    annotations: [],
  };
}

export async function evaluateOverlayDecision(
  utterance: string,
  settings: LiveOverlaySettings,
  signal?: AbortSignal
): Promise<OverlayDecisionTelemetry> {
  const modelRef = settings.decisionModel || getDefaultDecisionModel();
  if (!settings.decisionEnabled || !modelRef) {
    return { used: false, model: modelRef || "none", elapsedMs: 0 };
  }
  const parsed = parseDecisionModelRef(modelRef);
  if ("error" in parsed) {
    return { used: false, model: modelRef, elapsedMs: 0, error: parsed.error };
  }
  const started = performance.now();
  const batch: DecisionBatch = {
    state: {
      utterance,
      mode: settings.mode,
      surface: "desktop_live_overlay",
    },
    questions: {
      actionable: {
        type: "noul",
        instructions:
          "Is the user asking to perform a desktop UI action or inspect the current screen?",
      },
      needs_vision: {
        type: "noul",
        instructions: "Does fulfilling this request require seeing the current desktop screenshot?",
      },
      risk_level: {
        type: "choice",
        instructions:
          "Classify safety risk: 'safe' for normal navigation/reading/scrolling, 'confirm' for sending messages/deleting/submitting/modifying settings, 'block' for destructive wipes or credential theft.",
        options: ["safe", "confirm", "block"],
      },
    },
  };
  const result = await evaluateWithDecisionModel(parsed, batch, {
    signal,
    timeoutMs: 8000,
  });
  const elapsedMs = Math.round(performance.now() - started);
  if (!result.ok) {
    return {
      used: false,
      model: modelRef,
      elapsedMs,
      error: result.detail || result.reason,
    };
  }
  const actionable = result.answers.actionable;
  const needsVision = result.answers.needs_vision;
  const risk = result.answers.risk_level;
  const riskChoice =
    risk?.type === "choice" &&
    (risk.choice === "safe" || risk.choice === "confirm" || risk.choice === "block")
      ? risk.choice
      : "safe";
  return {
    used: true,
    model: `${parsed.providerId}/${result.model || parsed.model}`,
    elapsedMs,
    actionableProbability: actionable?.type === "noul" ? actionable.probability : undefined,
    needsVisionProbability: needsVision?.type === "noul" ? needsVision.probability : undefined,
    riskLevel: riskChoice,
    confidence: actionable?.confidence ?? risk?.confidence,
  };
}

export async function testLiveOverlayDecisionModel(
  modelRefOverride?: string
): Promise<OverlayDecisionTelemetry> {
  const settings = getLiveOverlaySettings();
  return evaluateOverlayDecision("Scroll down the page and inspect the visible heading", {
    ...settings,
    decisionEnabled: true,
    decisionModel: modelRefOverride?.trim() || settings.decisionModel,
  });
}

async function captureOverlayScreen(
  signal?: AbortSignal,
  preferStream = false
): Promise<OverlayScreenCapture | null> {
  if (preferStream) {
    const hot = liveOverlayFrameStream.getLatestFrame(1_500);
    if (hot?.base64) {
      if (hot.filePath) latestScreenshotPath = hot.filePath;
      return {
        filePath: hot.filePath,
        width: hot.width,
        height: hot.height,
        elapsedMs: 0,
        elementsSummary: hot.elementsSummary,
        base64: hot.base64,
        changedRect: hot.changedRect,
        fromStream: true,
      };
    }
  }
  const started = performance.now();
  try {
    const result = await handleComputerUse(
      { action: "capture", fullScreen: true },
      { abortSignal: signal }
    );
    const elapsedMs = Math.round(performance.now() - started);
    if (!result.ok) return null;
    let base64 = result.screenshot;
    if (!base64 && result.filePath) {
      try {
        base64 = readFileSync(result.filePath).toString("base64");
      } catch {
        void 0;
      }
    }
    if (result.filePath) {
      latestScreenshotPath = result.filePath;
    }
    const dims = base64
      ? screenshotDimensions(base64, result.screenshotMime || "image/png")
      : undefined;
    const elementsSummary = result.elements
      ? JSON.stringify(result.elements).slice(0, 3200)
      : undefined;
    return {
      filePath: result.filePath,
      width: result.viewport?.width ?? dims?.width,
      height: result.viewport?.height ?? dims?.height,
      elapsedMs,
      elementsSummary,
      base64,
    };
  } catch {
    return null;
  }
}

const OPENAI_VISION_PROVIDER_TYPES = new Set([
  "rad",
  "llamacpp",
  "vllm",
  "ollama",
  "lmstudio",
  "sglang",
  "custom",
  "openai",
  "openrouter",
  "deepseek",
]);

async function callOpenAiCompatibleVisionPlanner(input: {
  providerId?: string;
  model?: string;
  systemPrompt: string;
  userText: string;
  screenshotBase64?: string;
  signal?: AbortSignal;
}): Promise<string | null> {
  if (!input.providerId || !input.model || !input.screenshotBase64) return null;
  const provider = providerManager.get(input.providerId);
  if (!provider?.base_url || !OPENAI_VISION_PROVIDER_TYPES.has(provider.provider)) {
    return null;
  }
  const baseUrl = provider.base_url.replace(/\/+$/, "");
  const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (provider.api_key) {
    headers.Authorization = `Bearer ${provider.api_key}`;
  }
  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    signal: input.signal,
    body: JSON.stringify({
      model: input.model,
      max_tokens: 768,
      temperature: 0.2,
      messages: [
        { role: "system", content: input.systemPrompt },
        {
          role: "user",
          content: [
            { type: "text", text: input.userText },
            {
              type: "image_url",
              image_url: { url: `data:image/png;base64,${input.screenshotBase64}` },
            },
          ],
        },
      ],
    }),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return null;
}

function resolvePlannerTarget(settings: LiveOverlaySettings): {
  agentId: string;
  providerId?: string;
  model?: string;
  providerName: string;
  modelLabel: string;
} {
  const agents = agentManager.list();
  const providers = providerManager.list();
  const fallbackAgent = agents.find((agent) => agent.type === "main") ?? agents[0];
  if (!fallbackAgent) {
    throw new Error("No Cybara agent is configured to run Live Overlay planning.");
  }

  if (settings.plannerSource === "agent" && settings.plannerAgentId) {
    const chosen = agents.find((agent) => agent.id === settings.plannerAgentId) ?? fallbackAgent;
    const provider = providers.find((item) => item.id === chosen.provider);
    return {
      agentId: chosen.id,
      providerName: provider?.name || chosen.provider || "Default provider",
      modelLabel: chosen.model || "default",
    };
  }

  const chosenProvider =
    (settings.plannerProviderId
      ? providers.find((item) => item.id === settings.plannerProviderId)
      : undefined) ??
    providers.find((item) => Boolean(item.is_default)) ??
    providers[0];

  const model = settings.plannerModel || fallbackAgent.model || "default";
  return {
    agentId: fallbackAgent.id,
    providerId: chosenProvider?.id,
    model,
    providerName: chosenProvider?.name || fallbackAgent.provider || "Default provider",
    modelLabel: model,
  };
}

function buildOverlayPlannerPrompt(
  mode: LiveOverlayMode,
  maxSteps: number,
  screen: OverlayScreenCapture | null,
  round = 1,
  maxRounds = 1
): string {
  const screenMeta =
    screen?.width && screen?.height
      ? `Screen resolution: ${screen.width}x${screen.height}. Use pixel coordinates inside this space.`
      : "Screen dimensions are unknown; prefer keyboard/scroll/text actions or explain clearly.";
  return [
    "You are Cybara Live Overlay, a fast voice-and-vision desktop assistant.",
    `Active mode: ${mode}. Max actions this round: ${maxSteps}. Round ${round}/${maxRounds}.`,
    screenMeta,
    "Respond ONLY with a valid JSON object matching this exact schema (no markdown outside JSON):",
    JSON.stringify({
      reply: "concise 1-2 sentence spoken-friendly answer",
      done: true,
      actions: [
        {
          action: "click|double_click|right_click|move|type|key|hotkey|scroll|wait",
          label: "short human-readable label",
          x: 640,
          y: 360,
          text: "optional text for type",
          key: "optional key name",
          keys: ["Control", "t"],
          direction: "down",
          amount: 5,
          risky: false,
        },
      ],
      annotations: [
        {
          kind: "ring|box|arrow|label",
          x: 640,
          y: 360,
          width: 140,
          height: 44,
          x2: 720,
          y2: 360,
          label: "Target button",
        },
      ],
    }),
    "Rules:",
    "1. If the user is asking a question about what is on screen, answer concisely in `reply`, set `done: true`, and set `actions` to [].",
    "2. In `drive` mode, if more visual steps are needed after this batch finishes, set `done: false` so the overlay captures the updated screen and continues.",
    "3. Include `annotations` when pointing out UI regions (especially in `guide` or `dry-run` mode).",
    "4. Set `risky: true` on any action that sends messages/emails, deletes files, submits payments, or enters credentials.",
    "5. Keep `reply` concise and natural so it sounds crisp if spoken aloud.",
  ].join("\n");
}

function toDriverActionPayload(action: OverlayPlannedAction): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    action: action.action === "hotkey" ? "key" : action.action,
  };
  if (action.x !== undefined) payload.x = action.x;
  if (action.y !== undefined) payload.y = action.y;
  if (action.text !== undefined) payload.text = action.text;
  if (action.keys && action.keys.length > 0) {
    payload.key = action.keys.join("+");
  } else if (action.key !== undefined) {
    payload.key = action.key;
  }
  if (action.direction !== undefined) payload.direction = action.direction;
  if (action.amount !== undefined) payload.amount = action.amount;
  return payload;
}

function publishCanvasOverlay(input: {
  mode: LiveOverlayMode;
  screenWidth?: number;
  screenHeight?: number;
  annotations: OverlayAnnotation[];
  actions: OverlayPlannedAction[];
  ttlMs?: number;
}): void {
  const targets = input.actions
    .filter((item) => item.x !== undefined && item.y !== undefined)
    .map((item) => ({
      x: item.x ?? 0,
      y: item.y ?? 0,
      label: item.label,
      action: item.action,
    }));
  if (input.annotations.length === 0 && targets.length === 0) return;
  const now = Date.now();
  activeCanvasOverlay = {
    mode: input.mode,
    screenWidth: input.screenWidth || 1920,
    screenHeight: input.screenHeight || 1080,
    annotations: input.annotations,
    targets,
    updatedAt: now,
    expiresAt: now + (input.ttlMs ?? 8_000),
  };
}

async function executeOverlayActions(
  actions: OverlayPlannedAction[],
  signal?: AbortSignal
): Promise<{
  actions: OverlayPlannedAction[];
  screenshotPath?: string;
  screenshotWidth?: number;
  screenshotHeight?: number;
  elapsedMs: number;
}> {
  const started = performance.now();
  const lastCoord = [...actions]
    .reverse()
    .find((item) => item.x !== undefined && item.y !== undefined);
  if (lastCoord && lastCoord.x !== undefined && lastCoord.y !== undefined) {
    lastSyntheticCursor = { x: lastCoord.x, y: lastCoord.y, at: Date.now() };
  }
  if (actions.length === 0) {
    return { actions: [], elapsedMs: 0 };
  }
  if (actions.length > 1) {
    const batchResult = await handleComputerUse(
      {
        action: "batch",
        actions: actions.map(toDriverActionPayload),
      },
      { abortSignal: signal }
    );
    const elapsedMs = Math.round(performance.now() - started);
    if (batchResult.filePath) {
      latestScreenshotPath = batchResult.filePath;
    }
    return {
      actions: actions.map((item) => ({
        ...item,
        status: batchResult.ok ? "executed" : "failed",
        detail: batchResult.ok ? undefined : batchResult.error,
      })),
      screenshotPath: batchResult.filePath,
      screenshotWidth: batchResult.viewport?.width,
      screenshotHeight: batchResult.viewport?.height,
      elapsedMs,
    };
  }

  const single = actions[0];
  if (!single) return { actions: [], elapsedMs: 0 };
  const result = await handleComputerUse(
    { ...toDriverActionPayload(single), captureAfter: true },
    { abortSignal: signal }
  );
  const elapsedMs = Math.round(performance.now() - started);
  if (result.filePath) {
    latestScreenshotPath = result.filePath;
  }
  return {
    actions: [
      {
        ...single,
        status: result.ok ? "executed" : "failed",
        detail: result.ok ? undefined : result.error,
      },
    ],
    screenshotPath: result.filePath,
    screenshotWidth: result.viewport?.width,
    screenshotHeight: result.viewport?.height,
    elapsedMs,
  };
}

function recordTurn(turn: OverlayTurnRecord): OverlayTurnRecord {
  const existingIndex = turnHistory.findIndex((item) => item.id === turn.id);
  if (existingIndex >= 0) {
    turnHistory[existingIndex] = turn;
  } else {
    turnHistory.unshift(turn);
    if (turnHistory.length > MAX_TURN_HISTORY) {
      turnHistory.length = MAX_TURN_HISTORY;
    }
  }
  return turn;
}

async function runSinglePlannerRound(input: {
  utterance: string;
  mode: LiveOverlayMode;
  settings: LiveOverlaySettings;
  screen: OverlayScreenCapture | null;
  round: number;
  maxRounds: number;
  previousSteps: string[];
  signal: AbortSignal;
}): Promise<{
  reply: string;
  done: boolean;
  actions: OverlayPlannedAction[];
  annotations: OverlayAnnotation[];
  plannerModel: string;
  plannerProvider: string;
  elapsedMs: number;
}> {
  const target = resolvePlannerTarget(input.settings);
  const started = performance.now();
  const userParts = [
    `User request: ${input.utterance}`,
    input.previousSteps.length > 0
      ? `Completed actions in prior rounds:\n${input.previousSteps.map((step, i) => `${i + 1}. ${step}`).join("\n")}\nInspect the updated screen and set done: true if the request is finished.`
      : "",
    input.screen?.changedRect
      ? `Screen region changed since last step: x=${input.screen.changedRect.x}, y=${input.screen.changedRect.y}, w=${input.screen.changedRect.width}, h=${input.screen.changedRect.height}`
      : "",
    input.screen?.elementsSummary
      ? `Visible UI elements summary: ${input.screen.elementsSummary}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const systemPrompt = buildOverlayPlannerPrompt(
    input.mode,
    input.settings.maxStepsPerTurn,
    input.screen,
    input.round,
    input.maxRounds
  );
  const directVisionReply = await callOpenAiCompatibleVisionPlanner({
    providerId: target.providerId,
    model: target.model,
    systemPrompt,
    userText: userParts,
    screenshotBase64: input.screen?.base64,
    signal: input.signal,
  }).catch(() => null);
  const rawReply =
    directVisionReply ??
    (
      await agentManager.execute(
        target.agentId,
        [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: userParts,
            ...(input.screen?.base64
              ? { images: [{ data: input.screen.base64, mimeType: "image/png" }] }
              : {}),
          },
        ],
        {
          stream: false,
          useTools: false,
          useMemory: false,
          useModelRouter: false,
          providerIdOverride: target.providerId,
          modelOverride: target.model,
          maxOutputTokens: 768,
          abortSignal: input.signal,
        }
      )
    ).content ??
    "";
  const elapsedMs = Math.round(performance.now() - started);
  const parsed = parsePlannerOutput(rawReply, input.settings.maxStepsPerTurn);
  return {
    ...parsed,
    plannerModel: target.modelLabel,
    plannerProvider: target.providerName,
    elapsedMs,
  };
}

export async function runLiveOverlayTurn(input: LiveOverlayTurnInput): Promise<OverlayTurnRecord> {
  const utterance = input.text.trim();
  if (!utterance) {
    throw new Error("Validation error: text is required");
  }

  if (pendingConfirmation) {
    const voiceDecision = matchOverlayVoiceConfirmation(utterance);
    if (voiceDecision) {
      return confirmLiveOverlayAction(pendingConfirmation.id, voiceDecision === "approve");
    }
  }

  const settings = getLiveOverlaySettings();
  const mode = input.mode ?? settings.mode;
  const shouldCapture = input.captureScreen ?? settings.captureScreen;
  const started = performance.now();
  const turnId = randomUUID();

  activeAbortController?.abort();
  const controller = new AbortController();
  activeAbortController = controller;
  activeTurnId = turnId;
  currentRound = 1;
  currentMaxRounds = mode === "drive" ? settings.maxRoundsPerTurn : 1;

  const instant = matchInstantOverlayCommand(utterance);
  if (instant?.isStop) {
    stopLiveOverlay();
    return recordTurn({
      id: turnId,
      createdAt: new Date().toISOString(),
      utterance,
      mode,
      source: "instant",
      status: "cancelled",
      reply: instant.reply,
      actions: [],
      totalElapsedMs: Math.round(performance.now() - started),
    });
  }

  if (instant?.settingsPatch) {
    const updated = updateLiveOverlaySettings(instant.settingsPatch);
    currentPhase = "idle";
    currentPhaseDetail = "";
    currentRound = 0;
    return recordTurn({
      id: turnId,
      createdAt: new Date().toISOString(),
      utterance,
      mode: updated.mode,
      source: "instant",
      status: "completed",
      reply: instant.reply,
      actions: [],
      totalElapsedMs: Math.round(performance.now() - started),
    });
  }

  try {
    let decision: OverlayDecisionTelemetry | undefined;
    if (settings.decisionEnabled) {
      currentPhase = "deciding";
      currentPhaseDetail = `Deciding (${settings.decisionModel})…`;
      decision = await evaluateOverlayDecision(utterance, settings, controller.signal);
    }

    let reply = "";
    let plannedActions: OverlayPlannedAction[] = [];
    let annotations: OverlayAnnotation[] = [];
    let plannerDone = true;
    let source: OverlayTurnRecord["source"] = "planner";
    let plannerModel: string | undefined;
    let plannerProvider: string | undefined;
    let plannerElapsedMs = 0;
    let capturedScreen: OverlayScreenCapture | null = null;

    if (instant) {
      source = "instant";
      reply = instant.reply;
      plannedActions = instant.actions;
      if (shouldCapture && mode !== "drive") {
        currentPhaseDetail = "Capturing screen…";
        capturedScreen = await captureOverlayScreen(controller.signal, settings.liveStreamEnabled);
      }
    } else {
      currentPhase = "planning";
      const wantsVision =
        shouldCapture &&
        (!decision?.used ||
          decision.needsVisionProbability === undefined ||
          decision.needsVisionProbability >= 0.35);
      if (wantsVision) {
        currentPhaseDetail = settings.liveStreamEnabled
          ? "Reading live video frame…"
          : "Capturing screen…";
        capturedScreen = await captureOverlayScreen(controller.signal, settings.liveStreamEnabled);
      }
      currentPhaseDetail = `Planning (${currentRound}/${currentMaxRounds})…`;
      const plan = await runSinglePlannerRound({
        utterance,
        mode,
        settings,
        screen: capturedScreen,
        round: 1,
        maxRounds: currentMaxRounds,
        previousSteps: [],
        signal: controller.signal,
      });
      plannerModel = plan.plannerModel;
      plannerProvider = plan.plannerProvider;
      plannerElapsedMs = plan.elapsedMs;
      reply = plan.reply;
      plannedActions = plan.actions;
      annotations = plan.annotations;
      plannerDone = plan.done;
    }

    const shouldRequireConfirmation = (
      actionsToCheck: OverlayPlannedAction[],
      activeDecision?: OverlayDecisionTelemetry
    ): { requiresConfirmation: boolean; reason: string } => {
      if (settings.autoApproveAll || !settings.confirmRiskyActions || input.approvedRisk) {
        return { requiresConfirmation: false, reason: "" };
      }
      return assessOverlayActionRisk(utterance, actionsToCheck, activeDecision);
    };

    const initialRisk = shouldRequireConfirmation(plannedActions, decision);
    if (mode === "drive" && plannedActions.length > 0 && initialRisk.requiresConfirmation) {
      const confirmationId = randomUUID();
      pendingConfirmation = {
        id: confirmationId,
        turnId,
        utterance,
        reason: initialRisk.reason,
        mode,
        actions: plannedActions.map((item) => ({ ...item, status: "blocked" })),
        createdAt: new Date().toISOString(),
      };
      currentPhase = "awaiting_confirmation";
      currentPhaseDetail = initialRisk.reason;
      return recordTurn({
        id: turnId,
        createdAt: new Date().toISOString(),
        utterance,
        mode,
        source,
        status: "awaiting_confirmation",
        reply: `${reply} Waiting for confirmation: ${initialRisk.reason}`,
        plannerModel,
        plannerProvider,
        decision,
        actions: pendingConfirmation.actions,
        annotations,
        roundsExecuted: 1,
        screenshotPath: capturedScreen?.filePath,
        screenshotWidth: capturedScreen?.width,
        screenshotHeight: capturedScreen?.height,
        totalElapsedMs: Math.round(performance.now() - started),
        plannerElapsedMs: plannerElapsedMs || undefined,
        confirmationId,
      });
    }

    if (mode === "dry-run" || mode === "guide" || plannedActions.length === 0) {
      const actionStatus: OverlayPlannedAction["status"] = mode === "guide" ? "guide" : "dry-run";
      const turnStatus: OverlayTurnRecord["status"] =
        plannedActions.length === 0 ? "completed" : mode === "guide" ? "guide" : "dry-run";
      publishCanvasOverlay({
        mode,
        screenWidth: capturedScreen?.width,
        screenHeight: capturedScreen?.height,
        annotations,
        actions: plannedActions,
      });
      currentPhase = "idle";
      currentPhaseDetail = "";
      currentRound = 0;
      return recordTurn({
        id: turnId,
        createdAt: new Date().toISOString(),
        utterance,
        mode,
        source,
        status: turnStatus,
        reply,
        plannerModel,
        plannerProvider,
        decision,
        actions: plannedActions.map((item) => ({ ...item, status: actionStatus })),
        annotations,
        roundsExecuted: 1,
        screenshotPath: capturedScreen?.filePath,
        screenshotWidth: capturedScreen?.width,
        screenshotHeight: capturedScreen?.height,
        totalElapsedMs: Math.round(performance.now() - started),
        plannerElapsedMs: plannerElapsedMs || undefined,
      });
    }

    const allExecutedActions: OverlayPlannedAction[] = [];
    let totalExecutionMs = 0;
    let lastScreenshotPath = capturedScreen?.filePath;
    let lastScreenshotWidth = capturedScreen?.width;
    let lastScreenshotHeight = capturedScreen?.height;
    let roundsExecuted = 0;
    let roundActions = plannedActions;

    while (
      roundActions.length > 0 &&
      roundsExecuted < currentMaxRounds &&
      !controller.signal.aborted
    ) {
      roundsExecuted += 1;
      currentRound = roundsExecuted;
      currentPhase = "acting";
      currentPhaseDetail = `Acting: ${roundActions[0]?.label || "running"} (${roundsExecuted}/${currentMaxRounds})`;
      publishCanvasOverlay({
        mode,
        screenWidth: lastScreenshotWidth,
        screenHeight: lastScreenshotHeight,
        annotations,
        actions: roundActions,
        ttlMs: 3_500,
      });
      const execution = await executeOverlayActions(roundActions, controller.signal);
      allExecutedActions.push(...execution.actions);
      totalExecutionMs += execution.elapsedMs;
      if (execution.screenshotPath) lastScreenshotPath = execution.screenshotPath;
      if (execution.screenshotWidth) lastScreenshotWidth = execution.screenshotWidth;
      if (execution.screenshotHeight) lastScreenshotHeight = execution.screenshotHeight;
      if (settings.liveStreamEnabled) {
        liveOverlayFrameStream.touch(2_500);
      }

      if (
        source === "instant" ||
        plannerDone ||
        roundsExecuted >= currentMaxRounds ||
        controller.signal.aborted ||
        execution.actions.some((item) => item.status === "failed")
      ) {
        break;
      }

      currentPhase = "planning";
      currentPhaseDetail = `Verifying screen (${roundsExecuted + 1}/${currentMaxRounds})…`;
      let nextScreen: OverlayScreenCapture | null = null;
      if (shouldCapture) {
        if (settings.liveStreamEnabled && liveOverlayFrameStream.getStatus().running) {
          const settled = await liveOverlayFrameStream.waitForScreenChange(1_400);
          if (settled?.base64) {
            nextScreen = {
              filePath: settled.filePath,
              width: settled.width,
              height: settled.height,
              elapsedMs: settled.captureElapsedMs,
              elementsSummary: settled.elementsSummary,
              base64: settled.base64,
              changedRect: settled.changedRect,
              fromStream: true,
            };
          }
        }
        if (!nextScreen) {
          nextScreen = await captureOverlayScreen(controller.signal, false);
        }
      }
      if (controller.signal.aborted) break;
      const nextPlan = await runSinglePlannerRound({
        utterance,
        mode,
        settings,
        screen: nextScreen,
        round: roundsExecuted + 1,
        maxRounds: currentMaxRounds,
        previousSteps: allExecutedActions.map((item) => item.label),
        signal: controller.signal,
      });
      plannerElapsedMs += nextPlan.elapsedMs;
      reply = nextPlan.reply;
      plannerDone = nextPlan.done;
      if (nextPlan.annotations.length > 0) annotations = nextPlan.annotations;
      if (nextScreen?.filePath) {
        lastScreenshotPath = nextScreen.filePath;
        lastScreenshotWidth = nextScreen.width;
        lastScreenshotHeight = nextScreen.height;
      }

      const nextRisk = shouldRequireConfirmation(nextPlan.actions);
      if (nextPlan.actions.length > 0 && nextRisk.requiresConfirmation) {
        const confirmationId = randomUUID();
        pendingConfirmation = {
          id: confirmationId,
          turnId,
          utterance,
          reason: nextRisk.reason,
          mode,
          actions: nextPlan.actions.map((item) => ({ ...item, status: "blocked" })),
          createdAt: new Date().toISOString(),
        };
        currentPhase = "awaiting_confirmation";
        currentPhaseDetail = nextRisk.reason;
        return recordTurn({
          id: turnId,
          createdAt: new Date().toISOString(),
          utterance,
          mode,
          source,
          status: "awaiting_confirmation",
          reply: `${reply} Waiting for confirmation: ${nextRisk.reason}`,
          plannerModel,
          plannerProvider,
          decision,
          actions: [...allExecutedActions, ...pendingConfirmation.actions],
          annotations,
          roundsExecuted,
          screenshotPath: lastScreenshotPath,
          screenshotWidth: lastScreenshotWidth,
          screenshotHeight: lastScreenshotHeight,
          totalElapsedMs: Math.round(performance.now() - started),
          plannerElapsedMs: plannerElapsedMs || undefined,
          executionElapsedMs: totalExecutionMs,
          confirmationId,
        });
      }
      roundActions = nextPlan.actions;
    }

    currentPhase = "idle";
    currentPhaseDetail = "";
    currentRound = 0;
    return recordTurn({
      id: turnId,
      createdAt: new Date().toISOString(),
      utterance,
      mode,
      source,
      status: controller.signal.aborted
        ? "cancelled"
        : allExecutedActions.some((item) => item.status === "failed")
          ? "error"
          : "completed",
      reply,
      plannerModel,
      plannerProvider,
      decision,
      actions: allExecutedActions,
      annotations,
      roundsExecuted,
      screenshotPath: lastScreenshotPath,
      screenshotWidth: lastScreenshotWidth,
      screenshotHeight: lastScreenshotHeight,
      totalElapsedMs: Math.round(performance.now() - started),
      plannerElapsedMs: plannerElapsedMs || undefined,
      executionElapsedMs: totalExecutionMs,
    });
  } catch (error) {
    currentPhase = "idle";
    currentPhaseDetail = "";
    currentRound = 0;
    const message = error instanceof Error ? error.message : String(error);
    return recordTurn({
      id: turnId,
      createdAt: new Date().toISOString(),
      utterance,
      mode,
      source: instant ? "instant" : "planner",
      status: controller.signal.aborted ? "cancelled" : "error",
      reply: controller.signal.aborted ? "Overlay turn cancelled." : `Overlay error: ${message}`,
      actions: [],
      totalElapsedMs: Math.round(performance.now() - started),
      error: message,
    });
  } finally {
    if (activeAbortController === controller) {
      activeAbortController = null;
      activeTurnId = null;
    }
  }
}

export async function confirmLiveOverlayAction(
  confirmationId: string,
  approve: boolean
): Promise<OverlayTurnRecord> {
  const pending = pendingConfirmation;
  if (!pending || pending.id !== confirmationId) {
    throw new Error("No matching pending confirmation found.");
  }
  pendingConfirmation = null;
  if (!approve) {
    currentPhase = "idle";
    return recordTurn({
      id: pending.turnId,
      createdAt: new Date().toISOString(),
      utterance: pending.utterance,
      mode: pending.mode,
      source: "planner",
      status: "cancelled",
      reply: "Cancelled risky action.",
      actions: pending.actions.map((item) => ({ ...item, status: "blocked" })),
      totalElapsedMs: 0,
    });
  }

  currentPhase = "acting";
  const execution = await executeOverlayActions(pending.actions);
  currentPhase = "idle";
  return recordTurn({
    id: pending.turnId,
    createdAt: new Date().toISOString(),
    utterance: pending.utterance,
    mode: pending.mode,
    source: "planner",
    status: execution.actions.some((item) => item.status === "failed") ? "error" : "completed",
    reply: "Approved and executed desktop actions.",
    actions: execution.actions,
    screenshotPath: execution.screenshotPath,
    screenshotWidth: execution.screenshotWidth,
    screenshotHeight: execution.screenshotHeight,
    totalElapsedMs: execution.elapsedMs,
    executionElapsedMs: execution.elapsedMs,
  });
}

export function stopLiveOverlay(): LiveOverlayStateSnapshot {
  activeAbortController?.abort();
  activeAbortController = null;
  activeTurnId = null;
  pendingConfirmation = null;
  activeCanvasOverlay = null;
  currentPhase = "idle";
  currentPhaseDetail = "";
  currentRound = 0;
  return getLiveOverlayState();
}

export function interruptLiveOverlay(reason = "manual_override"): LiveOverlayStateSnapshot {
  const wasActive = Boolean(activeAbortController || currentPhase !== "idle");
  activeAbortController?.abort();
  activeAbortController = null;
  activeTurnId = null;
  pendingConfirmation = null;
  activeCanvasOverlay = null;
  currentPhase = "idle";
  currentPhaseDetail = "";
  currentRound = 0;
  if (wasActive) {
    const label =
      reason === "manual_mouse_override"
        ? "Paused — manual mouse takeover detected."
        : "Paused — manual override.";
    recordTurn({
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      utterance: reason,
      mode: getLiveOverlaySettings().mode,
      source: "instant",
      status: "cancelled",
      reply: label,
      actions: [],
      totalElapsedMs: 0,
    });
  }
  return getLiveOverlayState();
}

export function startLiveOverlayStream(fps?: number): LiveStreamStatusSnapshot {
  const settings = getLiveOverlaySettings();
  return liveOverlayFrameStream.start(fps ?? settings.liveStreamFps);
}

export function stopLiveOverlayStream(): LiveStreamStatusSnapshot {
  return liveOverlayFrameStream.stop();
}

export function getLiveOverlayStreamStatus(): LiveStreamStatusSnapshot {
  return liveOverlayFrameStream.getStatus();
}

export function getLiveOverlayStreamFrame(): {
  body: Buffer;
  contentType: string;
  seq: number;
  changed: boolean;
  changeRatio: number;
  width: number;
  height: number;
} | null {
  const frame = liveOverlayFrameStream.getLatestFrame();
  if (!frame) return null;
  if (frame.previewJpeg) {
    return {
      body: frame.previewJpeg,
      contentType: "image/jpeg",
      seq: frame.seq,
      changed: frame.changed,
      changeRatio: frame.changeRatio,
      width: frame.width,
      height: frame.height,
    };
  }
  return {
    body: Buffer.from(frame.base64, "base64"),
    contentType: frame.mimeType || "image/png",
    seq: frame.seq,
    changed: frame.changed,
    changeRatio: frame.changeRatio,
    width: frame.width,
    height: frame.height,
  };
}

export function getLiveOverlayState(): LiveOverlayStateSnapshot {
  if (activeCanvasOverlay && Date.now() > activeCanvasOverlay.expiresAt) {
    activeCanvasOverlay = null;
  }
  return {
    phase: currentPhase,
    phaseDetail: currentPhaseDetail,
    currentRound,
    maxRounds: currentMaxRounds,
    activeTurnId,
    pendingConfirmation,
    turns: [...turnHistory],
    latestScreenshotPath,
    lastSyntheticCursor,
    canvasOverlay: activeCanvasOverlay,
    stream: liveOverlayFrameStream.getStatus(),
  };
}

export async function getLiveOverlayCatalogAndStatus(): Promise<Record<string, unknown>> {
  const settings = getLiveOverlaySettings();
  const decisionRef = settings.decisionModel || getDefaultDecisionModel();
  const parsedDecision = parseDecisionModelRef(decisionRef);
  const decisionReady =
    !("error" in parsedDecision) &&
    Boolean(decisionProviderById(parsedDecision.providerId)?.isReady());

  const cuaDoctor = await computerUseDoctor().catch(() => ({
    available: false,
    ready: false,
    platform: process.platform,
    message: "Computer-use status unavailable",
  }));

  const providers = providerManager.list().map((provider) => ({
    id: provider.id,
    name: provider.name,
    provider: provider.provider,
    base_url: provider.base_url,
    is_default: Boolean(provider.is_default),
  }));

  const agents = agentManager.list().map((agent) => ({
    id: agent.id,
    name: agent.name,
    provider: agent.provider,
    model: agent.model,
    type: agent.type,
  }));

  return {
    settings,
    readiness: {
      decision_ready: decisionReady,
      computer_use_ready: Boolean(cuaDoctor.ready),
      computer_use_available: Boolean(cuaDoctor.available),
      computer_use_message: cuaDoctor.message,
      providers_count: providers.length,
      agents_count: agents.length,
    },
    decision_models: listDecisionModels(),
    providers,
    agents,
  };
}
