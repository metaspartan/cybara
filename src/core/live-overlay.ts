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
  matchInstantOverlayCommand,
  matchOverlayVoiceConfirmation,
  RISKY_TEXT_PATTERN,
} from "./live-overlay-commands";
import {
  createLiveOverlaySseStream,
  frameToPushPayload,
  liveOverlaySubscriberCount,
  publishLiveOverlayEvent,
} from "./live-overlay-events";
import {
  advanceActivePlan,
  buildFastActionPrompt,
  decideRoundPolicySpeed,
  extractFastAnchorsFromElements,
  summarizeTurnSpeedProfile,
  type OverlayPolicySpeed,
  type OverlayTurnSpeedProfile,
} from "./live-overlay-fast-slow";
import {
  buildOverlayPlannerPrompt,
  isDegenerateModelReply,
  parsePlannerOutputWithScale,
  streamOpenAiCompatibleVisionPlanner,
  type OverlayCoordinateScale,
} from "./live-overlay-planner";
import {
  encodeVlmRoiCrop,
  encodeVlmScreenshot,
  liveOverlayFrameStream,
  type CursorPoint,
  type FrameChangedRect,
  type LiveStreamStatusSnapshot,
} from "./live-overlay-stream";
import { providerManager } from "./providers";

export { matchInstantOverlayCommand, matchOverlayVoiceConfirmation };

export type LiveOverlayMode = "guide" | "drive";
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
  fastSlowRoutingEnabled: boolean;
  fastPolicyProviderId: string;
  fastPolicyModel: string;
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
  app?: string;
  raiseWindow?: boolean;
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  keys?: string[];
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
  risky?: boolean;
  source: "instant" | "planner";
  status: "planned" | "guide" | "executed" | "blocked" | "failed";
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
  vlmWidth?: number;
  vlmHeight?: number;
  vlmBase64?: string;
  vlmMimeType?: string;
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
  status: "completed" | "guide" | "awaiting_confirmation" | "cancelled" | "error";
  reply: string;
  plannerModel?: string;
  plannerProvider?: string;
  decision?: OverlayDecisionTelemetry;
  actions: OverlayPlannedAction[];
  annotations?: OverlayAnnotation[];
  roundsExecuted?: number;
  speedProfile?: OverlayTurnSpeedProfile;
  fastRounds?: number;
  slowRounds?: number;
  activePlan?: string[];
  screenshotPath?: string;
  screenshotWidth?: number;
  screenshotHeight?: number;
  totalElapsedMs: number;
  plannerElapsedMs?: number;
  ttftMs?: number;
  firstActionMs?: number;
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
  mode: "drive",
  decisionEnabled: true,
  decisionModel: "typesafe/kev-4b",
  plannerSource: "provider",
  plannerAgentId: "",
  plannerProviderId: "",
  plannerModel: "",
  fastSlowRoutingEnabled: true,
  fastPolicyProviderId: "",
  fastPolicyModel: "",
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

liveOverlayFrameStream.subscribeFrame((frame) => {
  if (liveOverlaySubscriberCount() === 0) return;
  publishLiveOverlayEvent({
    type: "frame",
    frame: frameToPushPayload(frame),
    ts: Date.now(),
  });
});

function emitOverlayState(): void {
  if (liveOverlaySubscriberCount() === 0) return;
  publishLiveOverlayEvent({
    type: "state",
    state: getLiveOverlayState(),
    ts: Date.now(),
  });
}

