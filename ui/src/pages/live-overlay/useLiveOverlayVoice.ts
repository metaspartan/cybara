import { chatApi } from "@/lib/api";
import {
  audioBlobToBase64,
  audioBlobToLocalPcm,
  preferredRecordingMimeType,
} from "@/lib/audioTranscription";
import { loadAuthenticatedAudioSource } from "@/lib/authenticatedMedia";
import { isTauriDesktopRuntime } from "@/lib/desktopHost";
import { startNativeAudioRecording, stopNativeAudioRecording } from "@/lib/nativeDesktopAudio";
import {
  canUseNativeSpeechRecognition,
  normalizeDictationMode,
  resolveDictationRuntime,
  type SpeechRecognitionLike,
  type SpeechRecognitionWindow,
} from "@/pages/chat/chatModel";
import { nextVoiceActivityState } from "@/pages/voice/voiceActivity";
import { useCallback, useEffect, useRef, useState } from "react";
import { classifySpeechRecognitionError, isFatalMicrophoneError } from "./voiceErrorPolicy";

export interface UseLiveOverlayVoiceOptions {
  handsFree: boolean;
  submitting: boolean;
  sttProvider?: string;
  onTranscript: (text: string) => void;
  onInterimText: (text: string) => void;
  onError: (message: string) => void;
  onHandsFreeDisabled: () => void;
  onUnavailable: () => void;
  onBargeInStop?: () => void;
  onBargeInSteer?: (text: string) => void;
}

const BARGE_IN_STOP_PATTERN = /^(stop|cancel|abort|halt|freeze|hold on|wait|never\s*mind|pause)\b/i;

export interface LiveOverlayVoiceControls {
  listening: boolean;
  speaking: boolean;
  audioLevel: number;
  interimTranscript: string;
  speakText: (text: string) => Promise<void>;
  stopPlayback: () => void;
  stopVoiceCapture: () => void;
  toggleVoice: () => void;
  startListening: () => Promise<void>;
  scheduleHandsFreeResume: (delayMs: number) => void;
}

