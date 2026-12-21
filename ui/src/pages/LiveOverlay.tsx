import { chatApi } from "@/lib/api";
import {
  liveOverlayApi,
  subscribeLiveOverlayEvents,
  type LiveOverlayMode,
  type LiveOverlaySettingsResponse,
  type LiveOverlayStateResponse,
  type LiveStreamFramePayload,
  type OverlayTurnRecord,
} from "@/lib/api/live-overlay";
import { apiFetch } from "@/lib/auth";
import {
  closeLiveOverlayCanvasWindow,
  ensureLiveOverlayCanvasWindow,
  isLiveOverlayWindow,
  isMainWindowMinimized,
  minimizeMainWindow,
  restoreMainWindow,
  setLiveOverlaySizeMode,
  watchLiveOverlayMove,
} from "@/lib/tauriLiveOverlay";
import { CompactOverlayPill } from "@/pages/live-overlay/CompactOverlayPill";
import { ExpandedOverlayDrawer } from "@/pages/live-overlay/ExpandedOverlayDrawer";
import { useLiveOverlayVoice } from "@/pages/live-overlay/useLiveOverlayVoice";
import { useLiveStreamFeed } from "@/pages/live-overlay/useLiveStreamFeed";
import { useMouseOverrideWatchdog } from "@/pages/live-overlay/useMouseOverrideWatchdog";
import {
  useRealtimeOverlaySession,
  type RealtimeOverlayConfig,
} from "@/pages/live-overlay/useRealtimeOverlaySession";
import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from "react";

function buildMediaPreviewUrl(filePath?: string | null): string | null {
  if (!filePath) return null;
  return `/api/media?path=${encodeURIComponent(filePath)}`;
}