function emitCanvasOverlayUpdate(): void {
  if (liveOverlaySubscriberCount() === 0) return;
  publishLiveOverlayEvent({
    type: "canvas",
    canvasOverlay: activeCanvasOverlay,
    phase: currentPhase,
    ts: Date.now(),
  });
}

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
  if (value === "guide" || value === "drive") return value;
  if (value === "dry-run") return "drive";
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
    fastSlowRoutingEnabled:
      typeof raw.fastSlowRoutingEnabled === "boolean"
        ? raw.fastSlowRoutingEnabled
        : DEFAULT_LIVE_OVERLAY_SETTINGS.fastSlowRoutingEnabled,
    fastPolicyProviderId:
      typeof raw.fastPolicyProviderId === "string" ? raw.fastPolicyProviderId.trim() : "",
    fastPolicyModel: typeof raw.fastPolicyModel === "string" ? raw.fastPolicyModel.trim() : "",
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
    fastSlowRoutingEnabled:
      typeof data.fastSlowRoutingEnabled === "boolean"
        ? data.fastSlowRoutingEnabled
        : current.fastSlowRoutingEnabled,
    fastPolicyProviderId:
      typeof data.fastPolicyProviderId === "string"
        ? data.fastPolicyProviderId.trim()
        : current.fastPolicyProviderId,
    fastPolicyModel:
      typeof data.fastPolicyModel === "string"
        ? data.fastPolicyModel.trim()
        : current.fastPolicyModel,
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
  maxSteps: number,
  scale?: OverlayCoordinateScale
): {
  reply: string;
  done: boolean;
  actions: OverlayPlannedAction[];
  annotations: OverlayAnnotation[];
} {
  return parsePlannerOutputWithScale(rawText, maxSteps, scale);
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
        vlmWidth: hot.vlmWidth ?? hot.width,
        vlmHeight: hot.vlmHeight ?? hot.height,
        vlmBase64: hot.vlmBase64 ?? hot.base64,
        vlmMimeType: hot.vlmMimeType ?? hot.mimeType,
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
    const mimeType = result.screenshotMime || "image/png";
    const dims = base64 ? screenshotDimensions(base64, mimeType) : undefined;
    const width = result.viewport?.width ?? dims?.width;
    const height = result.viewport?.height ?? dims?.height;
    const vlmEncoded = base64
      ? await encodeVlmScreenshot(Buffer.from(base64, "base64"), width ?? 0, height ?? 0, mimeType)
      : undefined;
    const anchors = result.elements ? extractFastAnchorsFromElements(result.elements, 20) : [];
    const elementsSummary =
      anchors.length > 0
        ? anchors
            .map((anchor) =>
              anchor.label
                ? `${anchor.id}:${anchor.label}@(${anchor.x},${anchor.y})`
                : `${anchor.id}:(${anchor.x},${anchor.y})`
            )
            .join(" ")
            .slice(0, 2400)
        : result.elements
          ? JSON.stringify(result.elements).slice(0, 3200)
          : undefined;
    return {
      filePath: result.filePath,
      width,
      height,
      vlmWidth: vlmEncoded?.width ?? width,
      vlmHeight: vlmEncoded?.height ?? height,
      vlmBase64: vlmEncoded?.base64 ?? base64,
      vlmMimeType: vlmEncoded?.mimeType ?? mimeType,
      elapsedMs,
      elementsSummary,
      base64,
    };
  } catch {
    return null;
  }
}

