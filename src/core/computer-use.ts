import { type ChildProcess, spawn } from "child_process";
import { writeFileSync } from "fs";
import { COMPUTER_FOCUS_UNAVAILABLE_ERROR } from "../../shared/computer-preview";
import {
  assertActionAllowed,
  type ComputerUseAction,
  type ComputerUseArgs,
  normalizeComputerUseCompatToolArgs,
  VALID_ACTIONS,
} from "./computer-use-actions";
import {
  CUA_DRIVER_CMD_ENV,
  type CuaDriverCommandSource,
  type CuaDriverResolution,
  getCuaDriverResolution,
  resolveCuaDriverCommand,
} from "./computer-use-driver-resolution";
import { setComputerUseTrajectoryStopHandler } from "./computer-use-lifecycle";
import { shouldStartDriverVideoRecording } from "./computer-use-recording";
import {
  frontmostWindow,
  orderWindowsFrontmostFirst,
  parseDriverWindows,
  type DriverWindowRecord,
} from "./computer-use-window-order";
import {
  beginComputerUseFocus,
  endComputerUseFocus,
  getComputerUseFocusState,
  guardComputerUseAgainstUserInterference,
  isFocusMutatingAction,
  isUserHoldingFocus,
  listActiveComputerUseFocus,
} from "./computer-use-focus";
import {
  appendComputerUseTrajectoryTurn,
  type ComputerUseTrajectoryDetail,
  type ComputerUseTrajectorySurface,
  createComputerUseTrajectory,
  finishComputerUseTrajectory,
  getComputerUseTrajectory,
  getComputerUseTrajectoryDir,
  getPersistedComputerUsePreview,
  touchComputerUseTrajectory,
} from "./computer-use-trajectories";
import { config } from "./config";
import { CUA_DRIVER_VERSION, ensureManagedCuaDriver, isExecutableFile } from "./cua-driver-runtime";
import {
  captureMobileSimulator,
  isMobileSimulatorAction,
  type MobileSimulatorAction,
  type MobileSimulatorPlatform,
  runMobileSimulatorAction,
} from "./mobile-simulator";
import { buildDriverElementTarget, buildNativeRunSteps } from "./computer-use-batch";
import {
  isFullDesktopCaptureRequest,
  nativeScreenCapture,
  persistDriverScreenshot,
  renderAgentCursorOnPng,
  screenshotDimensions,
} from "./computer-use-screenshot";

export {
  assertActionAllowed,
  COMPUTER_USE_ACTION_TOOL_ALIASES,
  COMPUTER_USE_COMPAT_TOOL_ALIASES,
  type ComputerUseAction,
  type ComputerUseArgs,
  isBlockedKeyCombo,
  isBlockedTypeText,
  normalizeComputerUseActionArgs,
  normalizeComputerUseCompatToolArgs,
  setComputerUseApprovalCallback,
  setComputerUseAutoApprove,
  summarizeAction,
  VALID_ACTIONS,
} from "./computer-use-actions";

const REQUEST_TIMEOUT_MS = 30_000;

export {
  buildDriverElementTarget,
  buildNativeRunSteps,
} from "./computer-use-batch";
export {
  isFullDesktopCaptureRequest,
  renderAgentCursorOnPng,
} from "./computer-use-screenshot";
export {
  type CuaDriverCommandSource,
  type CuaDriverResolution,
  resolveCuaDriverCommand,
} from "./computer-use-driver-resolution";

let driverProcess: ChildProcess | null = null;
let driverToolNames = new Set<string>();
let driverToolParamNames = new Map<string, Set<string>>();
let driverStartRecordingReliable = true;
let activeWindowTarget: {
  pid: number;
  windowId?: number;
  appName?: string;
} | null = null;
const latestWindowSnapshots = new Map<string, string>();
let nextRequestId = 1;
const pending = new Map<
  number,
  {
    resolve: (v: unknown) => void;
    reject: (e: Error) => void;
    timer: NodeJS.Timeout;
  }
>();
let driverStart: Promise<void> | null = null;
const declaredDriverSessions = new Set<string>();

interface ActiveComputerUseTrajectory {
  id: string;
  sessionId: string;
  surface: ComputerUseTrajectorySurface;
  driverRecording: boolean;
  idleTimer: NodeJS.Timeout;
}

let activeComputerUseTrajectory: ActiveComputerUseTrajectory | null = null;
let trajectoryLifecycle: Promise<void> = Promise.resolve();
const COMPUTER_USE_TRAJECTORY_IDLE_MS = 60_000;

function isAvailable(): boolean {
  return true;
}

async function getAvailableCuaDriverResolution(): Promise<CuaDriverResolution> {
  const existing = resolveCuaDriverCommand();
  if (existing) return existing;
  const command = await ensureManagedCuaDriver();
  if (!isExecutableFile(command)) throw new Error("Managed computer-use driver is not executable");
  return {
    command,
    source: "managed-runtime",
    searchedPaths: [command],
  };
}

function driverInstallHint(platform: NodeJS.Platform = process.platform): string {
  const executableName = platform === "win32" ? "cua-driver.exe" : "cua-driver";
  return `Cybara normally includes or securely downloads ${executableName} v${CUA_DRIVER_VERSION}. Set ${CUA_DRIVER_CMD_ENV} only to use a custom driver build.`;
}

function driverUnavailableMessage(): string {
  const base = `cua-driver is not available. ${driverInstallHint(process.platform)}`;
  return process.platform === "darwin"
    ? `${base} Then grant macOS Accessibility + Screen Recording permissions (run \`cua-driver permissions grant\`).`
    : base;
}

function spawnDriver(command: string, args: string[], options: Parameters<typeof spawn>[2]) {
  return spawn(command, args, {
    ...options,
    shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(command),
  });
}

async function ensureDriver(): Promise<void> {
  if (driverStart) return driverStart;
  if (driverProcess && driverProcess.exitCode === null) return;
  const start = startDriver().finally(() => {
    if (driverStart === start) driverStart = null;
  });
  driverStart = start;
  return start;
}

function rejectPendingDriverRequests(error: Error): void {
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.reject(error);
  }
}

async function startDriver(): Promise<void> {
  const { command } = await getAvailableCuaDriverResolution();
  const proc = spawnDriver(command, ["mcp"], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env },
  });
  driverProcess = proc;
  let outputBuffer = "";

  proc.stdout?.on("data", (chunk: Buffer) => {
    if (driverProcess !== proc) return;
    outputBuffer += chunk.toString();
    let newlineIndex: number;
    while ((newlineIndex = outputBuffer.indexOf("\n")) >= 0) {
      const line = outputBuffer.slice(0, newlineIndex).trim();
      outputBuffer = outputBuffer.slice(newlineIndex + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as {
          id?: number;
          result?: unknown;
          error?: { message?: string };
        };
        if (typeof msg.id === "number") {
          const entry = pending.get(msg.id);
          if (entry) {
            clearTimeout(entry.timer);
            pending.delete(msg.id);
            if (msg.error) {
              entry.reject(new Error(msg.error.message || "cua-driver error"));
            } else {
              entry.resolve(msg.result);
            }
          }
        }
      } catch {}
    }
  });

  proc.stderr?.on("data", (chunk: Buffer) => {
    console.warn(`[cua-driver] ${chunk.toString().trim()}`);
  });

  proc.on("error", (err) => {
    console.warn(`[cua-driver] failed to start: ${err instanceof Error ? err.message : err}`);
    if (driverProcess !== proc) return;
    driverProcess = null;
    declaredDriverSessions.clear();
    latestWindowSnapshots.clear();
    rejectPendingDriverRequests(new Error(driverUnavailableMessage()));
  });

  proc.on("exit", (code) => {
    if (driverProcess !== proc) return;
    driverProcess = null;
    declaredDriverSessions.clear();
    latestWindowSnapshots.clear();
    rejectPendingDriverRequests(new Error(`cua-driver exited (code ${code})`));
  });

  await initializeSession();
}

