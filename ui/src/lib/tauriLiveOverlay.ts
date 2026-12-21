import { invoke } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  availableMonitors,
  currentMonitor,
  cursorPosition,
  getCurrentWindow,
  LogicalPosition,
  LogicalSize,
  primaryMonitor,
  type Monitor,
} from "@tauri-apps/api/window";
import { isTauriRuntime } from "@/lib/tauriPet";

const LIVE_OVERLAY_WINDOW_LABEL = "live-overlay";
const LIVE_OVERLAY_CANVAS_LABEL = "live-overlay-canvas";
const LIVE_OVERLAY_POSITION_KEY = "cybara.liveOverlay.position";

export type LiveOverlaySizeMode = "compact" | "compact-reply" | "compact-confirm" | "expanded";

const OVERLAY_SIZES: Record<LiveOverlaySizeMode, { width: number; height: number }> = {
  compact: { width: 456, height: 72 },
  "compact-reply": { width: 840, height: 164 },
  "compact-confirm": { width: 456, height: 148 },
  expanded: { width: 468, height: 556 },
};

interface StoredOverlayPosition {
  x: number;
  y: number;
}

export interface LaunchLiveOverlayOptions {
  compact?: boolean;
  minimizeMain?: boolean;
  withCanvas?: boolean;
}

function readStoredPosition(): StoredOverlayPosition | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LIVE_OVERLAY_POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredOverlayPosition>;
    if (typeof parsed.x === "number" && typeof parsed.y === "number") {
      return { x: Math.round(parsed.x), y: Math.round(parsed.y) };
    }
    return null;
  } catch {
    return null;
  }
}

function isPositionVisibleOnMonitors(
  pos: StoredOverlayPosition,
  monitors: Monitor[],
  width: number,
  height: number
): boolean {
  if (monitors.length === 0) return true;
  const centerX = pos.x + width / 2;
  const centerY = pos.y + height / 2;
  return monitors.some((monitor) => {
    const scale = monitor.scaleFactor || 1;
    const left = monitor.position.x / scale;
    const top = monitor.position.y / scale;
    const right = left + monitor.size.width / scale;
    const bottom = top + monitor.size.height / scale;
    return centerX >= left && centerX <= right && centerY >= top && centerY <= bottom;
  });
}

async function resolveInitialOverlayPosition(
  width: number,
  height: number
): Promise<StoredOverlayPosition | null> {
  try {
    const monitors = await availableMonitors();
    const saved = readStoredPosition();
    if (saved && isPositionVisibleOnMonitors(saved, monitors, width, height)) {
      return saved;
    }
    const active = (await currentMonitor()) ?? (await primaryMonitor()) ?? monitors[0] ?? null;
    if (!active) return saved;
    const scale = active.scaleFactor || 1;
    const left = active.position.x / scale;
    const top = active.position.y / scale;
    const monitorWidth = active.size.width / scale;
    return {
      x: Math.round(left + (monitorWidth - width) / 2),
      y: Math.round(top + 14),
    };
  } catch {
    return readStoredPosition();
  }
}

export function isLiveOverlayWindow(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).has("live-overlay");
}

export function isLiveOverlayCanvasWindow(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).has("live-overlay-canvas");
}

export async function minimizeMainWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const main = await WebviewWindow.getByLabel("main");
    if (!main) return false;
    await main.minimize();
    return true;
  } catch {
    return false;
  }
}

export async function restoreMainWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const main = await WebviewWindow.getByLabel("main");
    if (!main) return false;
    await main.unminimize();
    await main.show();
    await main.setFocus();
    return true;
  } catch {
    return false;
  }
}

export async function isMainWindowMinimized(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const main = await WebviewWindow.getByLabel("main");
    if (!main) return false;
    return await main.isMinimized();
  } catch {
    return false;
  }
}

export async function ensureLiveOverlayCanvasWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const existing = await WebviewWindow.getByLabel(LIVE_OVERLAY_CANVAS_LABEL);
    if (existing) {
      await existing.setIgnoreCursorEvents(true).catch(() => undefined);
      await existing.setContentProtected(true).catch(() => undefined);
      await existing.setAlwaysOnTop(true).catch(() => undefined);
      await existing.show().catch(() => undefined);
      return true;
    }
    const monitor =
      (await currentMonitor()) ??
      (await primaryMonitor()) ??
      (await availableMonitors())[0] ??
      null;
    const scale = monitor?.scaleFactor || 1;
    const x = monitor ? Math.round(monitor.position.x / scale) : 0;
    const y = monitor ? Math.round(monitor.position.y / scale) : 0;
    const width = monitor ? Math.round(monitor.size.width / scale) : 1920;
    const height = monitor ? Math.round(monitor.size.height / scale) : 1080;
    const gatewayUrl = await invoke<string>("get_gateway_url");
    const canvasWindow = new WebviewWindow(LIVE_OVERLAY_CANVAS_LABEL, {
      url: `${gatewayUrl}/?live-overlay-canvas=1`,
      x,
      y,
      width,
      height,
      transparent: true,
      decorations: false,
      alwaysOnTop: true,
      contentProtected: true,
      visibleOnAllWorkspaces: true,
      skipTaskbar: true,
      resizable: false,
      focusable: false,
      shadow: false,
      title: "Cybara Live Canvas",
    });
    canvasWindow.once("tauri://created", () => {
      void canvasWindow.setIgnoreCursorEvents(true).catch(() => undefined);
      void canvasWindow.setContentProtected(true).catch(() => undefined);
      void canvasWindow.setVisibleOnAllWorkspaces(true).catch(() => undefined);
      void canvasWindow.setAlwaysOnTop(true).catch(() => undefined);
    });
    return true;
  } catch {
    return false;
  }
}

export async function closeLiveOverlayCanvasWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const existing = await WebviewWindow.getByLabel(LIVE_OVERLAY_CANVAS_LABEL);
    if (existing) await existing.close();
  } catch {
    return;
  }
}

export async function configureLiveOverlayCanvasWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentWindow();
    await win.setIgnoreCursorEvents(true).catch(() => undefined);
    await win.setContentProtected(true).catch(() => undefined);
    await win.setFocusable(false).catch(() => undefined);
    await win.setAlwaysOnTop(true).catch(() => undefined);
    await win.setVisibleOnAllWorkspaces(true).catch(() => undefined);
  } catch {
    return;
  }
}

export async function ensureLiveOverlayWindow(
  options: LaunchLiveOverlayOptions = {}
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const compact = options.compact ?? true;
  const initialDims = compact ? OVERLAY_SIZES.compact : OVERLAY_SIZES.expanded;
  const existing = await WebviewWindow.getByLabel(LIVE_OVERLAY_WINDOW_LABEL);
  if (existing) {
    await existing.show();
    await existing.unminimize().catch(() => undefined);
    await existing.setFocus();
    try {
      await existing.setVisibleOnAllWorkspaces(true);
      await existing.setAlwaysOnTop(true);
      await existing.setContentProtected(true);
      await existing.setSkipTaskbar(true);
    } catch {
      void 0;
    }
    if (options.withCanvas) {
      await ensureLiveOverlayCanvasWindow();
    } else if (options.withCanvas === false) {
      await closeLiveOverlayCanvasWindow();
    }
    if (options.minimizeMain) {
      await minimizeMainWindow();
    }
    return true;
  }
  const initialPos = await resolveInitialOverlayPosition(initialDims.width, initialDims.height);
  const gatewayUrl = await invoke<string>("get_gateway_url");
  const overlayWindow = new WebviewWindow(LIVE_OVERLAY_WINDOW_LABEL, {
    url: `${gatewayUrl}/?live-overlay=1`,
    width: initialDims.width,
    height: initialDims.height,
    ...(initialPos ? { x: initialPos.x, y: initialPos.y } : {}),
    transparent: true,
    decorations: false,
    alwaysOnTop: true,
    contentProtected: true,
    visibleOnAllWorkspaces: true,
    skipTaskbar: true,
    resizable: true,
    shadow: false,
    title: "Cybara Live Overlay",
  });
  overlayWindow.once("tauri://created", () => {
    void overlayWindow.setVisibleOnAllWorkspaces(true).catch(() => undefined);
    void overlayWindow.setAlwaysOnTop(true).catch(() => undefined);
    void overlayWindow.setContentProtected(true).catch(() => undefined);
    if (options.withCanvas) {
      void ensureLiveOverlayCanvasWindow();
    } else if (options.withCanvas === false) {
      void closeLiveOverlayCanvasWindow();
    }
    if (options.minimizeMain) {
      void minimizeMainWindow();
    }
  });
  return true;
}

export async function closeLiveOverlayWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await closeLiveOverlayCanvasWindow();
  const existing = await WebviewWindow.getByLabel(LIVE_OVERLAY_WINDOW_LABEL);
  if (existing) {
    await existing.close();
  }
}

export async function startLiveOverlayDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().startDragging();
  } catch {
    return;
  }
}

export async function readDesktopCursorPosition(): Promise<{ x: number; y: number } | null> {
  if (!isTauriRuntime()) return null;
  try {
    const pos = await cursorPosition();
    return { x: Math.round(pos.x), y: Math.round(pos.y) };
  } catch {
    return null;
  }
}

async function persistLiveOverlayPosition(): Promise<void> {
  if (!isTauriRuntime() || typeof window === "undefined") return;
  try {
    const win = getCurrentWindow();
    const [pos, scale] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
    const factor = scale || 1;
    window.localStorage.setItem(
      LIVE_OVERLAY_POSITION_KEY,
      JSON.stringify({ x: Math.round(pos.x / factor), y: Math.round(pos.y / factor) })
    );
  } catch {
    return;
  }
}

export function watchLiveOverlayMove(): () => void {
  if (!isTauriRuntime()) return () => undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unlisten: (() => void) | null = null;
  let disposed = false;
  void getCurrentWindow()
    .onMoved(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void persistLiveOverlayPosition();
      }, 160);
    })
    .then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    })
    .catch(() => undefined);
  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    unlisten?.();
  };
}

export async function snapLiveOverlayToTopCenter(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentWindow();
    const monitor = (await currentMonitor()) ?? (await availableMonitors())[0] ?? null;
    if (!monitor) return;
    const scale = monitor.scaleFactor || 1;
    const left = monitor.position.x / scale;
    const top = monitor.position.y / scale;
    const monitorWidth = monitor.size.width / scale;
    const outer = await win.outerSize();
    const winWidth = outer.width / scale;
    const nextX = Math.round(left + (monitorWidth - winWidth) / 2);
    const nextY = Math.round(top + 14);
    await win.setPosition(new LogicalPosition(nextX, nextY));
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        LIVE_OVERLAY_POSITION_KEY,
        JSON.stringify({ x: nextX, y: nextY })
      );
    }
  } catch {
    return;
  }
}

export async function setLiveOverlaySizeMode(mode: LiveOverlaySizeMode): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const dims = OVERLAY_SIZES[mode];
    await getCurrentWindow().setSize(new LogicalSize(dims.width, dims.height));
  } catch {
    return;
  }
}
