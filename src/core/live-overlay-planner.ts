import type {
  LiveOverlayMode,
  OverlayAnnotation,
  OverlayPlannedAction,
  OverlayScreenCapture,
} from "./live-overlay";
import { rescaleOverlayPoint } from "./live-overlay-stream";
import { providerManager } from "./providers";

export interface OverlayCoordinateScale {
  vlmWidth: number;
  vlmHeight: number;
  screenWidth: number;
  screenHeight: number;
  roiOffsetX?: number;
  roiOffsetY?: number;
  roiScreenWidth?: number;
  roiScreenHeight?: number;
}

interface ParsedPlannerResult {
  reply: string;
  done: boolean;
  actions: OverlayPlannedAction[];
  annotations: OverlayAnnotation[];
  plan?: string[];
  escalate?: boolean;
  escalateReason?: string;
}

interface StreamingPlannerCallResult {
  parsed: ParsedPlannerResult;
  streamedCount: number;
  ttftMs?: number;
  firstActionMs?: number;
}

const OPENAI_VISION_PROVIDER_TYPES = new Set([
  "rad",
  "llamacpp",
  "vllm",
  "ollama",
  "lmstudio",
  "sglang",
  "custom",
  "openai",
  "openrouter",
  "deepseek",
  "xai",
  "groq",
  "together",
  "fireworks",
  "mistral",
  "moonshot",
  "kimi",
  "minimax",
  "zhipu",
  "nvidia",
  "azure",
  "openai-compatible",
  "openai_compatible",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function scaleCoordPair(
  x: number,
  y: number,
  scale?: OverlayCoordinateScale
): { x: number; y: number } {
  if (!scale) return { x: Math.round(x), y: Math.round(y) };
  if (
    scale.roiScreenWidth &&
    scale.roiScreenHeight &&
    scale.roiScreenWidth > 0 &&
    scale.roiScreenHeight > 0
  ) {
    const local = rescaleOverlayPoint(
      x,
      y,
      scale.vlmWidth,
      scale.vlmHeight,
      scale.roiScreenWidth,
      scale.roiScreenHeight
    );
    return {
      x: Math.max(0, Math.min(scale.screenWidth, Math.round((scale.roiOffsetX ?? 0) + local.x))),
      y: Math.max(0, Math.min(scale.screenHeight, Math.round((scale.roiOffsetY ?? 0) + local.y))),
    };
  }
  return rescaleOverlayPoint(
    x,
    y,
    scale.vlmWidth,
    scale.vlmHeight,
    scale.screenWidth,
    scale.screenHeight
  );
}

function scaleDimension(value: number, fromDim: number, toDim: number): number {
  if (fromDim <= 0 || toDim <= 0 || fromDim === toDim) return Math.round(value);
  return Math.max(1, Math.round((value / fromDim) * toDim));
}

const IGNORED_PSEUDO_ACTIONS = new Set(["screenshot", "capture", "none", "noop", "observe"]);

export function isDegenerateModelReply(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 48) return false;
  if (/^\{[\s\S]*\}$/.test(trimmed)) return false;
  const whitespaceCount = (trimmed.match(/\s/g) ?? []).length;
  const whitespaceRatio = whitespaceCount / trimmed.length;
  const chunks = trimmed.match(/[A-Za-z0-9_]{3,}/g) ?? [];
  if (trimmed.length >= 80 && whitespaceRatio < 0.03) {
    return true;
  }
  if (/(.{8,140}?)(?:\s*\1){2,}/.test(trimmed)) {
    return true;
  }
  if (chunks.length >= 16) {
    const unique = new Set(chunks.map((c) => c.toLowerCase()));
    if (unique.size / chunks.length < 0.22) {
      return true;
    }
  }
  const ngrams = new Map<string, number>();
  let maxFreq = 0;
  const sample = trimmed.slice(0, 320);
  for (let i = 0; i <= sample.length - 4; i += 1) {
    const gram = sample.slice(i, i + 4);
    const next = (ngrams.get(gram) ?? 0) + 1;
    ngrams.set(gram, next);
    if (next > maxFreq) maxFreq = next;
  }
  return sample.length >= 64 && maxFreq >= Math.max(8, Math.floor(sample.length / 18));
}

const ACTION_ALIASES: Readonly<Record<string, string>> = {
  hotkey: "key",
  press: "key",
  shortcut: "key",
  focus: "focus_app",
  focus_window: "focus_app",
  open_app: "focus_app",
  launch: "focus_app",
  launch_app: "focus_app",
  switch_app: "focus_app",
  activate: "focus_app",
  sleep: "wait",
};

function normalizePlannedAction(
  item: Record<string, unknown>,
  scale?: OverlayCoordinateScale
): OverlayPlannedAction | null {
  if (typeof item.action !== "string" || !item.action.trim()) return null;
  const rawAction = item.action.trim().toLowerCase();
  if (IGNORED_PSEUDO_ACTIONS.has(rawAction)) return null;
  const action = ACTION_ALIASES[rawAction] ?? rawAction;
  const appCandidate =
    typeof item.app === "string"
      ? item.app
      : typeof item.application === "string"
        ? item.application
        : typeof item.name === "string"
          ? item.name
          : typeof item.window === "string"
            ? item.window
            : undefined;
  const app = appCandidate?.trim() || undefined;
  if (action === "focus_app" && !app) return null;
  const raiseWindow =
    action === "focus_app"
      ? typeof item.raiseWindow === "boolean"
        ? item.raiseWindow
        : true
      : undefined;
  const rawX = typeof item.x === "number" && Number.isFinite(item.x) ? item.x : undefined;
  const rawY = typeof item.y === "number" && Number.isFinite(item.y) ? item.y : undefined;
  const scaled =
    rawX !== undefined && rawY !== undefined ? scaleCoordPair(rawX, rawY, scale) : undefined;
  const x = scaled?.x ?? (rawX !== undefined ? Math.round(rawX) : undefined);
  const y = scaled?.y ?? (rawY !== undefined ? Math.round(rawY) : undefined);
  const direction =
    item.direction === "up" ||
    item.direction === "down" ||
    item.direction === "left" ||
    item.direction === "right"
      ? item.direction
      : undefined;
  const amount =
    typeof item.amount === "number" && Number.isFinite(item.amount)
      ? Math.max(1, Math.min(30, Math.round(item.amount)))
      : undefined;
  const text = typeof item.text === "string" ? item.text : undefined;
  const key = typeof item.key === "string" ? item.key : undefined;
  const keys = Array.isArray(item.keys)
    ? item.keys.filter((value): value is string => typeof value === "string" && value.length > 0)
    : undefined;
  const label =
    typeof item.label === "string" && item.label.trim()
      ? item.label.trim()
      : app
        ? `Focus ${app}`
        : x !== undefined && y !== undefined
          ? `${action} (${x}, ${y})`
          : text
            ? `${action} "${text.slice(0, 36)}"`
            : action;
  return {
    action,
    label,
    ...(app ? { app } : {}),
    ...(raiseWindow !== undefined ? { raiseWindow } : {}),
    ...(x !== undefined ? { x } : {}),
    ...(y !== undefined ? { y } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(key !== undefined ? { key } : {}),
    ...(keys && keys.length > 0 ? { keys } : {}),
    ...(direction ? { direction } : {}),
    ...(amount !== undefined ? { amount } : {}),
    risky: item.risky === true,
    source: "planner",
    status: "planned",
  };
}

function normalizeOverlayAnnotation(
  ann: Record<string, unknown>,
  scale?: OverlayCoordinateScale
): OverlayAnnotation | null {
  const kind =
    ann.kind === "ring" || ann.kind === "box" || ann.kind === "arrow" || ann.kind === "label"
      ? ann.kind
      : "ring";
  const rawX =
    typeof ann.x === "number" && Number.isFinite(ann.x)
      ? ann.x
      : typeof ann.x0 === "number" && Number.isFinite(ann.x0)
        ? ann.x0
        : null;
  const rawY =
    typeof ann.y === "number" && Number.isFinite(ann.y)
      ? ann.y
      : typeof ann.y0 === "number" && Number.isFinite(ann.y0)
        ? ann.y0
        : null;
  if (rawX === null || rawY === null) return null;
  const origin = scaleCoordPair(rawX, rawY, scale);
  const rawWidth =
    typeof ann.width === "number" && Number.isFinite(ann.width)
      ? ann.width
      : typeof ann.x1 === "number" && Number.isFinite(ann.x1) && ann.x1 > rawX
        ? ann.x1 - rawX
        : undefined;
  const rawHeight =
    typeof ann.height === "number" && Number.isFinite(ann.height)
      ? ann.height
      : typeof ann.y1 === "number" && Number.isFinite(ann.y1) && ann.y1 > rawY
        ? ann.y1 - rawY
        : undefined;
  const width =
    rawWidth !== undefined
      ? scale
        ? scaleDimension(rawWidth, scale.vlmWidth, scale.screenWidth)
        : Math.round(rawWidth)
      : undefined;
  const height =
    rawHeight !== undefined
      ? scale
        ? scaleDimension(rawHeight, scale.vlmHeight, scale.screenHeight)
        : Math.round(rawHeight)
      : undefined;
  const rawX2 = typeof ann.x2 === "number" && Number.isFinite(ann.x2) ? ann.x2 : undefined;
  const rawY2 = typeof ann.y2 === "number" && Number.isFinite(ann.y2) ? ann.y2 : undefined;
  const end =
    rawX2 !== undefined && rawY2 !== undefined ? scaleCoordPair(rawX2, rawY2, scale) : undefined;
  const label = typeof ann.label === "string" && ann.label.trim() ? ann.label.trim() : undefined;
  return {
    kind,
    x: origin.x,
    y: origin.y,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(end ? { x2: end.x, y2: end.y } : {}),
    ...(label ? { label } : {}),
  };
}

export function parsePlannerOutputWithScale(
  rawText: string,
  maxSteps: number,
  scale?: OverlayCoordinateScale
): ParsedPlannerResult {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json|ndjson|jsonl)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch?.[1]?.trim() || trimmed;

  const ndjsonLines = candidate
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{") && line.endsWith("}"));

  if (ndjsonLines.length >= 1) {
    const actions: OverlayPlannedAction[] = [];
    const annotations: OverlayAnnotation[] = [];
    let plan: string[] | undefined;
    let escalate = false;
    let escalateReason: string | undefined;
    let reply = "";
    let done = true;
    let matchedNdjson = false;

    for (const line of ndjsonLines) {
      try {
        const parsed = JSON.parse(line) as unknown;
        if (!isRecord(parsed)) continue;
        if (parsed.type === "escalate") {
          escalate = true;
          if (typeof parsed.reason === "string" && parsed.reason.trim()) {
            escalateReason = parsed.reason.trim();
          }
          matchedNdjson = true;
          continue;
        }
        if (parsed.type === "plan" && Array.isArray(parsed.steps)) {
          const steps = parsed.steps
            .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
            .map((s) => s.trim())
            .slice(0, 6);
          if (steps.length > 0) {
            plan = steps;
            matchedNdjson = true;
          }
          continue;
        }
        if (parsed.type === "action" && actions.length < maxSteps) {
          const normalized = normalizePlannedAction(parsed, scale);
          if (normalized) {
            actions.push(normalized);
            matchedNdjson = true;
          }
          continue;
        }
        if (parsed.type === "annotation" && annotations.length < 8) {
          const normalized = normalizeOverlayAnnotation(parsed, scale);
          if (normalized) {
            annotations.push(normalized);
            matchedNdjson = true;
          }
          continue;
        }
        if (parsed.type === "done" || parsed.type === "reply") {
          if (typeof parsed.reply === "string" && parsed.reply.trim()) {
            reply = parsed.reply.trim();
          }
          if (typeof parsed.done === "boolean") {
            done = parsed.done;
          }
          if (Array.isArray(parsed.plan)) {
            const steps = parsed.plan
              .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
              .map((s) => s.trim())
              .slice(0, 6);
            if (steps.length > 0) plan = steps;
          }
          matchedNdjson = true;
        }
      } catch {
        void 0;
      }
    }

    if (matchedNdjson) {
      return {
        reply: reply || (actions.length > 0 ? "Executed desktop actions." : "Done."),
        done,
        actions,
        annotations,
        ...(plan ? { plan } : {}),
        ...(escalate ? { escalate: true, escalateReason } : {}),
      };
    }
  }

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as unknown;
      if (isRecord(parsed)) {
        const reply =
          typeof parsed.reply === "string" && parsed.reply.trim()
            ? parsed.reply.trim()
            : "Planned desktop actions.";
        const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
        const actions: OverlayPlannedAction[] = [];
        for (const item of rawActions.slice(0, maxSteps)) {
          if (!isRecord(item)) continue;
          const normalized = normalizePlannedAction(item, scale);
          if (normalized) actions.push(normalized);
        }
        const rawAnnotations = Array.isArray(parsed.annotations) ? parsed.annotations : [];
        const annotations: OverlayAnnotation[] = [];
        for (const ann of rawAnnotations.slice(0, 8)) {
          if (!isRecord(ann)) continue;
          const normalized = normalizeOverlayAnnotation(ann, scale);
          if (normalized) annotations.push(normalized);
        }
        const done = typeof parsed.done === "boolean" ? parsed.done : true;
        const plan = Array.isArray(parsed.plan)
          ? parsed.plan
              .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
              .map((s) => s.trim())
              .slice(0, 6)
          : undefined;
        const escalate = parsed.escalate === true;
        const escalateReason =
          typeof parsed.reason === "string" && parsed.reason.trim()
            ? parsed.reason.trim()
            : undefined;
        return {
          reply,
          done,
          actions,
          annotations,
          ...(plan && plan.length > 0 ? { plan } : {}),
          ...(escalate ? { escalate: true, escalateReason } : {}),
        };
      }
    } catch {
      void 0;
    }
  }

  const truncatedReplyMatch = candidate.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)+)"/);
  if (truncatedReplyMatch?.[1]) {
    try {
      const extracted = JSON.parse(`"${truncatedReplyMatch[1]}"`) as string;
      if (extracted.trim()) {
        return {
          reply: extracted.trim(),
          done: true,
          actions: [],
          annotations: [],
        };
      }
    } catch {
      void 0;
    }
  }

  return {
    reply: trimmed || "Done.",
    done: true,
    actions: [],
    annotations: [],
  };
}

