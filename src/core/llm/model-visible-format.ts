import { encode as encodeToon } from "@toon-format/toon";

export type ModelVisibleStructuredFormat = "json" | "toon";

export interface ModelVisibleStructuredResult {
  content: string;
  format: ModelVisibleStructuredFormat;
  jsonChars: number;
  toonChars?: number;
}

export interface ModelVisibleStructuredOptions {
  toonEnabled?: boolean;
  minSavingsRatio?: number;
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function compactBinaryFields(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (typeof record.screenshot !== "string" || record.screenshot.length < 4096) return value;
  return {
    ...record,
    screenshot: record.filePath
      ? `[binary image omitted; read ${String(record.filePath)} if visual analysis is needed]`
      : "[binary image omitted from model context]",
  };
}

const MIN_TOON_JSON_CHARS = 96;
const MAX_TOON_SINGLE_STRING_CHARS = 12_000;

function hasOversizedStringField(value: unknown, depth = 0): boolean {
  if (depth > 4) return false;
  if (typeof value === "string") return value.length > MAX_TOON_SINGLE_STRING_CHARS;
  if (Array.isArray(value)) {
    for (let index = 0; index < Math.min(value.length, 32); index += 1) {
      if (hasOversizedStringField(value[index], depth + 1)) return true;
    }
    return false;
  }
  if (!value || typeof value !== "object") return false;
  for (const entry of Object.values(value as Record<string, unknown>)) {
    if (hasOversizedStringField(entry, depth + 1)) return true;
  }
  return false;
}

function canTryToon(value: unknown, jsonLength: number): boolean {
  if (value === null || value === undefined || typeof value !== "object") return false;
  if (jsonLength < MIN_TOON_JSON_CHARS) return false;
  if (Array.isArray(value)) {
    if (value.length < 2) return false;
    return !hasOversizedStringField(value);
  }
  const keys = Object.keys(value as Record<string, unknown>);
  if (keys.length === 0) return false;
  return !hasOversizedStringField(value);
}

export function formatStructuredDataForModel(
  value: unknown,
  options: ModelVisibleStructuredOptions = {}
): ModelVisibleStructuredResult {
  const json = safeJsonStringify(value);
  if (!options.toonEnabled || !canTryToon(value, json.length)) {
    return { content: json, format: "json", jsonChars: json.length };
  }

  try {
    const toon = encodeToon(value);
    const minSavingsRatio = options.minSavingsRatio ?? 0.92;
    if (toon.length > 0 && toon.length < json.length * minSavingsRatio) {
      return {
        content: toon,
        format: "toon",
        jsonChars: json.length,
        toonChars: toon.length,
      };
    }
  } catch {}

  return { content: json, format: "json", jsonChars: json.length };
}

export function formatToolResultForModel(
  value: unknown,
  options: ModelVisibleStructuredOptions = {}
): string {
  if (typeof value === "string") return value;
  return formatStructuredDataForModel(compactBinaryFields(value), options).content;
}
