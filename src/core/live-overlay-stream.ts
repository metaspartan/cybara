import { createHash } from "crypto";
import { readFileSync } from "fs";
import { handleComputerUse } from "./computer-use";
import { screenshotDimensions } from "./computer-use-screenshot";
import { captureFastLiveFrame, stopFastLiveCaptureWorker } from "./live-overlay-capture";
import { loadSharp } from "./llm/image-compression";

export interface FrameChangedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameGateResult {
  changed: boolean;
  changeRatio: number;
  changedRect: FrameChangedRect | null;
}

export interface LiveStreamFrame {
  seq: number;
  capturedAt: number;
  captureElapsedMs: number;
  width: number;
  height: number;
  base64: string;
  mimeType: string;
  vlmBase64?: string;
  vlmMimeType?: string;
  vlmWidth?: number;
  vlmHeight?: number;
  filePath?: string;
  elementsSummary?: string;
  changed: boolean;
  changeRatio: number;
  changedRect: FrameChangedRect | null;
  previewJpeg?: Buffer;
}

export interface VlmEncodedFrame {
  base64: string;
  mimeType: string;
  width: number;
  height: number;
}

export interface VlmRoiEncodedFrame extends VlmEncodedFrame {
  roiOffsetX: number;
  roiOffsetY: number;
  roiScreenWidth: number;
  roiScreenHeight: number;
}

export interface LiveStreamStatusSnapshot {
  running: boolean;
  targetFps: number;
  effectiveFps: number;
  frameSeq: number;
  changedFrames: number;
  skippedFrames: number;
  lastCaptureMs: number;
  lastFrameAgeMs: number | null;
  lastChangeRatio: number;
  lastChangedRect: FrameChangedRect | null;
  width: number;
  height: number;
  burstActive: boolean;
}

export interface CursorPoint {
  x: number;
  y: number;
  at: number;
}

const FRAME_GATE_COLS = 64;
const FRAME_GATE_ROWS = 36;
const DEFAULT_LUMA_THRESHOLD = 8;
const STREAM_IDLE_TIMEOUT_MS = 90_000;
const IDLE_BACKOFF_STREAK = 5;
const VLM_MAX_WIDTH = 1280;