async function initializeSession(): Promise<void> {
  await sendRaw("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "cybara", version: "1.0.0" },
  });
  sendNotification("notifications/initialized");

  driverToolNames = new Set();
  driverStartRecordingReliable = true;
  driverToolParamNames = new Map();
  activeWindowTarget = null;
  latestWindowSnapshots.clear();
  try {
    const listed = (await sendRaw("tools/list", {})) as {
      tools?: Array<{
        name?: string;
        inputSchema?: { properties?: Record<string, unknown> };
      }>;
    };
    for (const tool of listed?.tools || []) {
      if (typeof tool?.name === "string" && tool.name) {
        driverToolNames.add(tool.name);
        const props = tool.inputSchema?.properties;
        if (props && typeof props === "object") {
          driverToolParamNames.set(tool.name, new Set(Object.keys(props)));
        }
      }
    }
  } catch (error) {
    console.warn(
      `[computer_use] tools/list failed: ${error instanceof Error ? error.message : error}`
    );
  }
}

function sendNotification(method: string): void {
  if (!driverProcess?.stdin?.writable) return;
  driverProcess.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
}

function sendRaw(method: string, params: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (!driverProcess?.stdin?.writable) {
      reject(new Error(driverUnavailableMessage()));
      return;
    }
    const id = nextRequestId++;
    const request = { jsonrpc: "2.0", id, method, params };
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`cua-driver request "${method}" timed out after ${REQUEST_TIMEOUT_MS}ms`));
    }, REQUEST_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    driverProcess.stdin.write(`${JSON.stringify(request)}\n`);
  });
}

async function sendWithReconnect(
  method: string,
  params: Record<string, unknown>
): Promise<unknown> {
  try {
    return await sendRaw(method, params);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isClosedSession = /exited|EPIPE|closed|Broken pipe|not running/i.test(message);
    if (!isClosedSession) throw error;
    if (driverProcess) {
      try {
        driverProcess.kill();
      } catch {}
      driverProcess = null;
    }
    declaredDriverSessions.clear();
    latestWindowSnapshots.clear();
    await ensureDriver();
    return sendRaw(method, params);
  }
}

export interface ComputerUseResult {
  action: ComputerUseAction;
  ok: boolean;
  text?: string;
  screenshot?: string;
  screenshotMime?: string;
  capturedAfter?: boolean;
  filePath?: string;
  viewport?: { width: number; height: number };
  elements?: Record<string, unknown>;
  error?: string;
}

export interface ComputerUsePreviewCursor {
  x: number;
  y: number;
  visible: boolean;
  action: "move" | "click" | "type" | "drag";
  updatedAt: number;
}

export interface ComputerUsePreviewState {
  sessionId: string;
  action: ComputerUseAction;
  app?: string;
  screenshot?: string;
  contentType?: string;
  viewport?: { width: number; height: number };
  cursor?: ComputerUsePreviewCursor;
  updatedAt: number;
  revision: number;
  screenshotRevision: number;
}

interface ComputerUseContext {
  abortSignal?: AbortSignal;
  sessionId?: string;
}

const computerUsePreviews = new Map<string, ComputerUsePreviewState>();
const computerUsePreviewViews = new Map<string, number>();
const computerUsePreviewFiles = new Map<string, string>();
const clearedComputerUsePreviews = new Set<string>();
const COMPUTER_USE_PREVIEW_ACTIVE_MS = 5_000;
const COMPUTER_USE_PREVIEW_LIMIT = 24;

function normalizedComputerUseSessionId(value: string | undefined): string | null {
  const sessionId = value?.trim();
  return sessionId ? sessionId : null;
}

function trimComputerUsePreviews(): void {
  while (computerUsePreviews.size > COMPUTER_USE_PREVIEW_LIMIT) {
    const oldest = [...computerUsePreviews.values()].sort(
      (left, right) => left.updatedAt - right.updatedAt
    )[0];
    if (!oldest) return;
    computerUsePreviews.delete(oldest.sessionId);
    computerUsePreviewViews.delete(oldest.sessionId);
    computerUsePreviewFiles.delete(oldest.sessionId);
  }
}

function computerUseCursorFor(
  args: ComputerUseArgs,
  previous: ComputerUsePreviewCursor | undefined,
  observed?: { x: number; y: number }
): ComputerUsePreviewCursor | undefined {
  const coordinate = observed
    ? [observed.x, observed.y]
    : args.action === "drag"
      ? args.toCoordinate
      : args.coordinate;
  const action =
    args.action === "drag"
      ? "drag"
      : args.action === "type" || args.action === "key" || args.action === "set_value"
        ? "type"
        : args.action.includes("click")
          ? "click"
          : "move";
  if (Array.isArray(coordinate) && coordinate.length === 2) {
    return {
      x: coordinate[0],
      y: coordinate[1],
      visible: true,
      action,
      updatedAt: Date.now(),
    };
  }
  return previous ? { ...previous, action, updatedAt: Date.now() } : undefined;
}

export function recordComputerUsePreview(
  sessionId: string,
  args: ComputerUseArgs,
  screenshot?: string,
  contentType?: string,
  filePath?: string,
  observedCursor?: { x: number; y: number }
): void {
  clearedComputerUsePreviews.delete(sessionId);
  const previous = computerUsePreviews.get(sessionId);
  const revision = (previous?.revision ?? 0) + 1;
  computerUsePreviews.set(sessionId, {
    sessionId,
    action: args.action,
    app: args.app ?? previous?.app,
    screenshot: screenshot ?? previous?.screenshot,
    contentType: contentType ?? previous?.contentType,
    viewport: screenshotDimensions(screenshot, contentType) ?? previous?.viewport,
    cursor: computerUseCursorFor(args, previous?.cursor, observedCursor),
    updatedAt: Date.now(),
    revision,
    screenshotRevision: screenshot ? revision : (previous?.screenshotRevision ?? 0),
  });
  if (filePath) computerUsePreviewFiles.set(sessionId, filePath);
  trimComputerUsePreviews();
  renderComputerUsePreviewFile(sessionId);
}

export function getComputerUsePreview(
  sessionIdValue: string,
  knownScreenshotRevision?: number
): ComputerUsePreviewState | null {
  const sessionId = normalizedComputerUseSessionId(sessionIdValue);
  if (!sessionId) return null;
  computerUsePreviewViews.set(sessionId, Date.now());
  let preview = computerUsePreviews.get(sessionId);
  if (!preview && !clearedComputerUsePreviews.has(sessionId)) {
    const persisted = getPersistedComputerUsePreview(sessionId);
    if (persisted && VALID_ACTIONS.has(persisted.action as ComputerUseAction)) {
      preview = {
        sessionId,
        ...persisted,
        action: persisted.action as ComputerUseAction,
        cursor: persisted.cursor ? { ...persisted.cursor, visible: true } : undefined,
      };
      computerUsePreviews.set(sessionId, preview);
    }
  }
  if (!preview) return null;
  if (knownScreenshotRevision === preview.screenshotRevision) {
    return { ...preview, screenshot: undefined };
  }
  return { ...preview };
}

export function clearComputerUsePreview(sessionIdValue: string): void {
  const sessionId = normalizedComputerUseSessionId(sessionIdValue);
  if (!sessionId) return;
  clearedComputerUsePreviews.add(sessionId);
  computerUsePreviews.delete(sessionId);
  computerUsePreviewViews.delete(sessionId);
  computerUsePreviewFiles.delete(sessionId);
  endComputerUseFocus(sessionId);
}

export interface ComputerUseTakeoverState {
  sessionId: string;
  app: string;
  startedAt: number;
  lastActionAt: number;
  yieldedToUser: boolean;
  reason: string | null;
}

