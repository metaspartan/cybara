import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { screenshotDimensions } from "./computer-use-screenshot";
import { loadSharp } from "./llm/image-compression";

export interface FastLiveFrameCapture {
  base64: string;
  buffer: Buffer;
  mimeType: string;
  screenWidth: number;
  screenHeight: number;
  encodedWidth: number;
  encodedHeight: number;
}

const WIN_FAST_CAPTURE_SCRIPT = [
  "Add-Type -AssemblyName System.Windows.Forms,System.Drawing",
  'Add-Type -TypeDefinition @"',
  "using System;",
  "using System.Drawing;",
  "using System.Drawing.Imaging;",
  "using System.IO;",
  "using System.Runtime.InteropServices;",
  "public class CybaraFastScreenCap {",
  '  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hwnd);',
  '  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);',
  '  [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr hdcDest, int xDest, int yDest, int wDest, int hDest, IntPtr hdcSrc, int xSrc, int ySrc, int wSrc, int hSrc, int rop);',
  '  [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr hdc, int mode);',
  "  private const int SRCCOPY = 0x00CC0020;",
  "  private const int HALFTONE = 4;",
  "  private static Bitmap cachedBmp;",
  "  private static int cachedW = 0, cachedH = 0;",
  "  private static ImageCodecInfo jpegEnc;",
  "  private static EncoderParameters encParams;",
  "  static CybaraFastScreenCap() {",
  "    foreach (var c in ImageCodecInfo.GetImageEncoders()) {",
  '      if (c.MimeType == "image/jpeg") { jpegEnc = c; break; }',
  "    }",
  "    encParams = new EncoderParameters(1);",
  "    encParams.Param[0] = new EncoderParameter(Encoder.Quality, 80L);",
  "  }",
  "  public static string CaptureJpeg(int maxW) {",
  "    var b = System.Windows.Forms.SystemInformation.VirtualScreen;",
  "    int tw = Math.Min(maxW, b.Width);",
  "    int th = Math.Max(1, (int)Math.Round(b.Height * (tw / (double)b.Width)));",
  "    if (cachedBmp == null || cachedW != tw || cachedH != th) {",
  "      if (cachedBmp != null) cachedBmp.Dispose();",
  "      cachedBmp = new Bitmap(tw, th, PixelFormat.Format24bppRgb);",
  "      cachedW = tw; cachedH = th;",
  "    }",
  "    IntPtr srcDc = GetDC(IntPtr.Zero);",
  "    using (Graphics g = Graphics.FromImage(cachedBmp)) {",
  "      IntPtr dstDc = g.GetHdc();",
  "      SetStretchBltMode(dstDc, HALFTONE);",
  "      StretchBlt(dstDc, 0, 0, tw, th, srcDc, b.X, b.Y, b.Width, b.Height, SRCCOPY);",
  "      g.ReleaseHdc(dstDc);",
  "    }",
  "    ReleaseDC(IntPtr.Zero, srcDc);",
  "    using (var ms = new MemoryStream(131072)) {",
  "      cachedBmp.Save(ms, jpegEnc, encParams);",
  '      return b.Width + "x" + b.Height + "|" + tw + "x" + th + "|" + Convert.ToBase64String(ms.GetBuffer(), 0, (int)ms.Length);',
  "    }",
  "  }",
  "}",
  '"@ -ReferencedAssemblies System.Windows.Forms,System.Drawing',
  '[Console]::Out.WriteLine("READY")',
  "[Console]::Out.Flush()",
  "while (($line = [Console]::In.ReadLine()) -ne $null) {",
  '  if ($line -eq "QUIT") { break }',
  "  $w = 1280",
  "  if ([int]::TryParse($line, [ref]$w) -and $w -ge 320 -and $w -le 3840) {}",
  "  else { $w = 1280 }",
  "  [Console]::Out.WriteLine([CybaraFastScreenCap]::CaptureJpeg($w))",
  "  [Console]::Out.Flush()",
  "}",
].join("\n");

class WindowsFastCaptureWorker {
  private proc: ReturnType<typeof Bun.spawn> | null = null;
  private reader: {
    read: () => Promise<{ done: boolean; value?: Uint8Array }>;
    cancel: () => Promise<void>;
  } | null = null;
  private buffer = "";
  private readonly decoder = new TextDecoder();
  private readyPromise: Promise<boolean> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<FastLiveFrameCapture | null> | null = null;

  private resolveShell(): string | null {
    for (const exe of ["powershell.exe", "pwsh.exe", "powershell", "pwsh"]) {
      if (Bun.which(exe)) return exe;
    }
    return null;
  }

