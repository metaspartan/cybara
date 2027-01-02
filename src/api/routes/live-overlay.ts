import {
  confirmLiveOverlayAction,
  getLiveOverlayCatalogAndStatus,
  getLiveOverlayState,
  getLiveOverlayStreamFrame,
  getLiveOverlayStreamStatus,
  interruptLiveOverlay,
  runLiveOverlayTurn,
  startLiveOverlayStream,
  stopLiveOverlay,
  stopLiveOverlayStream,
  testLiveOverlayDecisionModel,
  updateLiveOverlaySettings,
  type LiveOverlayMode,
} from "../../core/live-overlay";
import { makeRawHttpResponse, type RouteHandler } from "./_shared";

function normalizeMode(value: unknown): LiveOverlayMode | undefined {
  if (value === "guide" || value === "drive") return value;
  if (value === "dry-run") return "drive";
  return undefined;
}

export const liveOverlayRoutes: Record<string, RouteHandler> = {
  "GET /api/live-overlay/settings": async () => await getLiveOverlayCatalogAndStatus(),
  "PUT /api/live-overlay/settings": async (raw: unknown) => {
    updateLiveOverlaySettings(raw);
    const snapshot = await getLiveOverlayCatalogAndStatus();
    return { success: true, ...snapshot };
  },
  "GET /api/live-overlay/state": () => ({
    success: true,
    ...getLiveOverlayState(),
  }),
  "POST /api/live-overlay/turn": async (raw: unknown) => {
    const body = (raw ?? {}) as {
      text?: unknown;
      mode?: unknown;
      captureScreen?: unknown;
      approvedRisk?: unknown;
    };
    if (typeof body.text !== "string" || !body.text.trim()) {
      return makeRawHttpResponse(
        JSON.stringify({ success: false, error: "text is required" }),
        "application/json",
        400
      );
    }
    const turn = await runLiveOverlayTurn({
      text: body.text,
      mode: normalizeMode(body.mode),
      captureScreen: typeof body.captureScreen === "boolean" ? body.captureScreen : undefined,
      approvedRisk: body.approvedRisk === true,
    });
    return {
      success: true,
      turn,
      state: getLiveOverlayState(),
    };
  },
  "POST /api/live-overlay/confirm": async (raw: unknown) => {
    const body = (raw ?? {}) as { confirmationId?: unknown; approve?: unknown };
    if (typeof body.confirmationId !== "string" || !body.confirmationId.trim()) {
      return makeRawHttpResponse(
        JSON.stringify({ success: false, error: "confirmationId is required" }),
        "application/json",
        400
      );
    }
    const turn = await confirmLiveOverlayAction(body.confirmationId.trim(), body.approve === true);
    return {
      success: true,
      turn,
      state: getLiveOverlayState(),
    };
  },
  "POST /api/live-overlay/stop": () => ({
    success: true,
    ...stopLiveOverlay(),
  }),
  "POST /api/live-overlay/interrupt": (raw: unknown) => {
    const body = (raw ?? {}) as { reason?: unknown };
    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim()
        : "manual_override";
    return {
      success: true,
      ...interruptLiveOverlay(reason),
    };
  },
  "POST /api/live-overlay/stream/start": (raw: unknown) => {
    const body = (raw ?? {}) as { fps?: unknown };
    const fps = typeof body.fps === "number" && Number.isFinite(body.fps) ? body.fps : undefined;
    return {
      success: true,
      stream: startLiveOverlayStream(fps),
    };
  },
  "POST /api/live-overlay/stream/stop": () => ({
    success: true,
    stream: stopLiveOverlayStream(),
  }),
  "GET /api/live-overlay/stream/status": () => ({
    success: true,
    stream: getLiveOverlayStreamStatus(),
  }),
  "GET /api/live-overlay/stream/frame": () => {
    const frame = getLiveOverlayStreamFrame();
    if (!frame) {
      return { success: true, frame: null };
    }
    return {
      success: true,
      frame: {
        dataUrl: `data:${frame.contentType};base64,${frame.body.toString("base64")}`,
        seq: frame.seq,
        changed: frame.changed,
        changeRatio: frame.changeRatio,
        width: frame.width,
        height: frame.height,
      },
    };
  },
  "POST /api/live-overlay/test-decision": async (raw: unknown) => {
    const body = (raw ?? {}) as { model?: unknown };
    const result = await testLiveOverlayDecisionModel(
      typeof body.model === "string" ? body.model : undefined
    );
    return {
      success: result.used,
      decision: result,
    };
  },
};
