import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { PNG } from "pngjs";
import type { ComputerUseArgs } from "./computer-use-actions";
import { screenshotsDir } from "./paths";

export interface ComputerUseNativeCaptureResult {
  action: "capture";
  ok: true;
  text: string;
  screenshot: string;
  screenshotMime: string;
  filePath?: string;
  viewport?: { width: number; height: number };
}

function pngDimensions(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.length < 24 || bytes.toString("ascii", 1, 4) !== "PNG") return undefined;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function pointInsidePolygon(x: number, y: number, points: readonly [number, number][]): boolean {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
    const currentPoint = points[index];
    const previousPoint = points[previous];
    if (!currentPoint || !previousPoint) continue;
    const [currentX, currentY] = currentPoint;
    const [previousX, previousY] = previousPoint;
    const intersects =
      currentY > y !== previousY > y &&
      x < ((previousX - currentX) * (y - currentY)) / (previousY - currentY) + currentX;
    if (intersects) inside = !inside;
  }
  return inside;
}

function writePixel(
  png: PNG,
  x: number,
  y: number,
  red: number,
  green: number,
  blue: number,
  alpha: number
): void {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
  const offset = (png.width * y + x) * 4;
  png.data[offset] = red;
  png.data[offset + 1] = green;
  png.data[offset + 2] = blue;
  png.data[offset + 3] = alpha;
}

function paintCursorPolygon(
  png: PNG,
  originX: number,
  originY: number,
  scale: number,
  points: readonly [number, number][],
  color: readonly [number, number, number, number]
): void {
  const width = Math.ceil(22 * scale);
  const height = Math.ceil(28 * scale);
  for (let y = 0; y <= height; y += 1) {
    for (let x = 0; x <= width; x += 1) {
      if (!pointInsidePolygon(x / scale, y / scale, points)) continue;
      writePixel(png, originX + x, originY + y, color[0], color[1], color[2], color[3]);
    }
  }
}

export function renderAgentCursorOnPng(screenshot: string, x: number, y: number): string {
  const png = PNG.sync.read(Buffer.from(screenshot, "base64"));
  const scale = Math.max(0.8, Math.min(2.2, Math.min(png.width, png.height) / 720));
  const originX = Math.round(x);
  const originY = Math.round(y);
  const outline: readonly [number, number][] = [
    [0, 0],
    [0, 22],
    [6, 17],
    [11, 27],
    [16, 24],
    [11, 16],
    [21, 16],
  ];
  const fill: readonly [number, number][] = [
    [2, 3],
    [2, 18],
    [7, 14],
    [12, 23],
    [13, 22],
    [8, 13],
    [17, 13],
  ];
  paintCursorPolygon(png, originX, originY, scale, outline, [15, 17, 21, 255]);
  paintCursorPolygon(png, originX, originY, scale, fill, [255, 255, 255, 255]);
  return PNG.sync.write(png).toString("base64");
}

function jpegDimensions(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  while (offset + 8 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2;
      continue;
    }
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2 || offset + length + 2 > bytes.length) return undefined;
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
      return {
        width: bytes.readUInt16BE(offset + 7),
        height: bytes.readUInt16BE(offset + 5),
      };
    }
    offset += length + 2;
  }
  return undefined;
}

export function screenshotDimensions(
  screenshot: string | undefined,
  contentType: string | undefined
): { width: number; height: number } | undefined {
  if (!screenshot) return undefined;
  const bytes = Buffer.from(screenshot, "base64");
  return contentType?.includes("jpeg") || contentType?.includes("jpg")
    ? jpegDimensions(bytes)
    : (pngDimensions(bytes) ?? jpegDimensions(bytes));
}

function captureResult(
  text: string,
  screenshot: string,
  screenshotMime: string,
  filePath?: string
): ComputerUseNativeCaptureResult {
  const viewport = screenshotDimensions(screenshot, screenshotMime);
  return {
    action: "capture",
    ok: true,
    text: viewport ? `${text} Image size: ${viewport.width}x${viewport.height}.` : text,
    screenshot,
    screenshotMime,
    filePath,
    viewport,
  };
}

