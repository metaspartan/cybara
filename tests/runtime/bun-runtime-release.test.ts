import { describe, expect, test } from "bun:test";
import { verifyBunRuntimeChecksums } from "../../scripts/verify-bun-runtime-release";
import { CYBARA_BUN_RUNTIME_VERSION } from "../../src/core/bun-runtime";

const officialChecksums = [
  "b5d6bc2e13caf14e57c89661e89efd073ff16165b41bfe43882616410609cd10  bun-darwin-aarch64.zip",
  "a4972e778cce4b6a194d7d289f326aa61576d71d80b7a53e9da2f3739566e5fd  bun-darwin-x64.zip",
  "18656a3bf0ea5641f5796ae4213b75255579a70a0fded2f337933785568cdf84  bun-linux-aarch64.zip",
  "94559b3b528995a49452f9f2404cec74f2efd7d06e0a000a8cd214b02c3666eb  bun-linux-x64.zip",
  "41f57d49c3c6811888d9633c569e40b4eb1f7e92b5e5336e3abd3af03187d77a  bun-windows-aarch64.zip",
  "815ab45ec7f549abf87e6869584b506eab088e24225683957b7e150b47d6de30  bun-windows-x64.zip",
];

const workflows = [".github/workflows/ci.yml", ".github/workflows/release.yml"];

describe("packaged Bun release verification", () => {
  test("matches all six runtime archives to the official Bun 1.4.5 release", () => {
    expect(CYBARA_BUN_RUNTIME_VERSION).toBe("1.4.5");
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
