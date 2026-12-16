import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { DEFAULT_MEMORY_DREAM_SETTINGS, normalizeMemoryDreamSettings } from "../../src/core/config";
import {
  applyPendingDreamRun,
  dismissDreamSkillDraft,
  evaluateDreamScheduleGate,
  getDreamJourneyArtifacts,
  isWithinQuietWindow,
  parseDreamModelOutput,
  revertDreamRun,
  runMemoryDream,
} from "../../src/core/memory";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createTempMemoryDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "cybara-dream-test-"));
  tempDirs.push(dir);
  return dir;
}

describe("memory dreaming settings and scheduling", () => {
  test("defaults to disabled with auto-apply snapshot and bounded normalization", () => {
    const defaults = normalizeMemoryDreamSettings(undefined);
    expect(defaults).toEqual(DEFAULT_MEMORY_DREAM_SETTINGS);
    expect(defaults.enabled).toBe(false);
    expect(defaults.applyMode).toBe("auto_with_snapshot");
    expect(defaults.scheduleMode).toBe("quiet_hours");

    const normalized = normalizeMemoryDreamSettings({
      enabled: true,
      providerId: "  ollama-local  ",
      model: "qwen4-35b-a3b",
      scheduleMode: "interval",
      applyMode: "review_only",
      quietHoursStart: "23:30",
      quietHoursEnd: "99:99",
      minIntervalHours: 999,
      minNewSessions: 0,
      idleMinutes: 500,
    });
    expect(normalized.enabled).toBe(true);
    expect(normalized.providerId).toBe("ollama-local");
    expect(normalized.model).toBe("qwen4-35b-a3b");
    expect(normalized.scheduleMode).toBe("interval");
    expect(normalized.applyMode).toBe("review_only");
    expect(normalized.quietHoursStart).toBe("23:30");
    expect(normalized.quietHoursEnd).toBe("05:00");
    expect(normalized.minIntervalHours).toBe(168);
    expect(normalized.minNewSessions).toBe(1);
    expect(normalized.idleMinutes).toBe(240);
  });

  test("evaluates daytime and midnight-wrapping quiet hours accurately", () => {
    expect(isWithinQuietWindow(new Date(2026, 11, 15, 3, 15), "02:00", "05:00")).toBe(true);
    expect(isWithinQuietWindow(new Date(2026, 11, 15, 5, 0), "02:00", "05:00")).toBe(false);
    expect(isWithinQuietWindow(new Date(2026, 11, 15, 23, 30), "23:00", "04:00")).toBe(true);
    expect(isWithinQuietWindow(new Date(2026, 11, 15, 2, 0), "23:00", "04:00")).toBe(true);
    expect(isWithinQuietWindow(new Date(2026, 11, 15, 12, 0), "23:00", "04:00")).toBe(false);
  });

  test("enforces all schedule gates fail-closed before triggering a dream cycle", () => {
    const baseSettings = normalizeMemoryDreamSettings({
      enabled: true,
      scheduleMode: "quiet_hours",
      quietHoursStart: "02:00",
      quietHoursEnd: "05:00",
      minIntervalHours: 24,
      minNewSessions: 3,
      idleMinutes: 15,
    });
    const quietNow = new Date(2026, 11, 15, 3, 0);
    const oldActivity = quietNow.getTime() - 30 * 60_000;

    expect(
      evaluateDreamScheduleGate({
        settings: { ...baseSettings, enabled: false },
        lastDreamAt: null,
        newSessionCount: 5,
        activeSessionCount: 0,
        lastActivityAtMs: oldActivity,
        now: quietNow,
      }).eligible
    ).toBe(false);

    expect(
      evaluateDreamScheduleGate({
        settings: baseSettings,
        lastDreamAt: null,
        newSessionCount: 5,
        activeSessionCount: 1,
        lastActivityAtMs: oldActivity,
        now: quietNow,
      }).eligible
    ).toBe(false);

    expect(
      evaluateDreamScheduleGate({
        settings: baseSettings,
        lastDreamAt: null,
        newSessionCount: 2,
        activeSessionCount: 0,
        lastActivityAtMs: oldActivity,
        now: quietNow,
      }).eligible
    ).toBe(false);

    expect(
      evaluateDreamScheduleGate({
        settings: baseSettings,
        lastDreamAt: null,
        newSessionCount: 5,
        activeSessionCount: 0,
        lastActivityAtMs: oldActivity,
        now: new Date(2026, 11, 15, 14, 0),
      }).eligible
    ).toBe(false);

    expect(
      evaluateDreamScheduleGate({
        settings: baseSettings,
        lastDreamAt: null,
        newSessionCount: 4,
        activeSessionCount: 0,
        lastActivityAtMs: oldActivity,
        now: quietNow,
      }).eligible
    ).toBe(true);
  });
});