export function listActiveComputerUseTakeovers(now = Date.now()): ComputerUseTakeoverState[] {
  return listActiveComputerUseFocus(now);
}

function renderComputerUsePreviewFile(sessionId: string): void {
  const preview = computerUsePreviews.get(sessionId);
  const filePath = computerUsePreviewFiles.get(sessionId);
  if (!preview?.screenshot || !preview.cursor?.visible || !filePath) return;
  if (preview.contentType && !preview.contentType.includes("png")) return;
  try {
    const screenshot = renderAgentCursorOnPng(
      preview.screenshot,
      preview.cursor.x,
      preview.cursor.y
    );
    writeFileSync(filePath, Buffer.from(screenshot, "base64"));
  } catch {
    return;
  }
}

function isComputerUsePreviewActive(sessionId: string): boolean {
  return (
    Date.now() - (computerUsePreviewViews.get(sessionId) ?? 0) <= COMPUTER_USE_PREVIEW_ACTIVE_MS
  );
}

interface DriverCallResult {
  text?: string;
  screenshot?: string;
  screenshotMime?: string;
  structured?: Record<string, unknown>;
}

type DriverWindow = DriverWindowRecord;

interface DriverApp {
  active?: boolean;
  name?: string;
  pid?: number;
  running?: boolean;
}

function driverAppsFromResult(result: DriverCallResult): DriverApp[] {
  const structuredApps = result.structured?.apps;
  if (Array.isArray(structuredApps)) return structuredApps as DriverApp[];
  if (!result.text) return [];
  try {
    const parsed = JSON.parse(result.text) as { apps?: unknown };
    return Array.isArray(parsed.apps) ? (parsed.apps as DriverApp[]) : [];
  } catch {
    return [];
  }
}

export function summarizeDriverApps(result: DriverCallResult): DriverCallResult {
  const apps = driverAppsFromResult(result);
  if (apps.length === 0) return result;
  const active = apps.find((app) => app.active === true);
  const running = apps.filter((app) => app.running === true && app.name?.trim());
  const runningNames = running.slice(0, 24).map((app) => app.name?.trim());
  const remaining = Math.max(0, running.length - runningNames.length);
  return {
    text: [
      `Frontmost app: ${active?.name?.trim() || "unknown"}.`,
      `Running apps (${running.length}): ${runningNames.join(", ") || "none"}${remaining > 0 ? `, and ${remaining} more` : ""}.`,
      `Installed apps discovered: ${apps.length}.`,
    ].join(" "),
    structured: {
      active: active
        ? {
            name: active.name,
            pid: active.pid,
            running: active.running === true,
          }
        : null,
      running: running.map((app) => ({ name: app.name, pid: app.pid })),
      installedCount: apps.length,
    },
  };
}

function driverHasTool(name: string): boolean {
  return driverToolNames.size === 0 || driverToolNames.has(name);
}

async function callDriverTool(
  name: string,
  args: Record<string, unknown>
): Promise<DriverCallResult> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined && value !== null) cleaned[key] = value;
  }
  const result = (await sendWithReconnect("tools/call", {
    name,
    arguments: cleaned,
  })) as {
    content?: Array<Record<string, unknown>>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };

  const textBlock = result?.content?.find((c) => c.type === "text") as
    | { text?: string }
    | undefined;
  const imageBlock = result?.content?.find((c) => c.type === "image" || c.type === "image_url") as
    | { data?: string; mimeType?: string; image_url?: { url?: string } }
    | undefined;

  let screenshot: string | undefined;
  let screenshotMime: string | undefined;
  if (imageBlock?.data) {
    screenshot = imageBlock.data;
    screenshotMime = imageBlock.mimeType || "image/png";
  } else if (imageBlock?.image_url?.url) {
    const match = imageBlock.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      screenshotMime = match[1];
      screenshot = match[2];
    }
  }

  const text = typeof textBlock?.text === "string" ? textBlock.text : undefined;
  if (result?.isError) {
    throw new Error(text || `cua-driver tool "${name}" failed`);
  }
  return {
    text,
    screenshot,
    screenshotMime,
    structured: result?.structuredContent,
  };
}

function queueTrajectoryLifecycle(task: () => Promise<void>): Promise<void> {
  const next = trajectoryLifecycle.then(task, task);
  trajectoryLifecycle = next.catch(() => undefined);
  return next;
}

async function stopActiveComputerUseTrajectory(
  status: "completed" | "interrupted" | "error" = "completed",
  error?: string
): Promise<void> {
  const active = activeComputerUseTrajectory;
  if (!active) return;
  clearTimeout(active.idleTimer);
  activeComputerUseTrajectory = null;
  try {
    if (active.driverRecording && driverHasTool("stop_recording")) {
      await callDriverTool("stop_recording", {});
    }
    finishComputerUseTrajectory(active.id, status, error);
  } catch (reason) {
    finishComputerUseTrajectory(
      active.id,
      "error",
      reason instanceof Error ? reason.message : String(reason)
    );
  }
}

function scheduleComputerUseTrajectoryStop(): void {
  const active = activeComputerUseTrajectory;
  if (!active) return;
  clearTimeout(active.idleTimer);
  active.idleTimer = setTimeout(() => {
    void queueTrajectoryLifecycle(() => stopActiveComputerUseTrajectory("completed"));
  }, COMPUTER_USE_TRAJECTORY_IDLE_MS);
}

function startDriverVideoRecording(outputDir: string): Promise<boolean> {
  return callDriverTool("start_recording", {
    output_dir: outputDir,
    record_video: true,
  }).then(
    () => {
      driverStartRecordingReliable = true;
      return true;
    },
    () => {
      driverStartRecordingReliable = false;
      return false;
    }
  );
}

async function ensureComputerUseTrajectoryRecording(
  sessionId: string,
  driverReady: boolean,
  surface: ComputerUseTrajectorySurface = "desktop"
): Promise<void> {
  const settings = config.getComputerUseSettings();
  if (!settings.trajectoryCaptureEnabled) return;
  await queueTrajectoryLifecycle(async () => {
    if (
      activeComputerUseTrajectory?.sessionId === sessionId &&
      activeComputerUseTrajectory.surface === surface
    ) {
      touchComputerUseTrajectory(activeComputerUseTrajectory.id);
      scheduleComputerUseTrajectoryStop();
      return;
    }
    if (activeComputerUseTrajectory) {
      await stopActiveComputerUseTrajectory("completed");
    }
    const recordVideo = shouldStartDriverVideoRecording({
      trajectoryVideoEnabled: settings.trajectoryVideoEnabled,
      driverReady,
      hasStartRecordingTool: driverHasTool("start_recording"),
      surface,
      driverStartRecordingReliable,
    });
    const created = createComputerUseTrajectory({
      sessionId,
      recordVideo,
      surface,
    });
    const driverRecording = recordVideo;
    if (recordVideo) {
      void startDriverVideoRecording(created.dir);
    }
    try {
      activeComputerUseTrajectory = {
        id: created.metadata.id,
        sessionId,
        surface,
        driverRecording,
        idleTimer: setTimeout(() => undefined, COMPUTER_USE_TRAJECTORY_IDLE_MS),
      };
      scheduleComputerUseTrajectoryStop();
    } catch (error) {
      finishComputerUseTrajectory(
        created.metadata.id,
        "error",
        error instanceof Error ? error.message : String(error)
      );
    }
  });
}

