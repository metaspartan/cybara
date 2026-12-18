import { agentManager } from "../../core/agent";
import { browserViewportPreset, isBrowserViewportMode } from "../../../shared/browser-viewport";
import {
  browserPreviewViewportDimension,
  captureBrowserPreview,
  invalidateBrowserPreview,
} from "../../core/browser/preview-cache";
import { refreshBrowserPreviewStream } from "../../core/browser/preview-stream";
import {
  browserExtensionBridge,
  browserExtensionToken,
  rotateBrowserExtensionToken,
} from "../../core/browser/extension-bridge";
import { browserExtensionDirectory } from "../../core/browser/extension-package";
import { browserExtensionPairing } from "../../core/browser/extension-pairing";
import { BROWSER_EXTENSION_SOCKET_PATH } from "../browser-extension-socket";
import * as pwManager from "../../core/browser/pw-manager";
import {
  getSandboxBrowserStatus,
  startSandboxBrowser,
  stopSandboxBrowser,
} from "../../core/browser/sandbox-browser";
import {
  attachToLocalChrome,
  detachFromLocalChrome,
  localChromeStatus,
} from "../../core/browser/local-chrome";
import { tables } from "../../core/database";
import { commandExists, isWindows } from "../../core/platform";
import {
  activeComputerUseTrajectoryId,
  clearComputerUsePreview,
  focusComputerUsePreviewApp,
  getComputerUsePreview,
  listActiveComputerUseTakeovers,
  replayComputerUseTrajectory,
  stopComputerUseTrajectoryCapture,
} from "../../core/computer-use";
import {
  deleteComputerUseTrajectory,
  exportComputerUseTrajectories,
  getComputerUseTrajectory,
  listComputerUseTrajectories,
} from "../../core/computer-use-trajectories";
import { config } from "../../core/config";
import { forwardedClientIp, isLoopbackIp } from "../client-ip";
import { openNativeFolderDialog } from "../../core/native-folder-dialog";
import { getSessionStatusSnapshot, listSessionStatusSnapshots } from "../../core/status";
import { getSystemMonitorSnapshot } from "../../core/system-monitor";
import {
  getBrowserPageIdForSession,
  getOrCreateBrowserPageForSession,
  releaseBrowserPage,
  validateBrowserNavigationUrl,
} from "../../core/tools/handlers/browser";
import { isSessionStatusActive, type RouteContext, type RouteHandler } from "./_shared";
import { browserImportRoutes } from "./browser-import";
import { liveOverlayRoutes } from "./live-overlay";
import { normalizeBrowserPointerButton } from "../../../shared/browser-preview-input";

