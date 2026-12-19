import { describe, expect, test } from "bun:test";
import { verifyBunRuntimeChecksums } from "../../scripts/verify-bun-runtime-release";
import { CYBARA_BUN_RUNTIME_VERSION } from "../../src/core/bun-runtime";

const officialChecksums = [
  "f194c2c97c18cf3b1e55b5be86bcc6f31d8fb614e196da266986df44027e6e67  bun-darwin-aarch64.zip",
  "02fc11bf84ae4fc0ff8b63e744f4e25599a277109e144f65b0e2f491bc9e29d5  bun-darwin-x64.zip",
  "24f0230bcb70747cf48920197a22ba4e057d67636381a3a764b6a77f7062f159  bun-linux-aarch64.zip",
  "a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e  bun-linux-x64.zip",
  "57487677cf4310a3770b6eab8758611cb267a40b50df5f13eefd0bcdff2e42c5  bun-windows-aarch64.zip",
  "a0d14cdac6a3b97cb232fa0786fd371f2634241067e3e6b7f0ed73dcb3054511  bun-windows-x64.zip",
];

const workflows = [".github/workflows/ci.yml", ".github/workflows/release.yml"];

describe("packaged Bun release verification", () => {
  test("matches all six runtime archives to the official Bun 1.5.0 release", () => {
    expect(CYBARA_BUN_RUNTIME_VERSION).toBe("1.5.0");
    expect(verifyBunRuntimeChecksums(officialChecksums.join("\n"))).toEqual(
      officialChecksums.map((line) => line.split("  ")[1])
    );
  });

  test("accepts CRLF, binary checksum markers, and unrelated release assets", () => {
    const checksums = officialChecksums.map((line) => line.replace("  ", " *"));
    checksums.push(`${"1".repeat(64)}  bun-linux-x64-profile.zip`);
    expect(verifyBunRuntimeChecksums(`\r\n${checksums.join("\r\n")}\r\n`)).toHaveLength(6);
  });

  for (const [index, entry] of officialChecksums.entries()) {
    test(`rejects a stale checksum for ${entry.split("  ")[1]}`, () => {
      const checksums = [...officialChecksums];
      checksums[index] = `${"0".repeat(64)}${entry.slice(64)}`;
      expect(() => verifyBunRuntimeChecksums(checksums.join("\n"))).toThrow("checksum mismatch");
    });
  }

  test("fails closed on absent, duplicated, or malformed checksum data", () => {
    expect(() => verifyBunRuntimeChecksums("")).toThrow("Missing Bun release checksum");
    expect(() => verifyBunRuntimeChecksums(officialChecksums.slice(1).join("\n"))).toThrow(
      "Missing Bun release checksum"
    );
    expect(() =>
      verifyBunRuntimeChecksums([...officialChecksums, officialChecksums[0]].join("\n"))
    ).toThrow("Duplicate Bun release checksum");
    expect(() => verifyBunRuntimeChecksums("not a checksum file")).toThrow("Malformed");
  });

  test("verifies official checksums in CI and release gates before packaging", async () => {
    for (const workflow of workflows) {
      const content = await Bun.file(new URL(`../../${workflow}`, import.meta.url)).text();
      const verification = content.indexOf("run: bun run scripts/verify-bun-runtime-release.ts");
      expect(verification).toBeGreaterThan(-1);
      expect(verification).toBeLessThan(content.indexOf("run: bun run check:ci"));
    }
  });
});
