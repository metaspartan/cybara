import { describe, expect, test } from "bun:test";
import sharp from "sharp";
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
  isDegenerateModelReply,
  parsePlannerOutputWithScale,
} from "../../src/core/live-overlay-planner";
import { encodeVlmRoiCrop } from "../../src/core/live-overlay-stream";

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

  test("crops localized changedRect ROI and rescales ROI coordinates back to full screen space", async () => {
    const png = await sharp({
      create: { width: 1920, height: 1080, channels: 3, background: { r: 16, g: 16, b: 20 } },
    })
      .png()
      .toBuffer();

    const roi = await encodeVlmRoiCrop(
      png,
      1920,
      1080,
      { x: 1200, y: 500, width: 120, height: 80 },
      384,
      65,
      96
    );
    expect(roi).not.toBeNull();
    expect(roi?.roiOffsetX).toBe(1104);
    expect(roi?.roiOffsetY).toBe(404);
    expect(roi?.roiScreenWidth).toBe(312);
    expect(roi?.roiScreenHeight).toBe(272);
    expect(roi?.width).toBeLessThanOrEqual(384);

    const parsed = parsePlannerOutputWithScale(
      '{"type":"action","action":"click","label":"Hit target","x":156,"y":136}',
      4,
      {
        vlmWidth: roi?.width ?? 312,
        vlmHeight: roi?.height ?? 272,
        screenWidth: 1920,
        screenHeight: 1080,
        roiOffsetX: roi?.roiOffsetX,
        roiOffsetY: roi?.roiOffsetY,
        roiScreenWidth: roi?.roiScreenWidth,
        roiScreenHeight: roi?.roiScreenHeight,
      }
    );
    expect(parsed.actions[0]?.x).toBe(1260);
    expect(parsed.actions[0]?.y).toBe(540);

    const tooLarge = await encodeVlmRoiCrop(png, 1920, 1080, {
      x: 0,
      y: 0,
      width: 1800,
      height: 1000,
    });
    expect(tooLarge).toBeNull();
  });

  test("routes visual questions away from fast-action mode and catches degenerate gibberish", () => {
    const qa = decideRoundPolicySpeed({
      utterance: "what do you see?",
      round: 1,
      maxRounds: 4,
      fastSlowEnabled: true,
      activePlan: [],
    });
    expect(qa.speed).toBe("slow");
    expect(qa.reason).toBe("visual_question");
    expect(qa.maxTokens).toBeGreaterThanOrEqual(256);

    const parsedPseudo = parsePlannerOutputWithScale(
      '{"type":"action","action":"screenshot","label":"screenshot"}\n{"type":"done","reply":"You have a terminal open.","done":true}',
      4
    );
    expect(parsedPseudo.actions).toHaveLength(0);
    expect(parsedPseudo.reply).toBe("You have a terminal open.");

    const parsedTruncated = parsePlannerOutputWithScale(
      '{"type":"done","reply":"I see a code editor and a dashboard.","do',
      4
    );
    expect(parsedTruncated.reply).toBe("I see a code editor and a dashboard.");

    expect(
      isDegenerateModelReply(
        "_byKeyargsKeyargsargsangangangangKeyang_byangargs_byKeyangKeyangargsKeyKeyKey updateKey update_byangKeyargsKeyangargs"
      )
    ).toBe(true);
    expect(
      isDegenerateModelReply(
        "90s+ C++ (with a side of C) (C++) 90s+ C++ (with a side of C) (C++) 90s+ C++ (with a side of C) (C++)"
      )
    ).toBe(true);
    expect(
      isDegenerateModelReply(
        "I see Cybara open on the left side of your screen with a terminal showing passing tests."
      )
    ).toBe(false);
  });
});
