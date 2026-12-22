import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

function runDependencyCheck(directory: string, source: string): void {
  const result = Bun.spawnSync([process.execPath, "-e", source], {
    cwd: fileURLToPath(new URL(directory, import.meta.url)),
    timeout: 5000,
  });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
}

describe("dependency security", () => {
  test("HTML parsers handle consecutive low surrogates without throwing", () => {
    const source = `
      import { strict as assert } from "node:assert";
      import { parseFragment, serialize } from "parse5";
      const html = "<p>\\udc00\\udc00</p>";
      assert.equal(serialize(parseFragment(html)), html);
    `;
    runDependencyCheck("../../", source);
    runDependencyCheck("../../ui/", source);
  });

  test("mobile property lists round trip through the existing consumer", () => {
    runDependencyCheck(
      "../../apps/mobile/",
      `
      import { strict as assert } from "node:assert";
      import simplePlist from "simple-plist";
      const value = { name: "test", values: [1, true, "text"] };
      assert.deepEqual(simplePlist.parse(simplePlist.stringify(value)), value);
      assert.throws(() => simplePlist.parse("invalid"));
    `
    );
  });

  test("binary property lists reject circular references", () => {
    runDependencyCheck(
      "../../apps/mobile/",
      `
      import { strict as assert } from "node:assert";
      import { parseBinary } from "plist";
      const data = Buffer.alloc(43);
      data.write("bplist00");
      data[8] = 0xa1;
      data[10] = 8;
      data[17] = 1;
      data[18] = 1;
      data.writeBigUInt64BE(1n, 19);
      data.writeBigUInt64BE(10n, 35);
      assert.throws(() => parseBinary(data), /circular object reference/);
    `
    );
  });
});
