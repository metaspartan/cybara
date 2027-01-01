import type { SessionSummary } from "./api";
import {
  mobileSessionIsActive,
  mobileSessionTitle,
  sessionProviderModelLabel,
  type MobileSettingsTab,
  type MobileSurfaceKey,
} from "./dashboard";

export type MobileSessionFilter = "all" | "active" | "pinned";

export interface MobileSessionFilterCounts {
  all: number;
  active: number;
  pinned: number;
}

export interface MobileAccentPalette {
  cyan: string;
  blueText: string;
  amber: string;
  green: string;
  textMuted: string;
}

export function summarizeMobileSessionFilters(
  sessions: readonly SessionSummary[],
  activeSessionIds: readonly string[]
): MobileSessionFilterCounts {
  let active = 0;
  let pinned = 0;
  for (const session of sessions) {
    if (mobileSessionIsActive(session, activeSessionIds)) active += 1;
    if (session.pinned) pinned += 1;
  }
  return {
    all: sessions.length,
    active,
    pinned,
  };
}

export function filterMobileSessions(
  sessions: readonly SessionSummary[],
  options: {
    filter: MobileSessionFilter;
    query: string;
    activeSessionIds: readonly string[];
  }
): SessionSummary[] {
  const normalizedQuery = options.query.trim().toLowerCase();
  const result: SessionSummary[] = [];
  for (const session of sessions) {
    if (options.filter === "active" && !mobileSessionIsActive(session, options.activeSessionIds)) {
      continue;
    }
    if (options.filter === "pinned" && !session.pinned) {
      continue;
    }
    if (normalizedQuery) {
      const matches = [
        mobileSessionTitle(session),
        sessionProviderModelLabel(session),
        session.last_message?.content ?? "",
      ].some((value) => value.toLowerCase().includes(normalizedQuery));
      if (!matches) continue;
    }
    result.push(session);
  }
  return result;
}

export function mobileModuleAccentTone(
  surface: MobileSurfaceKey | undefined,
  fallbackAccent: string,
  palette: MobileAccentPalette
): string {
  switch (surface) {
    case "agents":
      return palette.cyan;
    case "providers":
      return palette.blueText;
    case "skills":
    case "approvals":
      return palette.amber;
    case "tools":
    case "wallet":
      return palette.green;
    case "channels":
    case "memory":
      return fallbackAccent;
    case "logs":
      return palette.textMuted;
    default:
      return fallbackAccent;
  }
}

export interface MobileSettingsGroup {
  id: "core" | "models" | "capabilities" | "security" | "system";
  title: string;
  tabs: ReadonlyArray<{ label: string; value: MobileSettingsTab }>;
}

export const MOBILE_SETTINGS_GROUPS: readonly MobileSettingsGroup[] = [
  {
    id: "core",
    title: "Core",
    tabs: [
      { label: "General", value: "general" },
      { label: "Accessibility", value: "accessibility" },
      { label: "Gateway", value: "gateway" },
      { label: "AI", value: "ai" },
    ],
  },
  {
    id: "models",
    title: "Agents & Models",
    tabs: [
      { label: "Agents", value: "agents" },
      { label: "Providers", value: "providers" },
      { label: "Router", value: "router" },
      { label: "Channels", value: "channels" },
    ],
  },
  {
    id: "capabilities",
    title: "Capabilities",
    tabs: [
      { label: "Lab", value: "evals" },
      { label: "Memory", value: "memory" },
      { label: "Voice", value: "voice" },
      { label: "MCP", value: "mcp" },
      { label: "Plugins", value: "plugins" },
      { label: "Skills", value: "skills" },
      { label: "Tools", value: "tools" },
    ],
  },
  {
    id: "security",
    title: "Security",
    tabs: [
      { label: "Safety", value: "safety" },
      { label: "Wallet", value: "wallet" },
    ],
  },
  {
    id: "system",
    title: "System",
    tabs: [
      { label: "Migration", value: "migration" },
      { label: "System", value: "system" },
      { label: "Logs", value: "logs" },
    ],
  },
];

export function mobileSettingsGroupForTab(tab: string): MobileSettingsGroup {
  return (
    MOBILE_SETTINGS_GROUPS.find((group) => group.tabs.some((entry) => entry.value === tab)) ??
    MOBILE_SETTINGS_GROUPS[0]
  );
}

export function filterMobileSettingsGroups(query: string): MobileSettingsGroup[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...MOBILE_SETTINGS_GROUPS];
  const filtered: MobileSettingsGroup[] = [];
  for (const group of MOBILE_SETTINGS_GROUPS) {
    if (group.title.toLowerCase().includes(normalized)) {
      filtered.push(group);
      continue;
    }
    const matchingTabs = group.tabs.filter(
      (entry) =>
        entry.label.toLowerCase().includes(normalized) ||
        entry.value.toLowerCase().includes(normalized)
    );
    if (matchingTabs.length > 0) {
      filtered.push({ ...group, tabs: matchingTabs });
    }
  }
  return filtered;
}