function appendActiveComputerUseTurn(
  sessionId: string | null,
  typedArgs: ComputerUseArgs,
  result: {
    ok: boolean;
    text?: string;
    error?: string;
    filePath?: string;
    viewport?: { width: number; height: number };
    capturedAfter?: boolean;
  },
  screenshot?: string,
  screenshotMime?: string,
  observedCursor?: { x: number; y: number }
): void {
  const active = activeComputerUseTrajectory;
  if (!sessionId || !active || active.sessionId !== sessionId) return;
  appendComputerUseTrajectoryTurn(active.id, {
    tool: typedArgs.action,
    arguments: { ...typedArgs },
    result,
    screenshot,
    screenshotMime,
    clickPoint: typedArgs.action.includes("click") ? observedCursor : undefined,
  });
  scheduleComputerUseTrajectoryStop();
}

export async function recordVisualInteractionTrajectoryTurn(input: {
  arguments: Record<string, unknown>;
  captureAfter?: () => Promise<{ screenshot?: string; screenshotMime?: string }>;
  clickPoint?: { x: number; y: number };
  result: unknown;
  sessionId?: string;
  surface: ComputerUseTrajectorySurface;
  tool: string;
}): Promise<boolean> {
  const sessionId = input.sessionId?.trim();
  if (!sessionId || !config.getComputerUseSettings().trajectoryCaptureEnabled) return false;
  await ensureComputerUseTrajectoryRecording(sessionId, false, input.surface);
  const media = await input.captureAfter?.().catch(() => undefined);
  const active = activeComputerUseTrajectory;
  if (!active || active.sessionId !== sessionId || active.surface !== input.surface) return false;
  appendComputerUseTrajectoryTurn(active.id, {
    tool: input.tool,
    arguments: input.arguments,
    result: input.result,
    screenshot: media?.screenshot,
    screenshotMime: media?.screenshotMime,
    clickPoint: input.clickPoint,
  });
  scheduleComputerUseTrajectoryStop();
  return true;
}

async function ensureDriverSession(sessionId: string): Promise<void> {
  if (declaredDriverSessions.has(sessionId) || !driverHasTool("start_session")) return;
  await callDriverTool("start_session", { session: sessionId });
  declaredDriverSessions.add(sessionId);
}

function pointFromRecord(value: unknown): { x: number; y: number } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const x = Number(record.x);
  const y = Number(record.y);
  if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  for (const key of ["click_point", "clickPoint", "position", "cursor", "point"]) {
    const nested = pointFromRecord(record[key]);
    if (nested) return nested;
  }
  return undefined;
}

export function extractDriverCursorPoint(value: unknown): { x: number; y: number } | undefined {
  const direct = pointFromRecord(value);
  if (direct) return direct;
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const cursors = (value as Record<string, unknown>).cursors;
  if (!Array.isArray(cursors)) return undefined;
  for (const cursor of cursors) {
    const point = pointFromRecord(cursor);
    if (point) return point;
  }
  return undefined;
}

async function observedDriverCursor(
  result: DriverCallResult,
  sessionId: string | undefined
): Promise<{ x: number; y: number } | undefined> {
  const observed = extractDriverCursorPoint(result.structured);
  if (observed || !sessionId || !driverHasTool("get_agent_cursor_state")) return observed;
  try {
    const state = await callDriverTool("get_agent_cursor_state", {
      cursor_id: sessionId,
    });
    return (
      extractDriverCursorPoint(state.structured) ??
      extractDriverCursorPoint(state.text ? JSON.parse(state.text) : null)
    );
  } catch {
    return undefined;
  }
}

export function activeComputerUseTrajectoryId(): string | undefined {
  return activeComputerUseTrajectory?.id;
}

export async function stopComputerUseTrajectoryForSession(
  sessionId: string,
  status: "completed" | "interrupted" | "error" = "completed",
  error?: string
): Promise<boolean> {
  const normalizedSessionId = sessionId.trim();
  if (!normalizedSessionId) return false;
  const hadFocus = !!getComputerUseFocusState(normalizedSessionId);
  endComputerUseFocus(normalizedSessionId);
  let stopped = hadFocus;
  await queueTrajectoryLifecycle(async () => {
    if (activeComputerUseTrajectory?.sessionId !== normalizedSessionId) return;
    await stopActiveComputerUseTrajectory(status, error);
    stopped = true;
  });
  return stopped;
}

setComputerUseTrajectoryStopHandler(stopComputerUseTrajectoryForSession);

export async function stopComputerUseTrajectoryCapture(): Promise<void> {
  await queueTrajectoryLifecycle(() => stopActiveComputerUseTrajectory("completed"));
}

function platformForTrajectorySurface(
  surface: ComputerUseTrajectorySurface
): MobileSimulatorPlatform | null {
  if (surface === "ios_simulator") return "ios";
  if (surface === "android_emulator") return "android";
  return null;
}

function mobileActionFromTurn(argumentsValue: Record<string, unknown>): MobileSimulatorAction {
  const action = argumentsValue.action;
  if (!isMobileSimulatorAction(action)) throw new Error("Invalid recorded simulator action");
  return {
    action,
    x: argumentsValue.x,
    y: argumentsValue.y,
    endX: argumentsValue.endX,
    endY: argumentsValue.endY,
    durationMs: argumentsValue.durationMs,
    text: argumentsValue.text,
    key: argumentsValue.key,
    url: argumentsValue.url,
    path: argumentsValue.path,
    appId: argumentsValue.appId,
  };
}

async function replayMobileSimulatorTrajectory(
  source: ComputerUseTrajectoryDetail,
  platform: MobileSimulatorPlatform,
  options: { delayMs?: number; stopOnError?: boolean }
): Promise<{
  source: ComputerUseTrajectoryDetail;
  replay: ComputerUseTrajectoryDetail | null;
  result: string;
}> {
  const created = createComputerUseTrajectory({
    sessionId: `replay:${source.sessionId}`,
    recordVideo: false,
    replayOf: source.id,
    surface: source.surface,
  });
  const delayMs = Math.min(10_000, Math.max(0, options.delayMs ?? 500));
  try {
    for (const turn of source.turns) {
      const action = mobileActionFromTurn(turn.arguments);
      const deviceId =
        typeof turn.arguments.deviceId === "string" ? turn.arguments.deviceId : undefined;
      try {
        const result = await runMobileSimulatorAction(platform, deviceId, action, {
          source: "agent",
        });
        const frame = await captureMobileSimulator(platform, deviceId, undefined, "preview");
        appendComputerUseTrajectoryTurn(created.metadata.id, {
          tool: "mobile_simulator",
          arguments: turn.arguments,
          result,
          screenshot: frame.bytes?.toString("base64"),
          screenshotMime: frame.contentType,
          clickPoint:
            action.action === "tap" &&
            Number.isFinite(Number(action.x)) &&
            Number.isFinite(Number(action.y))
              ? { x: Number(action.x), y: Number(action.y) }
              : undefined,
        });
      } catch (error) {
        if (options.stopOnError !== false) throw error;
        appendComputerUseTrajectoryTurn(created.metadata.id, {
          tool: "mobile_simulator",
          arguments: turn.arguments,
          result: { error: error instanceof Error ? error.message : String(error) },
        });
      }
      if (delayMs > 0) await Bun.sleep(delayMs);
    }
    finishComputerUseTrajectory(created.metadata.id, "completed");
    return {
      source,
      replay: getComputerUseTrajectory(created.metadata.id),
      result: "Simulator trajectory replay completed.",
    };
  } catch (error) {
    finishComputerUseTrajectory(
      created.metadata.id,
      "error",
      error instanceof Error ? error.message : String(error)
    );
    throw error;
  }
}