function quotePosix(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function quotePowerShell(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function quoteCmd(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function browserSessionId(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function localBrowserRemoteAccessError(context: RouteContext | undefined): string | null {
  const forwardedIp = forwardedClientIp(context?.headers ?? {});
  if (!isLoopbackIp(context?.clientIp) || (forwardedIp && !isLoopbackIp(forwardedIp))) {
    return "Driving a local Chrome is available only from this device.";
  }
  return null;
}

function browserPointerCoordinates(body: unknown): { x: number; y: number } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { x, y } = body as { x?: unknown; y?: unknown };
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    y < 0 ||
    x > 10_000 ||
    y > 10_000
  ) {
    return null;
  }
  return { x, y };
}

function buildRestartCommand(argv: string[], cwd: string): string[] {
  if (isWindows()) {
    const powerShell = commandExists("pwsh")
      ? "pwsh"
      : commandExists("powershell")
        ? "powershell"
        : null;
    if (powerShell) {
      const args = argv.slice(1).map(quotePowerShell).join(",");
      const command = [
        "Start-Sleep -Seconds 2",
        `Start-Process -FilePath ${quotePowerShell(argv[0])} -ArgumentList @(${args}) -WorkingDirectory ${quotePowerShell(cwd)}`,
      ].join("; ");
      return [
        powerShell,
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        command,
      ];
    }
    const command = `ping -n 3 127.0.0.1 > nul & start "" /d ${quoteCmd(cwd)} ${argv.map(quoteCmd).join(" ")}`;
    return ["cmd.exe", "/d", "/s", "/c", command];
  }
  const quoted = argv.map(quotePosix).join(" ");
  return ["sh", "-c", `nohup sh -c 'sleep 2; exec ${quoted.replaceAll("'", "'\\''")}' &`];
}

export const runtimeRoutes: Record<string, RouteHandler> = {
  ...browserImportRoutes,
  "POST /api/system/folder-dialog": async (body, _params, context) => {
    const forwardedIp = forwardedClientIp(context?.headers ?? {});
    const localClient =
      isLoopbackIp(context?.clientIp) && (!forwardedIp || isLoopbackIp(forwardedIp));
    if (!localClient) {
      return { success: false, supported: false, error: "Native folder dialog is local-only" };
    }
    const input = typeof body === "object" && body !== null ? body : {};
    const defaultPath = "default_path" in input ? input.default_path : undefined;
    const title = "title" in input ? input.title : undefined;
    const result = await openNativeFolderDialog({
      defaultPath: typeof defaultPath === "string" ? defaultPath : undefined,
      title: typeof title === "string" ? title : undefined,
    });
    return { success: true, ...result };
  },
  "GET /api/computer-use/active": (_body, params) => {
    const sessionId = browserSessionId(params?.sessionId);
    const takeovers = listActiveComputerUseTakeovers();
    const data = sessionId
      ? takeovers.find((entry) => entry.sessionId === sessionId) || null
      : takeovers.length > 0
        ? takeovers[0]
        : null;
    return { success: true, data };
  },
  "GET /api/computer-use/preview": (_body, params) => {
    const sessionId = browserSessionId(params?.sessionId);
    if (!sessionId) return { success: false, error: "Session ID is required" };
    const screenshotRevision = Number(params?.screenshotRevision);
    return {
      success: true,
      data: getComputerUsePreview(
        sessionId,
        Number.isFinite(screenshotRevision) ? screenshotRevision : undefined
      ),
    };
  },
  "DELETE /api/computer-use/preview": (_body, params) => {
    const sessionId = browserSessionId(params?.sessionId);
    if (!sessionId) return { success: false, error: "Session ID is required" };
    clearComputerUsePreview(sessionId);
    return { success: true };
  },
  "POST /api/computer-use/preview/focus": async (_body, params, context) => {
    const forwardedIp = forwardedClientIp(context?.headers ?? {});
    const localClient =
      isLoopbackIp(context?.clientIp) && (!forwardedIp || isLoopbackIp(forwardedIp));
    if (!localClient) {
      return { success: false, error: "Desktop app focus is local-only" };
    }
    const sessionId = browserSessionId(params?.sessionId);
    if (!sessionId) return { success: false, error: "Session ID is required" };
    try {
      const result = await focusComputerUsePreviewApp(sessionId);
      return { success: true, ...result };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Could not focus the desktop app",
      };
    }
  },
  "GET /api/computer-use/trajectories": () => ({
    trajectories: listComputerUseTrajectories(activeComputerUseTrajectoryId()),
    activeId: activeComputerUseTrajectoryId() ?? null,
    settings: config.getComputerUseSettings(),
  }),
  "GET /api/computer-use/trajectories/export": (_body, params) => {
    const ids = (params?.ids ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 500);
    return exportComputerUseTrajectories(ids, {
      includeMedia: params?.includeMedia === "1" || params?.includeMedia === "true",
      redact: params?.redact !== "0" && params?.redact !== "false",
    });
  },
  "POST /api/computer-use/trajectories/config": async (body) => {
    const data = (body || {}) as {
      trajectoryCaptureEnabled?: unknown;
      trajectoryVideoEnabled?: unknown;
    };
    const current = config.getComputerUseSettings();
    const next = config.setComputerUseSettings({
      ...current,
      trajectoryCaptureEnabled:
        typeof data.trajectoryCaptureEnabled === "boolean"
          ? data.trajectoryCaptureEnabled
          : current.trajectoryCaptureEnabled,
      trajectoryVideoEnabled:
        typeof data.trajectoryVideoEnabled === "boolean"
          ? data.trajectoryVideoEnabled
          : current.trajectoryVideoEnabled,
    });
    if (!next.trajectoryCaptureEnabled) await stopComputerUseTrajectoryCapture();
    return { success: true, settings: next };
  },
  "GET /api/computer-use/trajectories/:id": (_body, params) => {
    const trajectory = getComputerUseTrajectory(params!.id, activeComputerUseTrajectoryId());
    return trajectory ? { success: true, trajectory } : { success: false, error: "Not found" };
  },
  "POST /api/computer-use/trajectories/:id/replay": async (body, params) => {
    const data = (body || {}) as { delayMs?: unknown; stopOnError?: unknown };
    const delayMs = Number(data.delayMs);
    const result = await replayComputerUseTrajectory(params!.id, {
      delayMs: Number.isFinite(delayMs) ? delayMs : undefined,
      stopOnError: data.stopOnError !== false,
    });
    return { success: true, ...result };
  },
  "DELETE /api/computer-use/trajectories/:id": async (_body, params) => {
    if (params!.id === activeComputerUseTrajectoryId()) {
      await stopComputerUseTrajectoryCapture();
    }
    return { success: deleteComputerUseTrajectory(params!.id) };
  },
  "GET /api/browser/status": async () => {
    const getStatus = pwManager.getStatus;
    return await getStatus();
  },
  "GET /api/browser/sandbox/status": () => getSandboxBrowserStatus(),
  "POST /api/browser/sandbox/start": async () => {
    try {
      return { success: true, status: await startSandboxBrowser() };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
  "POST /api/browser/sandbox/stop": async () => {
    await stopSandboxBrowser();
    return { success: true, status: await getSandboxBrowserStatus() };
  },
  "GET /api/browser/extension": async (_body, _params, context) => {
    const denial = localBrowserRemoteAccessError(context);
    if (denial) return { success: false, error: denial };
    return {
      success: true,
      status: browserExtensionBridge.status(),
      pairing: { token: browserExtensionToken(), socketPath: BROWSER_EXTENSION_SOCKET_PATH },
      pairingRequests: browserExtensionPairing.list(),
      extensionDirectory: browserExtensionDirectory(),
    };
  },
  "GET /api/browser/extension/pairing": async (_body, _params, context) => {
    if (localBrowserRemoteAccessError(context)) return { success: false, requests: [] };
    return { success: true, requests: browserExtensionPairing.list() };
  },
  "POST /api/browser/extension/pairing/:id/approve": async (_body, params, context) => {
    const denial = localBrowserRemoteAccessError(context);
    if (denial) return { success: false, error: denial };
    const approved = browserExtensionPairing.approve(String(params?.id ?? ""));
    return approved
      ? { success: true }
      : {
          success: false,
          error: "That connection request has expired. Ask the extension to try again.",
        };
  },
  "POST /api/browser/extension/pairing/:id/deny": async (_body, params, context) => {
    const denial = localBrowserRemoteAccessError(context);
    if (denial) return { success: false, error: denial };
    return { success: browserExtensionPairing.deny(String(params?.id ?? "")) };
  },
  "POST /api/browser/extension/token/rotate": async (_body, _params, context) => {
    const denial = localBrowserRemoteAccessError(context);
    if (denial) return { success: false, error: denial };
    const token = rotateBrowserExtensionToken();
    browserExtensionBridge.disconnect("Pairing token rotated");
    return {
      success: true,
      status: browserExtensionBridge.status(),
      pairing: { token, socketPath: BROWSER_EXTENSION_SOCKET_PATH },
      extensionDirectory: browserExtensionDirectory(),
    };
  },
  "GET /api/browser/local-chrome": async (_body, _params, context) => {
    const denial = localBrowserRemoteAccessError(context);
    if (denial) return { success: false, error: denial };
    return { success: true, status: await localChromeStatus() };
  },
  "POST /api/browser/local-chrome/attach": async (body, _params, context) => {
    const denial = localBrowserRemoteAccessError(context);
    if (denial) return { success: false, error: denial };
    const port = (body as { port?: unknown } | undefined)?.port;
    try {
      return { success: true, status: await attachToLocalChrome({ port }) };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
  "POST /api/browser/local-chrome/detach": async (_body, _params, context) => {
    const denial = localBrowserRemoteAccessError(context);
    if (denial) return { success: false, error: denial };
    return { success: true, status: await detachFromLocalChrome() };
  },
  "GET /api/browser/tabs": async (_body, params) => {
    const sessionId = browserSessionId(params?.sessionId);
    if (sessionId) {
      const pageId = getBrowserPageIdForSession(sessionId);
      if (!pageId) return { tabs: [] };
      const tabs = await pwManager.getAllPages();
      return { tabs: tabs.filter((tab) => tab.id === pageId) };
    }
    const getAllPages = pwManager.getAllPages;
    return { tabs: await getAllPages() };
  },
  "POST /api/browser/tabs": async (body) => {
    const sessionId = browserSessionId((body as { sessionId?: unknown })?.sessionId);
    const id = sessionId
      ? await getOrCreateBrowserPageForSession(sessionId)
      : await pwManager.createPage();
    return { success: true, data: { id } };
  },
  "DELETE /api/browser/tabs/:id": async (_body, params) => {
    const closePage = pwManager.closePage;
    const closed = await closePage(params!.id);
    if (!closed) return { error: "Page not found" };
    invalidateBrowserPreview(params!.id);
    releaseBrowserPage(params!.id);
    return { success: true, message: "Page closed" };
  },
  "POST /api/browser/tabs/:id/navigate": async (body, params) => {
    const navigate = pwManager.navigate;
    const { url, waitUntil } = body as {
      url: string;
      waitUntil?: "load" | "domcontentloaded" | "networkidle";
    };
    if (!url) return { error: "URL is required" };
    const navigationUrl = await validateBrowserNavigationUrl(url);
    const result = await navigate(params!.id, navigationUrl, { waitUntil });
    invalidateBrowserPreview(params!.id);
    return { success: true, data: result };
  },
  "POST /api/browser/tabs/:id/back": async (_body, params) => {
    const data = await pwManager.goBack(params!.id);
    invalidateBrowserPreview(params!.id);
    return { success: true, data };
  },
  "POST /api/browser/tabs/:id/forward": async (_body, params) => {
    const data = await pwManager.goForward(params!.id);
    invalidateBrowserPreview(params!.id);
    return { success: true, data };
  },
  "POST /api/browser/tabs/:id/reload": async (_body, params) => {
    const data = await pwManager.reload(params!.id);
    invalidateBrowserPreview(params!.id);
    return { success: true, data };
  },
  "GET /api/browser/tabs/:id/snapshot": async (_body, params) => {
    const getSnapshot = pwManager.getSnapshot;
    const result = await getSnapshot(params!.id);
    return { success: true, data: result };
  },
  "GET /api/browser/tabs/:id/state": async (_body, params) => {
    const includePage = params?.includePage !== "false";
    return {
      success: true,
      data: {
        viewport: pwManager.getViewportSize(params!.id),
        viewportMode: pwManager.getViewportMode(params!.id),
        cursor: pwManager.getPointerState(params!.id),
        page: includePage ? await pwManager.getPageSummary(params!.id) : null,
      },
    };
  },
  "POST /api/browser/tabs/:id/viewport": async (body, params) => {
    const request = body as { width?: unknown; height?: unknown; viewportMode?: unknown };
    if (request.viewportMode !== undefined && !isBrowserViewportMode(request.viewportMode)) {
      return { success: false, error: "Invalid browser viewport mode" };
    }
    const preset = isBrowserViewportMode(request.viewportMode)
      ? browserViewportPreset(request.viewportMode)
      : null;
    const fixedPreset =
      request.viewportMode === "mobile" || request.viewportMode === "desktop" ? preset : null;
    const width = fixedPreset
      ? fixedPreset.width
      : browserPreviewViewportDimension(request.width, preset?.width ?? 1280, 2560);
    const height = fixedPreset
      ? fixedPreset.height
      : browserPreviewViewportDimension(request.height, preset?.height ?? 800, 1600);
    await pwManager.resize(params!.id, width, height, request.viewportMode);
    invalidateBrowserPreview(params!.id);
    await refreshBrowserPreviewStream(params!.id).catch(() => 0);
    return {
      success: true,
      data: {
        viewport: pwManager.getViewportSize(params!.id) ?? { width, height },
        viewportMode: pwManager.getViewportMode(params!.id),
      },
    };
  },
  "GET /api/browser/tabs/:id/screenshot": async (_body, params) => {
    const frame = await captureBrowserPreview(params!.id, params ?? {});
    const unchanged = params?.revision === frame.revision;
    const page =
      params?.includePage === "false" ? null : await pwManager.getPageSummary(params!.id);
    return {
      success: true,
      data: {
        ...(unchanged ? { unchanged: true } : { screenshot: frame.bytes.toString("base64") }),
        revision: frame.revision,
        contentType: frame.contentType,
        viewport: pwManager.getViewportSize(params!.id),
        viewportMode: pwManager.getViewportMode(params!.id),
        cursor: pwManager.getPointerState(params!.id),
        page,
      },
    };
  },
  "POST /api/browser/tabs/:id/click": async (body, params) => {
    const click = pwManager.click;
    const { selector, button, doubleClick } = body as {
      selector: string;
      button?: "left" | "right" | "middle";
      doubleClick?: boolean;
    };
    if (!selector) return { error: "Selector is required" };
    await click(params!.id, selector, { button, doubleClick });
    invalidateBrowserPreview(params!.id);
    return { success: true, message: "Clicked element" };
  },
  "POST /api/browser/tabs/:id/pointer/click": async (body, params) => {
    const point = browserPointerCoordinates(body);
    if (!point) {
      return { error: "Finite pointer coordinates are required" };
    }
    await pwManager.clickAt(
      params!.id,
      point.x,
      point.y,
      normalizeBrowserPointerButton((body as { button?: unknown }).button)
    );
    invalidateBrowserPreview(params!.id);
    return { success: true, message: "Clicked page" };
  },
  "POST /api/browser/tabs/:id/pointer/move": async (body, params) => {
    const point = browserPointerCoordinates(body);
    if (!point) return { error: "Finite pointer coordinates are required" };
    await pwManager.movePointerAt(params!.id, point.x, point.y);
    invalidateBrowserPreview(params!.id);
    return { success: true, message: "Moved pointer" };
  },
  "POST /api/browser/tabs/:id/pointer/down": async (body, params) => {
    const point = browserPointerCoordinates(body);
    if (!point) return { error: "Finite pointer coordinates are required" };
    await pwManager.pointerDownAt(
      params!.id,
      point.x,
      point.y,
      normalizeBrowserPointerButton((body as { button?: unknown }).button)
    );
    invalidateBrowserPreview(params!.id);
    return { success: true, message: "Pressed pointer" };
  },
  "POST /api/browser/tabs/:id/pointer/up": async (body, params) => {
    const point = browserPointerCoordinates(body);
    if (!point) return { error: "Finite pointer coordinates are required" };
    await pwManager.pointerUpAt(
      params!.id,
      point.x,
      point.y,
      normalizeBrowserPointerButton((body as { button?: unknown }).button)
    );
    invalidateBrowserPreview(params!.id);
    return { success: true, message: "Released pointer" };
  },
  "POST /api/browser/tabs/:id/scroll": async (body, params) => {
    const { deltaX, deltaY } = body as { deltaX?: unknown; deltaY?: unknown };
    if (typeof deltaX !== "number" || typeof deltaY !== "number") {
      return { error: "Scroll deltas are required" };
    }
    const boundedX = Math.min(4000, Math.max(-4000, deltaX));
    const boundedY = Math.min(4000, Math.max(-4000, deltaY));
    await pwManager.scrollPage(params!.id, boundedX, boundedY);
    invalidateBrowserPreview(params!.id);
    return { success: true, message: "Scrolled page" };
  },
  "POST /api/browser/tabs/:id/keyboard": async (body, params) => {
    const { key } = body as { key?: unknown };
    if (typeof key !== "string" || key.length === 0 || key.length > 32) {
      return { error: "A valid key is required" };
    }
    await pwManager.sendKey(params!.id, key);
    invalidateBrowserPreview(params!.id);
    return { success: true, message: "Sent key" };
  },
  "POST /api/browser/tabs/:id/text": async (body, params) => {
    const { text } = body as { text?: unknown };
    if (typeof text !== "string" || text.length === 0 || text.length > 1_000) {
      return { error: "Valid text is required" };
    }
    await pwManager.sendText(params!.id, text);
    invalidateBrowserPreview(params!.id);
    return { success: true, message: "Inserted text" };
  },
  "POST /api/browser/tabs/:id/type": async (body, params) => {
    const type = pwManager.type;
    const { selector, text, submit, clear } = body as {
      selector: string;
      text: string;
      submit?: boolean;
      clear?: boolean;
    };
    if (!selector || typeof text !== "string") return { error: "Selector and text are required" };
    await type(params!.id, selector, text, { submit, clear });
    invalidateBrowserPreview(params!.id);
    return { success: true, message: "Typed text" };
  },
  "POST /api/browser/close": async () => {
    const closeAll = pwManager.closeAll;
    await closeAll();
    invalidateBrowserPreview();
    return { success: true, message: "Browser closed" };
  },

  "GET /api/status/sessions": (_body, params) => {
    const sessionId =
      typeof params?.sessionId === "string" && params.sessionId.trim().length > 0
        ? params.sessionId.trim()
        : null;
    const activeSnapshots = listSessionStatusSnapshots();

    if (sessionId) {
      const snapshot = getSessionStatusSnapshot(sessionId);
      return {
        sessionId,
        active: snapshot ? isSessionStatusActive(snapshot.status) : false,
        session: snapshot,
        activeSessionIds: activeSnapshots.map((entry) => entry.sessionId),
      };
    }

    return {
      activeSessions: activeSnapshots,
      activeSessionIds: activeSnapshots.map((entry) => entry.sessionId),
      count: activeSnapshots.length,
    };
  },

  "GET /api/system/status": () => {
    const metrics = tables.metrics;
    const lastActivityTime = metrics.getLatestValue("system_status", "last_activity") ?? 0;
    const now = Date.now();
    const isThinking = lastActivityTime > 0 && now - lastActivityTime < 30000;
    const agentCount = agentManager.list().length;
    return {
      status: isThinking ? "thinking" : "idle",
      lastActivity: lastActivityTime,
      agentCount,
      timestamp: now,
      resources: getSystemMonitorSnapshot(),
    };
  },

  "GET /api/system/monitor": () => getSystemMonitorSnapshot(),

  "POST /api/system/restart": () => {
    const supervised = process.env.CYBARA_NATIVE_APP === "1";
    setTimeout(() => {
      if (!supervised) {
        const argv = [process.execPath, ...process.argv.slice(1)];
        const child = Bun.spawn(buildRestartCommand(argv, process.cwd()), {
          cwd: process.cwd(),
          env: process.env,
          stdin: "ignore",
          stdout: "inherit",
          stderr: "inherit",
        });
        child.unref();
      }
      setTimeout(() => process.exit(0), 700);
    }, 400);
    return { success: true, supervised, message: "Gateway restarting" };
  },

  ...liveOverlayRoutes,
};