export class IncrementalPlannerStreamParser {
  private readonly maxSteps: number;
  private readonly scale?: OverlayCoordinateScale;
  private readonly onAction?: (action: OverlayPlannedAction) => void;
  private readonly onAnnotation?: (annotation: OverlayAnnotation) => void;
  private fullText = "";
  private lineBuffer = "";
  private readonly streamedActions: OverlayPlannedAction[] = [];
  private readonly streamedAnnotations: OverlayAnnotation[] = [];
  private streamedPlan: string[] | undefined;
  private escalated = false;
  private escalateReason: string | undefined;
  private doneReply = "";
  private doneFlag = true;
  private sawStructuredNdjson = false;

  constructor(options: {
    maxSteps: number;
    scale?: OverlayCoordinateScale;
    onAction?: (action: OverlayPlannedAction) => void;
    onAnnotation?: (annotation: OverlayAnnotation) => void;
  }) {
    this.maxSteps = options.maxSteps;
    this.scale = options.scale;
    this.onAction = options.onAction;
    this.onAnnotation = options.onAnnotation;
  }

  push(delta: string): void {
    if (!delta) return;
    this.fullText += delta;
    this.lineBuffer += delta;
    let newlineIndex = this.lineBuffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = this.lineBuffer.slice(0, newlineIndex).trim();
      this.lineBuffer = this.lineBuffer.slice(newlineIndex + 1);
      this.processLine(line);
      newlineIndex = this.lineBuffer.indexOf("\n");
    }
  }

  private processLine(line: string): void {
    if (!line.startsWith("{") || !line.endsWith("}")) return;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (!isRecord(parsed)) return;
      if (parsed.type === "escalate") {
        this.sawStructuredNdjson = true;
        this.escalated = true;
        if (typeof parsed.reason === "string" && parsed.reason.trim()) {
          this.escalateReason = parsed.reason.trim();
        }
        return;
      }
      if (parsed.type === "plan" && Array.isArray(parsed.steps)) {
        const steps = parsed.steps
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .map((s) => s.trim())
          .slice(0, 6);
        if (steps.length > 0) {
          this.sawStructuredNdjson = true;
          this.streamedPlan = steps;
        }
        return;
      }
      if (parsed.type === "action" && this.streamedActions.length < this.maxSteps) {
        const normalized = normalizePlannedAction(parsed, this.scale);
        if (normalized) {
          this.sawStructuredNdjson = true;
          this.streamedActions.push(normalized);
          this.onAction?.(normalized);
        }
        return;
      }
      if (parsed.type === "annotation" && this.streamedAnnotations.length < 8) {
        const normalized = normalizeOverlayAnnotation(parsed, this.scale);
        if (normalized) {
          this.sawStructuredNdjson = true;
          this.streamedAnnotations.push(normalized);
          this.onAnnotation?.(normalized);
        }
        return;
      }
      if (parsed.type === "done" || parsed.type === "reply") {
        this.sawStructuredNdjson = true;
        if (typeof parsed.reply === "string" && parsed.reply.trim()) {
          this.doneReply = parsed.reply.trim();
        }
        if (typeof parsed.done === "boolean") {
          this.doneFlag = parsed.done;
        }
        if (Array.isArray(parsed.plan)) {
          const steps = parsed.plan
            .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
            .map((s) => s.trim())
            .slice(0, 6);
          if (steps.length > 0) this.streamedPlan = steps;
        }
      }
    } catch {
      void 0;
    }
  }

  finalize(): { parsed: ParsedPlannerResult; streamedCount: number } {
    const remaining = this.lineBuffer.trim();
    if (remaining) {
      this.lineBuffer = "";
      this.processLine(remaining);
    }
    if (this.sawStructuredNdjson) {
      return {
        parsed: {
          reply:
            this.doneReply ||
            (this.streamedActions.length > 0 ? "Executed desktop actions." : "Done."),
          done: this.doneFlag,
          actions: this.streamedActions,
          annotations: this.streamedAnnotations,
          ...(this.streamedPlan ? { plan: this.streamedPlan } : {}),
          ...(this.escalated ? { escalate: true, escalateReason: this.escalateReason } : {}),
        },
        streamedCount: this.streamedActions.length,
      };
    }
    const parsed = parsePlannerOutputWithScale(this.fullText, this.maxSteps, this.scale);
    return { parsed, streamedCount: 0 };
  }
}

