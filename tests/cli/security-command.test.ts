import { describe, expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import {
  buildSecurityAgentArgs,
  runSecurityCommand,
  type SecurityCommandRuntime,
} from "../../src/cli/commands/security";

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
      expect(logs[0]).toContain("ML-KEM-768");
      expect(logs[0]).toContain("ML-DSA-65");

      logs.length = 0;
      expect(await runSecurityCommand(["pqc", "--json"], runtime, "/workspace")).toBe(0);
      const parsed = JSON.parse(logs[0] ?? "{}") as {
        enabled?: boolean;
        suite?: string;
        kem?: { algorithm?: string };
        signature?: { algorithm?: string };
      };
      expect(parsed.enabled).toBe(true);
      expect(parsed.kem?.algorithm).toBe("ML-KEM-768");
      expect(parsed.signature?.algorithm).toBe("ML-DSA-65");
    } finally {
      log.mockRestore();
    }
  });
});
