import { describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildSecurityAgentArgs,
  runSecurityCommand,
  type SecurityCommandRuntime,
} from "../../src/cli/commands/security";
import { signPqReleaseManifest } from "../../src/core/pqc";

const WORKSPACE = resolve("/workspace");

describe("security command", () => {
  test("dispatches scans through the selected Cybara agent", () => {
    expect(
      buildSecurityAgentArgs(
        ["scan", "repo", "--agent", "Mini", "--deep", "--working-tree", "--json"],
        "/workspace"
      )
    ).toEqual([
      `/security ${resolve(WORKSPACE, "repo")}\nUse a deep, exhaustive, multi-pass assessment.\nFocus on staged and unstaged working-tree changes.`,
      "--workspace",
      "/workspace",
      "--agent",
      "Mini",
      "--json",
    ]);
  });

  test("uses the current workspace and configured default agent without arguments", () => {
    expect(buildSecurityAgentArgs([], "/workspace")).toEqual([
      "/security /workspace",
      "--workspace",
      "/workspace",
    ]);
  });

  test("passes the agent request through and reports success", async () => {
    const calls: string[][] = [];
    const runtime: SecurityCommandRuntime = {
      async runAgent(args) {
        calls.push(args);
      },
    };

    expect(await runSecurityCommand(["scan", "."], runtime, "/workspace")).toBe(0);
    expect(calls).toEqual([[`/security ${WORKSPACE}`, "--workspace", "/workspace"]]);
  });

  test("rejects unsupported scanner-specific options", async () => {
    const error = spyOn(console, "error").mockImplementation(() => undefined);
    const runtime: SecurityCommandRuntime = {
      async runAgent() {
        throw new Error("should not run");
      },
    };

    try {
      expect(await runSecurityCommand(["--model", "gpt"], runtime, "/workspace")).toBe(1);
      expect(error).toHaveBeenCalledWith(
        "Unable to run the security assessment: Unsupported security option: --model"
      );
    } finally {
      error.mockRestore();
    }
  });

  test("reports post-quantum cryptography status in text and JSON", async () => {
    const logs: string[] = [];
    const log = spyOn(console, "log").mockImplementation((value?: unknown) => {
      logs.push(String(value ?? ""));
    });
    const runtime: SecurityCommandRuntime = {
      async runAgent() {
        throw new Error("should not run");
      },
    };
    try {
      expect(await runSecurityCommand(["pqc"], runtime, "/workspace")).toBe(0);
      expect(logs[0]).toContain("Post-Quantum Cryptography: ACTIVE");
      expect(logs[0]).toContain("CNSA 2.0");
      expect(logs[0]).toContain("ML-KEM-1024");
      expect(logs[0]).toContain("ML-DSA-87");

      logs.length = 0;
      expect(await runSecurityCommand(["pqc", "--json"], runtime, "/workspace")).toBe(0);
      const parsed = JSON.parse(logs[0] ?? "{}") as {
        enabled?: boolean;
        suite?: string;
        compliance?: string;
        kem?: { algorithm?: string };
        signature?: { algorithm?: string };
        releaseSigning?: { algorithm?: string };
      };
      expect(parsed.enabled).toBe(true);
      expect(parsed.compliance).toContain("CNSA 2.0");
      expect(parsed.kem?.algorithm).toBe("ML-KEM-1024");
      expect(parsed.signature?.algorithm).toBe("ML-DSA-87");
      expect(parsed.releaseSigning?.algorithm).toBe("ML-DSA-87");
    } finally {
      log.mockRestore();
    }
  });

  test("generates ML-DSA-87 release keys and verifies signed release artifacts fail-closed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cybara-sec-pq-"));
    const logs: string[] = [];
    const errors: string[] = [];
    const log = spyOn(console, "log").mockImplementation((value?: unknown) => {
      logs.push(String(value ?? ""));
    });
    const err = spyOn(console, "error").mockImplementation((value?: unknown) => {
      errors.push(String(value ?? ""));
    });
    const runtime: SecurityCommandRuntime = {
      async runAgent() {
        throw new Error("should not run");
      },
    };
    try {
      const keyDir = join(dir, "keys");
      expect(await runSecurityCommand(["keygen-pq", "--out", keyDir, "--json"], runtime, dir)).toBe(
        0
      );
      const keygenOut = JSON.parse(logs[0] ?? "{}") as {
        algorithm?: string;
        publicKeyFile?: string;
        privateKeyFile?: string;
        privateKey?: string;
      };
      expect(keygenOut.algorithm).toBe("ML-DSA-87");
      expect(keygenOut.privateKey).toBeUndefined();
      expect(existsSync(join(keyDir, "cybara-release-mldsa87.pub"))).toBe(true);
      expect(existsSync(join(keyDir, "cybara-release-mldsa87.key"))).toBe(true);

      const privateKey = readFileSync(join(keyDir, "cybara-release-mldsa87.key"), "utf8").trim();
      const assetPath = join(dir, "Cybara_1.0.2715_x64-setup.exe");
      const assetBytes = Buffer.from("authentic-installer-bytes");
      writeFileSync(assetPath, assetBytes);
      const digest = createHash("sha512").update(assetBytes).digest("hex");
      const sumsPath = join(dir, "SHA512SUMS.txt");
      const manifestText = `${digest}  Cybara_1.0.2715_x64-setup.exe\n`;
      writeFileSync(sumsPath, manifestText);
      const sigPath = join(dir, "SHA512SUMS.txt.mldsa87.sig");
      writeFileSync(sigPath, `${signPqReleaseManifest(privateKey, manifestText)}\n`);

      logs.length = 0;
      const okCode = await runSecurityCommand(
        [
          "verify-release",
          assetPath,
          "--sums",
          sumsPath,
          "--sig",
          sigPath,
          "--pub",
          join(keyDir, "cybara-release-mldsa87.pub"),
        ],
        runtime,
        dir
      );
      expect(okCode).toBe(0);
      expect(logs[0]).toContain("VERIFIED (ML-DSA-87 + SHA512)");

      writeFileSync(assetPath, Buffer.from("tampered-installer-bytes"));
      errors.length = 0;
      const failCode = await runSecurityCommand(
        [
          "verify-release",
          assetPath,
          "--sums",
          sumsPath,
          "--sig",
          sigPath,
          "--pub",
          join(keyDir, "cybara-release-mldsa87.pub"),
        ],
        runtime,
        dir
      );
      expect(failCode).toBe(1);
      expect(errors[0]).toContain("VERIFICATION FAILED");
    } finally {
      log.mockRestore();
      err.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
