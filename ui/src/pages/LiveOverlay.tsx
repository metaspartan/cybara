import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  liveOverlayApi,
  type LiveOverlayMode,
  type LiveOverlaySettingsResponse,
  type LiveOverlayStateResponse,
  type OverlayTurnRecord,
} from "@/lib/api/live-overlay";
import { apiFetch } from "@/lib/auth";
import {
  closeLiveOverlayWindow,
  isLiveOverlayWindow,
  setLiveOverlayExpanded,
  startLiveOverlayDrag,
} from "@/lib/tauriLiveOverlay";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  GripHorizontal,
  Loader2,
  Mic,
  MicOff,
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

interface BrowserSpeechRecognitionEvent {
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function buildMediaPreviewUrl(filePath?: string | null): string | null {
  if (!filePath) return null;
  return `/api/media?path=${encodeURIComponent(filePath)}`;
}

const MODE_META: ReadonlyArray<{ id: LiveOverlayMode; label: string; hint: string }> = [
  { id: "dry-run", label: "Dry-run", hint: "Plan & preview without clicking" },
  { id: "guide", label: "Guide", hint: "Point & explain without acting" },
  { id: "drive", label: "Drive", hint: "Execute approved actions on desktop" },
];

export function LiveOverlay({
  onOpenSettings,
}: {
  onOpenSettings?: () => void;
} = {}): ReactElement {
  const floatingWindow = isLiveOverlayWindow();
  const [configData, setConfigData] = useState<LiveOverlaySettingsResponse | null>(null);
  const [stateData, setStateData] = useState<LiveOverlayStateResponse | null>(null);
  const [mode, setMode] = useState<LiveOverlayMode>("dry-run");
  const [speakReplies, setSpeakReplies] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const lastEscAtRef = useRef<number>(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!floatingWindow) return;
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    const root = document.getElementById("root");
    if (root) root.style.background = "transparent";
  }, [floatingWindow]);

  const refreshAll = useCallback(async () => {
    const [settingsRes, stateRes] = await Promise.all([
      liveOverlayApi.getSettings(),
      liveOverlayApi.getState(),
    ]);
    if (settingsRes.success && settingsRes.data) {
      setConfigData(settingsRes.data);
      setMode(settingsRes.data.settings.mode);
      setSpeakReplies(settingsRes.data.settings.speakReplies);
    }
    if (stateRes.success && stateRes.data) {
      setStateData(stateRes.data);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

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

  const speakText = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    try {
      const res = await apiFetch("/api/speech/synthesize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        audioBase64?: string;
        mimeType?: string;
      };
      if (data.success && data.audioBase64) {
        const audio = new Audio(`data:${data.mimeType || "audio/mpeg"};base64,${data.audioBase64}`);
        await audio.play().catch(() => undefined);
        return;
      }
    } catch {
      void 0;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(trimmed);
      window.speechSynthesis.speak(utterance);
    }
  }, []);

  const handleStop = useCallback(async () => {
    recognitionRef.current?.stop();
    setListening(false);
    setInterimTranscript("");
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    const res = await liveOverlayApi.stop();
    if (res.success && res.data) {
      setStateData(res.data);
    }
    setSubmitting(false);
  }, []);

  const submitUtterance = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || submitting) return;
      setSubmitting(true);
      setErrorText(null);
      setExpanded(true);
      if (floatingWindow) {
        void setLiveOverlayExpanded(true);
      }
      try {
        const res = await liveOverlayApi.runTurn({ text, mode });
        if (!res.success || !res.data) {
          setErrorText(res.error || "Overlay turn failed");
          return;
        }
        setStateData(res.data.state);
        setPrompt("");
        if (speakReplies && res.data.turn.reply) {
          void speakText(res.data.turn.reply);
        }
      } catch (error) {
        setErrorText(error instanceof Error ? error.message : String(error));
      } finally {
        setSubmitting(false);
      }
    },
    [floatingWindow, mode, speakReplies, speakText, submitting]
  );

  const toggleVoice = useCallback(() => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorText("Browser live speech recognition is unavailable here; type your command below.");
      inputRef.current?.focus();
      return;
    }
    setErrorText(null);
    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = "en-US";
    recognition.onresult = (event) => {
      let combined = "";
      let isFinal = false;
      for (let i = 0; i < event.results.length; i += 1) {
        const segment = event.results[i];
        if (!segment) continue;
        combined += segment[0]?.transcript || "";
        if (segment.isFinal) isFinal = true;
      }
      setInterimTranscript(combined);
      setPrompt(combined);
      if (isFinal && combined.trim()) {
        setListening(false);
        setInterimTranscript("");
        void submitUtterance(combined.trim());
      }
    };
    recognition.onerror = () => {
      setListening(false);
      setInterimTranscript("");
    };
    recognition.onend = () => {
      setListening(false);
    };
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }, [listening, submitUtterance]);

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
            void speakText(res.data.turn.reply);
          }
        }
      } finally {
        setConfirming(false);
      }
    },
    [confirming, speakReplies, speakText, stateData?.pendingConfirmation]
  );

  const handleModeChange = useCallback(async (nextMode: LiveOverlayMode) => {
    setMode(nextMode);
    await liveOverlayApi.updateSettings({ mode: nextMode });
  }, []);

  const handleToggleSpeak = useCallback(async () => {
    const next = !speakReplies;
    setSpeakReplies(next);
    await liveOverlayApi.updateSettings({ speakReplies: next });
  }, [speakReplies]);

  const toggleExpand = useCallback(() => {
    setExpanded((prev) => {
      const next = !prev;
      if (floatingWindow) void setLiveOverlayExpanded(next);
      return next;
    });
  }, [floatingWindow]);

  const statusMeta = useMemo(() => {
    if (listening) {
      return { label: "Listening", dotClass: "bg-rose-400 animate-pulse" };
    }
    if (submitting || stateData?.phase === "deciding" || stateData?.phase === "planning") {
      return { label: "Thinking", dotClass: "bg-[rgb(var(--accent-primary))] animate-pulse" };
    }
    if (stateData?.phase === "acting") {
      return { label: "Acting", dotClass: "bg-emerald-400 animate-pulse" };
    }
    if (stateData?.phase === "awaiting_confirmation" || stateData?.pendingConfirmation) {
      return { label: "Confirm", dotClass: "bg-amber-400 animate-pulse" };
    }
    return { label: "Ready", dotClass: "bg-emerald-400" };
  }, [listening, stateData?.pendingConfirmation, stateData?.phase, submitting]);

  const pendingConfirmation = stateData?.pendingConfirmation ?? null;
  const activeDecisionModel = configData?.settings.decisionModel || "typesafe/kev-4b";
  const activePlannerLabel =
    configData?.settings.plannerModel ||
    configData?.agents.find((a) => a.id === configData.settings.plannerAgentId)?.model ||
    "Default agent";

  const hudCard = (
    <div
      className={cn(
        "w-full overflow-hidden rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-panel)] text-[var(--text-primary)] shadow-[0_20px_60px_rgba(0,0,0,0.5)] backdrop-blur-xl",
        !floatingWindow && "max-w-xl"
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--surface-border)] bg-[var(--surface-elevated)] px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          {floatingWindow && (
            <button
              type="button"
              onMouseDown={() => void startLiveOverlayDrag()}
              aria-label="Drag overlay window"
              className="cursor-grab p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] active:cursor-grabbing"
              title="Drag overlay"
            >
              <GripHorizontal className="h-3.5 w-3.5" />
            </button>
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
            aria-label={expanded ? "Collapse overlay drawer" : "Expand overlay drawer"}
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            title={expanded ? "Collapse" : "Expand"}
          >
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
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

      {expanded && (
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
                Speak with{" "}
                <kbd className="rounded border border-[var(--surface-border)] px-1 py-0.5 font-mono text-[10px]">
                  Ctrl+Space
                </kbd>{" "}
                or try a quick command:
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
      )}
    </div>
  );

  if (floatingWindow) {
    return <div className="p-2 select-none">{hudCard}</div>;
  }

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center p-6 bg-[var(--surface-backdrop)]">
      {hudCard}
    </div>
  );
}
