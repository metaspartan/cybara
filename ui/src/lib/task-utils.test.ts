import { describe, expect, test } from "bun:test";
import { getTaskAction } from "./task-utils";

describe("getTaskAction", () => {
  test("reads the prompt from task config", () => {
    expect(getTaskAction({ config: { action: "Review new issues" } })).toBe("Review new issues");
  });

  test("returns an empty string when config or action is missing", () => {
    expect(getTaskAction({})).toBe("");
    expect(getTaskAction({ config: {} })).toBe("");
  });
});
