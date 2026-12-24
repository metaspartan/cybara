export interface SpeechRecognitionErrorDecision {
  fatal: boolean;
  shouldResume: boolean;
  message: string | null;
}

const FATAL_RECOGNITION_MESSAGES: Record<string, string> = {
  "not-allowed": "Microphone permission denied. Allow microphone access to use voice.",
  "service-not-allowed": "Speech recognition service is blocked by browser or OS permissions.",
  "audio-capture": "No microphone available for speech recognition.",
};

const FATAL_MICROPHONE_ERROR_NAMES = new Set([
  "NotAllowedError",
  "PermissionDeniedError",
  "NotFoundError",
  "DevicesNotFoundError",
  "SecurityError",
]);

export function classifySpeechRecognitionError(code?: string): SpeechRecognitionErrorDecision {
  const normalized = (code || "").trim().toLowerCase();
  const fatalMessage = FATAL_RECOGNITION_MESSAGES[normalized];
  if (fatalMessage) {
    return {
      fatal: true,
      shouldResume: false,
      message: fatalMessage,
    };
  }
  if (normalized === "aborted") {
    return {
      fatal: false,
      shouldResume: false,
      message: null,
    };
  }
  if (normalized === "no-speech") {
    return {
      fatal: false,
      shouldResume: true,
      message: null,
    };
  }
  return {
    fatal: false,
    shouldResume: true,
    message: normalized
      ? `Speech recognition error (${normalized})`
      : "Speech recognition failed unexpectedly",
  };
}

export function isFatalMicrophoneError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  return FATAL_MICROPHONE_ERROR_NAMES.has(name);
}
