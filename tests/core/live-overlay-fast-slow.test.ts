import { describe, expect, test } from "bun:test";
import {
  advanceActivePlan,
  buildFastActionPrompt,
  buildFastAnchorSelectPrompt,
  decideRoundPolicySpeed,
  extractFastAnchorsFromElements,
  parseFastAnchorSelection,
  summarizeTurnSpeedProfile,
} from "../../src/core/live-overlay-fast-slow";
import {
  buildVisionPlannerRequestBody,
  IncrementalPlannerStreamParser,
  parsePlannerOutputWithScale,
} from "../../src/core/live-overlay-planner";

describe("dual-speed fast-slow live overlay routing", () => {
  test("routes direct desktop actions to the fast policy without reasoning overhead", () => {
    const decision = decideRoundPolicySpeed({
      utterance: "Click the submit button",
      round: 1,
      maxRounds: 4,
      fastSlowEnabled: true,
      activePlan: [],
    });
    expect(decision.speed).toBe("fast");
    expect(decision.suppressReasoning).toBe(true);
    expect(decision.maxTokens).toBeLessThanOrEqual(128);
    expect(decision.vlmMaxWidth).toBe(640);
    expect(decision.jpegQuality).toBeLessThan(75);
    expect(decision.temperature).toBeLessThanOrEqual(0.1);
  });

  test("routes complex, risky, low-confidence, or stalled turns to the slow reasoning policy", () => {
    const complex = decideRoundPolicySpeed({
      utterance: "Compare the GPU pricing table across both tabs and summarize the best value",
      round: 1,
      maxRounds: 4,
      fastSlowEnabled: true,
      activePlan: [],
    });
    expect(complex.speed).toBe("slow");
    expect(complex.reason).toBe("complex_planning");

    const stalled = decideRoundPolicySpeed({
      utterance: "Click settings",
      round: 2,
      maxRounds: 4,
      fastSlowEnabled: true,
      activePlan: ["Click gear icon"],
      previousRoundStalled: true,
    });
    expect(stalled.speed).toBe("slow");
    expect(stalled.reason).toBe("stall_escalation");

    const lowConfidence = decideRoundPolicySpeed({
      utterance: "Click it",
      round: 1,
      maxRounds: 4,
      fastSlowEnabled: true,
      activePlan: [],
      decision: { used: true, model: "typesafe/kev-4b", elapsedMs: 12, confidence: 0.42 },
    });
    expect(lowConfidence.speed).toBe("slow");
    expect(lowConfidence.reason).toBe("low_confidence");
  });

  test("hands off slow-policy plans to fast rounds and advances completed steps", () => {
    const plan = advanceActivePlan([], 0, [
      "Click search bar",
      "Type GPU benchmark",
      "Press Enter",
    ]);
    expect(plan).toEqual(["Click search bar", "Type GPU benchmark", "Press Enter"]);

    const nextRoute = decideRoundPolicySpeed({
      utterance: "Research GPUs and compare benchmarks",
      round: 2,
      maxRounds: 4,
      fastSlowEnabled: true,
      activePlan: plan,
    });
    expect(nextRoute.speed).toBe("fast");
    expect(nextRoute.reason).toBe("guided_by_plan");

    const prompt = buildFastActionPrompt(
      "drive",
      6,
      { width: 1920, height: 1080, vlmWidth: 1280, vlmHeight: 720, elapsedMs: 12 },
      plan,
      2,
      4
    );
    expect(prompt).toContain("Active plan");
    expect(prompt).toContain("Click search bar");
    expect(prompt).toContain("escalate");

    expect(advanceActivePlan(plan, 1)).toEqual(["Type GPU benchmark", "Press Enter"]);
    expect(summarizeTurnSpeedProfile(2, 1)).toBe("hybrid");
    expect(summarizeTurnSpeedProfile(2, 0)).toBe("fast");
    expect(summarizeTurnSpeedProfile(0, 1)).toBe("slow");
  });

  test("parses NDJSON plan and escalate directives in both batch and incremental parsers", () => {
    const ndjson = [
      '{"type":"action","action":"click","label":"Focus search","x":640,"y":120}',
      '{"type":"plan","steps":["Type query","Press Enter"]}',
      '{"type":"done","reply":"Focused search bar.","done":false}',
    ].join("\n");

    const parsed = parsePlannerOutputWithScale(ndjson, 6, {
      vlmWidth: 1280,
      vlmHeight: 720,
      screenWidth: 2560,
      screenHeight: 1440,
    });
    expect(parsed.actions[0]?.x).toBe(1280);
    expect(parsed.actions[0]?.y).toBe(240);
    expect(parsed.plan).toEqual(["Type query", "Press Enter"]);
    expect(parsed.done).toBe(false);

    const streamParser = new IncrementalPlannerStreamParser({ maxSteps: 6 });
    streamParser.push('{"type":"escalate","reason":"Multiple matching buttons"}\n');
    const escalated = streamParser.finalize();
    expect(escalated.parsed.escalate).toBe(true);
    expect(escalated.parsed.escalateReason).toBe("Multiple matching buttons");
  });

  test("builds reasoning-suppressed request bodies for local and cloud vision providers", () => {
    const localBody = buildVisionPlannerRequestBody({
      providerType: "rad",
      model: "qwen4-35b-a3b",
      systemPrompt: "fast",
      userText: "click",
      screenshotBase64: "AAAA",
      maxTokens: 256,
      temperature: 0.05,
      suppressReasoning: true,
    });
    expect(localBody.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(localBody.max_tokens).toBe(256);

    const openaiBody = buildVisionPlannerRequestBody({
      providerType: "openai",
      model: "gpt-5.4",
      systemPrompt: "fast",
      userText: "click",
      screenshotBase64: "AAAA",
      suppressReasoning: true,
    });
    expect(openaiBody.reasoning_effort).toBe("low");
    expect(openaiBody.chat_template_kwargs).toBeUndefined();
  });

  test("extracts UI element anchors and resolves single-token anchor selections", () => {
    const anchors = extractFastAnchorsFromElements({
      elements: [
        { label: "Search", bounds: { x: 100, y: 40, width: 200, height: 36 } },
        { title: "Submit", rect: { left: 400, top: 300, w: 80, h: 32 } },
        { label: "Hidden", bounds: { x: 0, y: 0, width: 0, height: 0 } },
      ],
    });
    expect(anchors).toEqual([
      { id: 1, x: 200, y: 58, width: 200, height: 36, label: "Search" },
      { id: 2, x: 440, y: 316, width: 80, height: 32, label: "Submit" },
    ]);

    const prompt = buildFastAnchorSelectPrompt("Click Submit", anchors);
    expect(prompt.maxTokens).toBe(4);
    expect(prompt.userText).toContain("2:Submit@(440,316)");

    expect(parseFastAnchorSelection("2", anchors)?.label).toBe("Submit");
    expect(parseFastAnchorSelection('{"id": 1}', anchors)?.label).toBe("Search");
    expect(parseFastAnchorSelection("0", anchors)).toBeNull();
    expect(parseFastAnchorSelection("99", anchors)).toBeNull();
  });
});
