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
}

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
};

const FAST_DECISION: FastSlowRoundDecision = {
  speed: "fast",
  reason: "direct_fast_action",
  maxTokens: 256,
  temperature: 0.05,
  suppressReasoning: true,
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
    '{"type":"action","action":"click|double_click|right_click|move|type|key|hotkey|scroll|wait","label":"short","x":640,"y":360,"text":"","keys":[],"direction":"down","amount":5,"risky":false}',
    '{"type":"done","reply":"<=12 words","done":true}',
    'If ambiguous or complex, emit ONLY: {"type":"escalate","reason":"brief reason"}',
  ]
    .filter(Boolean)
    .join("\n");
}
