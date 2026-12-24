import { describe, expect, test } from "bun:test";
import sharp from "sharp";
import { screenshotDimensions } from "../../src/core/computer-use-screenshot";
import { normalizeFastJpegCapture } from "../../src/core/live-overlay-capture";

describe("normalizeFastJpegCapture", () => {
  test("downscales high-resolution Retina/4K JPEGs to maxWidth while preserving native screen dimensions", async () => {
    const retinaBuf = await sharp({
      create: {
        width: 2560,
        height: 1440,
        channels: 3,
        background: { r: 24, g: 48, b: 96 },
      },
    })
      .jpeg({ quality: 80 })
      .toBuffer();

    const frame = await normalizeFastJpegCapture(retinaBuf, 1280);
    expect(frame).not.toBeNull();
    expect(frame?.screenWidth).toBe(2560);
    expect(frame?.screenHeight).toBe(1440);
    expect(frame?.encodedWidth).toBe(1280);
    expect(frame?.encodedHeight).toBe(720);
    expect(frame?.mimeType).toBe("image/jpeg");
    const decodedDims = frame ? screenshotDimensions(frame.base64, "image/jpeg") : null;
    expect(decodedDims).toEqual({ width: 1280, height: 720 });
  });

  test("preserves smaller JPEGs without upscaling and rejects empty buffers", async () => {
    const smallBuf = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .jpeg({ quality: 80 })
      .toBuffer();

    const frame = await normalizeFastJpegCapture(smallBuf, 1280);
    expect(frame?.screenWidth).toBe(800);
    expect(frame?.screenHeight).toBe(600);
    expect(frame?.encodedWidth).toBe(800);
    expect(frame?.encodedHeight).toBe(600);

    expect(await normalizeFastJpegCapture(Buffer.alloc(0), 1280)).toBeNull();
  });
});
