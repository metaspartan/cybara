import { existsSync } from "fs";
import { readFile, stat } from "fs/promises";
import { extname } from "path";
import {
  isIdePathAllowed,
  isIdeAccessiblePath,
  normalizeIdeInputPath,
  resolveCanonicalPath,
} from "./ide-path-policy";

const MAX_RAW_IMAGE_BYTES = 25 * 1024 * 1024;

export type IdeRawImageResult =
  | {
      success: true;
      data: Uint8Array;
      contentType: string;
      size: number;
    }
  | {
      success: false;
      error: string;
      status: number;
    };

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".avif",
  ".mp3",
  ".mp4",
  ".wav",
  ".webm",
  ".ogg",
  ".mov",
  ".mkv",
  ".avi",
  ".flac",
  ".m4a",
  ".zip",
  ".tar",
  ".gz",
  ".bz2",
  ".xz",
  ".zst",
  ".rar",
  ".7z",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".o",
  ".a",
  ".lib",
  ".bin",
  ".dat",
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".db",
  ".sqlite",
  ".sqlite3",
  ".parquet",
  ".arrow",
  ".dmg",
  ".pkg",
  ".deb",
  ".rpm",
  ".msi",
  ".apk",
  ".ipa",
  ".jar",
  ".war",
  ".class",
  ".pyc",
]);

const BINARY_SNIFF_BYTES = 8192;

export function isIdeBinaryExtension(extension: string): boolean {
  return BINARY_EXTENSIONS.has(extension.toLowerCase());
}

export function isIdeImageExtension(extension: string): boolean {
  return Object.prototype.hasOwnProperty.call(IMAGE_MIME_BY_EXTENSION, extension.toLowerCase());
}

export function getIdeImageMimeType(extension: string): string | null {
  return IMAGE_MIME_BY_EXTENSION[extension.toLowerCase()] ?? null;
}

export function bufferLooksBinary(bytes: Uint8Array): boolean {
  const sampleLength = Math.min(bytes.length, BINARY_SNIFF_BYTES);
  if (sampleLength === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < sampleLength; i += 1) {
    const byte = bytes[i] ?? 0;
    if (byte === 0) return true;
    if (byte < 7 || (byte > 14 && byte < 32 && byte !== 27)) {
      suspicious += 1;
    }
  }
  return suspicious / sampleLength > 0.2;
}

export async function readIdeRawImage(inputPath: string): Promise<IdeRawImageResult> {
  const targetPath = normalizeIdeInputPath(inputPath);
  if (!isIdePathAllowed(targetPath)) {
    return { success: false, error: "Access denied: Invalid path", status: 403 };
  }
  if (!existsSync(targetPath)) {
    return { success: false, error: "File does not exist", status: 404 };
  }
  const canonicalTargetPath = resolveCanonicalPath(targetPath);
  if (!isIdeAccessiblePath(canonicalTargetPath)) {
    return { success: false, error: "Access denied: Invalid path", status: 403 };
  }
  const ext = extname(targetPath).toLowerCase();
  if (!isIdeImageExtension(ext)) {
    return { success: false, error: "Unsupported preview media type", status: 415 };
  }
  const contentType = getIdeImageMimeType(ext);
  if (!contentType) {
    return { success: false, error: "Unsupported preview media type", status: 415 };
  }
  try {
    const stats = await stat(targetPath);
    if (stats.isDirectory()) {
      return { success: false, error: "Cannot read directory as image", status: 400 };
    }
    if (stats.size > MAX_RAW_IMAGE_BYTES) {
      return { success: false, error: "Image exceeds preview size limit", status: 413 };
    }
    const data = await readFile(targetPath);
    return { success: true, data, contentType, size: stats.size };
  } catch (err) {
    return {
      success: false,
      error: `Failed to read image: ${err instanceof Error ? err.message : String(err)}`,
      status: 500,
    };
  }
}