export function useLiveOverlayVoice(options: UseLiveOverlayVoiceOptions): LiveOverlayVoiceControls {
  const {
    handsFree,
    submitting,
    sttProvider,
    onTranscript,
    onInterimText,
    onError,
    onHandsFreeDisabled,
    onUnavailable,
    onBargeInStop,
    onBargeInSteer,
  } = options;

  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [interimTranscript, setInterimTranscript] = useState("");

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const bargeInRecognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onBargeInStopRef = useRef(onBargeInStop);
  const onBargeInSteerRef = useRef(onBargeInSteer);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const nativeRecorderActiveRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const levelFrameRef = useRef<number | null>(null);
  const resumeTimerRef = useRef<number | null>(null);
  const speechDetectedRef = useRef(false);
  const silenceStartedRef = useRef<number | null>(null);
  const recordingStartedRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioRevokeRef = useRef<(() => void) | null>(null);
  const playbackFinishRef = useRef<(() => void) | null>(null);
  const playbackTokenRef = useRef(0);
  const captureTokenRef = useRef(0);
  const handsFreeRef = useRef(handsFree);
  const submittingRef = useRef(submitting);
  const speakingRef = useRef(false);
  const startListeningRef = useRef<() => Promise<void>>(async () => undefined);

  useEffect(() => {
    handsFreeRef.current = handsFree;
  }, [handsFree]);

  useEffect(() => {
    submittingRef.current = submitting;
  }, [submitting]);

  useEffect(() => {
    speakingRef.current = speaking;
  }, [speaking]);

  useEffect(() => {
    onBargeInStopRef.current = onBargeInStop;
  }, [onBargeInStop]);

  useEffect(() => {
    onBargeInSteerRef.current = onBargeInSteer;
  }, [onBargeInSteer]);

  const clearResumeTimer = useCallback(() => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  }, []);

  const stopLevelMeter = useCallback(() => {
    if (levelFrameRef.current !== null) cancelAnimationFrame(levelFrameRef.current);
    levelFrameRef.current = null;
    void audioContextRef.current?.close().catch(() => undefined);
    audioContextRef.current = null;
    setAudioLevel(0);
  }, []);

  const stopPlayback = useCallback(() => {
    playbackTokenRef.current += 1;
    audioRef.current?.pause();
    audioRef.current = null;
    audioRevokeRef.current?.();
    audioRevokeRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    const finishPending = playbackFinishRef.current;
    playbackFinishRef.current = null;
    finishPending?.();
    setSpeaking(false);
    speakingRef.current = false;
  }, []);

  const scheduleHandsFreeResume = useCallback(
    (delayMs: number) => {
      clearResumeTimer();
      resumeTimerRef.current = window.setTimeout(() => {
        resumeTimerRef.current = null;
        if (handsFreeRef.current && !submittingRef.current && !speakingRef.current) {
          void startListeningRef.current();
        }
      }, delayMs);
    },
    [clearResumeTimer]
  );

  const speakText = useCallback(
    async (text: string): Promise<void> => {
      const trimmed = text.trim();
      if (!trimmed) {
        scheduleHandsFreeResume(220);
        return;
      }
      stopPlayback();
      const token = ++playbackTokenRef.current;
      setSpeaking(true);
      speakingRef.current = true;
      try {
        const result = await chatApi.synthesizeSpeech({ text: trimmed });
        if (playbackTokenRef.current !== token) return;
        if (result.success && result.data?.audioPath) {
          const loaded = await loadAuthenticatedAudioSource(
            `/api/media?path=${encodeURIComponent(result.data.audioPath)}`
          );
          if (playbackTokenRef.current !== token) {
            loaded.revoke?.();
            return;
          }
          const audio = new Audio(loaded.src);
          audioRef.current = audio;
          audioRevokeRef.current = loaded.revoke ?? null;
          await new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              audio.removeEventListener("ended", finish);
              audio.removeEventListener("error", finish);
              if (playbackFinishRef.current === finish) {
                playbackFinishRef.current = null;
              }
              if (audioRef.current === audio) {
                audioRef.current = null;
                audioRevokeRef.current?.();
                audioRevokeRef.current = null;
              }
              setSpeaking(false);
              speakingRef.current = false;
              resolve();
            };
            playbackFinishRef.current = finish;
            audio.addEventListener("ended", finish, { once: true });
            audio.addEventListener("error", finish, { once: true });
            void audio.play().catch(finish);
          });
          if (playbackTokenRef.current === token) {
            scheduleHandsFreeResume(220);
          }
          return;
        }
      } catch {
        void 0;
      }

      if (playbackTokenRef.current !== token) return;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        await new Promise<void>((resolve) => {
          let settled = false;
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(trimmed);
          const done = () => {
            if (settled) return;
            settled = true;
            utterance.onend = null;
            utterance.onerror = null;
            if (playbackFinishRef.current === done) {
              playbackFinishRef.current = null;
            }
            setSpeaking(false);
            speakingRef.current = false;
            resolve();
          };
          playbackFinishRef.current = done;
          utterance.onend = done;
          utterance.onerror = done;
          window.speechSynthesis.speak(utterance);
        });
      } else {
        setSpeaking(false);
        speakingRef.current = false;
      }
      if (playbackTokenRef.current === token) {
        scheduleHandsFreeResume(220);
      }
    },
    [scheduleHandsFreeResume, stopPlayback]
  );

  const stopBargeInListener = useCallback(() => {
    const rec = bargeInRecognitionRef.current;
    bargeInRecognitionRef.current = null;
    if (!rec) return;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    const abortable = rec as SpeechRecognitionLike & { abort?: () => void };
    if (typeof abortable.abort === "function") {
      abortable.abort();
    } else {
      rec.stop();
    }
  }, []);

  const stopVoiceCapture = useCallback(() => {
    captureTokenRef.current += 1;
    clearResumeTimer();
    stopBargeInListener();
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      const abortable = recognition as SpeechRecognitionLike & { abort?: () => void };
      if (typeof abortable.abort === "function") {
        abortable.abort();
      } else {
        recognition.stop();
      }
    }
    const recorder = recorderRef.current;
    recorderRef.current = null;
    chunksRef.current = [];
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") {
        recorder.stop();
      }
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
  }, [clearResumeTimer, stopBargeInListener, stopLevelMeter]);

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
    const captureToken = captureTokenRef.current;
    nativeRecorderActiveRef.current = false;
    setListening(false);
    try {
      const recording = await stopNativeAudioRecording();
      if (captureTokenRef.current !== captureToken) return;
      const result = await chatApi.dictate({
        ...recording,
        provider: dictationRuntime.serverProvider || undefined,
      });
      if (captureTokenRef.current !== captureToken) return;
      if (!result.success || !result.data?.text) {
        throw new Error(result.error || "Transcription failed");
      }
      onTranscript(result.data.text);
    } catch (error) {
      if (captureTokenRef.current !== captureToken) return;
      onError(error instanceof Error ? error.message : "Transcription failed");
    }
  }, [dictationRuntime.serverProvider, onError, onTranscript]);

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
    stopPlayback();
    const captureToken = ++captureTokenRef.current;

    const canUseMediaVad =
      typeof navigator !== "undefined" &&
      !!navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== "undefined";

    if (canUseMediaVad && (handsFreeRef.current || dictationRuntime.engine === "recording")) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (captureTokenRef.current !== captureToken) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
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
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) chunksRef.current.push(event.data);
        };
        recorder.onstop = async () => {
          recorder.ondataavailable = null;
          recorder.onstop = null;
          for (const track of stream.getTracks()) track.stop();
          streamRef.current = null;
          recorderRef.current = null;
          stopLevelMeter();
          setListening(false);
          if (captureTokenRef.current !== captureToken) return;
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
            if (captureTokenRef.current !== captureToken) return;
            const result = await chatApi.dictate({
              ...payload,
              provider: dictationRuntime.serverProvider || undefined,
            });
            if (captureTokenRef.current !== captureToken) return;
            if (!result.success || !result.data?.text?.trim()) {
              scheduleHandsFreeResume(250);
              return;
            }
            const text = result.data.text.trim();
            onInterimText(text);
            onTranscript(text);
          } catch (error) {
            if (captureTokenRef.current !== captureToken) return;
            onError(error instanceof Error ? error.message : "Voice transcription failed");
            scheduleHandsFreeResume(500);
          }
        };
        recorder.start();
        setListening(true);
        return;
      } catch (error) {
        if (captureTokenRef.current !== captureToken) return;
        onError(error instanceof Error ? error.message : "Microphone access failed");
        if (!SpeechCtor || isFatalMicrophoneError(error)) {
          handsFreeRef.current = false;
          onHandsFreeDisabled();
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
        if (captureTokenRef.current !== captureToken) return;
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
        onInterimText(combined);
        if (isFinal && combined.trim()) {
          recognitionRef.current = null;
          setListening(false);
          setInterimTranscript("");
          onTranscript(combined.trim());
        }
      };
      recognition.onerror = (event) => {
        if (captureTokenRef.current !== captureToken) return;
        const decision = classifySpeechRecognitionError(event?.error);
        recognitionRef.current = null;
        setListening(false);
        setInterimTranscript("");
        if (decision.message) {
          onError(decision.message);
        }
        if (decision.fatal) {
          recognition.onend = null;
          clearResumeTimer();
          handsFreeRef.current = false;
          onHandsFreeDisabled();
          return;
        }
        if (decision.shouldResume && handsFreeRef.current) {
          scheduleHandsFreeResume(600);
        }
      };
      recognition.onend = () => {
        if (captureTokenRef.current !== captureToken) return;
        recognitionRef.current = null;
        setListening(false);
        if (handsFreeRef.current && !submittingRef.current && !speakingRef.current) {
          scheduleHandsFreeResume(250);
        }
      };
      recognitionRef.current = recognition;
      setListening(true);
      try {
        recognition.start();
      } catch (error) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognitionRef.current = null;
        setListening(false);
        onError(error instanceof Error ? error.message : "Speech recognition failed to start");
        handsFreeRef.current = false;
        onHandsFreeDisabled();
      }
      return;
    }

    if (isTauriDesktopRuntime()) {
      try {
        await startNativeAudioRecording();
        if (captureTokenRef.current !== captureToken) {
          void stopNativeAudioRecording().catch(() => undefined);
          return;
        }
        nativeRecorderActiveRef.current = true;
        setListening(true);
      } catch (error) {
        if (captureTokenRef.current !== captureToken) return;
        onError(error instanceof Error ? error.message : "Desktop microphone failed");
      }
      return;
    }

    onError("Microphone speech input is unavailable here; type your command instead.");
    onUnavailable();
  }, [
    SpeechCtor,
    clearResumeTimer,
    dictationRuntime.engine,
    dictationRuntime.serverProvider,
    onError,
    onHandsFreeDisabled,
    onInterimText,
    onTranscript,
    onUnavailable,
    scheduleHandsFreeResume,
    startLevelMeter,
    stopLevelMeter,
    stopPlayback,
  ]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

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
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        return;
      }
      stopVoiceCapture();
      return;
    }
    void startListening();
  }, [finishNativeRecording, listening, startListening, stopVoiceCapture]);

  useEffect(() => {
    const bargeInActive = handsFree && (submitting || speaking) && !listening;
    if (!bargeInActive || !SpeechCtor) {
      stopBargeInListener();
      return undefined;
    }
    let disposed = false;
    try {
      const rec = new SpeechCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      rec.onresult = (event) => {
        if (disposed) return;
        const results = event.results ?? [];
        const latest = results[results.length - 1] as
          | { isFinal?: boolean; 0?: { transcript?: string } }
          | undefined;
        const transcript = (latest?.[0]?.transcript || "").trim();
        if (!transcript) return;
        if (BARGE_IN_STOP_PATTERN.test(transcript)) {
          disposed = true;
          stopBargeInListener();
          stopPlayback();
          onBargeInStopRef.current?.();
          return;
        }
        if (latest?.isFinal && submittingRef.current && transcript.length >= 4) {
          disposed = true;
          stopBargeInListener();
          stopPlayback();
          onBargeInSteerRef.current?.(transcript);
        }
      };
      rec.onerror = () => {
        if (bargeInRecognitionRef.current === rec) {
          bargeInRecognitionRef.current = null;
        }
      };
      rec.onend = () => {
        if (bargeInRecognitionRef.current === rec) {
          bargeInRecognitionRef.current = null;
        }
      };
      bargeInRecognitionRef.current = rec;
      rec.start();
    } catch {
      stopBargeInListener();
    }
    return () => {
      disposed = true;
      stopBargeInListener();
    };
  }, [SpeechCtor, handsFree, listening, speaking, stopBargeInListener, stopPlayback, submitting]);

  useEffect(() => {
    if (handsFree && !listening && !submitting && !speaking) {
      scheduleHandsFreeResume(300);
      return clearResumeTimer;
    }
    return undefined;
  }, [clearResumeTimer, handsFree, listening, scheduleHandsFreeResume, speaking, submitting]);

  useEffect(() => {
    return () => {
      handsFreeRef.current = false;
      clearResumeTimer();
      stopVoiceCapture();
      stopPlayback();
    };
  }, [clearResumeTimer, stopPlayback, stopVoiceCapture]);

  return {
    listening,
    speaking,
    audioLevel,
    interimTranscript,
    speakText,
    stopPlayback,
    stopVoiceCapture,
    toggleVoice,
    startListening,
    scheduleHandsFreeResume,
  };
}