export async function replayComputerUseTrajectory(
  id: string,
  options: { delayMs?: number; stopOnError?: boolean } = {}
): Promise<{
  source: ComputerUseTrajectoryDetail;
  replay: ComputerUseTrajectoryDetail | null;
  result: string;
}> {
  const source = getComputerUseTrajectory(id, activeComputerUseTrajectory?.id);
  if (!source) throw new Error("Computer-use trajectory not found");
  await stopComputerUseTrajectoryCapture();
  const mobilePlatform = platformForTrajectorySurface(source.surface);
  if (mobilePlatform) return replayMobileSimulatorTrajectory(source, mobilePlatform, options);
  await ensureDriver();
  const created = createComputerUseTrajectory({
    sessionId: `replay:${source.sessionId}`,
    recordVideo: false,
    replayOf: source.id,
    surface: "desktop",
  });
  try {
    await callDriverTool("start_recording", {
      output_dir: created.dir,
      record_video: false,
    });
    const replayed = await callDriverTool("replay_trajectory", {
      dir: getComputerUseTrajectoryDir(source.id),
      delay_ms: Math.min(10_000, Math.max(0, options.delayMs ?? 500)),
      stop_on_error: options.stopOnError !== false,
    });
    await callDriverTool("stop_recording", {});
    finishComputerUseTrajectory(created.metadata.id, "completed");
    return {
      source,
      replay: getComputerUseTrajectory(created.metadata.id),
      result: replayed.text ?? "Trajectory replay completed.",
    };
  } catch (error) {
    try {
      await callDriverTool("stop_recording", {});
    } catch {}
    finishComputerUseTrajectory(
      created.metadata.id,
      "error",
      error instanceof Error ? error.message : String(error)
    );
    throw error;
  }
}

function driverToolAcceptsParam(toolName: string, param: string): boolean {
  return driverToolParamNames.get(toolName)?.has(param) ?? false;
}

function windowSnapshotKey(sessionId: string | undefined, pid: number, windowId?: number): string {
  return `${sessionId ?? ""}:${pid}:${windowId ?? ""}`;
}

function rememberWindowSnapshot(
  sessionId: string | undefined,
  pid: number,
  windowId: number | undefined,
  structured: Record<string, unknown> | undefined
): string | undefined {
  const snapshotId =
    typeof structured?.snapshot_id === "string" ? structured.snapshot_id.trim() : "";
  if (!snapshotId) return undefined;
  latestWindowSnapshots.set(windowSnapshotKey(sessionId, pid, windowId), snapshotId);
  latestWindowSnapshots.set(windowSnapshotKey(sessionId, pid, undefined), snapshotId);
  return snapshotId;
}

function cachedWindowSnapshot(
  sessionId: string | undefined,
  pid: number,
  windowId?: number
): string | undefined {
  return (
    latestWindowSnapshots.get(windowSnapshotKey(sessionId, pid, windowId)) ??
    latestWindowSnapshots.get(windowSnapshotKey(sessionId, pid, undefined))
  );
}

async function listDriverWindows(sessionId?: string): Promise<DriverWindow[]> {
  const result = await callDriverTool("list_windows", {
    on_screen_only: true,
    session: sessionId,
  });
  let rawWindows = (result.structured?.windows as Array<Record<string, unknown>>) || [];
  if (rawWindows.length === 0 && result.text) {
    try {
      const parsed = JSON.parse(result.text) as {
        windows?: Array<Record<string, unknown>>;
      };
      rawWindows = parsed?.windows || [];
    } catch {}
  }
  return orderWindowsFrontmostFirst(parseDriverWindows(rawWindows));
}

async function resolveWindowTarget(
  app?: string,
  sessionId?: string
): Promise<{ pid: number; windowId?: number }> {
  const windows = await listDriverWindows(sessionId);
  const wanted = typeof app === "string" ? app.trim().toLowerCase() : "";
  if (wanted) {
    const match = windows.find(
      (w) =>
        w.appName.toLowerCase().includes(wanted) ||
        (typeof w.title === "string" && w.title.toLowerCase().includes(wanted))
    );
    if (!match) {
      const available = windows
        .map((w) => (w.title ? `${w.appName} (${w.title})` : w.appName))
        .filter(Boolean)
        .slice(0, 10);
      throw new Error(
        `No on-screen window found for app "${app}". On-screen apps: ${available.join(", ") || "(none)"}.`
      );
    }
    activeWindowTarget = {
      pid: match.pid,
      windowId: match.windowId,
      appName: match.appName,
    };
    return { pid: match.pid, windowId: match.windowId };
  }
  if (activeWindowTarget && windows.some((w) => w.pid === activeWindowTarget?.pid)) {
    return {
      pid: activeWindowTarget.pid,
      windowId: activeWindowTarget.windowId,
    };
  }
  const frontmost = frontmostWindow(windows);
  if (!frontmost) {
    throw new Error(
      "No on-screen windows reported by cua-driver. Check its OS permissions (`cua-driver doctor`)."
    );
  }
  activeWindowTarget = {
    pid: frontmost.pid,
    windowId: frontmost.windowId,
    appName: frontmost.appName,
  };
  return { pid: frontmost.pid, windowId: frontmost.windowId };
}

