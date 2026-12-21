import { describe, expect, test } from "bun:test";
import {
  decodePcm16Base64,
  encodePcm16Base64,
} from "../../ui/src/pages/live-overlay/realtimeAudioPcm";

describe("realtimeAudioPcm", () => {
  test("round-trips 24kHz PCM16 audio frames accurately and downsamples 48kHz", () => {
    const input24k = new Float32Array([0, 0.5, -0.5, 0.95, -0.95, 0.25]);
    const b64 = encodePcm16Base64(input24k, 24_000);
    const decoded = decodePcm16Base64(b64);
    expect(decoded.length).toBe(input24k.length);
    for (let i = 0; i < input24k.length; i += 1) {
      expect(Math.abs((decoded[i] ?? 0) - (input24k[i] ?? 0))).toBeLessThan(0.001);
    }

    const input48k = new Float32Array(480);
    for (let i = 0; i < input48k.length; i += 1) {
      input48k[i] = Math.sin((2 * Math.PI * i) / 48);
    }
    const downsampled = decodePcm16Base64(encodePcm16Base64(input48k, 48_000));
    expect(downsampled.length).toBe(240);
  });
});
