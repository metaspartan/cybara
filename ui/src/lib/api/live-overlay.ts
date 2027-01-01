import { fetchApi } from "@/lib/api-client";
import { apiFetch } from "@/lib/auth";

export type LiveOverlayMode = "dry-run" | "guide" | "drive";
export type LiveOverlayPlannerSource = "provider" | "agent";
export type LiveOverlayPhase =
  | "idle"
  | "listening"
  | "deciding"
  | "planning"
  | "acting"
  | "awaiting_confirmation";

export interface LiveOverlaySettingsData {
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

export interface LiveOverlayReadiness {
  decision_ready: boolean;
  computer_use_ready: boolean;
  computer_use_available: boolean;
  computer_use_message: string;
  providers_count: number;
  agents_count: number;
}

export interface LiveOverlayDecisionModelOption {
  id: string;
  name: string;
  provider: string;
  questionTypes: string[];
}

export interface LiveOverlayProviderOption {
  id: string;
  name: string;
  provider: string;
  base_url?: string | null;
  is_default: boolean;
}

export interface LiveOverlayAgentOption {
  id: string;
  name: string;
  provider: string;
  model: string;
  type?: string;
}

export interface LiveOverlaySettingsResponse {
  success?: boolean;
  settings: LiveOverlaySettingsData;
  readiness: LiveOverlayReadiness;
  decision_models: LiveOverlayDecisionModelOption[];
  providers: LiveOverlayProviderOption[];
  agents: LiveOverlayAgentOption[];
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

export interface OverlayPendingConfirmation {
  id: string;
  turnId: string;
  utterance: string;
  reason: string;
  mode: LiveOverlayMode;
  actions: OverlayPlannedAction[];
  createdAt: string;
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
  speedProfile?: "fast" | "slow" | "hybrid";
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

export interface LiveStreamStatusData {
  running: boolean;
  targetFps: number;
  effectiveFps: number;
  frameSeq: number;
  changedFrames: number;
  skippedFrames: number;
  lastCaptureMs: number;
  lastFrameAgeMs: number | null;
  lastChangeRatio: number;
  lastChangedRect: { x: number; y: number; width: number; height: number } | null;
  width: number;
  height: number;
  burstActive: boolean;
}

export interface OverlayCanvasStateData {
  mode: LiveOverlayMode;
  screenWidth: number;
  screenHeight: number;
  annotations: OverlayAnnotation[];
  targets: Array<{ x: number; y: number; label: string; action: string }>;
  updatedAt: number;
  expiresAt: number;
}

export interface LiveStreamFramePayload {
  dataUrl: string;
  seq: number;
  changed: boolean;
  changeRatio: number;
  width: number;
  height: number;
}

export interface LiveOverlayStateResponse {
  success?: boolean;
  phase: LiveOverlayPhase;
  phaseDetail?: string;
  currentRound?: number;
  maxRounds?: number;
  activeTurnId: string | null;
  pendingConfirmation: OverlayPendingConfirmation | null;
  turns: OverlayTurnRecord[];
  latestScreenshotPath: string | null;
  lastSyntheticCursor?: { x: number; y: number; at: number } | null;
  canvasOverlay?: OverlayCanvasStateData | null;
  stream?: LiveStreamStatusData;
}

export interface LiveOverlayTurnResponse {
  success: boolean;
  turn: OverlayTurnRecord;
  state: LiveOverlayStateResponse;
}

export interface LiveOverlayTestDecisionResponse {
  success: boolean;
  decision: OverlayDecisionTelemetry;
}

export type LiveOverlayPushEvent =
  | { type: "state"; state: LiveOverlayStateResponse; ts: number }
  | {
      type: "canvas";
      canvasOverlay: OverlayCanvasStateData | null;
      phase: LiveOverlayPhase;
      ts: number;
    }
  | { type: "frame"; frame: LiveStreamFramePayload; ts: number };

export function subscribeLiveOverlayEvents(
  onEvent: (event: LiveOverlayPushEvent) => void
): () => void {
  let disposed = false;
  let controller: AbortController | null = null;
  let reconnectTimer: number | null = null;

  const connect = async () => {
    if (disposed) return;
    controller = new AbortController();
    try {
      const response = await apiFetch("/api/live-overlay/events", {
        headers: { Accept: "text/event-stream" },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        throw new Error(`SSE status ${response.status}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        while (!disposed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0) {
            const block = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const dataLines = block
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim());
            if (dataLines.length > 0) {
              try {
                const parsed = JSON.parse(dataLines.join("\n")) as LiveOverlayPushEvent;
                if (parsed && typeof parsed.type === "string") {
                  onEvent(parsed);
                }
              } catch {
                void 0;
              }
            }
            boundary = buffer.indexOf("\n\n");
          }
        }
      } finally {
        reader.releaseLock();
      }
    } catch {
      void 0;
    }
    if (!disposed) {
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, 1_200);
    }
  };

  void connect();

  return () => {
    disposed = true;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    controller?.abort();
    controller = null;
  };
}

export const liveOverlayApi = {
  getSettings: () => fetchApi<LiveOverlaySettingsResponse>("/live-overlay/settings"),
  updateSettings: (patch: Partial<LiveOverlaySettingsData>) =>
    fetchApi<LiveOverlaySettingsResponse>("/live-overlay/settings", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),
  getState: () => fetchApi<LiveOverlayStateResponse>("/live-overlay/state"),
  runTurn: (payload: {
    text: string;
    mode?: LiveOverlayMode;
    captureScreen?: boolean;
    approvedRisk?: boolean;
  }) =>
    fetchApi<LiveOverlayTurnResponse>("/live-overlay/turn", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  confirm: (confirmationId: string, approve: boolean) =>
    fetchApi<LiveOverlayTurnResponse>("/live-overlay/confirm", {
      method: "POST",
      body: JSON.stringify({ confirmationId, approve }),
    }),
  stop: () =>
    fetchApi<LiveOverlayStateResponse>("/live-overlay/stop", {
      method: "POST",
    }),
  interrupt: (reason: string) =>
    fetchApi<LiveOverlayStateResponse>("/live-overlay/interrupt", {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  startStream: (fps?: number) =>
    fetchApi<{ success: boolean; stream: LiveStreamStatusData }>("/live-overlay/stream/start", {
      method: "POST",
      body: JSON.stringify(fps ? { fps } : {}),
    }),
  stopStream: () =>
    fetchApi<{ success: boolean; stream: LiveStreamStatusData }>("/live-overlay/stream/stop", {
      method: "POST",
    }),
  getStreamFrame: () =>
    fetchApi<{ success: boolean; frame: LiveStreamFramePayload | null }>(
      "/live-overlay/stream/frame"
    ),
  testDecision: (model?: string) =>
    fetchApi<LiveOverlayTestDecisionResponse>("/live-overlay/test-decision", {
      method: "POST",
      body: JSON.stringify(model ? { model } : {}),
    }),
};