export function buildOverlayPlannerPrompt(
  mode: LiveOverlayMode,
  maxSteps: number,
  screen: OverlayScreenCapture | null,
  round = 1,
  maxRounds = 1
): string {
  const coordWidth = screen?.vlmWidth || screen?.width;
  const coordHeight = screen?.vlmHeight || screen?.height;
  const screenMeta =
    coordWidth && coordHeight
      ? `Image dimensions: ${coordWidth}x${coordHeight}. Emit pixel coordinates strictly inside 0..${coordWidth} x 0..${coordHeight}.`
      : "Screen dimensions are unknown; prefer keyboard/scroll/text actions or explain clearly.";
  return [
    "You are Cybara Live Overlay, an ultra-low-latency voice-and-vision desktop controller.",
    `Active mode: ${mode}. Max actions this round: ${maxSteps}. Round ${round}/${maxRounds}.`,
    screenMeta,
    "Respond ONLY with newline-delimited JSON objects (NDJSON — one compact JSON object per line, no markdown fences). Emit actions FIRST so execution starts immediately, then emit the final done line:",
    '{"type":"annotation","kind":"ring|box|arrow|label","x":640,"y":360,"width":140,"height":44,"label":"Target"}',
    '{"type":"action","action":"click|double_click|right_click|move|type|key|hotkey|scroll|wait|focus_app","label":"Click search","app":"optional app name for focus_app","x":640,"y":360,"text":"optional","keys":["Control","t"],"direction":"down","amount":5,"risky":false}',
    '{"type":"plan","steps":["next fast step 1","next fast step 2"]}',
    '{"type":"done","reply":"concise 1-2 sentence spoken-friendly answer","done":true}',
    "Rules:",
    "1. Emit each action on its own NDJSON line immediately (no leading prose, no code fences).",
    "2. If the user asks what is on screen or asks a question, emit ZERO annotations and ZERO actions — ONLY emit the single final done line describing what you see clearly in plain language with `done: true`.",
    "3. In `drive` mode, if more rounds are needed, set `done: false` and emit a short `plan` line so subsequent rounds execute via the fast policy.",
    "4. Set `risky: true` on any action that sends messages/emails, deletes files, submits payments, or enters credentials.",
    "5. Keep `reply` crisp and concise for instant voice playback.",
  ].join("\n");
}

