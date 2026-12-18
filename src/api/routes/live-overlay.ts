import {
  confirmLiveOverlayAction,
  getLiveOverlayCatalogAndStatus,
  getLiveOverlayState,
  runLiveOverlayTurn,
  stopLiveOverlay,
  testLiveOverlayDecisionModel,
  updateLiveOverlaySettings,
  type LiveOverlayMode,
} from "../../core/live-overlay";
import { makeRawHttpResponse, type RouteHandler } from "./_shared";

function normalizeMode(value: unknown): LiveOverlayMode | undefined {
  if (value === "dry-run" || value === "guide" || value === "drive") return value;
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
