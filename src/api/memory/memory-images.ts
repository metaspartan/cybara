import { randomUUID } from "crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { basename, join, resolve } from "path";
import { memoryDir } from "../../core/paths";

export interface MemoryImageRef {
  alt: string;
  url: string;
}

export interface MemoryImageAsset {
  filename: string;
  url: string;
  alt: string;
  mime_type: string;
  bytes: number;
  markdown: string;
}

export interface MemoryImagePayload {
  data: Uint8Array;
  contentType: string;
  filename: string;
}

const MAX_MEMORY_IMAGE_BYTES = 8 * 1024 * 1024;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;
const MEMORY_IMAGE_URL_PREFIX = "/api/memory/images/";

interface DetectedImageType {
  ext: "png" | "jpg" | "gif" | "webp";
  mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
}

function detectImageType(bytes: Uint8Array): DetectedImageType | null {
  if (bytes.length < 12) return null;
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: "png", mime: "image/png" };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { ext: "gif", mime: "image/gif" };
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
}

function getAssetsDir(baseDir = memoryDir): string {
  return join(baseDir, "assets");
}

function sanitizeAltText(value: string | undefined): string {
  const cleaned = (value ?? "")
    .replace(/[\r\n[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || "Memory image";
}

export function isAllowedMemoryImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith(MEMORY_IMAGE_URL_PREFIX)) {
    const tail = trimmed.slice(MEMORY_IMAGE_URL_PREFIX.length);
    return tail.length > 0 && SAFE_FILENAME_RE.test(tail) && !tail.includes("..");
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function extractMemoryImages(content: string): MemoryImageRef[] {
  const images: MemoryImageRef[] = [];
  const seen = new Set<string>();
  const regex = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
  for (const match of content.matchAll(regex)) {
    const rawAlt = match[1] ?? "";
    const rawUrl = (match[2] ?? "").trim();
    if (!isAllowedMemoryImageUrl(rawUrl)) continue;
    if (seen.has(rawUrl)) continue;
    seen.add(rawUrl);
    images.push({
      alt: sanitizeAltText(rawAlt),
      url: rawUrl,
    });
  }
  return images;
}

export function saveMemoryImage(
  input: {
    dataUrl?: string;
    base64?: string;
    alt?: string;
  },
  baseDir = memoryDir
): MemoryImageAsset {
  const rawInput = (input.dataUrl ?? input.base64 ?? "").trim();
  if (!rawInput) {
    throw new Error("Validation error: image payload is required");
  }
  const commaIdx = rawInput.startsWith("data:") ? rawInput.indexOf(",") : -1;
  const encoded = commaIdx >= 0 ? rawInput.slice(commaIdx + 1).trim() : rawInput;
  if (!encoded || !/^[A-Za-z0-9+/=\s]+$/.test(encoded)) {
    throw new Error("Validation error: invalid base64 image data");
  }
  const estimatedBytes = Math.floor((encoded.replace(/\s+/g, "").length * 3) / 4);
  if (estimatedBytes > MAX_MEMORY_IMAGE_BYTES) {
    throw new Error("Validation error: image exceeds 8 MB size limit");
  }
  const buffer = Buffer.from(encoded, "base64");
  if (buffer.length === 0 || buffer.length > MAX_MEMORY_IMAGE_BYTES) {
    throw new Error("Validation error: image size out of allowed bounds");
  }
  const detected = detectImageType(buffer);
  if (!detected) {
    throw new Error("Validation error: unsupported image format (allowed: PNG, JPEG, GIF, WebP)");
  }

  const assetsDir = getAssetsDir(baseDir);
  mkdirSync(assetsDir, { recursive: true, mode: 0o700 });

  const filename = `img_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}.${detected.ext}`;
  const targetPath = join(assetsDir, filename);
  writeFileSync(targetPath, buffer);

  const alt = sanitizeAltText(input.alt);
  const url = `${MEMORY_IMAGE_URL_PREFIX}${filename}`;
  return {
    filename,
    url,
    alt,
    mime_type: detected.mime,
    bytes: buffer.length,
    markdown: `![${alt}](${url})`,
  };
}

export function readMemoryImage(filename: string, baseDir = memoryDir): MemoryImagePayload | null {
  let decoded = filename;
  try {
    decoded = decodeURIComponent(filename);
  } catch {
    return null;
  }
  const clean = decoded.trim();
  if (
    !clean ||
    !SAFE_FILENAME_RE.test(clean) ||
    clean.includes("..") ||
    basename(clean) !== clean
  ) {
    return null;
  }
  const assetsRoot = resolve(getAssetsDir(baseDir));
  const fullPath = resolve(assetsRoot, clean);
  if (!fullPath.startsWith(assetsRoot) || !existsSync(fullPath)) {
    return null;
  }
  const bytes = new Uint8Array(readFileSync(fullPath));
  const detected = detectImageType(bytes);
  if (!detected) {
    return null;
  }
  return {
    data: bytes,
    contentType: detected.mime,
    filename: clean,
  };
}