function extractSseContentDelta(payload: unknown): string {
  if (!isRecord(payload)) return "";
  const choices = payload.choices;
  if (!Array.isArray(choices) || choices.length === 0) return "";
  const first = choices[0];
  if (!isRecord(first)) return "";
  const delta = first.delta;
  if (isRecord(delta)) {
    if (typeof delta.content === "string") return delta.content;
    if (Array.isArray(delta.content)) {
      return delta.content
        .map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
        .join("");
    }
  }
  const message = first.message;
  if (isRecord(message)) {
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
        .join("");
    }
  }
  return "";
}

const LOCAL_THINKING_TOGGLE_PROVIDERS = new Set([
  "rad",
  "llamacpp",
  "vllm",
  "ollama",
  "lmstudio",
  "sglang",
  "custom",
  "openai-compatible",
  "openai_compatible",
]);

export function buildVisionPlannerRequestBody(input: {
  providerType: string;
  model: string;
  systemPrompt: string;
  userText: string;
  screenshotBase64: string;
  screenshotMimeType?: string;
  maxTokens?: number;
  temperature?: number;
  suppressReasoning?: boolean;
}): Record<string, unknown> {
  const mime = input.screenshotMimeType || "image/jpeg";
  const body: Record<string, unknown> = {
    model: input.model,
    max_tokens: input.maxTokens ?? 768,
    temperature: input.temperature ?? 0.15,
    stream: true,
    messages: [
      { role: "system", content: input.systemPrompt },
      {
        role: "user",
        content: [
          { type: "text", text: input.userText },
          {
            type: "image_url",
            image_url: { url: `data:${mime};base64,${input.screenshotBase64}` },
          },
        ],
      },
    ],
  };
  if (input.suppressReasoning) {
    if (LOCAL_THINKING_TOGGLE_PROVIDERS.has(input.providerType)) {
      body.chat_template_kwargs = { enable_thinking: false };
    } else if (
      input.providerType === "openai" ||
      input.providerType === "openrouter" ||
      input.providerType === "xai"
    ) {
      body.reasoning_effort = "low";
    }
  }
  return body;
}

