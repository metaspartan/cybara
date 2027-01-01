import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { SessionSummary } from "../../apps/mobile/src/lib/api";
import { MOBILE_NAV_CHROME, MOBILE_SETTINGS_TABS } from "../../apps/mobile/src/lib/dashboard";
import {
  filterMobileSessions,
  filterMobileSettingsGroups,
  MOBILE_SETTINGS_GROUPS,
  mobileModuleAccentTone,
  mobileSettingsGroupForTab,
  summarizeMobileSessionFilters,
  type MobileAccentPalette,
} from "../../apps/mobile/src/lib/sessionFilters";

const root = fileURLToPath(new URL("../../apps/mobile/src", import.meta.url));
const read = (rel: string) => readFileSync(`${root}/${rel}`, "utf8");

const testPalette: MobileAccentPalette = {
  cyan: "#38bdf8",
  blueText: "#60a5fa",
  amber: "#fbbf24",
  green: "#4ade80",
  textMuted: "#8e8e93",
};

const sampleSessions: SessionSummary[] = [
  {
    id: "s-active",
    title: "Deploy Android build",
    provider: "openai",
    provider_name: "OpenAI",
    model: "gpt-5.4",
    message_count: 12,
    pinned: true,
    updated_at: "2026-12-31T10:00:00.000Z",
    last_message: { role: "assistant", content: "Building signed APK now." },
  },
  {
    id: "s-pinned",
    title: "R9700 Qwen4 benchmarks",
    provider: "rad",
    provider_name: "RAD",
    model: "qwen4-35b-a3b",
    message_count: 6,
    pinned: true,
    updated_at: "2026-12-31T09:00:00.000Z",
    last_message: { role: "assistant", content: "478 tok/s sustained." },
  },
  {
    id: "s-idle",
    title: "Grocery checklist",
    provider: "minimax",
    provider_name: "MiniMax",
    model: "MiniMax-M4",
    message_count: 3,
    pinned: false,
    updated_at: "2026-12-30T15:00:00.000Z",
    last_message: { role: "user", content: "Add espresso beans" },
  },
];

describe("mobile UX & QoL enhancements", () => {
  test("summarizes and filters sessions by all, active, pinned, and search query", () => {
    const counts = summarizeMobileSessionFilters(sampleSessions, ["s-active"]);
    expect(counts).toEqual({ all: 3, active: 1, pinned: 2 });

    expect(
      filterMobileSessions(sampleSessions, {
        filter: "active",
        query: "",
        activeSessionIds: ["s-active"],
      }).map((s) => s.id)
    ).toEqual(["s-active"]);

    expect(
      filterMobileSessions(sampleSessions, {
        filter: "pinned",
        query: "qwen4",
        activeSessionIds: ["s-active"],
      }).map((s) => s.id)
    ).toEqual(["s-pinned"]);

    expect(
      filterMobileSessions(sampleSessions, {
        filter: "all",
        query: "espresso",
        activeSessionIds: [],
      }).map((s) => s.id)
    ).toEqual(["s-idle"]);
  });

  test("assigns semantic accent tones per management surface", () => {
    expect(mobileModuleAccentTone("agents", "#6366f1", testPalette)).toBe(testPalette.cyan);
    expect(mobileModuleAccentTone("providers", "#6366f1", testPalette)).toBe(testPalette.blueText);
    expect(mobileModuleAccentTone("skills", "#6366f1", testPalette)).toBe(testPalette.amber);
    expect(mobileModuleAccentTone("tools", "#6366f1", testPalette)).toBe(testPalette.green);
    expect(mobileModuleAccentTone("logs", "#6366f1", testPalette)).toBe(testPalette.textMuted);
    expect(mobileModuleAccentTone(undefined, "#6366f1", testPalette)).toBe("#6366f1");
  });

  test("ConnectScreen supports scrollable keyboard-safe layout and one-tap clipboard paste", () => {
    const connectSrc = read("screens/ConnectScreen.tsx");
    expect(connectSrc).toContain("<ScrollView");
    expect(connectSrc).toContain('keyboardShouldPersistTaps="handled"');
    expect(connectSrc).toContain("Clipboard.getStringAsync()");
    expect(connectSrc).toContain('accessibilityLabel="Paste pairing payload"');
  });

  test("DashboardScreen includes Home quick-new chat, live CPU/RAM mini bars, memoized tiles, and Chats filter chips", () => {
    const dashboardSrc = read("screens/DashboardScreen.tsx");
    const controlsSrc = read("screens/dashboardControls.tsx");
    expect(dashboardSrc).toContain("styles.quickNewPill");
    expect(dashboardSrc).toContain("styles.monitorBarsRow");
    expect(dashboardSrc).toContain("styles.sessionFilterRow");
    expect(dashboardSrc).toContain("const ModuleTile = memo(");
    expect(dashboardSrc).toContain("const ActivityRow = memo(");
    expect(dashboardSrc).toContain("android_ripple=");
    expect(dashboardSrc).toContain("size={23}");
    expect(MOBILE_NAV_CHROME.height).toBe(74);
    expect(controlsSrc).toContain("styles.settingsDirectorySheet");
    expect(controlsSrc).toContain("All sections (");
  });

  test("groups every mobile settings tab cleanly without gaps or duplicates", () => {
    const groupedValues = MOBILE_SETTINGS_GROUPS.flatMap((group) =>
      group.tabs.map((tab) => tab.value)
    );
    const allValues = MOBILE_SETTINGS_TABS.map((tab) => tab.value);
    expect(new Set(groupedValues).size).toBe(allValues.length);
    expect([...groupedValues].sort()).toEqual([...allValues].sort());
    expect(mobileSettingsGroupForTab("safety").title).toBe("Security");
    expect(mobileSettingsGroupForTab("voice").title).toBe("Capabilities");
    expect(filterMobileSettingsGroups("safety").map((g) => g.title)).toEqual(["Security"]);
    expect(filterMobileSettingsGroups("models").map((g) => g.title)).toEqual(["Agents & Models"]);
  });
});
