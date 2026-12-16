import { describe, expect, test } from "bun:test";
import { acceptsGzipEncoding, createCompressedApiResponse } from "../../src/api/http-compression";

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
});
