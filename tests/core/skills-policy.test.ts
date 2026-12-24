import { describe, expect, test } from "bun:test";
import {
  createEligibilityContext,
  filterEligibleSkills,
  filterSkillsByPolicy,
} from "../../src/core/skills";
import type { SkillEntry } from "../../src/core/skills";

function skill(name: string): SkillEntry {
  return {
    skill: {
      name,
      description: `${name} skill`,
      location: "/skills",
      instructions: "Instructions",
    },
    frontmatter: { name, description: `${name} skill` },
    filePath: `/skills/${name}/SKILL.md`,
    source: "workspace",
  };
}

describe("per-agent skill policy", () => {
  test("supports explicit empty allowlists and deny precedence", () => {
    const entries = [skill("Alpha"), skill("Beta")];
    expect(filterSkillsByPolicy(entries, { allow: [] })).toEqual([]);
    expect(
      filterSkillsByPolicy(entries, {
        allow: ["alpha", "beta"],
        deny: ["beta"],
      })
    ).toEqual([entries[0]]);
  });

  test("cannot re-enable skills blocked by global eligibility", () => {
    const entries = [skill("Release QA")];
    const globallyEligible = filterEligibleSkills(entries, createEligibilityContext(), {
      entries: { "Release QA": { enabled: false } },
    });
    expect(filterSkillsByPolicy(globallyEligible, { allow: ["release-qa"] })).toEqual([]);
  });
});
