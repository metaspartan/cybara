import type {
  LiveOverlayMode,
  OverlayDecisionTelemetry,
  OverlayScreenCapture,
} from "./live-overlay";

export type OverlayPolicySpeed = "fast" | "slow";
export type OverlayTurnSpeedProfile = "fast" | "slow" | "hybrid";

export interface FastSlowRoundDecision {
  speed: OverlayPolicySpeed;
  reason: string;
  maxTokens: number;
  temperature: number;
  suppressReasoning: boolean;
  vlmMaxWidth: number;
  jpegQuality: number;
}

export interface FastVisualAnchor {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
}

const VISUAL_QUERY_PATTERN =
  /\b(what\s+(do|can)\s+you\s+see|what(?:'s|\s+is)\s+on\s+(?:my|the)\s+screen|describe\s+(?:what|the\s+screen|this)|what\s+is\s+(?:this|shown|displayed|happening|open)|read\s+(?:this|the\s+screen|that)|tell\s+me\s+what\s+(?:you\s+see|is\s+on)|can\s+you\s+see)\b/i;

const COMPLEX_TASK_PATTERN =
  /\b(compare|analy[sz]e|research|debug|investigate|refactor|summarize|explain why|figure out|if\s+.+\s+then|fill out|multi-?step|organize all|audit|review)\b/i;

const DIRECT_UI_ACTION_PATTERN =
  /^(click|tap|press|open|close|type|enter|search|scroll|go to|navigate|switch|select|toggle|mute|unmute|play|pause|refresh|reload|zoom|copy|paste|back|forward|minimize|maximize)\b/i;

const SLOW_DECISION: FastSlowRoundDecision = {
  speed: "slow",
  reason: "slow_reasoning",
  maxTokens: 768,
  temperature: 0.15,
  suppressReasoning: false,
  vlmMaxWidth: 960,
  jpegQuality: 76,
};

const VISUAL_QA_DECISION: FastSlowRoundDecision = {
  speed: "slow",
  reason: "visual_question",
  maxTokens: 320,
  temperature: 0.15,
  suppressReasoning: true,
  vlmMaxWidth: 768,
  jpegQuality: 72,
};

const FAST_DECISION: FastSlowRoundDecision = {
  speed: "fast",
  reason: "direct_fast_action",
  maxTokens: 128,
  temperature: 0.0,
  suppressReasoning: true,
  vlmMaxWidth: 640,
  jpegQuality: 65,
};

export function decideRoundPolicySpeed(input: {
  utterance: string;
  round: number;
  maxRounds: number;
  fastSlowEnabled: boolean;
  activePlan: readonly string[];
  decision?: OverlayDecisionTelemetry;
  previousRoundFailed?: boolean;
  previousRoundStalled?: boolean;
  forceSlow?: boolean;
}): FastSlowRoundDecision {
  if (!input.fastSlowEnabled || input.forceSlow) {
    return { ...SLOW_DECISION, reason: input.forceSlow ? "escalated" : "routing_disabled" };
  }

  if (input.previousRoundFailed) {
    return { ...SLOW_DECISION, reason: "failure_escalation" };
  }

  if (input.previousRoundStalled) {
    return { ...SLOW_DECISION, reason: "stall_escalation" };
  }

  if (input.activePlan.length > 0) {
    return { ...FAST_DECISION, reason: "guided_by_plan" };
  }

  if (input.decision?.riskLevel === "confirm" || input.decision?.riskLevel === "block") {
    return { ...SLOW_DECISION, reason: "risk_review" };
  }

  if (
    typeof input.decision?.confidence === "number" &&
    Number.isFinite(input.decision.confidence) &&
    input.decision.confidence < 0.62
  ) {
    return { ...SLOW_DECISION, reason: "low_confidence" };
  }

  const trimmed = input.utterance.trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  if (VISUAL_QUERY_PATTERN.test(trimmed)) {
    return { ...VISUAL_QA_DECISION };
  }
  if (COMPLEX_TASK_PATTERN.test(trimmed) || wordCount > 18) {
    return { ...SLOW_DECISION, reason: "complex_planning" };
  }

  if (DIRECT_UI_ACTION_PATTERN.test(trimmed) || wordCount <= 12) {
    return { ...FAST_DECISION, reason: "direct_fast_action" };
  }

  return input.round > 1
    ? { ...FAST_DECISION, reason: "followup_fast_action" }
    : { ...SLOW_DECISION, reason: "initial_deliberation" };
}

export function advanceActivePlan(
  activePlan: readonly string[],
  executedCount: number,
  replacementPlan?: readonly string[]
): string[] {
  if (replacementPlan && replacementPlan.length > 0) {
    return replacementPlan
      .map((step) => step.trim())
      .filter((step) => step.length > 0)
      .slice(0, 6);
  }
  if (executedCount <= 0 || activePlan.length === 0) {
    return [...activePlan];
  }
  return activePlan.slice(Math.min(executedCount, activePlan.length));
}

export function summarizeTurnSpeedProfile(
  fastRounds: number,
  slowRounds: number
): OverlayTurnSpeedProfile {
  if (fastRounds > 0 && slowRounds > 0) return "hybrid";
  if (fastRounds > 0) return "fast";
  return "slow";
}

export function buildFastActionPrompt(
  mode: LiveOverlayMode,
  maxSteps: number,
  screen: OverlayScreenCapture | null,
  activePlan: readonly string[],
  round = 1,
  maxRounds = 1
): string {
  const w = screen?.vlmWidth || screen?.width;
  const h = screen?.vlmHeight || screen?.height;
  const dims = w && h ? `Coords: 0..${w} x 0..${h}.` : "Prefer keyboard/scroll actions.";
  const planLine =
    activePlan.length > 0
      ? `Active plan (execute step 1 now): ${activePlan.map((step, i) => `${i + 1}) ${step}`).join(" | ")}`
      : "";
  return [
    `Fast single-pass desktop controller (${mode}, max ${Math.min(maxSteps, 3)} actions, round ${round}/${maxRounds}). ${dims}`,
    planLine,
    "Output ONLY raw NDJSON lines, zero prose, zero reasoning:",
    '{"type":"action","action":"click|double_click|right_click|move|type|key|hotkey|scroll|wait|focus_app","label":"short","app":"","x":640,"y":360,"text":"","keys":[],"direction":"down","amount":5,"risky":false}',
    '{"type":"done","reply":"<=12 words","done":true}',
    'If ambiguous or complex, emit ONLY: {"type":"escalate","reason":"brief reason"}',
  ]
    .filter(Boolean)
    .join("\n");
}

function readNumericField(record: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

export function extractFastAnchorsFromElements(
  elements: unknown,
  maxAnchors = 16
): FastVisualAnchor[] {
  const rawList: unknown[] = Array.isArray(elements)
    ? elements
    : elements && typeof elements === "object"
      ? Array.isArray((elements as Record<string, unknown>).elements)
        ? ((elements as Record<string, unknown>).elements as unknown[])
        : Array.isArray((elements as Record<string, unknown>).items)
          ? ((elements as Record<string, unknown>).items as unknown[])
          : []
      : [];
  const anchors: FastVisualAnchor[] = [];
  for (const entry of rawList) {
    if (anchors.length >= maxAnchors) break;
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const bounds =
      record.bounds && typeof record.bounds === "object"
        ? (record.bounds as Record<string, unknown>)
        : record.rect && typeof record.rect === "object"
          ? (record.rect as Record<string, unknown>)
          : record;
    const x = readNumericField(bounds, ["x", "left"]);
    const y = readNumericField(bounds, ["y", "top"]);
    const width = readNumericField(bounds, ["width", "w"]);
    const height = readNumericField(bounds, ["height", "h"]);
    if (x === null || y === null || width === null || height === null) continue;
    if (width <= 0 || height <= 0) continue;
    const labelRaw = record.label ?? record.title ?? record.name ?? record.text;
    const label =
      typeof labelRaw === "string" && labelRaw.trim() ? labelRaw.trim().slice(0, 48) : undefined;
    anchors.push({
      id: anchors.length + 1,
      x: Math.round(x + width / 2),
      y: Math.round(y + height / 2),
      width: Math.round(width),
      height: Math.round(height),
      label,
    });
  }
  return anchors;
}

export function buildFastAnchorSelectPrompt(
  utterance: string,
  anchors: readonly FastVisualAnchor[]
): {
  systemPrompt: string;
  userText: string;
  maxTokens: number;
} {
  const summary = anchors
    .map((anchor) =>
      anchor.label
        ? `${anchor.id}:${anchor.label}@(${anchor.x},${anchor.y})`
        : `${anchor.id}:(${anchor.x},${anchor.y})`
    )
    .join(" ");
  return {
    systemPrompt:
      "Reply with ONLY the single integer anchor ID to click for the user goal, or 0 if none match. Nothing else.",
    userText: `Goal: ${utterance.trim()}\nAnchors: ${summary}\nID:`,
    maxTokens: 4,
  };
}

export function parseFastAnchorSelection(
  raw: string,
  anchors: readonly FastVisualAnchor[]
): FastVisualAnchor | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const jsonMatch = trimmed.match(/"id"\s*:\s*(\d+)/);
  const directMatch = trimmed.match(/^\[?\s*(\d+)\s*\]?$/);
  const parsed = jsonMatch
    ? Number.parseInt(jsonMatch[1] ?? "", 10)
    : directMatch
      ? Number.parseInt(directMatch[1] ?? "", 10)
      : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return anchors.find((anchor) => anchor.id === parsed) ?? null;
}