export function persistDriverScreenshot(screenshot: string, mime: string): string | undefined {
  try {
    mkdirSync(screenshotsDir, { recursive: true });
    const extension = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filePath = join(screenshotsDir, `computer_${stamp}.${extension}`);
    writeFileSync(filePath, Buffer.from(screenshot, "base64"));
    return filePath;
  } catch {
    return undefined;
  }
}

function isWsl(): boolean {
  if (process.platform !== "linux") return false;
  if (process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) return true;
  try {
    return /microsoft|wsl/i.test(readFileSync("/proc/version", "utf8"));
  } catch {
    return false;
  }
}

function resolvePowerShell(): string | null {
  for (const exe of ["powershell.exe", "pwsh.exe", "powershell", "pwsh"]) {
    if (Bun.which(exe)) return exe;
  }
  return null;
}

const WINDOWS_CAPTURE_PS = [
  "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;",
  "$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;",
  "$bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height);",
  "$g=[System.Drawing.Graphics]::FromImage($bmp);",
  "$g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size);",
  "$ms=New-Object System.IO.MemoryStream;",
  "$bmp.Save($ms,[System.Drawing.Imaging.ImageFormat]::Png);",
  "[Convert]::ToBase64String($ms.ToArray())",
].join(" ");

export function isFullDesktopCaptureRequest(
  args: Pick<ComputerUseArgs, "action" | "app">
): boolean {
  if (args.action !== "capture") return false;
  const app = typeof args.app === "string" ? args.app.trim().toLowerCase() : "";
  return (
    !!app &&
    [
      "screen",
      "desktop",
      "display",
      "monitor",
      "full_screen",
      "full-screen",
      "entire_screen",
    ].includes(app)
  );
}

export async function nativeScreenCapture(): Promise<ComputerUseNativeCaptureResult | null> {
  try {
    if (!existsSync(screenshotsDir)) {
      mkdirSync(screenshotsDir, { recursive: true });
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filePath = join(screenshotsDir, `screen_${stamp}.png`);

    const wantsWindowsCapture = process.platform === "win32" || isWsl();
    if (wantsWindowsCapture) {
      const ps = resolvePowerShell();
      if (ps) {
        const proc = Bun.spawnSync(
          [ps, "-NoProfile", "-NonInteractive", "-Command", WINDOWS_CAPTURE_PS],
          {
            stdout: "pipe",
            stderr: "pipe",
          }
        );
        const base64 = proc.stdout?.toString().trim().replace(/\s+/g, "");
        if (proc.success && base64 && base64.length > 32) {
          writeFileSync(filePath, Buffer.from(base64, "base64"));
          return captureResult(
            "Captured the full desktop using PowerShell.",
            base64,
            "image/png",
            filePath
          );
        }
        if (process.platform === "win32") {
          console.warn(
            `[computer_use] windows screenshot failed: ${proc.stderr?.toString().trim() || "no output"}`
          );
          return null;
        }
      } else if (process.platform === "win32") {
        console.warn("[computer_use] no PowerShell executable found (powershell.exe / pwsh)");
        return null;
      }
    }

    let cmd: string[] | null = null;
    if (process.platform === "darwin") {
      cmd = ["screencapture", "-x", "-t", "png", filePath];
    } else if (process.platform === "linux") {
      if (Bun.which("grim")) cmd = ["grim", filePath];
      else if (Bun.which("scrot")) cmd = ["scrot", "-o", filePath];
      else if (Bun.which("import")) cmd = ["import", "-window", "root", filePath];
      else if (Bun.which("spectacle")) cmd = ["spectacle", "-b", "-n", "-o", filePath];
    }

    if (!cmd) {
      if (process.platform === "linux") {
        console.warn(
          "[computer_use] no screenshot tool found — install grim, scrot, or imagemagick (or run in WSL with PowerShell available)"
        );
      }
      return null;
    }

    const proc = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
    if (!proc.success || !existsSync(filePath) || statSync(filePath).size === 0) {
      console.warn(
        `[computer_use] native screenshot failed: ${proc.stderr?.toString().trim() || "no output"}`
      );
      return null;
    }

    const screenshot = readFileSync(filePath).toString("base64");
    return captureResult(
      "Captured the full desktop using the native OS screenshot tool.",
      screenshot,
      "image/png",
      filePath
    );
  } catch (error) {
    console.warn(
      `[computer_use] native screenshot error: ${error instanceof Error ? error.message : error}`
    );
    return null;
  }
}