  private async readLine(timeoutMs: number): Promise<string | null> {
    if (!this.reader) return null;
    const deadline = Date.now() + timeoutMs;
    while (!this.buffer.includes("\n")) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      const chunk = await Promise.race([
        this.reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined }), remaining)
        ),
      ]);
      if (chunk.done || !chunk.value) return null;
      this.buffer += this.decoder.decode(chunk.value, { stream: true });
    }
    const idx = this.buffer.indexOf("\n");
    const line = this.buffer.slice(0, idx).trim();
    this.buffer = this.buffer.slice(idx + 1);
    return line;
  }

  private async ensureStarted(): Promise<boolean> {
    if (this.proc && this.reader) return true;
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = (async () => {
      const ps = this.resolveShell();
      if (!ps) return false;
      try {
        const proc = Bun.spawn(
          [ps, "-NoProfile", "-NonInteractive", "-Command", WIN_FAST_CAPTURE_SCRIPT],
          {
            stdin: "pipe",
            stdout: "pipe",
            stderr: "ignore",
          }
        );
        this.proc = proc;
        this.buffer = "";
        this.reader =
          proc.stdout && typeof proc.stdout !== "number" ? proc.stdout.getReader() : null;
        const ready = await this.readLine(10_000);
        if (ready !== "READY") {
          this.stop();
          return false;
        }
        return true;
      } catch {
        this.stop();
        return false;
      } finally {
        this.readyPromise = null;
      }
    })();
    return this.readyPromise;
  }

  private bumpIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.stop();
    }, 60_000);
  }

  async capture(maxWidth = 1280): Promise<FastLiveFrameCapture | null> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = (async () => {
      try {
        const started = await this.ensureStarted();
        if (!started || !this.proc?.stdin || typeof this.proc.stdin === "number") return null;
        this.bumpIdleTimer();
        const clamped = Math.max(320, Math.min(3840, Math.round(maxWidth)));
        this.proc.stdin.write(`${clamped}\n`);
        const line = await this.readLine(4_000);
        if (!line) {
          this.stop();
          return null;
        }
        const parts = line.split("|");
        if (parts.length !== 3) return null;
        const [origDims, encDims, base64] = parts;
        if (!origDims || !encDims || !base64 || base64.length < 64) return null;
        const [sw, sh] = origDims.split("x").map(Number);
        const [ew, eh] = encDims.split("x").map(Number);
        if (!sw || !sh || !ew || !eh) return null;
        const buffer = Buffer.from(base64, "base64");
        if (buffer.length === 0) return null;
        return {
          base64,
          buffer,
          mimeType: "image/jpeg",
          screenWidth: sw,
          screenHeight: sh,
          encodedWidth: ew,
          encodedHeight: eh,
        };
      } catch {
        this.stop();
        return null;
      } finally {
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }

  stop(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    try {
      if (this.proc?.stdin && typeof this.proc.stdin !== "number") {
        this.proc.stdin.write("QUIT\n");
      }
    } catch {
      void 0;
    }
    try {
      void this.reader?.cancel();
    } catch {
      void 0;
    }
    try {
      this.proc?.kill();
    } catch {
      void 0;
    }
    this.reader = null;
    this.proc = null;
    this.buffer = "";
  }
}

const windowsWorker = new WindowsFastCaptureWorker();

export async function normalizeFastJpegCapture(
  buffer: Buffer,
  maxWidth = 1280
): Promise<FastLiveFrameCapture | null> {
  if (buffer.length === 0) return null;
  const clampedMaxWidth = Math.max(320, Math.min(3840, Math.round(maxWidth)));
  const rawBase64 = buffer.toString("base64");
  const dims = screenshotDimensions(rawBase64, "image/jpeg");
  if (!dims) return null;

  if (dims.width > clampedMaxWidth) {
    const sharpFactory = await loadSharp();
    if (sharpFactory) {
      try {
        const resizedBuffer = await sharpFactory(buffer)
          .resize({ width: clampedMaxWidth, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 80, mozjpeg: false })
          .toBuffer();
        if (resizedBuffer.length > 0) {
          const resizedBase64 = resizedBuffer.toString("base64");
          const resizedDims = screenshotDimensions(resizedBase64, "image/jpeg");
          const fallbackHeight = Math.max(
            1,
            Math.round(dims.height * (clampedMaxWidth / dims.width))
          );
          return {
            base64: resizedBase64,
            buffer: resizedBuffer,
            mimeType: "image/jpeg",
            screenWidth: dims.width,
            screenHeight: dims.height,
            encodedWidth: resizedDims?.width ?? clampedMaxWidth,
            encodedHeight: resizedDims?.height ?? fallbackHeight,
          };
        }
      } catch {
        void 0;
      }
    }
  }

  return {
    base64: rawBase64,
    buffer,
    mimeType: "image/jpeg",
    screenWidth: dims.width,
    screenHeight: dims.height,
    encodedWidth: dims.width,
    encodedHeight: dims.height,
  };
}

async function captureDarwinFastJpeg(maxWidth: number): Promise<FastLiveFrameCapture | null> {
  const dir = join(tmpdir(), "cybara-live-stream");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const filePath = join(dir, "latest.jpg");
  const proc = Bun.spawn(["screencapture", "-x", "-t", "jpg", filePath], {
    stdout: "ignore",
    stderr: "ignore",
  });
  const code = await proc.exited;
  if (code !== 0 || !existsSync(filePath)) return null;
  const buffer = readFileSync(filePath);
  return normalizeFastJpegCapture(buffer, maxWidth);
}

async function captureLinuxFastJpeg(maxWidth: number): Promise<FastLiveFrameCapture | null> {
  if (!Bun.which("grim")) return null;
  const proc = Bun.spawn(["grim", "-t", "jpeg", "-q", "80", "-"], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const arrayBuf = await new Response(proc.stdout).arrayBuffer();
  const code = await proc.exited;
  if (code !== 0 || arrayBuf.byteLength === 0) return null;
  return normalizeFastJpegCapture(Buffer.from(arrayBuf), maxWidth);
}

export async function captureFastLiveFrame(maxWidth = 1280): Promise<FastLiveFrameCapture | null> {
  if (process.platform === "win32") {
    return windowsWorker.capture(maxWidth);
  }
  if (process.platform === "darwin") {
    return captureDarwinFastJpeg(maxWidth);
  }
  if (process.platform === "linux") {
    return captureLinuxFastJpeg(maxWidth);
  }
  return null;
}

export function stopFastLiveCaptureWorker(): void {
  windowsWorker.stop();
}