function splitHotkeyCombo(keys: string): string[] {
  return keys
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function nativeFocusCommand(platform: NodeJS.Platform, app: string): string[] | null {
  return platform === "darwin" ? ["/usr/bin/open", "-a", app] : null;
}

function focusApplicationNatively(app: string): boolean {
  const command = nativeFocusCommand(process.platform, app);
  if (!command) return false;
  const result = Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe" });
  if (!result.success) {
    throw new Error(result.stderr.toString().trim() || `Unable to focus ${app}.`);
  }
  return true;
}

async function performDriverAction(
  typedArgs: ComputerUseArgs,
  sessionId?: string
): Promise<DriverCallResult> {
  const action = typedArgs.action;

  if (action === "wait") {
    const seconds = Math.min(Math.max(typedArgs.seconds ?? 1, 0), 30);
    await new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));
    return { text: `Waited ${seconds}s.` };
  }

  if (action === "list_apps") {
    return summarizeDriverApps(await callDriverTool("list_apps", { session: sessionId }));
  }

  if (action === "capture") {
    const target = await resolveWindowTarget(typedArgs.app, sessionId);
    if (driverToolNames.has("screenshot")) {
      const shot = await callDriverTool("screenshot", {
        window_id: target.windowId,
        format: "jpeg",
        quality: 85,
        session: sessionId,
      });
      if (shot.screenshot) return shot;
    }
    const state = await callDriverTool("get_window_state", {
      pid: target.pid,
      window_id: target.windowId,
      session: sessionId,
    });
    rememberWindowSnapshot(sessionId, target.pid, target.windowId, state.structured);
    return state;
  }

  if (action === "focus_app") {
    if (!typedArgs.app) {
      throw new Error("Validation error: focus_app requires 'app'.");
    }
    const target = await resolveWindowTarget(typedArgs.app, sessionId);
    const appName = activeWindowTarget?.appName || typedArgs.app;
    if (typedArgs.raiseWindow !== false && focusApplicationNatively(appName)) {
      return {
        text: `Focused ${appName} (pid ${target.pid}) and raised its window.`,
      };
    }
    if (typedArgs.raiseWindow !== false && driverHasTool("bring_to_front")) {
      await callDriverTool("bring_to_front", {
        pid: target.pid,
        window_id: target.windowId,
        session: sessionId,
      });
      return {
        text: `Focused ${appName} (pid ${target.pid}) and raised its window.`,
      };
    }
    return {
      text: `Targeted ${appName} (pid ${target.pid}) without raising the window.`,
    };
  }

  if (action === "move") {
    if (!Array.isArray(typedArgs.coordinate) || typedArgs.coordinate.length !== 2) {
      throw new Error("Validation error: move requires 'coordinate'.");
    }
    if (!driverHasTool("move_cursor")) {
      throw new Error("The installed cua-driver does not support agent cursor movement.");
    }
    return callDriverTool("move_cursor", {
      x: typedArgs.coordinate[0],
      y: typedArgs.coordinate[1],
      session: sessionId,
    });
  }

  const target = await resolveWindowTarget(typedArgs.app, sessionId);
  const driverToolForAction =
    action === "middle_click"
      ? "click"
      : action === "type"
        ? driverHasTool("type_text")
          ? "type_text"
          : "type"
        : action === "key"
          ? splitHotkeyCombo(typedArgs.keys || "").length > 1 && driverHasTool("hotkey")
            ? "hotkey"
            : driverHasTool("press_key")
              ? "press_key"
              : "key"
          : action;
  const prefersElementToken =
    driverToolAcceptsParam(driverToolForAction, "element_token") &&
    !driverToolAcceptsParam(driverToolForAction, "element_index");
  let snapshotId = cachedWindowSnapshot(sessionId, target.pid, target.windowId);
  if (
    prefersElementToken &&
    typeof typedArgs.element === "number" &&
    !typedArgs.elementToken &&
    !snapshotId
  ) {
    const freshState = await callDriverTool("get_window_state", {
      pid: target.pid,
      window_id: target.windowId,
      include_screenshot: false,
      session: sessionId,
    });
    snapshotId = rememberWindowSnapshot(
      sessionId,
      target.pid,
      target.windowId,
      freshState.structured
    );
  }
  const base: Record<string, unknown> = {
    pid: target.pid,
    window_id: target.windowId,
    session: sessionId,
    ...(typedArgs.deliveryMode ? { delivery_mode: typedArgs.deliveryMode } : {}),
    ...buildDriverElementTarget({
      element: typedArgs.element,
      elementToken: typedArgs.elementToken,
      snapshotId,
      prefersElementToken,
    }),
  };

  switch (action) {
    case "click":
    case "double_click":
    case "right_click":
    case "middle_click": {
      const coordinateArgs: Record<string, unknown> = { ...base };
      if (Array.isArray(typedArgs.coordinate) && typedArgs.coordinate.length === 2) {
        coordinateArgs.x = typedArgs.coordinate[0];
        coordinateArgs.y = typedArgs.coordinate[1];
      }
      if (action === "middle_click") {
        return callDriverTool("click", { ...coordinateArgs, button: "middle" });
      }
      return callDriverTool(action, coordinateArgs);
    }
    case "scroll":
      return callDriverTool("scroll", {
        ...base,
        direction: typedArgs.direction,
        amount: typedArgs.amount,
      });
    case "drag": {
      const from = typedArgs.fromCoordinate;
      const to = typedArgs.toCoordinate;
      if (!Array.isArray(from) || !Array.isArray(to)) {
        throw new Error("Validation error: drag requires fromCoordinate and toCoordinate.");
      }
      return callDriverTool("drag", {
        ...base,
        from_x: from[0],
        from_y: from[1],
        to_x: to[0],
        to_y: to[1],
      });
    }
    case "type":
      return callDriverTool(driverHasTool("type_text") ? "type_text" : "type", {
        ...base,
        text: typedArgs.text,
      });
    case "key": {
      const keys = typedArgs.keys || "";
      const parts = splitHotkeyCombo(keys);
      if (parts.length > 1 && driverHasTool("hotkey")) {
        return callDriverTool("hotkey", { ...base, keys: parts });
      }
      return callDriverTool(driverHasTool("press_key") ? "press_key" : "key", {
        ...base,
        key: parts[0] || keys,
      });
    }
    case "set_value":
      return callDriverTool("set_value", { ...base, value: typedArgs.value });
    default:
      throw new Error(`Unsupported computer_use action: ${action}`);
  }
}

export async function focusComputerUsePreviewApp(
  sessionIdValue: string
): Promise<{ app: string; text: string }> {
  const sessionId = normalizedComputerUseSessionId(sessionIdValue);
  if (!sessionId) throw new Error("Session ID is required");
  const preview = getComputerUsePreview(sessionId);
  const app = preview?.app?.trim();
  if (!app) throw new Error(COMPUTER_FOCUS_UNAVAILABLE_ERROR);
  if (focusApplicationNatively(app)) {
    return { app, text: `Focused ${app}.` };
  }
  await ensureDriver();
  await ensureDriverSession(sessionId);
  const result = await performDriverAction(
    { action: "focus_app", app, raiseWindow: true },
    sessionId
  );
  return { app, text: result.text || `Focused ${app}.` };
}

const NON_APP_SURFACES = new Set(["desktop", "screen", "display", "wallpaper", "dock", "menubar"]);

async function currentFrontmostApp(): Promise<string> {
  try {
    const windows = await listDriverWindows();
    const topmost = frontmostWindow(
      windows.filter((window) => {
        const name = window.appName.trim().toLowerCase();
        return name.length > 0 && !NON_APP_SURFACES.has(name);
      })
    );
    return topmost?.appName?.trim() || "";
  } catch {
    return "";
  }
}

async function guardFocusSafeAction(args: ComputerUseArgs, sessionId: string): Promise<void> {
  if (!isFocusMutatingAction(args.action)) return;
  const previous = getComputerUseFocusState(sessionId);
  const targetApp = args.app?.trim() || previous?.agentApp || "";
  const frontmostApp = await currentFrontmostApp();

  const outcome = guardComputerUseAgainstUserInterference(sessionId, targetApp, frontmostApp);
  if (outcome.blocked) {
    throw new Error(
      outcome.reason
        ? `${outcome.reason} Stop the conversation to let Cybara resume.`
        : "User took control of the computer. Stop the conversation to let Cybara resume."
    );
  }
  beginComputerUseFocus(sessionId, targetApp, frontmostApp);
}

