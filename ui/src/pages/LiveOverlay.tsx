import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { chatApi } from "@/lib/api";
import {
  liveOverlayApi,
  type LiveOverlayMode,
  type LiveOverlaySettingsResponse,
  type LiveOverlayStateResponse,
  type OverlayTurnRecord,
} from "@/lib/api/live-overlay";
import {
  audioBlobToBase64,
  audioBlobToLocalPcm,
  preferredRecordingMimeType,
} from "@/lib/audioTranscription";
import { apiFetch } from "@/lib/auth";
import { loadAuthenticatedAudioSource } from "@/lib/authenticatedMedia";
import { isTauriDesktopRuntime } from "@/lib/desktopHost";
import { startNativeAudioRecording, stopNativeAudioRecording } from "@/lib/nativeDesktopAudio";
import {
  closeLiveOverlayWindow,
  isLiveOverlayWindow,
  isMainWindowMinimized,
  minimizeMainWindow,
  restoreMainWindow,
  setLiveOverlaySizeMode,
  startLiveOverlayDrag,
  watchLiveOverlayMove,
} from "@/lib/tauriLiveOverlay";
import { cn } from "@/lib/utils";
import {
  canUseNativeSpeechRecognition,
  normalizeDictationMode,
  resolveDictationRuntime,
  type SpeechRecognitionLike,
  type SpeechRecognitionWindow,
} from "@/pages/chat/chatModel";
import { nextVoiceActivityState } from "@/pages/voice/voiceActivity";
import {
  AlertTriangle,
  AudioLines,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  GripVertical,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MousePointerClick,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from "react";

function buildMediaPreviewUrl(filePath?: string | null): string | null {
  if (!filePath) return null;
  return `/api/media?path=${encodeURIComponent(filePath)}`;
}

const MODE_META: ReadonlyArray<{
  id: LiveOverlayMode;
  label: string;
  short: string;
  hint: string;
}> = [
  { id: "dry-run", label: "Dry-run", short: "Dry", hint: "Plan & preview without clicking" },
  { id: "guide", label: "Guide", short: "Guide", hint: "Point & explain without acting" },
  { id: "drive", label: "Drive", short: "Drive", hint: "Execute approved actions on desktop" },
];

function nextModeInCycle(current: LiveOverlayMode): LiveOverlayMode {
  if (current === "dry-run") return "guide";
  if (current === "guide") return "drive";
  return "dry-run";
}

function readInitialExpandedOverride(floatingWindow: boolean): boolean | null {
  if (typeof window === "undefined") return floatingWindow ? false : null;
  const params = new URLSearchParams(window.location.search);
  if (params.has("expanded")) return true;
  if (params.has("compact")) return false;
  return floatingWindow ? false : null;
}

export function LiveOverlay({
  onOpenSettings,
}: {
  onOpenSettings?: () => void;
} = {}): ReactElement {
  const floatingWindow = isLiveOverlayWindow();
  const initialOverride = useMemo(
    () => readInitialExpandedOverride(floatingWindow),
    [floatingWindow]
  );

  const [configData, setConfigData] = useState<LiveOverlaySettingsResponse | null>(null);
  const [stateData, setStateData] = useState<LiveOverlayStateResponse | null>(null);
  const [mode, setMode] = useState<LiveOverlayMode>("dry-run");
  const [speakReplies, setSpeakReplies] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [expanded, setExpanded] = useState<boolean>(initialOverride ?? false);
  const [mainMinimized, setMainMinimized] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [sttProvider, setSttProvider] = useState<string | undefined>(undefined);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const nativeRecorderActiveRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const levelFrameRef = useRef<number | null>(null);
  const speechDetectedRef = useRef(false);
  const silenceStartedRef = useRef<number | null>(null);
  const recordingStartedRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioRevokeRef = useRef<(() => void) | null>(null);
  const lastEscAtRef = useRef<number>(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const handsFreeRef = useRef(false);
  const submittingRef = useRef(false);
  const speakingRef = useRef(false);
  const startListeningRef = useRef<() => Promise<void>>(async () => undefined);
  const hasInitializedExpandedRef = useRef(initialOverride !== null);

  handsFreeRef.current = handsFree;
  submittingRef.current = submitting;
  speakingRef.current = speaking;

  useEffect(() => {
    if (!floatingWindow) return;
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    const root = document.getElementById("root");
    if (root) root.style.background = "transparent";
    const unwatch = watchLiveOverlayMove();
    void isMainWindowMinimized().then(setMainMinimized);
    return () => {
      unwatch();
    };
  }, [floatingWindow]);

  const refreshAll = useCallback(async () => {
    const [settingsRes, stateRes, speechRes] = await Promise.all([
      liveOverlayApi.getSettings(),
      liveOverlayApi.getState(),
      chatApi.getSpeechStatus().catch(() => null),
    ]);
    if (settingsRes.success && settingsRes.data) {
      setConfigData(settingsRes.data);
      setMode(settingsRes.data.settings.mode);
      setSpeakReplies(settingsRes.data.settings.speakReplies);
      setHandsFree(settingsRes.data.settings.handsFreeEnabled);
      handsFreeRef.current = settingsRes.data.settings.handsFreeEnabled;
      if (!hasInitializedExpandedRef.current) {
        hasInitializedExpandedRef.current = true;
        setExpanded(!settingsRes.data.settings.compactByDefault);
      }
    }
    if (stateRes.success && stateRes.data) {
      setStateData(stateRes.data);
    }
    if (speechRes?.success && speechRes.data) {
      setSttProvider(speechRes.data.settings?.sttProvider);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const pendingConfirmation = stateData?.pendingConfirmation ?? null;

  useEffect(() => {
    if (!floatingWindow) return;
    const sizeMode = expanded ? "expanded" : pendingConfirmation ? "compact-confirm" : "compact";
    void setLiveOverlaySizeMode(sizeMode);
  }, [expanded, floatingWindow, pendingConfirmation]);

  const latestTurn: OverlayTurnRecord | null = stateData?.turns[0] ?? null;
  const activeScreenshotPath =
    latestTurn?.screenshotPath ?? stateData?.latestScreenshotPath ?? null;

  useEffect(() => {
    const url = buildMediaPreviewUrl(activeScreenshotPath);
    if (!url) {
      setPreviewBlobUrl(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    const controller = new AbortController();
    apiFetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewBlobUrl(objectUrl);
      })
      .catch(() => {
        if (active) setPreviewBlobUrl(null);
      });
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeScreenshotPath]);

  const stopLevelMeter = useCallback(() => {
    if (levelFrameRef.current !== null) cancelAnimationFrame(levelFrameRef.current);
    levelFrameRef.current = null;
    void audioContextRef.current?.close().catch(() => undefined);
    audioContextRef.current = null;
    setAudioLevel(0);
  }, []);

  const stopPlayback = useCallback(() => {
    audioRef.current?.pause();
    audioRef.current = null;
    audioRevokeRef.current?.();
    audioRevokeRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
    speakingRef.current = false;
  }, []);

  const scheduleHandsFreeResume = useCallback((delayMs: number) => {
    window.setTimeout(() => {
      if (handsFreeRef.current && !submittingRef.current && !speakingRef.current) {
        void startListeningRef.current();
      }
    }, delayMs);
  }, []);

  const speakText = useCallback(
    async (text: string): Promise<void> => {
      const trimmed = text.trim();
      if (!trimmed) {
        scheduleHandsFreeResume(220);
        return;
      }
      stopPlayback();
      setSpeaking(true);
      speakingRef.current = true;
      try {
        const result = await chatApi.synthesizeSpeech({ text: trimmed });
        if (result.success && result.data?.audioPath) {
          const loaded = await loadAuthenticatedAudioSource(
            `/api/media?path=${encodeURIComponent(result.data.audioPath)}`
          );
          const audio = new Audio(loaded.src);
          audioRef.current = audio;
          audioRevokeRef.current = loaded.revoke ?? null;
          await new Promise<void>((resolve) => {
            const finish = () => {
              if (audioRef.current === audio) {
                audioRef.current = null;
                audioRevokeRef.current?.();
                audioRevokeRef.current = null;
              }
              setSpeaking(false);
              speakingRef.current = false;
              resolve();
            };
            audio.addEventListener("ended", finish, { once: true });
            audio.addEventListener("error", finish, { once: true });
            void audio.play().catch(finish);
          });
          scheduleHandsFreeResume(220);
          return;
        }
      } catch {
        void 0;
      }

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        await new Promise<void>((resolve) => {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(trimmed);
          const done = () => {
            setSpeaking(false);
            speakingRef.current = false;
            resolve();
          };
          utterance.onend = done;
          utterance.onerror = done;
          window.speechSynthesis.speak(utterance);
        });
      } else {
        setSpeaking(false);
        speakingRef.current = false;
      }
      scheduleHandsFreeResume(220);
    },
    [scheduleHandsFreeResume, stopPlayback]
  );

  const stopVoiceCapture = useCallback(() => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    if (nativeRecorderActiveRef.current) {
      nativeRecorderActiveRef.current = false;
      void stopNativeAudioRecording().catch(() => undefined);
    }
    for (const track of streamRef.current?.getTracks() || []) track.stop();
    streamRef.current = null;
    stopLevelMeter();
    setListening(false);
    setInterimTranscript("");
  }, [stopLevelMeter]);

  const handleStop = useCallback(async () => {
    handsFreeRef.current = false;
    setHandsFree(false);
    stopVoiceCapture();
    stopPlayback();
    const res = await liveOverlayApi.stop();
    if (res.success && res.data) {
      setStateData(res.data);
    }
    setSubmitting(false);
    submittingRef.current = false;
  }, [stopPlayback, stopVoiceCapture]);

  const submitUtterance = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || submittingRef.current) return;
      setSubmitting(true);
      submittingRef.current = true;
      setErrorText(null);
      try {
        const res = await liveOverlayApi.runTurn({ text, mode });
        if (!res.success || !res.data) {
          setErrorText(res.error || "Overlay turn failed");
          scheduleHandsFreeResume(450);
          return;
        }
        setStateData(res.data.state);
        setPrompt("");
        if (speakReplies && res.data.turn.reply) {
          await speakText(res.data.turn.reply);
        } else {
          scheduleHandsFreeResume(260);
        }
      } catch (error) {
        setErrorText(error instanceof Error ? error.message : String(error));
        scheduleHandsFreeResume(450);
      } finally {
        setSubmitting(false);
        submittingRef.current = false;
      }
    },
    [mode, scheduleHandsFreeResume, speakReplies, speakText]
  );

  const startLevelMeter = useCallback((stream: MediaStream, autoStopOnSilence: boolean) => {
    try {
      const context = new AudioContext();
      audioContextRef.current = context;
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) {
          const centered = (sample - 128) / 128;
          sum += centered * centered;
        }
        const rms = Math.sqrt(sum / samples.length);
        setAudioLevel(Math.min(1, rms * 5));
        if (autoStopOnSilence && recorderRef.current?.state === "recording") {
          const now = performance.now();
          const activity = nextVoiceActivityState({
            rms,
            now,
            recordingStartedAt: recordingStartedRef.current,
            speechDetected: speechDetectedRef.current,
            silenceStartedAt: silenceStartedRef.current,
            silenceDurationMs: 1_100,
            noSpeechTimeoutMs: 12_000,
          });
          speechDetectedRef.current = activity.speechDetected;
          silenceStartedRef.current = activity.silenceStartedAt;
          if (activity.shouldStop) {
            recorderRef.current.stop();
          }
        }
        levelFrameRef.current = requestAnimationFrame(tick);
      };
      levelFrameRef.current = requestAnimationFrame(tick);
    } catch {
      setAudioLevel(0.35);
    }
  }, []);

  const speechWindow = (typeof window !== "undefined" ? window : {}) as SpeechRecognitionWindow;
  const SpeechCtor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
  const dictationRuntime = resolveDictationRuntime(normalizeDictationMode(sttProvider), {
    nativeRecognition: canUseNativeSpeechRecognition(!!SpeechCtor, isTauriDesktopRuntime()),
    nativeRecorder: isTauriDesktopRuntime(),
    mediaRecorder: typeof MediaRecorder !== "undefined",
    microphone: typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia,
  });

  const finishNativeRecording = useCallback(async () => {
    nativeRecorderActiveRef.current = false;
    setListening(false);
    try {
      const recording = await stopNativeAudioRecording();
      const result = await chatApi.dictate({
        ...recording,
        provider: dictationRuntime.serverProvider || undefined,
      });
      if (!result.success || !result.data?.text) {
        throw new Error(result.error || "Transcription failed");
      }
      await submitUtterance(result.data.text);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "Transcription failed");
    }
  }, [dictationRuntime.serverProvider, submitUtterance]);

  const startListening = useCallback(async () => {
    if (
      recorderRef.current?.state === "recording" ||
      recognitionRef.current ||
      nativeRecorderActiveRef.current ||
      submittingRef.current ||
      speakingRef.current
    ) {
      return;
    }
    setErrorText(null);
    stopPlayback();

    const canUseMediaVad =
      typeof navigator !== "undefined" &&
      !!navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== "undefined";

    if (canUseMediaVad && (handsFreeRef.current || dictationRuntime.engine === "recording")) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;
        chunksRef.current = [];
        speechDetectedRef.current = false;
        silenceStartedRef.current = null;
        recordingStartedRef.current = performance.now();
        startLevelMeter(stream, handsFreeRef.current);
        const mimeType = preferredRecordingMimeType();
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
        recorderRef.current = recorder;
        recorder.addEventListener("dataavailable", (event) => {
          if (event.data.size > 0) chunksRef.current.push(event.data);
        });
        recorder.addEventListener("stop", async () => {
          for (const track of stream.getTracks()) track.stop();
          streamRef.current = null;
          recorderRef.current = null;
          stopLevelMeter();
          setListening(false);
          const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
          if (handsFreeRef.current && !speechDetectedRef.current) {
            scheduleHandsFreeResume(150);
            return;
          }
          if (blob.size < 256) {
            scheduleHandsFreeResume(200);
            return;
          }
          try {
            const local = dictationRuntime.serverProvider === "local";
            const payload = local
              ? await audioBlobToLocalPcm(blob)
              : {
                  audioBase64: await audioBlobToBase64(blob),
                  mimeType: blob.type,
                  fileName: "overlay-voice.webm",
                };
            const result = await chatApi.dictate({
              ...payload,
              provider: dictationRuntime.serverProvider || undefined,
            });
            if (!result.success || !result.data?.text?.trim()) {
              scheduleHandsFreeResume(250);
              return;
            }
            setPrompt(result.data.text.trim());
            await submitUtterance(result.data.text.trim());
          } catch (error) {
            setErrorText(error instanceof Error ? error.message : "Voice transcription failed");
            scheduleHandsFreeResume(500);
          }
        });
        recorder.start();
        setListening(true);
        return;
      } catch (error) {
        if (!SpeechCtor) {
          setErrorText(error instanceof Error ? error.message : "Microphone access failed");
          handsFreeRef.current = false;
          setHandsFree(false);
          return;
        }
      }
    }

    if (SpeechCtor) {
      const recognition = new SpeechCtor();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = "en-US";
      recognition.onresult = (event) => {
        let combined = "";
        let isFinal = false;
        const results = event.results ?? [];
        for (let i = 0; i < results.length; i += 1) {
          const segment = results[i] as { isFinal?: boolean; 0?: { transcript?: string } };
          if (!segment) continue;
          combined += segment[0]?.transcript || "";
          if (segment.isFinal) isFinal = true;
        }
        setInterimTranscript(combined);
        setPrompt(combined);
        if (isFinal && combined.trim()) {
          recognitionRef.current = null;
          setListening(false);
          setInterimTranscript("");
          void submitUtterance(combined.trim());
        }
      };
      recognition.onerror = () => {
        recognitionRef.current = null;
        setListening(false);
        setInterimTranscript("");
        if (handsFreeRef.current) scheduleHandsFreeResume(600);
      };
      recognition.onend = () => {
        recognitionRef.current = null;
        setListening(false);
        if (handsFreeRef.current && !submittingRef.current && !speakingRef.current) {
          scheduleHandsFreeResume(250);
        }
      };
      recognitionRef.current = recognition;
      setListening(true);
      recognition.start();
      return;
    }

    if (isTauriDesktopRuntime()) {
      try {
        await startNativeAudioRecording();
        nativeRecorderActiveRef.current = true;
        setListening(true);
      } catch (error) {
        setErrorText(error instanceof Error ? error.message : "Desktop microphone failed");
      }
      return;
    }

    setErrorText("Microphone speech input is unavailable here; type your command instead.");
    setExpanded(true);
    inputRef.current?.focus();
  }, [
    SpeechCtor,
    dictationRuntime.engine,
    dictationRuntime.serverProvider,
    scheduleHandsFreeResume,
    startLevelMeter,
    stopLevelMeter,
    stopPlayback,
    submitUtterance,
  ]);

  startListeningRef.current = startListening;

  const toggleVoice = useCallback(() => {
    if (listening) {
      if (nativeRecorderActiveRef.current) {
        void finishNativeRecording();
        return;
      }
      if (recorderRef.current && recorderRef.current.state === "recording") {
        speechDetectedRef.current = true;
        recorderRef.current.stop();
        return;
      }
      stopVoiceCapture();
      return;
    }
    void startListening();
  }, [finishNativeRecording, listening, startListening, stopVoiceCapture]);

  const toggleHandsFree = useCallback(async () => {
    const next = !handsFree;
    setHandsFree(next);
    handsFreeRef.current = next;
    await liveOverlayApi.updateSettings({ handsFreeEnabled: next });
    if (next) {
      void startListening();
    } else {
      stopVoiceCapture();
    }
  }, [handsFree, startListening, stopVoiceCapture]);

  useEffect(() => {
    if (handsFree && !listening && !submitting && !speaking) {
      const timer = window.setTimeout(() => {
        if (handsFreeRef.current && !submittingRef.current && !speakingRef.current) {
          void startListeningRef.current();
        }
      }, 300);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [handsFree, listening, speaking, submitting]);

  useEffect(() => {
    return () => {
      handsFreeRef.current = false;
      stopVoiceCapture();
      stopPlayback();
    };
  }, [stopPlayback, stopVoiceCapture]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        const now = Date.now();
        if (now - lastEscAtRef.current < 450) {
          event.preventDefault();
          void handleStop();
        }
        lastEscAtRef.current = now;
        return;
      }
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.code === "Space") {
        event.preventDefault();
        toggleVoice();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleStop, toggleVoice]);

  const handleConfirm = useCallback(
    async (approve: boolean) => {
      const pending = stateData?.pendingConfirmation;
      if (!pending || confirming) return;
      setConfirming(true);
      try {
        const res = await liveOverlayApi.confirm(pending.id, approve);
        if (res.success && res.data) {
          setStateData(res.data.state);
          if (speakReplies && res.data.turn.reply) {
            await speakText(res.data.turn.reply);
          } else {
            scheduleHandsFreeResume(220);
          }
        }
      } finally {
        setConfirming(false);
      }
    },
    [confirming, scheduleHandsFreeResume, speakReplies, speakText, stateData?.pendingConfirmation]
  );

  const handleModeChange = useCallback(async (nextMode: LiveOverlayMode) => {
    setMode(nextMode);
    await liveOverlayApi.updateSettings({ mode: nextMode });
  }, []);

  const handleToggleSpeak = useCallback(async () => {
    const next = !speakReplies;
    setSpeakReplies(next);
    if (!next) stopPlayback();
    await liveOverlayApi.updateSettings({ speakReplies: next });
  }, [speakReplies, stopPlayback]);

  const handleToggleMinimizeMain = useCallback(async () => {
    if (mainMinimized) {
      const ok = await restoreMainWindow();
      if (ok) setMainMinimized(false);
    } else {
      const ok = await minimizeMainWindow();
      if (ok) setMainMinimized(true);
    }
  }, [mainMinimized]);

  const toggleExpand = useCallback(() => {
    setExpanded((prev) => !prev);
  }, []);

  const statusMeta = useMemo(() => {
    if (speaking) {
      return { label: "Speaking", dotClass: "bg-sky-400 animate-pulse" };
    }
    if (listening) {
      return {
        label: handsFree ? "Hands-Free" : "Listening",
        dotClass: handsFree ? "bg-emerald-400 animate-pulse" : "bg-rose-400 animate-pulse",
      };
    }
    if (submitting || stateData?.phase === "deciding" || stateData?.phase === "planning") {
      return { label: "Thinking", dotClass: "bg-[rgb(var(--accent-primary))] animate-pulse" };
    }
    if (stateData?.phase === "acting") {
      return { label: "Acting", dotClass: "bg-emerald-400 animate-pulse" };
    }
    if (stateData?.phase === "awaiting_confirmation" || pendingConfirmation) {
      return { label: "Confirm", dotClass: "bg-amber-400 animate-pulse" };
    }
    return {
      label: handsFree ? "Hands-Free" : "Ready",
      dotClass: "bg-emerald-400",
    };
  }, [handsFree, listening, pendingConfirmation, speaking, stateData?.phase, submitting]);

  const compactTickerText = useMemo(() => {
    if (errorText) return errorText;
    if (pendingConfirmation) return `Confirm: ${pendingConfirmation.reason}`;
    if (interimTranscript) return `“${interimTranscript}”`;
    if (submitting) return "Seeing screen & planning next step…";
    if (speaking && latestTurn?.reply) return latestTurn.reply;
    if (listening) {
      return handsFree ? "Hands-free listening — speak anytime…" : "Listening… speak a command";
    }
    if (latestTurn?.reply) return latestTurn.reply;
    return handsFree ? "Hands-free ready — speak anytime" : "Press Ctrl+Space or tap mic to speak";
  }, [
    errorText,
    handsFree,
    interimTranscript,
    latestTurn?.reply,
    listening,
    pendingConfirmation,
    speaking,
    submitting,
  ]);

  const activeDecisionModel = configData?.settings.decisionModel || "typesafe/kev-4b";
  const activePlannerLabel =
    configData?.settings.plannerModel ||
    configData?.agents.find((a) => a.id === configData.settings.plannerAgentId)?.model ||
    "Default agent";
  const activeModeMeta = MODE_META.find((item) => item.id === mode) ?? MODE_META[0];

  const handleDragMouseDown = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (!floatingWindow) return;
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("button, input, select, textarea, a")) return;
      void startLiveOverlayDrag();
    },
    [floatingWindow]
  );

  const waveHeights = useMemo(() => {
    const base = listening ? Math.max(0.25, audioLevel) : speaking ? 0.55 : submitting ? 0.4 : 0.16;
    return [
      Math.round(4 + base * 12),
      Math.round(6 + base * 16),
      Math.round(5 + base * 14),
      Math.round(4 + base * 10),
    ];
  }, [audioLevel, listening, speaking, submitting]);

  const compactPill = (
    <div
      className={cn(
        "w-full overflow-hidden border border-[var(--surface-border)] bg-[var(--surface-panel)] text-[var(--text-primary)] shadow-[0_18px_52px_rgba(0,0,0,0.55)] backdrop-blur-2xl transition-all",
        pendingConfirmation ? "rounded-2xl" : "rounded-full",
        !floatingWindow && "max-w-[468px]"
      )}
    >
      <div
        data-tauri-drag-region={floatingWindow ? true : undefined}
        onMouseDown={handleDragMouseDown}
        className={cn(
          "flex items-center gap-2 px-2.5 py-2",
          floatingWindow && "cursor-grab active:cursor-grabbing"
        )}
      >
        {floatingWindow && (
          <span
            aria-hidden="true"
            className="flex items-center text-[var(--text-muted)]"
            title="Drag anywhere across displays"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </span>
        )}

        <button
          type="button"
          onClick={toggleVoice}
          aria-label={listening ? "Stop listening" : "Start voice command"}
          className={cn(
            "relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-all",
            listening
              ? handsFree
                ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-300 shadow-[0_0_22px_rgba(16,185,129,0.35)]"
                : "border-rose-500/70 bg-rose-500/20 text-rose-300 shadow-[0_0_22px_rgba(244,63,94,0.35)]"
              : pendingConfirmation
                ? "border-amber-400/70 bg-amber-500/20 text-amber-300"
                : "border-[var(--surface-border)] bg-[var(--surface-backdrop)] text-[rgb(var(--accent-primary))] hover:bg-[rgba(var(--accent-primary),0.15)]"
          )}
          title={listening ? "Tap to finish speaking" : "Tap to speak (Ctrl+Space)"}
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : listening || speaking ? (
            <span className="flex items-center gap-0.5" aria-hidden="true">
              {waveHeights.map((h, idx) => (
                <span
                  key={`wave:${idx}`}
                  style={{ height: `${h}px` }}
                  className={cn(
                    "w-0.5 rounded-full transition-all duration-100",
                    speaking ? "bg-sky-300" : handsFree ? "bg-emerald-300" : "bg-rose-300"
                  )}
                />
              ))}
            </span>
          ) : (
            <Mic className="h-4 w-4" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex-1 min-w-0 text-left px-1 group"
          title="Click to expand drawer or type"
        >
          <div className="flex items-center gap-1.5">
            <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", statusMeta.dotClass)} />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {statusMeta.label}
            </span>
            {latestTurn && !listening && !submitting && (
              <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                · {latestTurn.totalElapsedMs}ms
              </span>
            )}
          </div>
          <div className="truncate text-xs text-[var(--text-primary)] group-hover:text-[rgb(var(--accent-primary))] transition-colors">
            {compactTickerText}
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void toggleHandsFree()}
            aria-label={handsFree ? "Disable hands-free listening" : "Enable hands-free listening"}
            aria-pressed={handsFree}
            className={cn(
              "rounded-full p-1.5 transition-colors",
              handsFree
                ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            )}
            title={
              handsFree ? "Hands-free continuous listening ON" : "Turn on hands-free listening"
            }
          >
            <AudioLines className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void handleModeChange(nextModeInCycle(mode))}
            aria-label={`Switch execution mode (current: ${activeModeMeta.label})`}
            className={cn(
              "rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors",
              mode === "drive"
                ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                : "border-[var(--surface-border)] bg-[var(--surface-backdrop)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            )}
            title={`${activeModeMeta.label}: ${activeModeMeta.hint} (click to cycle)`}
          >
            {activeModeMeta.short}
          </button>

          <button
            type="button"
            onClick={() => void handleToggleSpeak()}
            aria-label={speakReplies ? "Mute spoken replies" : "Enable spoken replies"}
            className={cn(
              "rounded-full p-1.5 transition-colors",
              speakReplies
                ? "bg-[rgba(var(--accent-primary),0.18)] text-[rgb(var(--accent-primary))]"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            )}
            title={speakReplies ? "Spoken replies on" : "Spoken replies off"}
          >
            {speakReplies ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
          </button>

          {floatingWindow && (
            <button
              type="button"
              onClick={() => void handleToggleMinimizeMain()}
              aria-label={mainMinimized ? "Restore Cybara window" : "Minimize Cybara window"}
              className="rounded-full p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              title={
                mainMinimized ? "Restore Cybara window" : "Minimize Cybara to keep only overlay"
              }
            >
              {mainMinimized ? (
                <Maximize2 className="h-3.5 w-3.5" />
              ) : (
                <Minimize2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={toggleExpand}
            aria-label="Expand overlay drawer"
            className="rounded-full p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            title="Expand full overlay drawer"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>

          {floatingWindow && (
            <button
              type="button"
              onClick={() => void closeLiveOverlayWindow()}
              aria-label="Close overlay window"
              className="rounded-full p-1.5 text-[var(--text-muted)] hover:bg-red-500/20 hover:text-red-300"
              title="Close overlay"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {pendingConfirmation && (
        <div className="flex items-center justify-between gap-2 border-t border-amber-500/30 bg-amber-500/10 px-3 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />
            <div className="min-w-0">
              <div className="truncate text-[11px] font-medium text-amber-100">
                {pendingConfirmation.reason}
              </div>
              <div className="text-[10px] text-amber-200/75">
                {handsFree ? 'Say "confirm" or "cancel"' : "Approve or cancel this step"}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={confirming}
              onClick={() => void handleConfirm(false)}
              className="h-7 px-2 text-[11px]"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={confirming}
              onClick={() => void handleConfirm(true)}
              className="h-7 px-2.5 text-[11px]"
            >
              {confirming ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Check className="h-3 w-3" />
              )}
              Approve
            </Button>
          </div>
        </div>
      )}
    </div>
  );

  const expandedCard = (
    <div
      className={cn(
        "w-full overflow-hidden rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-panel)] text-[var(--text-primary)] shadow-[0_20px_60px_rgba(0,0,0,0.5)] backdrop-blur-xl",
        !floatingWindow && "max-w-xl"
      )}
    >
      <div
        data-tauri-drag-region={floatingWindow ? true : undefined}
        onMouseDown={handleDragMouseDown}
        className={cn(
          "flex items-center justify-between gap-2 border-b border-[var(--surface-border)] bg-[var(--surface-elevated)] px-3 py-2",
          floatingWindow && "cursor-grab active:cursor-grabbing"
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          {floatingWindow && (
            <GripVertical className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          )}
          <span className={cn("h-2.5 w-2.5 rounded-full shrink-0", statusMeta.dotClass)} />
          <span className="text-xs font-semibold tracking-tight truncate">Cybara Live Overlay</span>
          <Badge variant="default" className="text-[10px]">
            {statusMeta.label}
          </Badge>
        </div>

        <div className="flex items-center gap-1">
          <div className="flex items-center rounded-lg border border-[var(--surface-border)] bg-[var(--surface-backdrop)] p-0.5">
            {MODE_META.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleModeChange(item.id)}
                title={item.hint}
                className={cn(
                  "rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors",
                  mode === item.id
                    ? "bg-[rgba(var(--accent-primary),0.22)] text-[rgb(var(--accent-primary))]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void toggleHandsFree()}
            aria-label={handsFree ? "Disable hands-free listening" : "Enable hands-free listening"}
            aria-pressed={handsFree}
            className={cn(
              "rounded-md p-1.5 transition-colors",
              handsFree
                ? "bg-emerald-500/20 text-emerald-300"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            )}
            title={handsFree ? "Hands-free ON" : "Enable hands-free listening"}
          >
            <AudioLines className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void handleToggleSpeak()}
            aria-label={speakReplies ? "Mute spoken replies" : "Enable spoken replies"}
            className={cn(
              "rounded-md p-1.5 transition-colors",
              speakReplies
                ? "bg-[rgba(var(--accent-primary),0.16)] text-[rgb(var(--accent-primary))]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            )}
            title={speakReplies ? "Spoken replies on" : "Spoken replies off"}
          >
            {speakReplies ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
          </button>

          {floatingWindow && (
            <button
              type="button"
              onClick={() => void handleToggleMinimizeMain()}
              aria-label={mainMinimized ? "Restore Cybara window" : "Minimize Cybara window"}
              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              title={mainMinimized ? "Restore Cybara window" : "Minimize Cybara window"}
            >
              {mainMinimized ? (
                <Maximize2 className="h-3.5 w-3.5" />
              ) : (
                <Minimize2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {!floatingWindow && onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Open Live Overlay settings"
              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              title="Overlay Settings"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={toggleExpand}
            aria-label="Switch to compact pill view"
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            title="Compact pill view"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>

          {floatingWindow && (
            <button
              type="button"
              onClick={() => void closeLiveOverlayWindow()}
              aria-label="Close overlay window"
              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-red-500/20 hover:text-red-300"
              title="Close overlay"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submitUtterance(prompt);
        }}
        className="flex items-center gap-2 px-3 py-2.5 bg-[var(--surface-panel)]"
      >
        <button
          type="button"
          onClick={toggleVoice}
          aria-label={listening ? "Stop voice input" : "Start voice input"}
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-all",
            listening
              ? "border-rose-500/60 bg-rose-500/20 text-rose-300 shadow-[0_0_20px_rgba(244,63,94,0.3)]"
              : "border-[var(--surface-border)] bg-[var(--surface-backdrop)] text-[rgb(var(--accent-primary))] hover:bg-[rgba(var(--accent-primary),0.14)]"
          )}
          title="Push to talk (Ctrl+Space)"
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>

        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          aria-label="Live Overlay command input"
          placeholder={
            listening
              ? interimTranscript || "Listening... speak your command"
              : "Talk or type a desktop command (e.g. scroll down, inspect screen)..."
          }
          className="flex-1 min-w-0 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-backdrop)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] !outline-none focus:border-[rgba(var(--accent-primary),0.6)]"
        />

        {submitting ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleStop()}
            className="h-9 px-2.5 border-red-500/40 text-red-300 hover:bg-red-500/15"
            title="Stop (Esc twice)"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
          </Button>
        ) : (
          <Button
            type="submit"
            size="sm"
            disabled={!prompt.trim()}
            className="h-9 px-3"
            title="Run command"
          >
            <Send className="h-3.5 w-3.5" />
          </Button>
        )}
      </form>

      <div className="border-t border-[var(--surface-border)] bg-[var(--surface-backdrop)] px-3 py-2.5 space-y-2.5 max-h-[410px] overflow-y-auto">
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--surface-border)] bg-[var(--surface-panel)] px-2 py-0.5 text-[var(--text-secondary)]">
            <Brain className="h-3 w-3 text-[rgb(var(--accent-primary))]" />
            Decision: {configData?.settings.decisionEnabled ? activeDecisionModel : "Off"}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--surface-border)] bg-[var(--surface-panel)] px-2 py-0.5 text-[var(--text-secondary)]">
            <Sparkles className="h-3 w-3 text-sky-400" />
            Planner: {activePlannerLabel}
          </span>
          <span className="ml-auto text-[var(--text-muted)]">Esc ×2 to stop</span>
        </div>

        {errorText && (
          <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-xs text-red-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 break-words">{errorText}</span>
          </div>
        )}

        {pendingConfirmation && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>Confirmation Required</span>
            </div>
            <p className="text-xs text-amber-100/90">{pendingConfirmation.reason}</p>
            <div className="flex flex-wrap gap-1">
              {pendingConfirmation.actions.map((action, idx) => (
                <span
                  key={`pending:${idx}:${action.label}`}
                  className="rounded border border-amber-400/30 bg-black/25 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
                >
                  {action.label}
                </span>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={confirming}
                onClick={() => void handleConfirm(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={confirming}
                onClick={() => void handleConfirm(true)}
              >
                {confirming ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Approve & Run
              </Button>
            </div>
          </div>
        )}

        {latestTurn && (
          <div className="rounded-xl border border-[var(--surface-border)] bg-[var(--surface-panel)] p-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  “{latestTurn.utterance}”
                </div>
                <div className="mt-1 text-xs text-[var(--text-primary)] leading-relaxed">
                  {latestTurn.reply}
                </div>
              </div>
              <Badge
                variant={
                  latestTurn.status === "error"
                    ? "error"
                    : latestTurn.status === "completed"
                      ? "success"
                      : "default"
                }
                className="shrink-0 text-[10px]"
              >
                {latestTurn.status}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1 rounded bg-[var(--surface-backdrop)] px-1.5 py-0.5 tabular-nums">
                <Zap className="h-2.5 w-2.5 text-amber-400" />
                {latestTurn.source === "instant" ? "Instant" : "VLM/LLM"} ·{" "}
                {latestTurn.totalElapsedMs}ms
              </span>
              {latestTurn.decision?.used && (
                <span className="inline-flex items-center gap-1 rounded bg-[rgba(var(--accent-primary),0.12)] px-1.5 py-0.5 text-[rgb(var(--accent-primary))] tabular-nums">
                  <Brain className="h-2.5 w-2.5" />
                  {latestTurn.decision.model} · {latestTurn.decision.elapsedMs}ms ·{" "}
                  {latestTurn.decision.riskLevel || "safe"}
                  {latestTurn.decision.actionableProbability !== undefined
                    ? ` · ${Math.round(latestTurn.decision.actionableProbability * 100)}%`
                    : ""}
                </span>
              )}
              {latestTurn.plannerModel && (
                <span className="inline-flex items-center gap-1 rounded bg-[var(--surface-backdrop)] px-1.5 py-0.5 tabular-nums">
                  <Eye className="h-2.5 w-2.5 text-sky-400" />
                  {latestTurn.plannerModel}
                  {latestTurn.plannerElapsedMs ? ` · ${latestTurn.plannerElapsedMs}ms` : ""}
                </span>
              )}
            </div>

            {latestTurn.actions.length > 0 && (
              <div className="space-y-1 pt-1">
                {latestTurn.actions.map((step, index) => (
                  <div
                    key={`${latestTurn.id}:step:${index}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-backdrop)] px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="flex items-center gap-1.5 min-w-0 truncate text-[var(--text-primary)]">
                      <MousePointerClick className="h-3 w-3 shrink-0 text-[rgb(var(--accent-primary))]" />
                      <span className="truncate font-mono">{step.label}</span>
                    </span>
                    <span className="shrink-0 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      {step.status}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {previewBlobUrl && (
              <div className="relative mt-2 overflow-hidden rounded-lg border border-[var(--surface-border)] bg-black/40">
                <img
                  src={previewBlobUrl}
                  alt="Captured desktop preview"
                  className="block w-full max-h-44 object-contain"
                />
                {latestTurn.screenshotWidth &&
                  latestTurn.screenshotHeight &&
                  latestTurn.actions
                    .filter((step) => step.x !== undefined && step.y !== undefined)
                    .map((step, idx) => {
                      const leftPct = Math.max(
                        0,
                        Math.min(100, ((step.x ?? 0) / (latestTurn.screenshotWidth ?? 1)) * 100)
                      );
                      const topPct = Math.max(
                        0,
                        Math.min(100, ((step.y ?? 0) / (latestTurn.screenshotHeight ?? 1)) * 100)
                      );
                      return (
                        <div
                          key={`pin:${idx}`}
                          style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                          title={step.label}
                        >
                          <Crosshair className="h-5 w-5 text-[rgb(var(--accent-primary))] drop-shadow-[0_0_8px_rgba(var(--accent-primary),0.9)]" />
                        </div>
                      );
                    })}
              </div>
            )}
          </div>
        )}

        {!latestTurn && (
          <div className="rounded-xl border border-dashed border-[var(--surface-border)] bg-[var(--surface-panel)] px-3 py-4 text-center space-y-2">
            <p className="text-xs text-[var(--text-secondary)]">
              Enable Hands-Free, press{" "}
              <kbd className="rounded border border-[var(--surface-border)] px-1 py-0.5 font-mono text-[10px]">
                Ctrl+Space
              </kbd>
              , or try a quick command:
            </p>
            <div className="flex flex-wrap justify-center gap-1.5">
              {["scroll down", "What is on my screen right now?", "next tab"].map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => void submitUtterance(example)}
                  className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-backdrop)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[rgba(var(--accent-primary),0.45)] hover:text-[var(--text-primary)]"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const activeSurface = expanded ? expandedCard : compactPill;

  if (floatingWindow) {
    return <div className="p-1.5 select-none">{activeSurface}</div>;
  }

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center p-6 bg-[var(--surface-backdrop)]">
      {activeSurface}
    </div>
  );
}
