import { invoke } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { isTauriRuntime } from "@/lib/tauriPet";

export const LIVE_OVERLAY_WINDOW_LABEL = "live-overlay";
const LIVE_OVERLAY_POSITION_KEY = "cybara.liveOverlay.position";
const COMPACT_SIZE = { width: 420, height: 88 };
const EXPANDED_SIZE = { width: 440, height: 540 };

interface StoredOverlayPosition {
  x: number;
  y: number;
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

export function isLiveOverlayWindow(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).has("live-overlay");
}

export async function ensureLiveOverlayWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const existing = await WebviewWindow.getByLabel(LIVE_OVERLAY_WINDOW_LABEL);
  if (existing) {
    await existing.show();
    await existing.setFocus();
    try {
      await existing.setVisibleOnAllWorkspaces(true);
      await existing.setAlwaysOnTop(true);
    } catch {
      void 0;
    }
    return true;
  }
  const saved = readStoredPosition();
  const gatewayUrl = await invoke<string>("get_gateway_url");
  const overlayWindow = new WebviewWindow(LIVE_OVERLAY_WINDOW_LABEL, {
    url: `${gatewayUrl}/?live-overlay=1`,
    width: EXPANDED_SIZE.width,
    height: EXPANDED_SIZE.height,
    ...(saved ? { x: saved.x, y: saved.y } : {}),
    transparent: true,
    decorations: false,
    alwaysOnTop: true,
    visibleOnAllWorkspaces: true,
    skipTaskbar: false,
    resizable: true,
    shadow: false,
    title: "Cybara Live Overlay",
  });
  overlayWindow.once("tauri://created", () => {
    void overlayWindow.setVisibleOnAllWorkspaces(true).catch(() => undefined);
  });
  return true;
}

export async function closeLiveOverlayWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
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

export async function persistLiveOverlayPosition(): Promise<void> {
  if (!isTauriRuntime() || typeof window === "undefined") return;
  try {
    const pos = await getCurrentWindow().outerPosition();
    window.localStorage.setItem(LIVE_OVERLAY_POSITION_KEY, JSON.stringify({ x: pos.x, y: pos.y }));
  } catch {
    return;
  }
}

export async function setLiveOverlayExpanded(expanded: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const dims = expanded ? EXPANDED_SIZE : COMPACT_SIZE;
    await getCurrentWindow().setSize(new LogicalSize(dims.width, dims.height));
  } catch {
    return;
  }
}