describe("memory dreaming parser and end-to-end consolidation", () => {
  test("validates model JSON, sanitizes entries, and drops hallucinated graph node links", () => {
    const validIds = new Set(["skill:/a", "memory:2026-12-15.md:0"]);
    const raw = [
      "```json",
      JSON.stringify({
        summary: "Consolidated project conventions and linked deployment skill.",
        entries_to_add: [
          { category: "convention", content: "Always run bun run check:ci before pushing." },
          { category: "convention", content: "Always run bun run check:ci before pushing." },
        ],
        entries_to_supersede: [{ match: "Use yarn for installs", reason: "Switched to Bun" }],
        insights: [
          {
            title: "Bun-only release hygiene",
            summary: "CI enforces exact dependency pins and Bun lockfiles.",
            category: "tooling",
          },
        ],
        semantic_links: [
          {
            source_id: "skill:/a",
            target_id: "memory:2026-12-15.md:0",
            reason: "Both cover release validation",
            weight: 3.5,
          },
          {
            source_id: "skill:/a",
            target_id: "memory:hallucinated:99",
            reason: "Should be dropped",
            weight: 4,
          },
        ],
        skill_drafts: [
          {
            name: "verify-release",
            description: "Run release gates and check PR CI status.",
            category: "release",
            instructions: "Run check:ci and audit:ci before pushing.",
            evidence_count: 3,
          },
        ],
      }),
      "```",
    ].join("\n");

    const parsed = parseDreamModelOutput(raw, validIds, true);
    expect(parsed.entriesToAdd).toHaveLength(1);
    expect(parsed.entriesToSupersede).toHaveLength(1);
    expect(parsed.insights).toHaveLength(1);
    expect(parsed.semanticLinks).toHaveLength(1);
    expect(parsed.semanticLinks[0]?.targetId).toBe("memory:2026-12-15.md:0");
    expect(parsed.skillDrafts).toHaveLength(1);
  });

  test("auto-applies consolidation with snapshot, archives superseded facts, and reverts cleanly", async () => {
    const baseDir = createTempMemoryDir();
    const durablePath = join(baseDir, "MEMORY.md");
    const initialMemory = [
      "# Durable Memory",
      "",
      "---",
      "",
      "## decision [2026-12-01 10:00:00]",
      "",
      "Use Node 20 for release workflows.",
      "",
    ].join("\n");
    writeFileSync(durablePath, initialMemory, "utf-8");
    writeFileSync(
      join(baseDir, "2026-12-15.md"),
      "# 2026-12-15\n\n## 12:00:00 - note [release]\n\nUpgraded release workflows to Node 22 and Xcode 27.\n",
      "utf-8"
    );

    const run = await runMemoryDream({
      baseDir,
      trigger: "manual",
      applyMode: "auto_with_snapshot",
      providerId: "ollama-local",
      model: "qwen4-35b-a3b",
      force: true,
      sessionsOverride: [
        {
          id: "sess-1",
          title: "Upgrade release SDK",
          updatedAt: "2026-12-15T20:00:00.000Z",
          transcript: "user: Upgrade CI to Node 22 and Xcode 27\nassistant: Done and verified.",
        },
      ],
      runner: async (req) => {
        expect(req.providerId).toBe("ollama-local");
        expect(req.model).toBe("qwen4-35b-a3b");
        return {
          providerId: req.providerId,
          providerName: "Ollama Local",
          model: req.model,
          content: JSON.stringify({
            summary: "Updated release runtime decision to Node 22 and Xcode 27.",
            entries_to_add: [
              {
                category: "decision",
                content: "Use Node 22 LTS and Xcode 27 for CI and iOS release workflows.",
              },
            ],
            entries_to_supersede: [
              {
                match: "Use Node 20 for release workflows.",
                reason: "Upgraded to Node 22 LTS on 2026-12-15",
              },
            ],
            insights: [
              {
                title: "Modernized Apple and Node release toolchain",
                summary: "iOS 27 SDK requires Xcode 27 and Expo SDK 58 with scene lifecycle.",
                category: "release",
              },
            ],
            semantic_links: [],
            skill_drafts: [
              {
                name: "ios-sdk-upgrade",
                description: "Upgrade Xcode runner and verify iOS SDK version in CI.",
                category: "release",
                instructions:
                  "Pin xcode-27 runner and check xcrun --sdk iphoneos --show-sdk-version.",
                evidence_count: 2,
              },
            ],
          }),
        };
      },
    });

    expect(run.status).toBe("applied");
    expect(run.memoriesAdded).toBe(1);
    expect(run.memoriesSuperseded).toBe(1);
    expect(run.insightsCreated).toBe(1);
    expect(run.skillDraftsCreated).toBe(1);
    expect(run.snapshotAvailable).toBe(true);

    const updatedMemory = readFileSync(durablePath, "utf-8");
    expect(updatedMemory).toContain("Use Node 22 LTS and Xcode 27");
    expect(updatedMemory).not.toContain("Use Node 20 for release workflows.");
    const archive = readFileSync(join(baseDir, "MEMORY-ARCHIVE.md"), "utf-8");
    expect(archive).toContain("Use Node 20 for release workflows.");

    const artifacts = getDreamJourneyArtifacts(baseDir);
    expect(artifacts.insights).toHaveLength(1);
    expect(artifacts.insights[0]?.title).toContain("Modernized Apple");

    const reverted = await revertDreamRun(run.id, baseDir);
    expect(reverted.status).toBe("reverted");
    expect(readFileSync(durablePath, "utf-8")).toBe(initialMemory);
    expect(getDreamJourneyArtifacts(baseDir).insights).toHaveLength(0);
  });

  test("stages review_only proposals without mutating MEMORY.md until explicitly applied", async () => {
    const baseDir = createTempMemoryDir();
    const durablePath = join(baseDir, "MEMORY.md");
    const initialMemory = "# Durable Memory\n\n---\n\n";
    writeFileSync(durablePath, initialMemory, "utf-8");

    const pending = await runMemoryDream({
      baseDir,
      trigger: "manual",
      applyMode: "review_only",
      force: true,
      sessionsOverride: [
        {
          id: "sess-2",
          title: "Testing review mode",
          updatedAt: "2026-12-15T21:00:00.000Z",
          transcript: "user: Keep code comment-free\nassistant: Understood.",
        },
      ],
      runner: async () => ({
        providerId: "p-test",
        providerName: "Test Provider",
        model: "flash",
        content: JSON.stringify({
          summary: "Captured coding style rule.",
          entries_to_add: [
            { category: "convention", content: "Never add comments to source code files." },
          ],
          entries_to_supersede: [],
          insights: [],
          semantic_links: [],
          skill_drafts: [
            {
              name: "comment-audit",
              description: "Check diffs for accidental comments.",
              category: "quality",
              instructions: "Scan git diff before commit.",
              evidence_count: 2,
            },
          ],
        }),
      }),
    });

    expect(pending.status).toBe("pending_review");
    expect(readFileSync(durablePath, "utf-8")).toBe(initialMemory);

    const applied = await applyPendingDreamRun(pending.id, baseDir);
    expect(applied.status).toBe("applied");
    expect(applied.snapshotAvailable).toBe(true);
    expect(readFileSync(durablePath, "utf-8")).toContain(
      "Never add comments to source code files."
    );

    expect(dismissDreamSkillDraft("missing-draft", baseDir)).toBe(false);
  });
});