export async function handleComputerUse(
  args: Record<string, unknown>,
  context?: ComputerUseContext
): Promise<ComputerUseResult> {
  context?.abortSignal?.throwIfAborted();
  const requestedAction = typeof args.action === "string" ? args.action : "";
  if (!requestedAction) {
    throw new Error("Validation error: 'action' is required.");
  }
  if (!VALID_ACTIONS.has(requestedAction as ComputerUseAction)) {
    throw new Error(
      `Validation error: unknown action "${requestedAction}". Valid: ${[...VALID_ACTIONS].join(", ")}.`
    );
  }
  const typedArgs = normalizeComputerUseCompatToolArgs(
    requestedAction as ComputerUseAction,
    args
  ) as unknown as ComputerUseArgs;
  const sessionId = normalizedComputerUseSessionId(context?.sessionId);
  assertActionAllowed(typedArgs.action, typedArgs);

  if (!isAvailable()) {
    return {
      action: typedArgs.action,
      ok: false,
      error: "computer_use is not available on this platform.",
    };
  }
  try {
    let driverReady = false;
    try {
      await ensureDriver();
      driverReady = true;
      if (sessionId) await ensureDriverSession(sessionId);
    } catch (error) {
      if (!isFullDesktopCaptureRequest(typedArgs)) throw error;
    }
    context?.abortSignal?.throwIfAborted();
    if (sessionId) await guardFocusSafeAction(typedArgs, sessionId);
    context?.abortSignal?.throwIfAborted();
    if (sessionId) await ensureComputerUseTrajectoryRecording(sessionId, driverReady);
    context?.abortSignal?.throwIfAborted();
    if (isFullDesktopCaptureRequest(typedArgs)) {
      const native = await nativeScreenCapture();
      if (native) {
        if (sessionId) {
          recordComputerUsePreview(
            sessionId,
            typedArgs,
            native.screenshot,
            native.screenshotMime,
            native.filePath
          );
          appendActiveComputerUseTurn(
            sessionId,
            typedArgs,
            {
              ok: true,
              text: native.text,
              filePath: native.filePath,
              viewport: native.viewport,
            },
            native.screenshot,
            native.screenshotMime
          );
        }
        return native;
      }
    }
    if (!driverReady) throw new Error("Computer-use driver is unavailable.");
    if (typedArgs.action === "batch") {
      const rawActions = Array.isArray(args.actions)
        ? (args.actions as Record<string, unknown>[])
        : [];
      if (rawActions.length === 0) {
        return {
          action: "batch",
          ok: false,
          error: "Validation error: 'actions' is required for batch.",
        };
      }
      const normalizedSubActions: ComputerUseArgs[] = [];
      for (const item of rawActions) {
        context?.abortSignal?.throwIfAborted();
        const itemAction =
          typeof item.action === "string" ? (item.action as ComputerUseAction) : undefined;
        if (!itemAction || !VALID_ACTIONS.has(itemAction) || itemAction === "batch") {
          return {
            action: "batch",
            ok: false,
            error: `Validation error: invalid batch action "${String(item.action)}".`,
          };
        }
        const mergedItem: Record<string, unknown> =
          item.app === undefined && typedArgs.app !== undefined
            ? { ...item, app: typedArgs.app }
            : item;
        const subTyped = normalizeComputerUseCompatToolArgs(
          itemAction,
          mergedItem
        ) as unknown as ComputerUseArgs;
        assertActionAllowed(subTyped.action, subTyped);
        normalizedSubActions.push(subTyped);
      }

      if (driverToolNames.has("run_steps")) {
        const target = await resolveWindowTarget(typedArgs.app, sessionId ?? undefined);
        const prefersElementToken =
          driverToolAcceptsParam("click", "element_token") &&
          !driverToolAcceptsParam("click", "element_index");
        const needsSnapshot =
          prefersElementToken &&
          normalizedSubActions.some((sub) => typeof sub.element === "number" && !sub.elementToken);
        let snapshotId = cachedWindowSnapshot(sessionId ?? undefined, target.pid, target.windowId);
        if (needsSnapshot && !snapshotId) {
          const freshState = await callDriverTool("get_window_state", {
            pid: target.pid,
            window_id: target.windowId,
            include_screenshot: false,
            session: sessionId ?? undefined,
          });
          snapshotId = rememberWindowSnapshot(
            sessionId ?? undefined,
            target.pid,
            target.windowId,
            freshState.structured
          );
        }
        const nativeSteps = buildNativeRunSteps(normalizedSubActions, {
          defaultApp: typedArgs.app,
          snapshotId,
          prefersElementToken,
        });
        if (nativeSteps) {
          const batchResult = await callDriverTool("run_steps", {
            pid: target.pid,
            window_id: target.windowId,
            session: sessionId ?? undefined,
            steps: nativeSteps,
            observe: { include_screenshot: true, since: null },
          });
          const observation = batchResult.structured?.observation as
            | { state?: Record<string, unknown> }
            | undefined;
          const observedState = observation?.state;
          rememberWindowSnapshot(
            sessionId ?? undefined,
            target.pid,
            target.windowId,
            observedState
          );
          const screenshot = batchResult.screenshot;
          const screenshotMime = batchResult.screenshotMime || "image/png";
          const filePath = screenshot
            ? persistDriverScreenshot(screenshot, screenshotMime)
            : undefined;
          if (sessionId) {
            recordComputerUsePreview(
              sessionId,
              { ...typedArgs, app: typedArgs.app ?? activeWindowTarget?.appName },
              screenshot,
              screenshotMime,
              filePath
            );
          }
          const viewport = screenshotDimensions(screenshot, screenshotMime);
          const dimensionsText = viewport
            ? ` Image size: ${viewport.width}x${viewport.height}.`
            : "";
          const batchOk = batchResult.structured?.ok !== false;
          const text = filePath
            ? `${batchResult.text || "Batch complete."} Screenshot saved to ${filePath}.${dimensionsText}`
            : batchResult.text || undefined;
          const response: ComputerUseResult = {
            action: "batch",
            ok: batchOk,
            text,
            filePath,
            screenshot,
            screenshotMime: screenshot ? screenshotMime : undefined,
            capturedAfter: Boolean(screenshot || observedState),
            viewport,
            elements: observedState ?? batchResult.structured,
            error: batchOk ? undefined : batchResult.text || "Batch execution failed.",
          };
          appendActiveComputerUseTurn(
            sessionId,
            typedArgs,
            {
              ok: batchOk,
              text,
              error: response.error,
              filePath,
              viewport,
              capturedAfter: response.capturedAfter,
            },
            screenshot,
            screenshot ? screenshotMime : undefined
          );
          return response;
        }
      }

      const texts: string[] = [];
      let lastResult: DriverCallResult | undefined;
      for (const subTyped of normalizedSubActions) {
        context?.abortSignal?.throwIfAborted();
        const subResult = await performDriverAction(
          { ...subTyped, captureAfter: false },
          sessionId ?? undefined
        );
        if (subResult.text) texts.push(subResult.text);
        lastResult = subResult;
      }
      const after = await performDriverAction(
        { action: "capture", mode: typedArgs.mode, app: typedArgs.app },
        sessionId ?? undefined
      );
      const screenshot = after.screenshot ?? lastResult?.screenshot;
      const screenshotMime = after.screenshotMime || lastResult?.screenshotMime || "image/png";
      const filePath = screenshot ? persistDriverScreenshot(screenshot, screenshotMime) : undefined;
      if (sessionId) {
        recordComputerUsePreview(
          sessionId,
          { ...typedArgs, app: typedArgs.app ?? activeWindowTarget?.appName },
          screenshot,
          screenshotMime,
          filePath
        );
      }
      const viewport = screenshotDimensions(screenshot, screenshotMime);
      const dimensionsText = viewport ? ` Image size: ${viewport.width}x${viewport.height}.` : "";
      const text = filePath
        ? `${texts.join("\n") || "Batch complete."} Screenshot saved to ${filePath}.${dimensionsText}`
        : texts.join("\n") || undefined;
      const response: ComputerUseResult = {
        action: "batch",
        ok: true,
        text,
        filePath,
        screenshot,
        screenshotMime: screenshot ? screenshotMime : undefined,
        capturedAfter: true,
        viewport,
        elements: after.structured,
      };
      appendActiveComputerUseTurn(
        sessionId,
        typedArgs,
        { ok: true, text, filePath, viewport, capturedAfter: true },
        screenshot,
        screenshot ? screenshotMime : undefined
      );
      return response;
    }
    const result = await performDriverAction(typedArgs, sessionId ?? undefined);
    const observedCursor = [
      "move",
      "click",
      "double_click",
      "right_click",
      "middle_click",
      "drag",
      "type",
      "key",
      "set_value",
    ].includes(typedArgs.action)
      ? await observedDriverCursor(result, sessionId ?? undefined)
      : undefined;
    let screenshot = result.screenshot;
    let screenshotMime = result.screenshotMime || "image/png";

    let capturedAfter = false;
    let capturedElements: Record<string, unknown> | undefined;
    const refreshActivePreview =
      sessionId !== null &&
      isComputerUsePreviewActive(sessionId) &&
      typedArgs.action !== "capture" &&
      typedArgs.action !== "wait" &&
      typedArgs.action !== "list_apps";
    if (
      (typedArgs.captureAfter || refreshActivePreview) &&
      typedArgs.action !== "capture" &&
      typedArgs.action !== "wait"
    ) {
      try {
        const after = await performDriverAction(
          {
            action: "capture",
            mode: typedArgs.mode,
            app: typedArgs.app,
          },
          sessionId ?? undefined
        );
        if (after.screenshot) {
          screenshot = after.screenshot;
          screenshotMime = after.screenshotMime || screenshotMime;
          capturedAfter = typedArgs.captureAfter === true;
          capturedElements = after.structured;
        }
      } catch {}
    }

    const filePath = screenshot ? persistDriverScreenshot(screenshot, screenshotMime) : undefined;
    if (sessionId) {
      recordComputerUsePreview(
        sessionId,
        { ...typedArgs, app: typedArgs.app ?? activeWindowTarget?.appName },
        screenshot,
        screenshotMime,
        filePath,
        observedCursor
      );
    }
    const viewport = screenshotDimensions(screenshot, screenshotMime);
    const dimensionsText = viewport ? ` Image size: ${viewport.width}x${viewport.height}.` : "";
    const text = filePath
      ? `${result.text || "Capture complete."} Screenshot saved to ${filePath}.${dimensionsText}`
      : result.text
        ? `${result.text}${dimensionsText}`
        : undefined;

    const response: ComputerUseResult = {
      action: typedArgs.action,
      ok: true,
      text,
      filePath,
      screenshot,
      screenshotMime: screenshot ? screenshotMime : undefined,
      capturedAfter,
      viewport,
      elements: capturedElements ?? result.structured,
    };
    appendActiveComputerUseTurn(
      sessionId,
      typedArgs,
      {
        ok: true,
        text,
        filePath,
        viewport,
        capturedAfter,
      },
      screenshot,
      screenshot ? screenshotMime : undefined,
      observedCursor
    );
    return response;
  } catch (error) {
    if (typedArgs.action === "capture") {
      const native = await nativeScreenCapture();
      if (native && sessionId) {
        recordComputerUsePreview(
          sessionId,
          typedArgs,
          native.screenshot,
          native.screenshotMime,
          native.filePath
        );
      }
      if (native) {
        appendActiveComputerUseTurn(
          sessionId,
          typedArgs,
          {
            ok: true,
            text: native.text,
            filePath: native.filePath,
            viewport: native.viewport,
          },
          native.screenshot,
          native.screenshotMime
        );
        return native;
      }
    }
    appendActiveComputerUseTurn(sessionId, typedArgs, {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      action: typedArgs.action,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (sessionId && context?.abortSignal?.aborted) endComputerUseFocus(sessionId);
  }
}

export function stopComputerUseDriver(): void {
  if (activeComputerUseTrajectory) {
    clearTimeout(activeComputerUseTrajectory.idleTimer);
    finishComputerUseTrajectory(activeComputerUseTrajectory.id, "interrupted");
    activeComputerUseTrajectory = null;
  }
  declaredDriverSessions.clear();
  if (driverProcess) {
    try {
      driverProcess.kill();
    } catch {}
    driverProcess = null;
  }
}

async function runDriverCommand(
  subcommand: string[],
  timeoutMs = 10_000,
  command = getCuaDriverResolution().command
): Promise<{ ok: boolean; json: unknown; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      const trimmed = stdout.trim();
      let json: unknown = null;
      if (trimmed) {
        try {
          json = JSON.parse(trimmed);
        } catch {
          json = null;
        }
      }
      resolve({ ok, json, stdout: trimmed, stderr: stderr.trim() });
    };
    try {
      const proc = spawnDriver(command, subcommand, {
        stdio: ["ignore", "pipe", "pipe"],
      });
      const timer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {}
        finish(false);
      }, timeoutMs);
      proc.stdout?.on("data", (c: Buffer) => {
        stdout += c.toString();
      });
      proc.stderr?.on("data", (c: Buffer) => {
        stderr += c.toString();
      });
      proc.on("error", () => {
        clearTimeout(timer);
        finish(false);
      });
      proc.on("exit", (code) => {
        clearTimeout(timer);
        finish(code === 0);
      });
    } catch {
      finish(false);
    }
  });
}