export async function streamOpenAiCompatibleVisionPlanner(input: {
  providerId?: string;
  model?: string;
  systemPrompt: string;
  userText: string;
  screenshotBase64?: string;
  screenshotMimeType?: string;
  maxSteps: number;
  maxTokens?: number;
  temperature?: number;
  suppressReasoning?: boolean;
  scale?: OverlayCoordinateScale;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onAction?: (action: OverlayPlannedAction) => void;
  onAnnotation?: (annotation: OverlayAnnotation) => void;
}): Promise<StreamingPlannerCallResult | null> {
  if (!input.providerId || !input.model || !input.screenshotBase64) return null;
  const provider = providerManager.get(input.providerId);
  if (!provider?.base_url || !OPENAI_VISION_PROVIDER_TYPES.has(provider.provider)) {
    return null;
  }
  const baseUrl = provider.base_url.replace(/\/+$/, "");
  const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (provider.api_key) {
    headers.Authorization = `Bearer ${provider.api_key}`;
  }
  const fetcher = input.fetchImpl ?? fetch;
  const started = performance.now();
  const primaryBody = buildVisionPlannerRequestBody({
    providerType: provider.provider,
    model: input.model,
    systemPrompt: input.systemPrompt,
    userText: input.userText,
    screenshotBase64: input.screenshotBase64,
    screenshotMimeType: input.screenshotMimeType,
    maxTokens: input.maxTokens,
    temperature: input.temperature,
    suppressReasoning: input.suppressReasoning,
  });
  let response = await fetcher(endpoint, {
    method: "POST",
    headers,
    signal: input.signal,
    body: JSON.stringify(primaryBody),
  });
  if (!response.ok && response.status === 400 && input.suppressReasoning) {
    const fallbackBody = buildVisionPlannerRequestBody({
      providerType: provider.provider,
      model: input.model,
      systemPrompt: input.systemPrompt,
      userText: input.userText,
      screenshotBase64: input.screenshotBase64,
      screenshotMimeType: input.screenshotMimeType,
      maxTokens: input.maxTokens,
      temperature: input.temperature,
      suppressReasoning: false,
    });
    response = await fetcher(endpoint, {
      method: "POST",
      headers,
      signal: input.signal,
      body: JSON.stringify(fallbackBody),
    });
  }
  if (!response.ok) return null;

  let ttftMs: number | undefined;
  let firstActionMs: number | undefined;
  const parser = new IncrementalPlannerStreamParser({
    maxSteps: input.maxSteps,
    scale: input.scale,
    onAction: (action) => {
      if (firstActionMs === undefined) {
        firstActionMs = Math.round(performance.now() - started);
      }
      input.onAction?.(action);
    },
    onAnnotation: input.onAnnotation,
  });

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("text/event-stream") || !response.body) {
    const payload = (await response.json()) as unknown;
    const text = extractSseContentDelta(payload);
    ttftMs = Math.round(performance.now() - started);
    parser.push(text);
    const finalized = parser.finalize();
    return { ...finalized, ttftMs, firstActionMs };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      let lineBreak = sseBuffer.indexOf("\n");
      while (lineBreak >= 0) {
        const rawLine = sseBuffer.slice(0, lineBreak).trim();
        sseBuffer = sseBuffer.slice(lineBreak + 1);
        if (rawLine.startsWith("data:")) {
          const dataStr = rawLine.slice(5).trim();
          if (dataStr && dataStr !== "[DONE]") {
            try {
              const chunk = JSON.parse(dataStr) as unknown;
              const delta = extractSseContentDelta(chunk);
              if (delta) {
                if (ttftMs === undefined) {
                  ttftMs = Math.round(performance.now() - started);
                }
                parser.push(delta);
              }
            } catch {
              void 0;
            }
          }
        }
        lineBreak = sseBuffer.indexOf("\n");
      }
    }
  } finally {
    reader.releaseLock();
  }

  const finalized = parser.finalize();
  return { ...finalized, ttftMs, firstActionMs };
}
