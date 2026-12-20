import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { readFileContent } from "../../src/api/ide-api";
import {
  bufferLooksBinary,
  getIdeImageMimeType,
  isIdeBinaryExtension,
  isIdeImageExtension,
  readIdeRawImage,
} from "../../src/api/ide-file-policy";

describe("IDE file policy, large-file preview, and raw image loading", () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(homedir(), ".cybara-ide-media-test-"));
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("classifies SVG as editable text image and binary extensions accurately", () => {
    expect(isIdeBinaryExtension(".svg")).toBe(false);
    expect(isIdeImageExtension(".svg")).toBe(true);
    expect(getIdeImageMimeType(".svg")).toBe("image/svg+xml");

    expect(isIdeBinaryExtension(".png")).toBe(true);
    expect(isIdeImageExtension(".png")).toBe(true);
    expect(getIdeImageMimeType(".png")).toBe("image/png");

    expect(isIdeBinaryExtension(".wasm")).toBe(true);
    expect(isIdeBinaryExtension(".parquet")).toBe(true);
    expect(isIdeImageExtension(".ts")).toBe(false);
  });

  test("sniffs binary buffers accurately", () => {
    expect(bufferLooksBinary(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0a]))).toBe(true);
    expect(bufferLooksBinary(new TextEncoder().encode("export const ok = true;\n"))).toBe(false);
  });

  test("reads SVG as UTF-8 source with image metadata and PNG as binary image", async () => {
    const svgPath = join(tempDir, "icon.svg");
    const svgMarkup = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>';
    writeFileSync(svgPath, svgMarkup, "utf-8");

    const svgResult = await readFileContent(svgPath);
    expect(svgResult.success).toBe(true);
    expect(svgResult.isBinary).toBeUndefined();
    expect(svgResult.isImage).toBe(true);
    expect(svgResult.mimeType).toBe("image/svg+xml");
    expect(svgResult.content).toBe(svgMarkup);

    const pngPath = join(tempDir, "pixel.png");
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    writeFileSync(pngPath, pngBytes);

    const pngResult = await readFileContent(pngPath);
    expect(pngResult.success).toBe(true);
    expect(pngResult.isBinary).toBe(true);
    expect(pngResult.isImage).toBe(true);
    expect(pngResult.mimeType).toBe("image/png");

    const rawImage = await readIdeRawImage(pngPath);
    expect(rawImage.success).toBe(true);
    if (rawImage.success) {
      expect(rawImage.contentType).toBe("image/png");
      expect(rawImage.size).toBe(pngBytes.length);
    }
  });

  test("detects extensionless binary files and returns bounded preview for >10MB text files", async () => {
    const binPath = join(tempDir, "compiled-binary");
    writeFileSync(binPath, new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0x02]));

    const binResult = await readFileContent(binPath);
    expect(binResult.success).toBe(true);
    expect(binResult.isBinary).toBe(true);

    const hugeLogPath = join(tempDir, "huge.log");
    const chunk = "2026-12-17 INFO cybara gateway ok\n".repeat(4000);
    const totalNeeded = Math.ceil((10.5 * 1024 * 1024) / chunk.length);
    writeFileSync(hugeLogPath, chunk.repeat(totalNeeded), "utf-8");

    const hugeResult = await readFileContent(hugeLogPath);
    expect(hugeResult.success).toBe(true);
    expect(hugeResult.truncated).toBe(true);
    expect(hugeResult.previewBytes).toBe(2 * 1024 * 1024);
    expect((hugeResult.size ?? 0) > 10 * 1024 * 1024).toBe(true);
    expect(hugeResult.content?.startsWith("2026-12-17 INFO cybara gateway ok")).toBe(true);
  });

  test("fails closed on non-image files and missing paths in readIdeRawImage", async () => {
    const codePath = join(tempDir, "secret.ts");
    writeFileSync(codePath, "export const secret = 1;", "utf-8");

    const rejectedType = await readIdeRawImage(codePath);
    expect(rejectedType.success).toBe(false);
    if (!rejectedType.success) {
      expect(rejectedType.status).toBe(415);
    }

    const missing = await readIdeRawImage(join(tempDir, "missing.png"));
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.status).toBe(404);
    }
  });
});
