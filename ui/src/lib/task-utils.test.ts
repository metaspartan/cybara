import { describe, expect, test } from "bun:test";
import { getTaskPrompt } from "./task-utils";

describe("getTaskPrompt", () => {
  test("reads the task prompt from config.action", () => {
    expect(getTaskPrompt({ config: { action: "Review new issues" } })).toBe("Review new issues");
  });

  test("returns an empty string when config or action is missing", () => {
    expect(getTaskPrompt({})).toBe("");
    expect(getTaskPrompt({ config: {} })).toBe("");
  });
});
