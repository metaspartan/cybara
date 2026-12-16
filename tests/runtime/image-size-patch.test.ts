import { describe, expect, test } from "bun:test";

describe("image-size vulnerability elimination", () => {
  test("apps/mobile lockfile no longer resolves the vulnerable image-size package", async () => {
    const lockfile = await Bun.file("apps/mobile/bun.lock").text();
    expect(lockfile).not.toContain('"image-size@');
  });
});
