import type { LiveOverlaySettings, OverlayPlannedAction } from "./live-overlay";

export const RISKY_TEXT_PATTERN =
  /\b(send|email|submit|delete|remove|erase|rm\s+-rf|purchase|buy|pay|checkout|transfer|wire|password|secret|token|credential|api[\s_-]?key|format\s+disk|shutdown|reboot)\b/i;

export function matchOverlayVoiceConfirmation(utterance: string): "approve" | "cancel" | null {
  const cleaned = utterance
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+$/g, "")
    .trim();
  if (!cleaned) return null;
  if (
    /^(yes|yeah|yep|confirm|confirmed|approve|approved|proceed|go ahead|do it|run it|ok|okay)$/.test(
      cleaned
    )
  ) {
    return "approve";
  }
  if (/^(no|nope|cancel|abort|deny|reject|stop|don't|do not|never mind|nevermind)$/.test(cleaned)) {
    return "cancel";
  }
  return null;
}

export function matchInstantOverlayCommand(utterance: string): {
  reply: string;
  actions: OverlayPlannedAction[];
  isStop?: boolean;
  settingsPatch?: Partial<LiveOverlaySettings>;
} | null {
  const normalized = utterance.trim();
  const lower = normalized
    .toLowerCase()
    .replace(/[.!?]+$/g, "")
    .trim();
  if (!lower) return null;

  if (/^(stop|cancel|abort|halt|never mind|nevermind)$/.test(lower)) {
    return {
      reply: "Stopped active overlay actions.",
      actions: [],
      isStop: true,
    };
  }

  if (/^(switch to |enable )?drive mode$/.test(lower)) {
    return {
      reply: "Switched to Drive mode.",
      actions: [],
      settingsPatch: { mode: "drive" },
    };
  }
  if (/^(always approve|enable auto[- ]?approve|turn on auto[- ]?approve)$/.test(lower)) {
    return {
      reply: "Auto-approve enabled for all overlay actions.",
      actions: [],
      settingsPatch: { autoApproveAll: true },
    };
  }
  if (/^(require confirmation|disable auto[- ]?approve|turn off auto[- ]?approve)$/.test(lower)) {
    return {
      reply: "Safety confirmations re-enabled.",
      actions: [],
      settingsPatch: { autoApproveAll: false },
    };
  }

  const mod = process.platform === "darwin" ? "Meta" : "Control";

  const simpleShortcuts: Record<
    string,
    { reply: string; label: string; keys: string[]; risky?: boolean }
  > = {
    "new tab": { reply: "Opening a new tab.", label: "New tab", keys: [mod, "t"] },
    "close tab": { reply: "Closing current tab.", label: "Close tab", keys: [mod, "w"] },
    "reopen tab": {
      reply: "Reopening closed tab.",
      label: "Reopen tab",
      keys: [mod, "Shift", "t"],
    },
    "go back": {
      reply: "Navigating back.",
      label: "Navigate back",
      keys: process.platform === "darwin" ? ["Meta", "BracketLeft"] : ["Alt", "ArrowLeft"],
    },
    "go forward": {
      reply: "Navigating forward.",
      label: "Navigate forward",
      keys: process.platform === "darwin" ? ["Meta", "BracketRight"] : ["Alt", "ArrowRight"],
    },
    refresh: { reply: "Refreshing page.", label: "Refresh", keys: [mod, "r"] },
    reload: { reply: "Reloading page.", label: "Reload", keys: [mod, "r"] },
    "reset zoom": { reply: "Resetting zoom.", label: "Reset zoom", keys: [mod, "0"] },
    copy: { reply: "Copied selection.", label: "Copy", keys: [mod, "c"] },
    paste: { reply: "Pasted clipboard.", label: "Paste", keys: [mod, "v"] },
    cut: { reply: "Cut selection.", label: "Cut", keys: [mod, "x"] },
    "select all": { reply: "Selected all.", label: "Select all", keys: [mod, "a"] },
    undo: { reply: "Undid last action.", label: "Undo", keys: [mod, "z"] },
    redo: { reply: "Redid action.", label: "Redo", keys: [mod, "Shift", "z"] },
    save: { reply: "Saved.", label: "Save", keys: [mod, "s"] },
    find: { reply: "Opened find bar.", label: "Find", keys: [mod, "f"] },
    "switch app": {
      reply: "Switching application.",
      label: "Switch app",
      keys: process.platform === "darwin" ? ["Meta", "Tab"] : ["Alt", "Tab"],
    },
    "switch window": {
      reply: "Switching window.",
      label: "Switch window",
      keys: process.platform === "darwin" ? ["Meta", "Tab"] : ["Alt", "Tab"],
    },
    "scroll to top": {
      reply: "Scrolling to top.",
      label: "Scroll to top",
      keys: process.platform === "darwin" ? ["Meta", "ArrowUp"] : ["Control", "Home"],
    },
    "scroll to bottom": {
      reply: "Scrolling to bottom.",
      label: "Scroll to bottom",
      keys: process.platform === "darwin" ? ["Meta", "ArrowDown"] : ["Control", "End"],
    },
    "page down": { reply: "Paging down.", label: "Page Down", keys: ["PageDown"] },
    "page up": { reply: "Paging up.", label: "Page Up", keys: ["PageUp"] },
  };
  const shortcut = simpleShortcuts[lower];
  if (shortcut) {
    return {
      reply: shortcut.reply,
      actions: [
        {
          action: "key",
          label: shortcut.label,
          keys: shortcut.keys,
          risky: shortcut.risky === true,
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  const scrollMatch = lower.match(/^scroll\s+(up|down|left|right)(?:\s+(\d+))?$/);
  if (scrollMatch?.[1]) {
    const direction = scrollMatch[1] as "up" | "down" | "left" | "right";
    const amount = scrollMatch[2]
      ? Math.max(1, Math.min(20, Number.parseInt(scrollMatch[2], 10)))
      : 5;
    return {
      reply: `Scrolling ${direction}.`,
      actions: [
        {
          action: "scroll",
          label: `Scroll ${direction} (${amount})`,
          direction,
          amount,
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  if (lower === "next tab") {
    return {
      reply: "Switching to the next tab.",
      actions: [
        {
          action: "key",
          label: "Press Ctrl+Tab",
          keys: ["Control", "Tab"],
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  if (lower === "previous tab" || lower === "prev tab") {
    return {
      reply: "Switching to the previous tab.",
      actions: [
        {
          action: "key",
          label: "Press Ctrl+Shift+Tab",
          keys: ["Control", "Shift", "Tab"],
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  if (lower === "zoom in") {
    return {
      reply: "Zooming in.",
      actions: [
        {
          action: "key",
          label: "Zoom in",
          keys: [process.platform === "darwin" ? "Meta" : "Control", "Equal"],
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  if (lower === "zoom out") {
    return {
      reply: "Zooming out.",
      actions: [
        {
          action: "key",
          label: "Zoom out",
          keys: [process.platform === "darwin" ? "Meta" : "Control", "Minus"],
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  const pressMatch = normalized.match(/^press\s+([a-zA-Z0-9+_ -]{1,40})$/i);
  if (pressMatch?.[1]) {
    const parts = pressMatch[1]
      .split("+")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 1) {
      return {
        reply: `Pressing ${parts.join("+")}.`,
        actions: [
          {
            action: "key",
            label: `Press ${parts.join("+")}`,
            keys: parts,
            source: "instant",
            status: "planned",
          },
        ],
      };
    }
    if (parts[0]) {
      return {
        reply: `Pressing ${parts[0]}.`,
        actions: [
          {
            action: "key",
            label: `Press ${parts[0]}`,
            key: parts[0],
            source: "instant",
            status: "planned",
          },
        ],
      };
    }
  }

  const typeMatch = normalized.match(/^type\s+(.+)$/i);
  if (typeMatch?.[1]) {
    const textToType = typeMatch[1];
    return {
      reply: `Typing "${textToType.slice(0, 60)}".`,
      actions: [
        {
          action: "type",
          label: `Type "${textToType.slice(0, 48)}"`,
          text: textToType,
          risky: RISKY_TEXT_PATTERN.test(textToType),
          source: "instant",
          status: "planned",
        },
      ],
    };
  }

  const focusMatch = normalized.match(
    /^(?:open|focus(?:\s+on)?|switch\s+to|bring\s+up|show|activate)\s+(?:the\s+)?([a-zA-Z0-9._ -]{2,40}?)(?:\s+(?:window|app|application))?(?:\s+and\s+(?:focus(?:\s+on\s+it)?|bring\s+it\s+(?:up|to\s+(?:the\s+)?front)|raise\s+it))?[.!?]*$/i
  );
  if (focusMatch?.[1]) {
    const appName = focusMatch[1].trim();
    const isWindowFocusIntent =
      /^(?:focus|switch\s+to|bring\s+up|activate)\b/i.test(lower) ||
      /\b(?:window|app|application|focus(?:\s+on\s+it)?|bring\s+it)\b/i.test(lower);
    if (
      isWindowFocusIntent &&
      !/\b(?:and|then|settings|tab|link|file|folder|url|page|browser)\b/i.test(appName)
    ) {
      return {
        reply: `Focusing ${appName}.`,
        actions: [
          {
            action: "focus_app",
            label: `Focus ${appName}`,
            app: appName,
            raiseWindow: true,
            risky: false,
            source: "instant",
            status: "planned",
          },
        ],
      };
    }
  }

  return null;
}
