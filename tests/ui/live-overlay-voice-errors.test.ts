import { describe, expect, test } from "bun:test";
import {
  classifySpeechRecognitionError,
  isFatalMicrophoneError,
} from "../../ui/src/pages/live-overlay/voiceErrorPolicy";

describe("voiceErrorPolicy", () => {
  test("marks permission and audio-capture speech recognition errors as fatal without resume", () => {
    for (const code of ["not-allowed", "service-not-allowed", "audio-capture"]) {
      const decision = classifySpeechRecognitionError(code);
      expect(decision.fatal).toBe(true);
      expect(decision.shouldResume).toBe(false);
      expect(decision.message).toBeTruthy();
    }
  });

  test("handles benign no-speech and aborted events without error spam", () => {
    expect(classifySpeechRecognitionError("no-speech")).toEqual({
      fatal: false,
      shouldResume: true,
      message: null,
    });
    expect(classifySpeechRecognitionError("aborted")).toEqual({
      fatal: false,
      shouldResume: false,
      message: null,
    });
  });

  test("reports recoverable speech errors while allowing resume", () => {
    const decision = classifySpeechRecognitionError("network");
    expect(decision.fatal).toBe(false);
    expect(decision.shouldResume).toBe(true);
    expect(decision.message).toContain("network");
  });

  test("identifies fatal microphone getUserMedia errors", () => {
    expect(isFatalMicrophoneError({ name: "NotAllowedError" })).toBe(true);
    expect(isFatalMicrophoneError({ name: "PermissionDeniedError" })).toBe(true);
    expect(isFatalMicrophoneError({ name: "NotFoundError" })).toBe(true);
    expect(isFatalMicrophoneError({ name: "DevicesNotFoundError" })).toBe(true);
    expect(isFatalMicrophoneError({ name: "SecurityError" })).toBe(true);
    expect(isFatalMicrophoneError(new Error("codec unsupported"))).toBe(false);
    expect(isFatalMicrophoneError(null)).toBe(false);
  });
});