function readDevModeOverride(): LiveOverlayMode | undefined {
  if (typeof window === "undefined") return undefined;
  const value = new URLSearchParams(window.location.search).get("mode");
  if (value === "dry-run" || value === "guide" || value === "drive") return value;
  return undefined;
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

  const modeOverride = useMemo(() => readDevModeOverride(), []);
  const [configData, setConfigData] = useState<LiveOverlaySettingsResponse | null>(null);
  const [stateData, setStateData] = useState<LiveOverlayStateResponse | null>(null);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [autoApproveAll, setAutoApproveAll] = useState(false);
  const [expanded, setExpanded] = useState<boolean>(initialOverride ?? false);
  const [mainMinimized, setMainMinimized] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [pushedLiveFrame, setPushedLiveFrame] = useState<LiveStreamFramePayload | null>(null);
  const [sttProvider, setSttProvider] = useState<string | undefined>(undefined);
  const [realtimeConfig, setRealtimeConfig] = useState<RealtimeOverlayConfig | null>(null);
  const [realtimeUserText, setRealtimeUserText] = useState("");
  const [realtimeReplyText, setRealtimeReplyText] = useState("");
  const [dismissedResponseKey, setDismissedResponseKey] = useState<string | null>(null);

  const lastEscAtRef = useRef<number>(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const hasInitializedExpandedRef = useRef(initialOverride !== null);
  const submitRef = useRef<(rawText: string) => Promise<void>>(async () => undefined);

  useEffect(() => {
    submittingRef.current = submitting;
  }, [submitting]);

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
      setSpeakReplies(settingsRes.data.settings.speakReplies);
      setHandsFree(settingsRes.data.settings.handsFreeEnabled);
      setAutoApproveAll(settingsRes.data.settings.autoApproveAll);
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
      if (speechRes.data.realtime) {
        setRealtimeConfig({
          provider: speechRes.data.realtime.provider,
          ready: speechRes.data.realtime.ready,
          model: speechRes.data.realtime.model,
          voice: speechRes.data.realtime.voice,
          silenceDurationMs: speechRes.data.settings?.realtimeSilenceDurationMs ?? 700,
          bargeIn: speechRes.data.settings?.realtimeBargeIn ?? true,
        });
      }
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    return subscribeLiveOverlayEvents((event) => {
      if (event.type === "state") {
        setStateData(event.state);
        return;
      }
      if (event.type === "frame") {
        setPushedLiveFrame(event.frame);
      }
    });
  }, []);

  const pendingConfirmation = stateData?.pendingConfirmation ?? null;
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

  const liveStreamEnabled = Boolean(configData?.settings.liveStreamEnabled);
  const liveStreamFps = configData?.settings.liveStreamFps ?? 3;
  const desktopCanvasEnabled = Boolean(configData?.settings.desktopCanvasEnabled);
  const mouseOverrideEnabled = Boolean(configData?.settings.mouseOverrideEnabled);

  const liveFeed = useLiveStreamFeed({
    enabled: liveStreamEnabled,
    fps: liveStreamFps,
    fetchPreviewFrames: false,
  });
  const activeLiveFrame = liveStreamEnabled ? (pushedLiveFrame ?? liveFeed.liveFrame) : null;

  useEffect(() => {
    if (!floatingWindow) return;
    if (desktopCanvasEnabled) {
      void ensureLiveOverlayCanvasWindow();
    } else {
      void closeLiveOverlayCanvasWindow();
    }
  }, [desktopCanvasEnabled, floatingWindow]);

  const handleMouseInterrupted = useCallback((nextState: LiveOverlayStateResponse) => {
    setStateData(nextState);
    setSubmitting(false);
    submittingRef.current = false;
  }, []);

  const effectiveMode: LiveOverlayMode = modeOverride ?? configData?.settings.mode ?? "drive";

  useMouseOverrideWatchdog({
    enabled: floatingWindow && mouseOverrideEnabled && effectiveMode === "drive",
    active: submitting || stateData?.phase === "acting",
    lastSyntheticCursor: stateData?.lastSyntheticCursor ?? null,
    onInterrupted: handleMouseInterrupted,
  });

  const handleVoiceTranscript = useCallback((text: string) => {
    void submitRef.current(text);
  }, []);

  const handleVoiceUnavailable = useCallback(() => {
    setExpanded(true);
    inputRef.current?.focus();
  }, []);

  const handleHandsFreeAutoOff = useCallback(() => {
    setHandsFree(false);
  }, []);

  const handleBargeInStop = useCallback(() => {
    void liveOverlayApi
      .interrupt("voice_barge_in")
      .then((res) => {
        if (res.success && res.data) setStateData(res.data);
      })
      .catch(() => undefined);
    setSubmitting(false);
    submittingRef.current = false;
  }, []);

  const handleBargeInSteer = useCallback((text: string) => {
    void liveOverlayApi
      .interrupt("voice_barge_in")
      .catch(() => undefined)
      .finally(() => {
        void submitRef.current(text);
      });
  }, []);

  const executeRealtimeDesktopInstruction = useCallback(
    async (instruction: string): Promise<string> => {
      setSubmitting(true);
      submittingRef.current = true;
      setErrorText(null);
      try {
        const res = await liveOverlayApi.runTurn({
          text: instruction,
          ...(modeOverride ? { mode: modeOverride } : {}),
        });
        if (!res.success || !res.data) {
          const msg = res.error || "Overlay turn failed";
          setErrorText(msg);
          return msg;
        }
        setStateData(res.data.state);
        return res.data.turn.reply || "Done.";
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        setErrorText(msg);
        return msg;
      } finally {
        setSubmitting(false);
        submittingRef.current = false;
      }
    },
    [modeOverride]
  );

  const handleRealtimeUserTranscript = useCallback((text: string) => {
    setRealtimeUserText(text);
    setDismissedResponseKey(null);
  }, []);

  const handleRealtimeAssistantDelta = useCallback((delta: string, reset?: boolean) => {
    setDismissedResponseKey(null);
    setRealtimeReplyText((prev) => (reset ? delta : `${prev}${delta}`));
  }, []);

  const realtimeSession = useRealtimeOverlaySession({
    realtimeConfig,
    onExecuteDesktopInstruction: executeRealtimeDesktopInstruction,
    onUserSpeechStart: handleBargeInStop,
    onUserTranscript: handleRealtimeUserTranscript,
    onAssistantTranscriptDelta: handleRealtimeAssistantDelta,
    onError: setErrorText,
  });

  const voice = useLiveOverlayVoice({
    handsFree: handsFree && !realtimeSession.connected,
    submitting,
    sttProvider,
    onTranscript: handleVoiceTranscript,
    onInterimText: setPrompt,
    onError: setErrorText,
    onHandsFreeDisabled: handleHandsFreeAutoOff,
    onUnavailable: handleVoiceUnavailable,
    onBargeInStop: handleBargeInStop,
    onBargeInSteer: handleBargeInSteer,
  });

  const handleToggleVoiceOrRealtime = useCallback(() => {
    setErrorText(null);
    setDismissedResponseKey(null);
    if (realtimeSession.connected) {
      realtimeSession.disconnect();
      return;
    }
    if (realtimeSession.supported && !voice.listening) {
      setRealtimeUserText("");
      setRealtimeReplyText("");
      void realtimeSession.connect();
      return;
    }
    voice.toggleVoice();
  }, [realtimeSession, voice]);

  const submitUtterance = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;
      setDismissedResponseKey(null);
      if (realtimeSession.connected && realtimeSession.sendText(text)) {
        setRealtimeUserText(text);
        setRealtimeReplyText("");
        setPrompt("");
        return;
      }
      setRealtimeUserText(text);
      setRealtimeReplyText("");
      setSubmitting(true);
      submittingRef.current = true;
      setErrorText(null);
      try {
        const res = await liveOverlayApi.runTurn({
          text,
          ...(modeOverride ? { mode: modeOverride } : {}),
        });
        if (!res.success || !res.data) {
          setErrorText(res.error || "Overlay turn failed");
          voice.scheduleHandsFreeResume(450);
          return;
        }
        setStateData(res.data.state);
        setPrompt("");
        if (speakReplies && res.data.turn.reply) {
          await voice.speakText(res.data.turn.reply);
        } else {
          voice.scheduleHandsFreeResume(260);
        }
      } catch (error) {
        setErrorText(error instanceof Error ? error.message : String(error));
        voice.scheduleHandsFreeResume(450);
      } finally {
        setSubmitting(false);
        submittingRef.current = false;
      }
    },
    [modeOverride, realtimeSession, speakReplies, voice]
  );

  useEffect(() => {
    submitRef.current = submitUtterance;
  }, [submitUtterance]);

  const handleStop = useCallback(async () => {
    setHandsFree(false);
    realtimeSession.disconnect();
    voice.stopVoiceCapture();
    voice.stopPlayback();
    const res = await liveOverlayApi.stop();
    if (res.success && res.data) setStateData(res.data);
    setSubmitting(false);
    submittingRef.current = false;
  }, [realtimeSession, voice]);

  const stopRef = useRef<() => Promise<void>>(async () => undefined);
  const toggleVoiceRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    stopRef.current = handleStop;
  }, [handleStop]);

  useEffect(() => {
    toggleVoiceRef.current = handleToggleVoiceOrRealtime;
  }, [handleToggleVoiceOrRealtime]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        const now = Date.now();
        if (now - lastEscAtRef.current < 450) {
          event.preventDefault();
          void stopRef.current();
        }
        lastEscAtRef.current = now;
        return;
      }
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.code === "Space") {
        event.preventDefault();
        toggleVoiceRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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
            await voice.speakText(res.data.turn.reply);
          } else {
            voice.scheduleHandsFreeResume(220);
          }
        } else {
          setErrorText(res.error || "Failed to confirm overlay step");
          voice.scheduleHandsFreeResume(450);
        }
      } catch (error) {
        setErrorText(error instanceof Error ? error.message : "Failed to confirm overlay step");
        voice.scheduleHandsFreeResume(450);
      } finally {
        setConfirming(false);
      }
    },
    [confirming, speakReplies, stateData?.pendingConfirmation, voice]
  );

  const handleToggleSpeak = useCallback(async () => {
    const next = !speakReplies;
    setSpeakReplies(next);
    if (!next) voice.stopPlayback();
    await liveOverlayApi.updateSettings({ speakReplies: next });
  }, [speakReplies, voice]);

  const handleToggleHandsFree = useCallback(async () => {
    const next = !handsFree;
    setHandsFree(next);
    await liveOverlayApi.updateSettings({ handsFreeEnabled: next });
    if (next) {
      if (realtimeSession.supported) {
        void realtimeSession.connect();
      } else {
        void voice.startListening();
      }
    } else {
      realtimeSession.disconnect();
      voice.stopVoiceCapture();
    }
  }, [handsFree, realtimeSession, voice]);

  const handleToggleAutoApprove = useCallback(async () => {
    const next = !autoApproveAll;
    setAutoApproveAll(next);
    await liveOverlayApi.updateSettings({ autoApproveAll: next });
  }, [autoApproveAll]);

  const handleToggleMinimizeMain = useCallback(async () => {
    if (mainMinimized) {
      if (await restoreMainWindow()) setMainMinimized(false);
    } else if (await minimizeMainWindow()) {
      setMainMinimized(true);
    }
  }, [mainMinimized]);

  const statusMeta = useMemo(() => {
    if (voice.speaking) return { label: "Speaking", dotClass: "bg-sky-400 animate-pulse" };
    if (voice.listening) {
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
    return { label: handsFree ? "Hands-Free" : "Ready", dotClass: "bg-emerald-400" };
  }, [
    handsFree,
    pendingConfirmation,
    stateData?.phase,
    submitting,
    voice.listening,
    voice.speaking,
  ]);

  const phaseDetail = stateData?.phaseDetail || "";

  const activeResponseKey = `${latestTurn?.id ?? "none"}:${realtimeReplyText.slice(0, 48)}:${realtimeUserText.slice(0, 32)}`;
  const compactSpokenTranscript =
    voice.interimTranscript ||
    realtimeUserText ||
    (submitting && latestTurn?.utterance ? latestTurn.utterance : latestTurn?.utterance || "");
  const compactResponseText = errorText
    ? errorText
    : submitting
      ? phaseDetail || "Seeing your screen & acting…"
      : realtimeReplyText || latestTurn?.reply || "";
  const compactResponseActions = latestTurn?.actions ?? [];
  const showCompactResponse =
    !expanded &&
    !pendingConfirmation &&
    dismissedResponseKey !== activeResponseKey &&
    Boolean(
      compactSpokenTranscript.trim() ||
        compactResponseText.trim() ||
        compactResponseActions.length > 0
    );

  useEffect(() => {
    if (!floatingWindow) return;
    const sizeMode = expanded
      ? "expanded"
      : pendingConfirmation
        ? "compact-confirm"
        : showCompactResponse
          ? "compact-reply"
          : "compact";
    void setLiveOverlaySizeMode(sizeMode);
  }, [expanded, floatingWindow, pendingConfirmation, showCompactResponse]);

  const compactTickerText = useMemo(() => {
    if (errorText) return errorText;
    if (pendingConfirmation) return `Confirm: ${pendingConfirmation.reason}`;
    if (voice.interimTranscript) return `“${voice.interimTranscript}”`;
    if (submitting) return phaseDetail || "Seeing screen & planning next step…";
    if (voice.speaking && latestTurn?.reply) return latestTurn.reply;
    if (voice.listening) {
      return handsFree ? "Hands-free listening — speak anytime…" : "Listening… speak a command";
    }
    if (latestTurn?.reply) return latestTurn.reply;
    return handsFree ? "Hands-free ready — speak anytime" : "Press Ctrl+Space or tap mic to speak";
  }, [
    errorText,
    handsFree,
    latestTurn?.reply,
    pendingConfirmation,
    phaseDetail,
    submitting,
    voice.interimTranscript,
    voice.listening,
    voice.speaking,
  ]);

  const waveHeights = useMemo((): [number, number, number, number] => {
    const base = voice.listening
      ? Math.max(0.25, voice.audioLevel)
      : voice.speaking
        ? 0.55
        : submitting
          ? 0.4
          : 0.16;
    return [
      Math.round(4 + base * 12),
      Math.round(6 + base * 16),
      Math.round(5 + base * 14),
      Math.round(4 + base * 10),
    ];
  }, [submitting, voice.audioLevel, voice.listening, voice.speaking]);

  const decisionLabel = configData?.settings.decisionEnabled
    ? configData.settings.decisionModel || "typesafe/kev-4b"
    : "Off";
  const plannerLabel =
    configData?.settings.plannerModel ||
    configData?.agents.find((a) => a.id === configData.settings.plannerAgentId)?.model ||
    "Default agent";

  const surface = expanded ? (
    <ExpandedOverlayDrawer
      floatingWindow={floatingWindow}
      listening={voice.listening || realtimeSession.connected}
      submitting={submitting}
      handsFree={handsFree}
      autoApproveAll={autoApproveAll}
      speakReplies={speakReplies}
      mainMinimized={mainMinimized}
      statusLabel={realtimeSession.connected ? "Realtime" : statusMeta.label}
      statusDotClass={
        realtimeSession.connected ? "bg-violet-400 animate-pulse" : statusMeta.dotClass
      }
      phaseDetail={phaseDetail}
      prompt={prompt}
      interimTranscript={voice.interimTranscript}
      decisionLabel={decisionLabel}
      plannerLabel={
        realtimeSession.connected && realtimeSession.providerLabel
          ? realtimeSession.providerLabel
          : plannerLabel
      }
      errorText={errorText}
      pendingConfirmation={pendingConfirmation}
      confirming={confirming}
      latestTurn={latestTurn}
      previewBlobUrl={previewBlobUrl}
      liveFrame={activeLiveFrame}
      liveStreamStatus={stateData?.stream ?? liveFeed.streamStatus}
      liveStreamEnabled={liveStreamEnabled}
      inputRef={inputRef}
      onPromptChange={setPrompt}
      onSubmitPrompt={(text) => void submitUtterance(text)}
      onToggleVoice={handleToggleVoiceOrRealtime}
      onStop={() => void handleStop()}
      onCollapse={() => setExpanded(false)}
      onToggleHandsFree={() => void handleToggleHandsFree()}
      onToggleAutoApprove={() => void handleToggleAutoApprove()}
      onToggleSpeak={() => void handleToggleSpeak()}
      onToggleMinimizeMain={() => void handleToggleMinimizeMain()}
      onOpenSettings={onOpenSettings}
      onConfirm={(approve) => void handleConfirm(approve)}
    />
  ) : (
    <CompactOverlayPill
      floatingWindow={floatingWindow}
      listening={voice.listening || realtimeSession.connected}
      speaking={voice.speaking || realtimeSession.speaking}
      submitting={submitting}
      handsFree={handsFree}
      autoApproveAll={autoApproveAll}
      speakReplies={speakReplies}
      mainMinimized={mainMinimized}
      statusLabel={realtimeSession.connected ? "Realtime" : statusMeta.label}
      statusDotClass={
        realtimeSession.connected ? "bg-violet-400 animate-pulse" : statusMeta.dotClass
      }
      tickerText={
        realtimeSession.connected && !submitting && !errorText && !compactResponseText
          ? `${realtimeSession.providerLabel || "Realtime"} connected — speak anytime`
          : compactTickerText
      }
      spokenTranscript={showCompactResponse ? compactSpokenTranscript : undefined}
      responseText={showCompactResponse ? compactResponseText : undefined}
      responseActions={showCompactResponse ? compactResponseActions : undefined}
      elapsedLabel={
        latestTurn && !voice.listening && !submitting ? `${latestTurn.totalElapsedMs}ms` : undefined
      }
      liveStreamActive={
        liveStreamEnabled && (stateData?.stream?.running ?? liveFeed.streamStatus?.running)
      }
      liveStreamFps={
        stateData?.stream?.effectiveFps || liveFeed.streamStatus?.effectiveFps || liveStreamFps
      }
      waveHeights={waveHeights}
      pendingConfirmation={pendingConfirmation}
      confirming={confirming}
      onToggleVoice={handleToggleVoiceOrRealtime}
      onStop={() => void handleStop()}
      onExpand={() => setExpanded(true)}
      onDismissResponse={() => setDismissedResponseKey(activeResponseKey)}
      onToggleHandsFree={() => void handleToggleHandsFree()}
      onToggleAutoApprove={() => void handleToggleAutoApprove()}
      onToggleSpeak={() => void handleToggleSpeak()}
      onToggleMinimizeMain={() => void handleToggleMinimizeMain()}
      onConfirm={(approve) => void handleConfirm(approve)}
    />
  );

  if (floatingWindow) {
    return <div className="p-1.5 select-none">{surface}</div>;
  }

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-start pt-6 px-6 bg-[var(--surface-backdrop)]">
      {surface}
    </div>
  );
}
