import { describe, expect, test } from "bun:test";
import { decode } from "@toon-format/toon";
import {
  formatStructuredDataForModel,
  formatToolResultForModel,
} from "../../src/core/llm/model-visible-format";
import { config } from "../../src/core/config";
import {
  resolveContextGuardBudgets,
  truncateToolResultContentForContext,
} from "../../src/core/agent-context-guard";

describe("model-visible structured data formatting", () => {
  test("uses TOON for uniform structured records when it is smaller than JSON", () => {
    const value = {
      rows: [
        { path: "src/a.ts", added: 14, removed: 0, status: "modified" },
        { path: "src/b.ts", added: 3, removed: 7, status: "modified" },
        { path: "tests/a.test.ts", added: 22, removed: 1, status: "added" },
      ],
    };

    const result = formatStructuredDataForModel(value, { toonEnabled: true });

    expect(result.format).toBe("toon");
    expect(result.content).toContain("rows[3]{path,added,removed,status}:");
    expect(result.content.length).toBeLessThan(JSON.stringify(value).length);
    expect(decode(result.content)).toEqual(value);
  });

  test("keeps compact JSON when TOON would not save enough tokens", () => {
    const value = { a: "b", c: "d" };

    const result = formatStructuredDataForModel(value, { toonEnabled: true, minSavingsRatio: 0.1 });

    expect(result.format).toBe("json");
    expect(result.content).toBe(JSON.stringify(value));
  });

  test("respects disabled TOON setting", () => {
    const value = {
      rows: [
        { id: 1, value: "one" },
        { id: 2, value: "two" },
      ],
    };

    expect(formatToolResultForModel(value, { toonEnabled: false })).toBe(JSON.stringify(value));
  });

  test("keeps screenshot paths while omitting large base64 payloads", () => {
    const content = formatToolResultForModel({
      ok: true,
      filePath: "/tmp/capture.png",
      screenshot: "a".repeat(10_000),
      screenshotMime: "image/png",
    });

    expect(content).toContain("/tmp/capture.png");
    expect(content).toContain("binary image omitted");
    expect(content).not.toContain("a".repeat(1000));
  });

  test("agent tool-result context formatter uses token optimization config", () => {
    const value = {
      files: [
        { path: "src/a.ts", lines: 80, language: "ts" },
        { path: "src/b.ts", lines: 120, language: "ts" },
        { path: "src/c.ts", lines: 60, language: "ts" },
      ],
    };
    config.setTokenOptimizationSettings({ toonStructuredDataEnabled: true });
    const toon = truncateToolResultContentForContext(value, 10_000);
    expect(toon).toContain("files[3]{path,lines,language}:");

    config.setTokenOptimizationSettings({ toonStructuredDataEnabled: false });
    const json = truncateToolResultContentForContext(value, 10_000);
    expect(json).toBe(JSON.stringify(value));

    config.setTokenOptimizationSettings({ toonStructuredDataEnabled: true });
  });

  test("agent tool-result context budget is capped below large model windows", () => {
    const budget = resolveContextGuardBudgets(1_000_000);

    expect(budget.contextBudgetChars).toBeGreaterThan(1_000_000);
    expect(budget.maxSingleToolResultChars).toBe(6_000);
  });

  test("uses TOON for nested structured tool payloads when smaller than JSON", () => {
    const payload = {
      query: "live overlay",
      total: 3,
      matches: [
        {
          path: "src/core/live-overlay.ts",
          line: 104,
          snippet: "runSinglePlannerRound",
          meta: { score: 0.96, kind: "function" },
        },
        {
          path: "src/core/live-overlay-planner.ts",
          line: 42,
          snippet: "parsePlannerOutputWithScale",
          meta: { score: 0.92, kind: "function" },
        },
        {
          path: "src/core/live-overlay-fast-slow.ts",
          line: 18,
          snippet: "decideRoundPolicySpeed",
          meta: { score: 0.89, kind: "function" },
        },
      ],
    };
    const formatted = formatStructuredDataForModel(payload, { toonEnabled: true });
    expect(formatted.format).toBe("toon");
    expect(formatted.content.length).toBeLessThan(formatted.jsonChars);
    expect(decode(formatted.content)).toEqual(payload);
  });
});
