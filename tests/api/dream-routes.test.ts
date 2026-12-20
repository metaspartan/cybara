import { describe, expect, test } from "bun:test";
import { dreamRoutes } from "../../src/api/routes/dream";
import { config } from "../../src/core/config";

describe("memory dreaming API routes", () => {
  test("reads and updates dreaming settings with snake_case contract", async () => {
    const previous = config.getMemoryDreamSettings();
    try {
      const updated = (await dreamRoutes["PUT /api/memory/dream/settings"]({
        enabled: true,
        provider_id: "provider-fast",
        model: "deepseek-v4.1-flash",
        schedule_mode: "quiet_hours",
        quiet_hours_start: "01:30",
        quiet_hours_end: "04:30",
        apply_mode: "review_only",
        min_interval_hours: 12,
        min_new_sessions: 4,
      })) as {
        success: boolean;
        settings: {
          enabled: boolean;
          provider_id: string;
          model: string;
          schedule_mode: string;
          quiet_hours_start: string;
          quiet_hours_end: string;
          apply_mode: string;
          min_interval_hours: number;
          min_new_sessions: number;
        };
      };

      expect(updated.success).toBe(true);
      expect(updated.settings.enabled).toBe(true);
      expect(updated.settings.provider_id).toBe("provider-fast");
      expect(updated.settings.model).toBe("deepseek-v4.1-flash");
      expect(updated.settings.quiet_hours_start).toBe("01:30");
      expect(updated.settings.apply_mode).toBe("review_only");

      const status = (await dreamRoutes["GET /api/memory/dream/status"](undefined)) as {
        success: boolean;
        settings: { enabled: boolean; provider_id: string; model: string };
        schedule: { eligible: boolean; reason: string };
        stats: { total_runs: number };
      };
      expect(status.success).toBe(true);
      expect(status.settings.enabled).toBe(true);
      expect(status.settings.provider_id).toBe("provider-fast");
      expect(typeof status.schedule.reason).toBe("string");
      expect(typeof status.stats.total_runs).toBe("number");
    } finally {
      config.setMemoryDreamSettings(previous);
    }
  });

  test("rejects apply, revert, and dismiss requests for unknown ids", async () => {
    await expect(
      dreamRoutes["POST /api/memory/dream/runs/:id/apply"](undefined, { id: "nonexistent" })
    ).rejects.toThrow("Dream run not found");
    await expect(
      dreamRoutes["POST /api/memory/dream/runs/:id/revert"](undefined, { id: "nonexistent" })
    ).rejects.toThrow("Dream run not found");
    expect(() =>
      dreamRoutes["DELETE /api/memory/dream/drafts/:id"](undefined, { id: "nonexistent" })
    ).toThrow("Skill draft not found");
  });
});
