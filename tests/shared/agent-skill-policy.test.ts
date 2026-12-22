import { describe, expect, test } from "bun:test";
import { readSkillPolicy, updateSkillPolicy } from "../../shared/agent-skill-policy";

describe("agent skill policy editor", () => {
  test("preserves an explicit empty allowlist rather than granting all skills", () => {
    const policy = readSkillPolicy({ skill_policy: { enabled: true, allow: [], extra: "kept" } });
    expect(updateSkillPolicy(policy, true, "list", "", "")).toEqual({
      enabled: true,
      allow: [],
      extra: "kept",
    });
  });

  test("only removes the allowlist when all skills are selected", () => {
    expect(updateSkillPolicy({ allow: [] }, false, "all", "", "alpha, beta, alpha")).toEqual({
      enabled: false,
      deny: ["alpha", "beta"],
    });
  });

  test("retains legacy camel-case policy fields", () => {
    expect(readSkillPolicy({ skillPolicy: { allow: ["one"] } })).toEqual({ allow: ["one"] });
  });
});
