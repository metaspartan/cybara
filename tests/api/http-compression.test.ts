import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  acceptsGzipEncoding,
  createCachedStaticAssetResponse,
  createCompressedApiResponse,
} from "../../src/api/http-compression";

describe("gateway HTTP gzip compression", () => {
  test("parses Accept-Encoding gzip preferences including q=0 rejection", () => {
    expect(acceptsGzipEncoding("gzip, deflate, br")).toBe(true);
    expect(acceptsGzipEncoding("br, *;q=0.5")).toBe(true);
    expect(acceptsGzipEncoding("gzip;q=0, br")).toBe(false);
    expect(acceptsGzipEncoding("deflate")).toBe(false);
    expect(acceptsGzipEncoding(undefined)).toBe(false);
  });

  test("compresses large JSON API responses losslessly when client accepts gzip", async () => {
    const payload = JSON.stringify({
      messages: Array.from({ length: 120 }, (_, idx) => ({
        id: idx,
        role: idx % 2 === 0 ? "user" : "assistant",
        content: `Large conversation message #${idx} repeating compressible structure and tool output.`,
      })),
    });

    const response = createCompressedApiResponse(payload, {
      status: 200,
      headers: { "Content-Type": "application/json" },
      acceptEncoding: "gzip, deflate, br",
      method: "GET",
    });

    expect(response.headers.get("Content-Encoding")).toBe("gzip");
    expect(response.headers.get("Vary")).toContain("Accept-Encoding");

    const compressedBytes = new Uint8Array(await response.arrayBuffer());
    expect(compressedBytes.byteLength).toBeLessThan(payload.length / 4);
    const decoded = new TextDecoder().decode(Bun.gunzipSync(compressedBytes));
    expect(decoded).toBe(payload);
  });

  test("skips compression for small payloads, HEAD requests, and clients without gzip", async () => {
    const small = createCompressedApiResponse('{"ok":true}', {
      status: 200,
      headers: { "Content-Type": "application/json" },
      acceptEncoding: "gzip",
      method: "GET",
    });
    expect(small.headers.get("Content-Encoding")).toBeNull();
    expect(await small.text()).toBe('{"ok":true}');

    const big = "x".repeat(4096);
    const headResp = createCompressedApiResponse(big, {
      status: 200,
      headers: { "Content-Type": "application/json" },
      acceptEncoding: "gzip",
      method: "HEAD",
    });
    expect(headResp.headers.get("Content-Encoding")).toBeNull();

    const noGzip = createCompressedApiResponse(big, {
      status: 200,
      headers: { "Content-Type": "application/json" },
      acceptEncoding: "identity",
      method: "GET",
    });
    expect(noGzip.headers.get("Content-Encoding")).toBeNull();
  });

  test("caches and gzips static assets, supports ETag 304 and HEAD, and invalidates on disk changes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cybara-static-cache-"));
    try {
      const jsPath = join(dir, "bundle.js");
      const pngPath = join(dir, "icon.png");
      const initialSource = `export const msg = "${"hello-cybara-fast-bundle-".repeat(120)}";`;
      writeFileSync(jsPath, initialSource, "utf-8");
      writeFileSync(pngPath, Buffer.alloc(4096, 0x89));

      const first = createCachedStaticAssetResponse(jsPath, {
        contentType: "application/javascript",
        headers: { "Cache-Control": "public, max-age=31536000, immutable" },
        acceptEncoding: "gzip, br",
        method: "GET",
      });
      expect(first.status).toBe(200);
      expect(first.headers.get("Content-Encoding")).toBe("gzip");
      expect(first.headers.get("Vary")).toContain("Accept-Encoding");
      const etag = first.headers.get("ETag");
      expect(etag).toBeTruthy();
      const firstBytes = new Uint8Array(await first.arrayBuffer());
      expect(firstBytes.byteLength).toBeLessThan(initialSource.length / 4);
      expect(new TextDecoder().decode(Bun.gunzipSync(firstBytes))).toBe(initialSource);

      const notModified = createCachedStaticAssetResponse(jsPath, {
        contentType: "application/javascript",
        headers: { "Cache-Control": "public, max-age=31536000, immutable" },
        acceptEncoding: "gzip",
        ifNoneMatch: `W/${etag}, "other-tag"`,
        method: "GET",
      });
      expect(notModified.status).toBe(304);
      expect(await notModified.text()).toBe("");

      const headResponse = createCachedStaticAssetResponse(jsPath, {
        contentType: "application/javascript",
        headers: {},
        acceptEncoding: "gzip",
        method: "HEAD",
      });
      expect(headResponse.status).toBe(200);
      expect(headResponse.headers.get("Content-Encoding")).toBe("gzip");
      expect(Number(headResponse.headers.get("Content-Length"))).toBe(firstBytes.byteLength);
      expect((await headResponse.arrayBuffer()).byteLength).toBe(0);

      const binaryResponse = createCachedStaticAssetResponse(pngPath, {
        contentType: "image/png",
        headers: {},
        acceptEncoding: "gzip",
        method: "GET",
      });
      expect(binaryResponse.status).toBe(200);
      expect(binaryResponse.headers.get("Content-Encoding")).toBeNull();
      expect((await binaryResponse.arrayBuffer()).byteLength).toBe(4096);

      const updatedSource = `export const msg = "${"updated-cybara-bundle-v2-".repeat(130)}";`;
      writeFileSync(jsPath, updatedSource, "utf-8");
      const future = new Date(Date.now() + 5000);
      utimesSync(jsPath, future, future);

      const invalidated = createCachedStaticAssetResponse(jsPath, {
        contentType: "application/javascript",
        headers: {},
        acceptEncoding: "gzip",
        ifNoneMatch: etag ?? undefined,
        method: "GET",
      });
      expect(invalidated.status).toBe(200);
      expect(invalidated.headers.get("ETag")).not.toBe(etag);
      const updatedBytes = new Uint8Array(await invalidated.arrayBuffer());
      expect(new TextDecoder().decode(Bun.gunzipSync(updatedBytes))).toBe(updatedSource);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
