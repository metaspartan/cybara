import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  formatClarifyAnswer,
  isLatestClarifiableMessage,
  mobileClarifyQuestion,
} from "../../../apps/mobile/src/lib/chat-format";
import { MobileChatScrollController } from "../../../apps/mobile/src/lib/chat-scroll";

const mobileSrc = fileURLToPath(new URL("../../../apps/mobile/src", import.meta.url));
const read = (rel: string) => readFileSync(`${mobileSrc}/${rel}`, "utf8");

describe("mobile clarify question", () => {
  test("parses a completed clarify tool call into an interactive question", () => {
    const question = mobileClarifyQuestion({
      toolCalls: [
        { id: "t1", name: "read", status: "completed" },
        {
          id: "t2",
          name: "clarify",
          status: "completed",
          result: {
            question: "Which topic should I research?",
            header: "Topic",
            multiSelect: true,
            options: [
              { label: "Bun.spawn", description: "Process launching" },
              { label: "Bun.sleep" },
              { label: "Bun.sleep" },
              { label: "   " },
            ],
          },
        },
      ],
    });
    expect(question).toEqual({
      question: "Which topic should I research?",
      header: "Topic",
      multiSelect: true,
      options: [
        { label: "Bun.spawn", description: "Process launching" },
        { label: "Bun.sleep", description: undefined },
      ],
    });
  });

  test("parses JSON-stringified result, falls back to arguments, and prefers the latest clarify call", () => {
    const fromJson = mobileClarifyQuestion({
      toolCalls: [
        {
          id: "t1",
          name: "clarify",
          status: "completed",
          result: JSON.stringify({
            question: "Old question?",
            options: [{ label: "Old" }],
          }),
        },
        {
          id: "t2",
          name: "clarify",
          status: "completed",
          result: JSON.stringify({
            question: "Deploy to staging or production?",
            header: "Target",
            options: [{ label: "Staging" }, { label: "Production" }],
          }),
        },
      ],
    });
    expect(fromJson).toEqual({
      question: "Deploy to staging or production?",
      header: "Target",
      multiSelect: false,
      options: [
        { label: "Staging", description: undefined },
        { label: "Production", description: undefined },
      ],
    });

    const fromArgs = mobileClarifyQuestion({
      toolCalls: [
        {
          id: "t3",
          name: "clarify",
          status: "running",
          arguments: {
            question: "Keep existing database?",
            options: [{ label: "Yes" }, { label: "Reset" }],
          },
        } as unknown as NonNullable<
          Parameters<typeof mobileClarifyQuestion>[0]["toolCalls"]
        >[number],
      ],
    });
    expect(fromArgs?.question).toBe("Keep existing database?");
    expect(fromArgs?.options.map((option) => option.label)).toEqual(["Yes", "Reset"]);
  });

  test("returns null for failed, missing, or empty clarify calls", () => {
    expect(
      mobileClarifyQuestion({
        toolCalls: [{ id: "t1", name: "clarify", status: "failed", result: { question: "x" } }],
      })
    ).toBeNull();
    expect(
      mobileClarifyQuestion({
        toolCalls: [{ id: "t1", name: "clarify", status: "completed", result: { question: "  " } }],
      })
    ).toBeNull();
    expect(mobileClarifyQuestion({ toolCalls: undefined })).toBeNull();
    expect(mobileClarifyQuestion({ toolCalls: [] })).toBeNull();
  });

  test("only keeps clarify interactive when the assistant message is the final idle message", () => {
    const idleTranscript = [
      { id: "m1", role: "user" },
      { id: "m2", role: "assistant" },
    ];
    expect(isLatestClarifiableMessage(idleTranscript, "m2", false)).toBe(true);
    expect(isLatestClarifiableMessage(idleTranscript, "m2", true)).toBe(false);

    const answeredTranscript = [
      { id: "m1", role: "user" },
      { id: "m2", role: "assistant" },
      { id: "m3", role: "user" },
    ];
    expect(isLatestClarifiableMessage(answeredTranscript, "m2", false)).toBe(false);
  });

  test("formats clarify answers preserving option order and prioritizing custom text", () => {
    const question = {
      question: "Pick targets",
      multiSelect: true,
      options: [{ label: "iOS" }, { label: "Android" }, { label: "macOS" }],
    };
    expect(formatClarifyAnswer(question, new Set(["macOS", "iOS"]), "")).toBe("iOS, macOS");
    expect(formatClarifyAnswer(question, new Set(["iOS"]), "  Web only  ")).toBe("Web only");
  });

  test("scroll controller notifies following changes for the floating Latest jump pill", () => {
    const states: boolean[] = [];
    const controller = new MobileChatScrollController(
      () => {},
      {
        request: (cb) => {
          cb();
          return 1;
        },
        cancel: () => {},
      },
      (following) => states.push(following)
    );
    controller.onScrollBeginDrag();
    controller.onScrollEndDrag({
      nativeEvent: {
        contentOffset: { y: 100 },
        contentSize: { height: 2000 },
        layoutMeasurement: { height: 600 },
      },
    });
    controller.followLatest();
    expect(states).toEqual([false, true]);
  });

  test("clarify answers route through the full mobile chat send pipeline with theme accent", () => {
    const chatSrc = read("screens/dashboardChat.tsx");
    const detailSrc = read("screens/dashboardSessionDetail.tsx");
    expect(chatSrc).toContain("accentColor = colors.cyan");
    expect(chatSrc).toContain("styles.clarifyCard");
    expect(chatSrc).toContain("styles.clarifyErrorText");
    expect(detailSrc).toContain("pendingClarifyOverrideRef.current = trimmed;");
    expect(detailSrc).toContain("await sendMessage();");
    expect(detailSrc).toContain("isLatestClarifiableMessage(");
    expect(detailSrc).toContain('accessibilityLabel="Jump to latest message"');
  });
});