export function parseCuaDriverVersion(stdout: string, json: unknown): string | undefined {
  if (typeof json === "string") {
    const trimmed = json.trim();
    if (trimmed) return trimmed;
  }
  if (json && typeof json === "object") {
    const version = (json as { version?: unknown }).version;
    if (typeof version === "string" && version.trim()) return version.trim();
  }

  const text = stdout.trim();
  if (!text) return undefined;
  const firstLine =
    text
      .split(/\r?\n/)
      .find((line) => line.trim())
      ?.trim() || text;
  const semver = firstLine.match(/\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?/);
  if (semver) return semver[0];
  return firstLine.replace(/^cua-driver(?:-rs)?\s+/i, "").trim() || firstLine;
}

export interface ComputerUseDoctorResult {
  available: boolean;
  command: string;
  driverSource?: CuaDriverCommandSource;
  configuredCommand?: string;
  platform: string;
  version?: string;
  accessibility?: boolean;
  screenRecording?: boolean;
  ready: boolean;
  message: string;
  installHint?: string;
  searchedPaths?: string[];
  checks?: unknown;
}

export async function computerUseDoctor(): Promise<ComputerUseDoctorResult> {
  const platform = process.platform;
  const configuredCommand = config.getComputerUseSettings().driverCommand || undefined;
  let resolution: CuaDriverResolution;
  try {
    resolution = await getAvailableCuaDriverResolution();
  } catch (error) {
    const fallback = getCuaDriverResolution();
    return {
      available: false,
      command: fallback.command,
      driverSource: fallback.source,
      configuredCommand,
      platform,
      ready: false,
      installHint: driverInstallHint(platform),
      searchedPaths: fallback.searchedPaths.slice(-20),
      message: `Cybara could not prepare computer use: ${error instanceof Error ? error.message : String(error)}. ${driverInstallHint(platform)}`,
    };
  }
  const base = {
    available: false,
    command: resolution.command,
    driverSource: resolution.source,
    configuredCommand,
    platform,
    ready: false,
  };

  const versionRes = await runDriverCommand(["--version"], 10_000, resolution.command);
  if (!versionRes.ok) {
    return {
      ...base,
      installHint: driverInstallHint(platform),
      searchedPaths: resolution.searchedPaths.slice(-20),
      message: `cua-driver not found or not executable. ${driverInstallHint(platform)}`,
    };
  }
  const version = parseCuaDriverVersion(versionRes.stdout, versionRes.json);

  const healthRes = await runDriverCommand(["doctor", "--json"], 10_000, resolution.command);
  const checks = healthRes.json;

  let accessibility: boolean | undefined;
  let screenRecording: boolean | undefined;
  if (platform === "darwin") {
    const permRes = await runDriverCommand(
      ["permissions", "status", "--json"],
      10_000,
      resolution.command
    );
    const perms = permRes.json as {
      accessibility?: boolean;
      screen_recording?: boolean;
      screenRecording?: boolean;
    } | null;
    if (perms) {
      accessibility = perms.accessibility;
      screenRecording = perms.screen_recording ?? perms.screenRecording;
    }
  }

  const macReady = platform !== "darwin" || (accessibility === true && screenRecording === true);
  const ready = !!macReady && !!healthRes.ok;

  let message: string;
  if (!healthRes.ok) {
    message = "cua-driver is installed but failed its health check. See `cua-driver doctor`.";
  } else if (platform === "darwin" && !macReady) {
    message =
      "cua-driver is installed and healthy, but macOS Accessibility/Screen Recording grants are missing. Run `cua-driver permissions grant` and approve the prompts.";
  } else {
    message = "cua-driver is installed, healthy, and ready.";
  }

  return {
    available: true,
    command: resolution.command,
    driverSource: resolution.source,
    configuredCommand,
    platform,
    version,
    accessibility,
    screenRecording,
    ready,
    message,
    checks,
  };
}

export async function requestComputerUsePermissionsGrant(): Promise<{
  ok: boolean;
  message: string;
}> {
  if (process.platform !== "darwin") {
    return {
      ok: false,
      message: "Permission grants are only needed on macOS.",
    };
  }
  const { command } = await getAvailableCuaDriverResolution();
  const res = await runDriverCommand(["permissions", "grant"], 60_000, command);
  return {
    ok: res.ok,
    message: res.ok
      ? "Requested TCC grants. Approve the Accessibility + Screen Recording prompts attributed to cua-driver."
      : `permissions grant failed${res.stderr ? `: ${res.stderr}` : ""}.`,
  };
}