function resolvePlannerTarget(
  settings: LiveOverlaySettings,
  speed: OverlayPolicySpeed = "slow"
): {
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

  if (speed === "fast" && (settings.fastPolicyProviderId || settings.fastPolicyModel)) {
    const fastProvider =
      (settings.fastPolicyProviderId
        ? providers.find((item) => item.id === settings.fastPolicyProviderId)
        : undefined) ??
      (settings.plannerProviderId
        ? providers.find((item) => item.id === settings.plannerProviderId)
        : undefined) ??
      providers.find((item) => Boolean(item.is_default)) ??
      providers[0];
    const fastModel =
      settings.fastPolicyModel || settings.plannerModel || fallbackAgent.model || "default";
    return {
      agentId: fallbackAgent.id,
      providerId: fastProvider?.id,
      model: fastModel,
      providerName: fastProvider?.name || fallbackAgent.provider || "Default provider",
      modelLabel: fastModel,
    };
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

function normalizeDriverActionName(action: string): string {
  const lower = action.trim().toLowerCase();
  if (lower === "hotkey" || lower === "press" || lower === "shortcut") return "key";
  if (
    lower === "focus" ||
    lower === "focus_window" ||
    lower === "open_app" ||
    lower === "launch" ||
    lower === "launch_app" ||
    lower === "switch_app" ||
    lower === "activate"
  ) {
    return "focus_app";
  }
  if (lower === "sleep") return "wait";
  return lower;
}

function toDriverActionPayload(action: OverlayPlannedAction): Record<string, unknown> {
  const normalizedAction = normalizeDriverActionName(action.action);
  const payload: Record<string, unknown> = {
    action: normalizedAction,
    deliveryMode: "foreground",
  };
  if (action.app) {
    payload.app = action.app;
  }
  if (normalizedAction === "focus_app") {
    payload.raiseWindow = action.raiseWindow !== false;
  }
  if (action.x !== undefined && action.y !== undefined) {
    payload.coordinate = [action.x, action.y];
  }
  if (action.text !== undefined) payload.text = action.text;
  if (action.keys && action.keys.length > 0) {
    payload.keys = action.keys.join("+");
  } else if (action.key !== undefined) {
    payload.keys = action.key;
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
  emitCanvasOverlayUpdate();
}

async function executeSingleStreamedAction(
  action: OverlayPlannedAction,
  signal?: AbortSignal
): Promise<{ action: OverlayPlannedAction; elapsedMs: number }> {
  const started = performance.now();
  if (action.x !== undefined && action.y !== undefined) {
    lastSyntheticCursor = { x: action.x, y: action.y, at: Date.now() };
  }
  try {
    const result = await handleComputerUse(
      { ...toDriverActionPayload(action), captureAfter: false },
      { abortSignal: signal }
    );
    return {
      action: {
        ...action,
        status: result.ok ? "executed" : "failed",
        detail: result.ok ? undefined : result.error,
      },
      elapsedMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    return {
      action: {
        ...action,
        status: "failed",
        detail: error instanceof Error ? error.message : String(error),
      },
      elapsedMs: Math.round(performance.now() - started),
    };
  }
}

async function executeOverlayActions(
  actions: OverlayPlannedAction[],
  signal?: AbortSignal,
  skipCaptureAfter = false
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
    try {
      const batchResult = await handleComputerUse(
        {
          action: "batch",
          actions: actions.map(toDriverActionPayload),
          captureAfter: !skipCaptureAfter,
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
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        actions: actions.map((item) => ({ ...item, status: "failed", detail })),
        elapsedMs: Math.round(performance.now() - started),
      };
    }
  }

  const single = actions[0];
  if (!single) return { actions: [], elapsedMs: 0 };
  try {
    const result = await handleComputerUse(
      { ...toDriverActionPayload(single), captureAfter: !skipCaptureAfter },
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
  } catch (error) {
    return {
      actions: [
        {
          ...single,
          status: "failed",
          detail: error instanceof Error ? error.message : String(error),
        },
      ],
      elapsedMs: Math.round(performance.now() - started),
    };
  }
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
  emitOverlayState();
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
  activePlan: readonly string[];
  decision?: OverlayDecisionTelemetry;
  previousRoundStalled?: boolean;
  forceSlow?: boolean;
  signal: AbortSignal;
  canStreamExecute?: boolean;
  isActionSafeToStream?: (action: OverlayPlannedAction) => Promise<boolean>;
}): Promise<{
  reply: string;
  done: boolean;
  actions: OverlayPlannedAction[];
  annotations: OverlayAnnotation[];
  plan?: string[];
  speedUsed: OverlayPolicySpeed;
  streamExecutedActions: OverlayPlannedAction[];
  streamExecutionElapsedMs: number;
  unexecutedActions: OverlayPlannedAction[];
  plannerModel: string;
  plannerProvider: string;
  elapsedMs: number;
  ttftMs?: number;
  firstActionMs?: number;
}> {
  const route = decideRoundPolicySpeed({
    utterance: input.utterance,
    round: input.round,
    maxRounds: input.maxRounds,
    fastSlowEnabled: input.settings.fastSlowRoutingEnabled,
    activePlan: input.activePlan,
    decision: input.decision,
    previousRoundStalled: input.previousRoundStalled,
    forceSlow: input.forceSlow,
  });
  const target = resolvePlannerTarget(input.settings, route.speed);
  const started = performance.now();
  let effectiveScreen = input.screen;
  let roiBounds:
    | {
        roiOffsetX: number;
        roiOffsetY: number;
        roiScreenWidth: number;
        roiScreenHeight: number;
      }
    | undefined;
  if (effectiveScreen && (effectiveScreen.base64 || effectiveScreen.vlmBase64)) {
    const rawSource = effectiveScreen.base64 ?? effectiveScreen.vlmBase64 ?? "";
    const rawMime = effectiveScreen.vlmMimeType ?? "image/jpeg";
    const screenW = effectiveScreen.width ?? effectiveScreen.vlmWidth ?? 0;
    const screenH = effectiveScreen.height ?? effectiveScreen.vlmHeight ?? 0;
    const roiFrame =
      route.speed === "fast" &&
      input.round > 1 &&
      effectiveScreen.changedRect &&
      screenW > 0 &&
      screenH > 0
        ? await encodeVlmRoiCrop(
            Buffer.from(rawSource, "base64"),
            screenW,
            screenH,
            effectiveScreen.changedRect,
            384,
            route.jpegQuality
          )
        : null;
    if (roiFrame) {
      effectiveScreen = {
        ...effectiveScreen,
        vlmWidth: roiFrame.width,
        vlmHeight: roiFrame.height,
        vlmBase64: roiFrame.base64,
        vlmMimeType: roiFrame.mimeType,
      };
      roiBounds = {
        roiOffsetX: roiFrame.roiOffsetX,
        roiOffsetY: roiFrame.roiOffsetY,
        roiScreenWidth: roiFrame.roiScreenWidth,
        roiScreenHeight: roiFrame.roiScreenHeight,
      };
    } else if ((effectiveScreen.vlmWidth ?? effectiveScreen.width ?? 0) > route.vlmMaxWidth) {
      const scaledFrame = await encodeVlmScreenshot(
        Buffer.from(rawSource, "base64"),
        screenW,
        screenH,
        rawMime,
        route.vlmMaxWidth,
        route.jpegQuality
      );
      effectiveScreen = {
        ...effectiveScreen,
        vlmWidth: scaledFrame.width,
        vlmHeight: scaledFrame.height,
        vlmBase64: scaledFrame.base64,
        vlmMimeType: scaledFrame.mimeType,
      };
    }
  }
  const scale: OverlayCoordinateScale | undefined =
    effectiveScreen?.width && effectiveScreen?.height
      ? {
          vlmWidth: effectiveScreen.vlmWidth ?? effectiveScreen.width,
          vlmHeight: effectiveScreen.vlmHeight ?? effectiveScreen.height,
          screenWidth: effectiveScreen.width,
          screenHeight: effectiveScreen.height,
          ...(roiBounds ?? {}),
        }
      : undefined;
  const userParts = [
    `User request: ${input.utterance}`,
    input.previousSteps.length > 0
      ? `Completed actions in prior rounds:\n${input.previousSteps.map((step, i) => `${i + 1}. ${step}`).join("\n")}\nInspect the updated screen and set done: true if the request is finished.`
      : "",
    effectiveScreen?.changedRect
      ? `Screen region changed since last step: x=${effectiveScreen.changedRect.x}, y=${effectiveScreen.changedRect.y}, w=${effectiveScreen.changedRect.width}, h=${effectiveScreen.changedRect.height}`
      : "",
    effectiveScreen?.elementsSummary
      ? `Visible UI elements summary: ${effectiveScreen.elementsSummary}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const systemPrompt =
    route.speed === "fast"
      ? buildFastActionPrompt(
          input.mode,
          input.settings.maxStepsPerTurn,
          effectiveScreen,
          input.activePlan,
          input.round,
          input.maxRounds
        )
      : buildOverlayPlannerPrompt(
          input.mode,
          input.settings.maxStepsPerTurn,
          effectiveScreen,
          input.round,
          input.maxRounds
        );

  const liveAnnotations: OverlayAnnotation[] = [];
  const liveTargets: OverlayPlannedAction[] = [];
  const streamExecutedActions: OverlayPlannedAction[] = [];
  const unexecutedActions: OverlayPlannedAction[] = [];
  let streamExecutionElapsedMs = 0;
  let streamHalted = false;
  let streamChain: Promise<void> = Promise.resolve();

  const queueStreamedAction = (action: OverlayPlannedAction) => {
    liveTargets.push(action);
    publishCanvasOverlay({
      mode: input.mode,
      screenWidth: input.screen?.width,
      screenHeight: input.screen?.height,
      annotations: liveAnnotations,
      actions: liveTargets,
      ttlMs: 4_000,
    });
    if (!input.canStreamExecute) {
      unexecutedActions.push(action);
      return;
    }
    streamChain = streamChain.then(async () => {
      if (streamHalted || input.signal.aborted) {
        unexecutedActions.push(action);
        return;
      }
      const allowed = input.isActionSafeToStream ? await input.isActionSafeToStream(action) : true;
      if (!allowed || input.signal.aborted) {
        streamHalted = true;
        unexecutedActions.push(action);
        return;
      }
      currentPhase = "acting";
      currentPhaseDetail = `Acting: ${action.label} (${input.round}/${input.maxRounds})`;
      emitOverlayState();
      const outcome = await executeSingleStreamedAction(action, input.signal);
      streamExecutedActions.push(outcome.action);
      streamExecutionElapsedMs += outcome.elapsedMs;
      if (outcome.action.status === "failed") {
        streamHalted = true;
      }
    });
  };

  const directStreamed = await streamOpenAiCompatibleVisionPlanner({
    providerId: target.providerId,
    model: target.model,
    systemPrompt,
    userText: userParts,
    screenshotBase64: effectiveScreen?.vlmBase64 ?? effectiveScreen?.base64,
    screenshotMimeType: effectiveScreen?.vlmMimeType ?? "image/png",
    maxSteps: input.settings.maxStepsPerTurn,
    maxTokens: route.maxTokens,
    temperature: route.temperature,
    suppressReasoning: route.suppressReasoning,
    scale,
    signal: input.signal,
    onAnnotation: (ann) => {
      liveAnnotations.push(ann);
      publishCanvasOverlay({
        mode: input.mode,
        screenWidth: input.screen?.width,
        screenHeight: input.screen?.height,
        annotations: liveAnnotations,
        actions: liveTargets,
        ttlMs: 4_000,
      });
    },
    onAction: queueStreamedAction,
  }).catch(() => null);

  await streamChain;

  if (directStreamed) {
    const degenerate = isDegenerateModelReply(directStreamed.parsed.reply);
    if (
      route.speed === "fast" &&
      !input.forceSlow &&
      (degenerate ||
        directStreamed.parsed.escalate ||
        (directStreamed.parsed.actions.length === 0 &&
          streamExecutedActions.length === 0 &&
          !directStreamed.parsed.done))
    ) {
      return runSinglePlannerRound({ ...input, forceSlow: true });
    }
    const elapsedMs = Math.round(performance.now() - started);
    const remaining =
      directStreamed.streamedCount > 0 ? unexecutedActions : directStreamed.parsed.actions;
    const safeReply = degenerate
      ? `Vision model "${target.modelLabel}" returned garbled output for this screenshot. Switch Live Overlay to a vision-verified model or restart the inference server.`
      : directStreamed.parsed.reply;
    return {
      ...directStreamed.parsed,
      reply: safeReply,
      speedUsed: route.speed,
      streamExecutedActions,
      streamExecutionElapsedMs,
      unexecutedActions: remaining,
      plannerModel: target.modelLabel,
      plannerProvider: target.providerName,
      elapsedMs,
      ttftMs: directStreamed.ttftMs,
      firstActionMs: directStreamed.firstActionMs,
    };
  }

  const vlmImage = input.screen?.vlmBase64 ?? input.screen?.base64;
  const vlmMime = input.screen?.vlmMimeType ?? "image/png";
  const rawReply =
    (
      await agentManager.execute(
        target.agentId,
        [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: userParts,
            ...(vlmImage ? { images: [{ data: vlmImage, mimeType: vlmMime }] } : {}),
          },
        ],
        {
          stream: false,
          useTools: false,
          useMemory: false,
          useModelRouter: false,
          providerIdOverride: target.providerId,
          modelOverride: target.model,
          maxOutputTokens: route.maxTokens,
          abortSignal: input.signal,
        }
      )
    ).content ?? "";
  const elapsedMs = Math.round(performance.now() - started);
  const parsed = parsePlannerOutputWithScale(rawReply, input.settings.maxStepsPerTurn, scale);
  if (
    route.speed === "fast" &&
    !input.forceSlow &&
    (parsed.escalate || (parsed.actions.length === 0 && !parsed.done))
  ) {
    return runSinglePlannerRound({ ...input, forceSlow: true });
  }
  return {
    ...parsed,
    speedUsed: route.speed,
    streamExecutedActions: [],
    streamExecutionElapsedMs: 0,
    unexecutedActions: parsed.actions,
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
    const isSafeInstant =
      Boolean(instant) &&
      !RISKY_TEXT_PATTERN.test(utterance) &&
      !(instant?.actions.some((item) => item.risky) ?? false);

    const shouldRequireConfirmation = (
      actionsToCheck: OverlayPlannedAction[],
      activeDecision?: OverlayDecisionTelemetry
    ): { requiresConfirmation: boolean; reason: string } => {
      if (settings.autoApproveAll || !settings.confirmRiskyActions || input.approvedRisk) {
        return { requiresConfirmation: false, reason: "" };
      }
      return assessOverlayActionRisk(utterance, actionsToCheck, activeDecision);
    };

    let decision: OverlayDecisionTelemetry | undefined;
    let reply = "";
    let plannedActions: OverlayPlannedAction[] = [];
    let annotations: OverlayAnnotation[] = [];
    let plannerDone = true;
    let source: OverlayTurnRecord["source"] = "planner";
    let plannerModel: string | undefined;
    let plannerProvider: string | undefined;
    let plannerElapsedMs = 0;
    let ttftMs: number | undefined;
    let firstActionMs: number | undefined;
    let capturedScreen: OverlayScreenCapture | null = null;
    const preExecutedActions: OverlayPlannedAction[] = [];
    let preExecutionElapsedMs = 0;
    let activePlan: string[] = [];
    let fastRounds = 0;
    let slowRounds = 0;

    if (instant) {
      source = "instant";
      reply = instant.reply;
      plannedActions = instant.actions;
      if (!isSafeInstant && settings.decisionEnabled) {
        currentPhase = "deciding";
        currentPhaseDetail = `Deciding (${settings.decisionModel})…`;
        emitOverlayState();
        decision = await evaluateOverlayDecision(utterance, settings, controller.signal);
      }
      if (shouldCapture && mode !== "drive") {
        currentPhaseDetail = "Capturing screen…";
        emitOverlayState();
        capturedScreen = await captureOverlayScreen(controller.signal, settings.liveStreamEnabled);
      }
    } else {
      currentPhase = "planning";
      currentPhaseDetail = settings.liveStreamEnabled
        ? "Reading live video frame & planning…"
        : "Capturing screen & planning…";
      emitOverlayState();

      const decisionPromise: Promise<OverlayDecisionTelemetry | undefined> =
        settings.decisionEnabled
          ? evaluateOverlayDecision(utterance, settings, controller.signal).catch(() => undefined)
          : Promise.resolve(undefined);

      const capturePromise: Promise<OverlayScreenCapture | null> = shouldCapture
        ? captureOverlayScreen(controller.signal, settings.liveStreamEnabled)
        : Promise.resolve(null);

      capturedScreen = await capturePromise;
      currentPhaseDetail = `Planning (${currentRound}/${currentMaxRounds})…`;
      emitOverlayState();

      const isActionSafeToStream = async (action: OverlayPlannedAction): Promise<boolean> => {
        if (settings.autoApproveAll || !settings.confirmRiskyActions || input.approvedRisk) {
          return true;
        }
        const resolvedDecision = await decisionPromise;
        decision = resolvedDecision;
        return !assessOverlayActionRisk(utterance, [action], resolvedDecision).requiresConfirmation;
      };

      const plan = await runSinglePlannerRound({
        utterance,
        mode,
        settings,
        screen: capturedScreen,
        round: 1,
        maxRounds: currentMaxRounds,
        previousSteps: [],
        activePlan,
        decision,
        signal: controller.signal,
        canStreamExecute: mode === "drive",
        isActionSafeToStream,
      });

      decision = await decisionPromise;
      if (plan.speedUsed === "fast") fastRounds += 1;
      else slowRounds += 1;
      activePlan = advanceActivePlan(activePlan, plan.streamExecutedActions.length, plan.plan);
      plannerModel = plan.plannerModel;
      plannerProvider = plan.plannerProvider;
      plannerElapsedMs = plan.elapsedMs;
      ttftMs = plan.ttftMs;
      firstActionMs = plan.firstActionMs;
      reply = plan.reply;
      annotations = plan.annotations;
      plannerDone = plan.done;
      preExecutedActions.push(...plan.streamExecutedActions);
      preExecutionElapsedMs += plan.streamExecutionElapsedMs;
      plannedActions = plan.unexecutedActions;
    }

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
        actions: [...preExecutedActions, ...pendingConfirmation.actions],
        annotations,
        roundsExecuted: 1,
        screenshotPath: capturedScreen?.filePath,
        screenshotWidth: capturedScreen?.width,
        screenshotHeight: capturedScreen?.height,
        totalElapsedMs: Math.round(performance.now() - started),
        plannerElapsedMs: plannerElapsedMs || undefined,
        ttftMs,
        firstActionMs,
        executionElapsedMs: preExecutionElapsedMs || undefined,
        confirmationId,
      });
    }

    if (mode === "guide" || (plannedActions.length === 0 && preExecutedActions.length === 0)) {
      const actionStatus: OverlayPlannedAction["status"] = "guide";
      const turnStatus: OverlayTurnRecord["status"] =
        plannedActions.length === 0 ? "completed" : "guide";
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
        ttftMs,
        firstActionMs,
      });
    }

    const allExecutedActions: OverlayPlannedAction[] = [...preExecutedActions];
    let totalExecutionMs = preExecutionElapsedMs;
    let lastScreenshotPath = capturedScreen?.filePath;
    let lastScreenshotWidth = capturedScreen?.width;
    let lastScreenshotHeight = capturedScreen?.height;
    let roundsExecuted = preExecutedActions.length > 0 && plannedActions.length === 0 ? 1 : 0;
    let roundActions = plannedActions;

    if (roundsExecuted === 1 && settings.liveStreamEnabled) {
      liveOverlayFrameStream.touch(2_000);
    }

    while (
      (roundActions.length > 0 ||
        (roundsExecuted > 0 &&
          !plannerDone &&
          source !== "instant" &&
          roundsExecuted < currentMaxRounds)) &&
      roundsExecuted < currentMaxRounds &&
      !controller.signal.aborted
    ) {
      if (roundActions.length > 0) {
        roundsExecuted += 1;
        currentRound = roundsExecuted;
        currentPhase = "acting";
        currentPhaseDetail = `Acting: ${roundActions[0]?.label || "running"} (${roundsExecuted}/${currentMaxRounds})`;
        emitOverlayState();
        publishCanvasOverlay({
          mode,
          screenWidth: lastScreenshotWidth,
          screenHeight: lastScreenshotHeight,
          annotations,
          actions: roundActions,
          ttlMs: 3_500,
        });
        const execution = await executeOverlayActions(
          roundActions,
          controller.signal,
          settings.liveStreamEnabled || isSafeInstant
        );
        allExecutedActions.push(...execution.actions);
        totalExecutionMs += execution.elapsedMs;
        if (execution.screenshotPath) lastScreenshotPath = execution.screenshotPath;
        if (execution.screenshotWidth) lastScreenshotWidth = execution.screenshotWidth;
        if (execution.screenshotHeight) lastScreenshotHeight = execution.screenshotHeight;
        if (settings.liveStreamEnabled) {
          liveOverlayFrameStream.touch(2_000);
        }
        roundActions = [];
      }

      if (
        source === "instant" ||
        plannerDone ||
        roundsExecuted >= currentMaxRounds ||
        controller.signal.aborted ||
        allExecutedActions.some((item) => item.status === "failed")
      ) {
        break;
      }

      currentPhase = "planning";
      currentPhaseDetail = `Verifying screen (${roundsExecuted + 1}/${currentMaxRounds})…`;
      emitOverlayState();
      let nextScreen: OverlayScreenCapture | null = null;
      let screenStalled = false;
      if (shouldCapture) {
        if (settings.liveStreamEnabled && liveOverlayFrameStream.getStatus().running) {
          const settled = await liveOverlayFrameStream.waitForScreenChange(1_100);
          if (settled?.base64) {
            screenStalled = !settled.changed;
            nextScreen = {
              filePath: settled.filePath,
              width: settled.width,
              height: settled.height,
              vlmWidth: settled.vlmWidth ?? settled.width,
              vlmHeight: settled.vlmHeight ?? settled.height,
              vlmBase64: settled.vlmBase64 ?? settled.base64,
              vlmMimeType: settled.vlmMimeType ?? settled.mimeType,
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
        activePlan,
        decision,
        previousRoundStalled: screenStalled,
        signal: controller.signal,
        canStreamExecute: mode === "drive",
        isActionSafeToStream: async (action) =>
          !shouldRequireConfirmation([action]).requiresConfirmation,
      });
      if (nextPlan.speedUsed === "fast") fastRounds += 1;
      else slowRounds += 1;
      activePlan = advanceActivePlan(
        activePlan,
        nextPlan.streamExecutedActions.length,
        nextPlan.plan
      );
      plannerElapsedMs += nextPlan.elapsedMs;
      reply = nextPlan.reply;
      plannerDone = nextPlan.done;
      if (nextPlan.annotations.length > 0) annotations = nextPlan.annotations;
      if (nextScreen?.filePath) {
        lastScreenshotPath = nextScreen.filePath;
        lastScreenshotWidth = nextScreen.width;
        lastScreenshotHeight = nextScreen.height;
      }
      if (nextPlan.streamExecutedActions.length > 0) {
        allExecutedActions.push(...nextPlan.streamExecutedActions);
        totalExecutionMs += nextPlan.streamExecutionElapsedMs;
        if (nextPlan.unexecutedActions.length === 0) {
          roundsExecuted += 1;
          if (settings.liveStreamEnabled) {
            liveOverlayFrameStream.touch(2_000);
          }
          continue;
        }
      }

      const nextRisk = shouldRequireConfirmation(nextPlan.unexecutedActions);
      if (nextPlan.unexecutedActions.length > 0 && nextRisk.requiresConfirmation) {
        const confirmationId = randomUUID();
        pendingConfirmation = {
          id: confirmationId,
          turnId,
          utterance,
          reason: nextRisk.reason,
          mode,
          actions: nextPlan.unexecutedActions.map((item) => ({ ...item, status: "blocked" })),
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
          ttftMs,
          firstActionMs,
          executionElapsedMs: totalExecutionMs,
          confirmationId,
        });
      }
      roundActions = nextPlan.unexecutedActions;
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
      ...(fastRounds > 0 || slowRounds > 0
        ? {
            speedProfile: summarizeTurnSpeedProfile(fastRounds, slowRounds),
            fastRounds,
            slowRounds,
          }
        : {}),
      ...(activePlan.length > 0 ? { activePlan } : {}),
      screenshotPath: lastScreenshotPath,
      screenshotWidth: lastScreenshotWidth,
      screenshotHeight: lastScreenshotHeight,
      totalElapsedMs: Math.round(performance.now() - started),
      plannerElapsedMs: plannerElapsedMs || undefined,
      ttftMs,
      firstActionMs,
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
  emitCanvasOverlayUpdate();
  emitOverlayState();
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
  emitCanvasOverlayUpdate();
  if (wasActive) {
    const label =
      reason === "manual_mouse_override"
        ? "Paused — manual mouse takeover detected."
        : reason === "voice_barge_in"
          ? "Paused — interrupted by voice."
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
  } else {
    emitOverlayState();
  }
  return getLiveOverlayState();
}

export function createLiveOverlayEventsStream(signal?: AbortSignal): ReadableStream<Uint8Array> {
  return createLiveOverlaySseStream(
    () => getLiveOverlayState(),
    () => {
      const latest = liveOverlayFrameStream.getLatestFrame();
      return latest ? frameToPushPayload(latest) : null;
    },
    signal
  );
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