export function computeScaledDimensions(
  width: number,
  height: number,
  maxWidth = VLM_MAX_WIDTH
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  if (width <= maxWidth) return { width: Math.round(width), height: Math.round(height) };
  const ratio = maxWidth / width;
  return {
    width: Math.round(maxWidth),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

export function rescaleOverlayPoint(
  x: number,
  y: number,
  vlmWidth: number,
  vlmHeight: number,
  screenWidth: number,
  screenHeight: number
): { x: number; y: number } {
  if (
    vlmWidth <= 0 ||
    vlmHeight <= 0 ||
    screenWidth <= 0 ||
    screenHeight <= 0 ||
    (vlmWidth === screenWidth && vlmHeight === screenHeight)
  ) {
    return { x: Math.round(x), y: Math.round(y) };
  }
  const scaledX = Math.round((x / vlmWidth) * screenWidth);
  const scaledY = Math.round((y / vlmHeight) * screenHeight);
  return {
    x: Math.max(0, Math.min(screenWidth, scaledX)),
    y: Math.max(0, Math.min(screenHeight, scaledY)),
  };
}

export async function encodeVlmScreenshot(
  rawBuf: Buffer,
  origWidth: number,
  origHeight: number,
  fallbackMime = "image/png",
  maxWidth = VLM_MAX_WIDTH,
  jpegQuality = 78
): Promise<VlmEncodedFrame> {
  const scaled = computeScaledDimensions(origWidth, origHeight, maxWidth);
  const sharpFactory = await loadSharp();
  if (sharpFactory && rawBuf.length > 0) {
    try {
      const jpegBuf = await sharpFactory(rawBuf)
        .resize({ width: maxWidth, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: jpegQuality, mozjpeg: false })
        .toBuffer();
      if (jpegBuf.length > 0) {
        return {
          base64: jpegBuf.toString("base64"),
          mimeType: "image/jpeg",
          width: scaled.width || origWidth,
          height: scaled.height || origHeight,
        };
      }
    } catch {
      void 0;
    }
  }
  return {
    base64: rawBuf.toString("base64"),
    mimeType: fallbackMime,
    width: origWidth,
    height: origHeight,
  };
}

export async function encodeVlmRoiCrop(
  rawBuf: Buffer,
  origWidth: number,
  origHeight: number,
  changedRect: FrameChangedRect,
  maxWidth = 384,
  jpegQuality = 65,
  paddingPx = 96
): Promise<VlmRoiEncodedFrame | null> {
  if (origWidth <= 0 || origHeight <= 0 || rawBuf.length === 0) return null;
  if (changedRect.width < 24 || changedRect.height < 24) return null;
  const sharpFactory = await loadSharp();
  if (!sharpFactory) return null;
  try {
    const meta = await sharpFactory(rawBuf).metadata();
    const imgW = meta.width ?? origWidth;
    const imgH = meta.height ?? origHeight;
    if (imgW <= 0 || imgH <= 0) return null;

    const roiLeft = Math.max(0, Math.floor(changedRect.x - paddingPx));
    const roiTop = Math.max(0, Math.floor(changedRect.y - paddingPx));
    const roiRight = Math.min(origWidth, Math.ceil(changedRect.x + changedRect.width + paddingPx));
    const roiBottom = Math.min(
      origHeight,
      Math.ceil(changedRect.y + changedRect.height + paddingPx)
    );
    const roiScreenWidth = roiRight - roiLeft;
    const roiScreenHeight = roiBottom - roiTop;
    if (roiScreenWidth <= 0 || roiScreenHeight <= 0) return null;
    if (roiScreenWidth * roiScreenHeight > origWidth * origHeight * 0.45) return null;

    const scaleX = imgW / origWidth;
    const scaleY = imgH / origHeight;
    const extractLeft = Math.max(0, Math.min(imgW - 1, Math.floor(roiLeft * scaleX)));
    const extractTop = Math.max(0, Math.min(imgH - 1, Math.floor(roiTop * scaleY)));
    const extractWidth = Math.max(
      1,
      Math.min(imgW - extractLeft, Math.ceil(roiScreenWidth * scaleX))
    );
    const extractHeight = Math.max(
      1,
      Math.min(imgH - extractTop, Math.ceil(roiScreenHeight * scaleY))
    );
    const scaled = computeScaledDimensions(extractWidth, extractHeight, maxWidth);
    const jpegBuf = await sharpFactory(rawBuf)
      .extract({
        left: extractLeft,
        top: extractTop,
        width: extractWidth,
        height: extractHeight,
      })
      .resize({ width: maxWidth, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: jpegQuality, mozjpeg: false })
      .toBuffer();
    if (jpegBuf.length === 0) return null;
    return {
      base64: jpegBuf.toString("base64"),
      mimeType: "image/jpeg",
      width: scaled.width || extractWidth,
      height: scaled.height || extractHeight,
      roiOffsetX: roiLeft,
      roiOffsetY: roiTop,
      roiScreenWidth,
      roiScreenHeight,
    };
  } catch {
    return null;
  }
}

export class FrameGate {
  private readonly threshold: number;
  private lastGrid: Uint8Array | null = null;
  private lastHash = "";

  constructor(threshold = DEFAULT_LUMA_THRESHOLD) {
    this.threshold = Math.max(1, Math.min(64, Math.round(threshold)));
  }

  feedGrid(grid: Uint8Array, width: number, height: number): FrameGateResult {
    const expected = FRAME_GATE_COLS * FRAME_GATE_ROWS;
    if (grid.length !== expected) {
      this.lastGrid = new Uint8Array(grid);
      return {
        changed: true,
        changeRatio: 1,
        changedRect: width > 0 && height > 0 ? { x: 0, y: 0, width, height } : null,
      };
    }

    if (!this.lastGrid) {
      this.lastGrid = new Uint8Array(grid);
      return {
        changed: true,
        changeRatio: 1,
        changedRect: width > 0 && height > 0 ? { x: 0, y: 0, width, height } : null,
      };
    }

    let minCol = FRAME_GATE_COLS;
    let maxCol = -1;
    let minRow = FRAME_GATE_ROWS;
    let maxRow = -1;
    let changedCells = 0;

    for (let i = 0; i < expected; i += 1) {
      const curr = grid[i] ?? 0;
      const prev = this.lastGrid[i] ?? 0;
      if (Math.abs(curr - prev) > this.threshold) {
        changedCells += 1;
        const row = Math.floor(i / FRAME_GATE_COLS);
        const col = i % FRAME_GATE_COLS;
        if (col < minCol) minCol = col;
        if (col > maxCol) maxCol = col;
        if (row < minRow) minRow = row;
        if (row > maxRow) maxRow = row;
      }
    }

    if (changedCells === 0 || maxCol < 0) {
      return { changed: false, changeRatio: 0, changedRect: null };
    }

    this.lastGrid = new Uint8Array(grid);
    const cellW = width / FRAME_GATE_COLS;
    const cellH = height / FRAME_GATE_ROWS;
    const rectX = Math.max(0, Math.floor(minCol * cellW));
    const rectY = Math.max(0, Math.floor(minRow * cellH));
    const rectRight = Math.min(width, Math.ceil((maxCol + 1) * cellW));
    const rectBottom = Math.min(height, Math.ceil((maxRow + 1) * cellH));

    return {
      changed: true,
      changeRatio: Number((changedCells / expected).toFixed(4)),
      changedRect:
        width > 0 && height > 0
          ? {
              x: rectX,
              y: rectY,
              width: Math.max(1, rectRight - rectX),
              height: Math.max(1, rectBottom - rectY),
            }
          : null,
    };
  }

  async feedImageBuffer(buffer: Buffer, width: number, height: number): Promise<FrameGateResult> {
    const hash = createHash("sha256").update(buffer).digest("hex");
    if (hash === this.lastHash && this.lastHash.length > 0) {
      return { changed: false, changeRatio: 0, changedRect: null };
    }
    this.lastHash = hash;
    const sharpFactory = await loadSharp();
    if (!sharpFactory) {
      return {
        changed: true,
        changeRatio: 1,
        changedRect: width > 0 && height > 0 ? { x: 0, y: 0, width, height } : null,
      };
    }
    try {
      const raw = await sharpFactory(buffer)
        .resize(FRAME_GATE_COLS, FRAME_GATE_ROWS, { fit: "fill" })
        .greyscale()
        .raw()
        .toBuffer();
      return this.feedGrid(
        new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
        width,
        height
      );
    } catch {
      return {
        changed: true,
        changeRatio: 1,
        changedRect: width > 0 && height > 0 ? { x: 0, y: 0, width, height } : null,
      };
    }
  }

  reset(): void {
    this.lastGrid = null;
    this.lastHash = "";
  }
}

export function detectPhysicalMouseOverride(input: {
  current: CursorPoint;
  previous: CursorPoint | null;
  lastSynthetic: CursorPoint | null;
  tolerancePx?: number;
  syntheticGraceMs?: number;
}): { overridden: boolean; travelPx: number } {
  const tolerance = input.tolerancePx ?? 56;
  const graceMs = input.syntheticGraceMs ?? 450;

  if (input.lastSynthetic && input.current.at - input.lastSynthetic.at <= graceMs) {
    const distFromSynthetic = Math.hypot(
      input.current.x - input.lastSynthetic.x,
      input.current.y - input.lastSynthetic.y
    );
    if (distFromSynthetic <= tolerance) {
      return { overridden: false, travelPx: Math.round(distFromSynthetic) };
    }
  }

  if (!input.previous) {
    return { overridden: false, travelPx: 0 };
  }

  const delta = Math.hypot(input.current.x - input.previous.x, input.current.y - input.previous.y);
  if (delta <= tolerance) {
    return { overridden: false, travelPx: Math.round(delta) };
  }

  if (input.lastSynthetic && input.current.at - input.lastSynthetic.at <= graceMs) {
    const distFromSynthetic = Math.hypot(
      input.current.x - input.lastSynthetic.x,
      input.current.y - input.lastSynthetic.y
    );
    if (distFromSynthetic <= tolerance * 1.4) {
      return { overridden: false, travelPx: Math.round(distFromSynthetic) };
    }
  }

  return { overridden: true, travelPx: Math.round(delta) };
}

class LiveOverlayFrameStream {
  private running = false;
  private targetFps = 3;
  private gate = new FrameGate();
  private latestFrame: LiveStreamFrame | null = null;
  private frameSeq = 0;
  private changedFrames = 0;
  private skippedFrames = 0;
  private unchangedStreak = 0;
  private lastTouchedAt = 0;
  private burstUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private recentFrameTimestamps: number[] = [];
  private changeWaiters = new Set<(frame: LiveStreamFrame) => void>();
  private frameListeners = new Set<(frame: LiveStreamFrame) => void>();

  subscribeFrame(listener: (frame: LiveStreamFrame) => void): () => void {
    this.frameListeners.add(listener);
    return () => {
      this.frameListeners.delete(listener);
    };
  }

  start(targetFps = 3): LiveStreamStatusSnapshot {
    this.targetFps = Math.max(1, Math.min(6, Math.round(targetFps)));
    this.lastTouchedAt = Date.now();
    if (!this.running) {
      this.running = true;
      this.unchangedStreak = 0;
      this.scheduleNext(0);
    }
    return this.getStatus();
  }

  stop(): LiveStreamStatusSnapshot {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.changeWaiters.clear();
    stopFastLiveCaptureWorker();
    return this.getStatus();
  }

  touch(burstMs = 0): void {
    const now = Date.now();
    this.lastTouchedAt = now;
    if (burstMs > 0) {
      this.burstUntil = Math.max(this.burstUntil, now + burstMs);
      if (this.running && this.timer && !this.inFlight) {
        clearTimeout(this.timer);
        this.timer = null;
        this.scheduleNext(60);
      }
    }
  }

  getLatestFrame(maxAgeMs?: number): LiveStreamFrame | null {
    this.touch();
    if (!this.latestFrame) return null;
    if (maxAgeMs !== undefined && Date.now() - this.latestFrame.capturedAt > maxAgeMs) {
      return null;
    }
    return this.latestFrame;
  }

  async waitForScreenChange(timeoutMs = 1_500): Promise<LiveStreamFrame | null> {
    if (!this.running) {
      this.start(this.targetFps);
    }
    const baselineSeq = this.frameSeq;
    this.touch(timeoutMs + 800);
    return new Promise<LiveStreamFrame | null>((resolve) => {
      let settled = false;
      const onFrame = (frame: LiveStreamFrame) => {
        if (settled || frame.seq <= baselineSeq || !frame.changed) return;
        settled = true;
        clearTimeout(timeoutHandle);
        this.changeWaiters.delete(onFrame);
        resolve(frame);
      };
      const timeoutHandle = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.changeWaiters.delete(onFrame);
        resolve(this.latestFrame);
      }, timeoutMs);
      this.changeWaiters.add(onFrame);
    });
  }

  getStatus(): LiveStreamStatusSnapshot {
    const now = Date.now();
    const cutoff = now - 5_000;
    this.recentFrameTimestamps = this.recentFrameTimestamps.filter((ts) => ts >= cutoff);
    const effectiveFps =
      this.recentFrameTimestamps.length >= 2
        ? Number((this.recentFrameTimestamps.length / 5).toFixed(1))
        : this.running && this.latestFrame
          ? Number((1000 / Math.max(200, this.computeIntervalMs())).toFixed(1))
          : 0;
    return {
      running: this.running,
      targetFps: this.targetFps,
      effectiveFps,
      frameSeq: this.frameSeq,
      changedFrames: this.changedFrames,
      skippedFrames: this.skippedFrames,
      lastCaptureMs: this.latestFrame?.captureElapsedMs ?? 0,
      lastFrameAgeMs: this.latestFrame ? Math.max(0, now - this.latestFrame.capturedAt) : null,
      lastChangeRatio: this.latestFrame?.changeRatio ?? 0,
      lastChangedRect: this.latestFrame?.changedRect ?? null,
      width: this.latestFrame?.width ?? 0,
      height: this.latestFrame?.height ?? 0,
      burstActive: now < this.burstUntil,
    };
  }

  private computeIntervalMs(): number {
    const now = Date.now();
    if (now < this.burstUntil) {
      return Math.max(150, Math.round(1000 / Math.min(6, this.targetFps + 2)));
    }
    if (this.unchangedStreak >= IDLE_BACKOFF_STREAK) {
      return 1_250;
    }
    return Math.max(180, Math.round(1000 / this.targetFps));
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, delayMs);
  }

  private async tick(): Promise<void> {
    if (!this.running || this.inFlight) return;
    if (Date.now() - this.lastTouchedAt > STREAM_IDLE_TIMEOUT_MS) {
      this.stop();
      return;
    }
    this.inFlight = true;
    const started = performance.now();
    try {
      const fast = await captureFastLiveFrame(VLM_MAX_WIDTH);
      if (fast) {
        const elapsedMs = Math.round(performance.now() - started);
        const gateResult = await this.gate.feedImageBuffer(
          fast.buffer,
          fast.screenWidth,
          fast.screenHeight
        );
        const now = Date.now();
        this.frameSeq += 1;
        this.recentFrameTimestamps.push(now);

        if (gateResult.changed || !this.latestFrame) {
          this.changedFrames += 1;
          this.unchangedStreak = 0;
          const needsDownscale = fast.encodedWidth > VLM_MAX_WIDTH;
          const vlmEncoded = needsDownscale
            ? await encodeVlmScreenshot(
                fast.buffer,
                fast.screenWidth,
                fast.screenHeight,
                fast.mimeType
              )
            : {
                base64: fast.base64,
                mimeType: fast.mimeType,
                width: fast.encodedWidth,
                height: fast.encodedHeight,
              };
          const previewJpeg = needsDownscale
            ? Buffer.from(vlmEncoded.base64, "base64")
            : fast.buffer;
          const frame: LiveStreamFrame = {
            seq: this.frameSeq,
            capturedAt: now,
            captureElapsedMs: elapsedMs,
            width: fast.screenWidth,
            height: fast.screenHeight,
            base64: vlmEncoded.base64,
            mimeType: vlmEncoded.mimeType,
            vlmBase64: vlmEncoded.base64,
            vlmMimeType: vlmEncoded.mimeType,
            vlmWidth: vlmEncoded.width,
            vlmHeight: vlmEncoded.height,
            changed: true,
            changeRatio: gateResult.changeRatio,
            changedRect: gateResult.changedRect,
            previewJpeg,
          };
          this.latestFrame = frame;
          for (const waiter of this.changeWaiters) {
            waiter(frame);
          }
          for (const listener of this.frameListeners) {
            listener(frame);
          }
        } else {
          this.skippedFrames += 1;
          this.unchangedStreak += 1;
          this.latestFrame = {
            ...this.latestFrame,
            seq: this.frameSeq,
            capturedAt: now,
            captureElapsedMs: elapsedMs,
            changed: false,
            changeRatio: 0,
            changedRect: null,
          };
        }
        return;
      }

      const result = await handleComputerUse({ action: "capture", fullScreen: true });
      const elapsedMs = Math.round(performance.now() - started);
      if (result.ok) {
        let base64 = result.screenshot;
        if (!base64 && result.filePath) {
          try {
            base64 = readFileSync(result.filePath).toString("base64");
          } catch {
            void 0;
          }
        }
        if (base64) {
          const mimeType = result.screenshotMime || "image/png";
          const rawBuf = Buffer.from(base64, "base64");
          const dims = result.viewport ?? screenshotDimensions(base64, mimeType);
          const width = dims?.width ?? 0;
          const height = dims?.height ?? 0;
          const gateResult = await this.gate.feedImageBuffer(rawBuf, width, height);
          const now = Date.now();
          this.frameSeq += 1;
          this.recentFrameTimestamps.push(now);

          if (gateResult.changed || !this.latestFrame) {
            this.changedFrames += 1;
            this.unchangedStreak = 0;
            const vlmEncoded = await encodeVlmScreenshot(rawBuf, width, height, mimeType);
            const previewJpeg =
              vlmEncoded.mimeType === "image/jpeg"
                ? Buffer.from(vlmEncoded.base64, "base64")
                : undefined;
            const elementsSummary = result.elements
              ? JSON.stringify(result.elements).slice(0, 3200)
              : undefined;
            const frame: LiveStreamFrame = {
              seq: this.frameSeq,
              capturedAt: now,
              captureElapsedMs: elapsedMs,
              width,
              height,
              base64,
              mimeType,
              vlmBase64: vlmEncoded.base64,
              vlmMimeType: vlmEncoded.mimeType,
              vlmWidth: vlmEncoded.width,
              vlmHeight: vlmEncoded.height,
              filePath: result.filePath,
              elementsSummary,
              changed: true,
              changeRatio: gateResult.changeRatio,
              changedRect: gateResult.changedRect,
              previewJpeg,
            };
            this.latestFrame = frame;
            for (const waiter of this.changeWaiters) {
              waiter(frame);
            }
            for (const listener of this.frameListeners) {
              listener(frame);
            }
          } else {
            this.skippedFrames += 1;
            this.unchangedStreak += 1;
            this.latestFrame = {
              ...this.latestFrame,
              seq: this.frameSeq,
              capturedAt: now,
              captureElapsedMs: elapsedMs,
              changed: false,
              changeRatio: 0,
              changedRect: null,
            };
          }
        }
      }
    } catch {
      this.unchangedStreak += 1;
    } finally {
      this.inFlight = false;
      if (this.running) {
        this.scheduleNext(this.computeIntervalMs());
      }
    }
  }
}

export const liveOverlayFrameStream = new LiveOverlayFrameStream();
