import type { SessionSummary } from "./api";
import {
  mobileSessionIsActive,
  mobileSessionTitle,
  sessionProviderModelLabel,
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
