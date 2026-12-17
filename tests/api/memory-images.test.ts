import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  extractMemoryImages,
  isAllowedMemoryImageUrl,
  readMemoryImage,
  saveMemoryImage,
} from "../../src/api/memory/memory-images";
import { handleMemoryCreate } from "../../src/api/memory/memory-api";

const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "cybara-mem-img-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("memory image storage and validation", () => {
  test("stores valid PNG images safely and reads exact bytes back", () => {
    const dir = createTempDir();
    const asset = saveMemoryImage(
      {
        dataUrl: `data:image/png;base64,${PNG_1X1_BASE64}`,
        alt: "Architecture [diagram]\n(v2)",
      },
      dir
    );

    expect(asset.filename.endsWith(".png")).toBe(true);
    expect(asset.url).toBe(`/api/memory/images/${asset.filename}`);
    expect(asset.mime_type).toBe("image/png");
    expect(asset.alt).toBe("Architecture diagram v2");
    expect(asset.markdown).toBe(`![Architecture diagram v2](${asset.url})`);

    const payload = readMemoryImage(asset.filename, dir);
    expect(payload).not.toBeNull();
    expect(payload?.contentType).toBe("image/png");
    expect(payload?.data.byteLength).toBe(asset.bytes);
  });

  test("rejects spoofed SVG, script payloads, and path traversal attempts fail-closed", () => {
    const dir = createTempDir();
    const svgBase64 = Buffer.from("<svg onload=alert(1)></svg>").toString("base64");

    expect(() =>
      saveMemoryImage({ dataUrl: `data:image/png;base64,${svgBase64}`, alt: "evil" }, dir)
    ).toThrow(/unsupported image format/i);

    expect(() => saveMemoryImage({ dataUrl: "" }, dir)).toThrow(/required/i);
    expect(() => saveMemoryImage({ base64: "not valid base64!!!" }, dir)).toThrow(
      /invalid base64/i
    );

    expect(readMemoryImage("../secret.png", dir)).toBeNull();
    expect(readMemoryImage("..\\secret.png", dir)).toBeNull();
    expect(readMemoryImage("%2e%2e%2fsecret.png", dir)).toBeNull();
    expect(readMemoryImage("nonexistent.png", dir)).toBeNull();
  });

  test("extracts only allowed image URLs from markdown and strips dangerous schemes", () => {
    const content = [
      "Saved architecture snapshot:",
      "![System map](/api/memory/images/img_abc123.png)",
      "![Remote](https://example.com/chart.webp)",
      "![Bad JS](javascript:alert(1))",
      "![Bad HTML](data:text/html;base64,PHNjcmlwdD4=)",
      "![Traversal](/api/memory/images/../passwd)",
    ].join("\n");

    const extracted = extractMemoryImages(content);
    expect(extracted).toEqual([
      { alt: "System map", url: "/api/memory/images/img_abc123.png" },
      { alt: "Remote", url: "https://example.com/chart.webp" },
    ]);

    expect(isAllowedMemoryImageUrl("/api/memory/images/img_valid.jpg")).toBe(true);
    expect(isAllowedMemoryImageUrl("/api/memory/images/../escape.jpg")).toBe(false);
    expect(isAllowedMemoryImageUrl("javascript:alert(1)")).toBe(false);
  });

  test("rejects non-array images payloads and non-string alt fields with validation errors", async () => {
    await expect(
      handleMemoryCreate("notes.md", "hello", "http://example.com/a.png")
    ).rejects.toThrow(/Validation error: images must be an array/i);
    await expect(handleMemoryCreate("notes.md", "hello", { url: "x" })).rejects.toThrow(
      /Validation error: images must be an array/i
    );
    await expect(
      handleMemoryCreate("notes.md", "hello", [{ url: "/api/memory/images/img_x.png", alt: 42 }])
    ).rejects.toThrow(/Validation error: image alt must be a string/i);
  });
});
