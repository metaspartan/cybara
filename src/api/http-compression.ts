import { readFileSync, statSync } from "fs";

const MIN_COMPRESS_BYTES = 2048;
const MIN_STATIC_COMPRESS_BYTES = 1024;
const MAX_STATIC_CACHE_ENTRIES = 96;
const MAX_STATIC_CACHE_FILE_BYTES = 4 * 1024 * 1024;

interface CachedStaticAsset {
  size: number;
  mtimeMs: number;
  etag: string;
  raw: Uint8Array;
  gzipped: Uint8Array | null;
}

const staticAssetCache = new Map<string, CachedStaticAsset>();

function isCompressibleContentType(contentType: string): boolean {
  const normalized = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return (
    normalized.startsWith("text/") ||
    normalized === "application/javascript" ||
    normalized === "application/json" ||
    normalized === "application/xml" ||
    normalized === "image/svg+xml"
  );
}

function matchesIfNoneMatch(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === "*") return true;
  const target = etag.replace(/^W\//i, "");
  for (const part of trimmed.split(",")) {
    const candidate = part.trim().replace(/^W\//i, "");
    if (candidate === target) return true;
  }
  return false;
}

function getOrLoadStaticAsset(filePath: string, contentType: string): CachedStaticAsset {
  let statSize = -1;
  let statMtimeMs = 0;
  try {
    const stat = statSync(filePath);
    statSize = stat.size;
    statMtimeMs = stat.mtimeMs;
  } catch {
    statSize = -1;
  }

  const cached = staticAssetCache.get(filePath);
  if (cached && (statSize < 0 || (cached.size === statSize && cached.mtimeMs === statMtimeMs))) {
    staticAssetCache.delete(filePath);
    staticAssetCache.set(filePath, cached);
    return cached;
  }

  const rawBuffer = readFileSync(filePath);
  const raw = new Uint8Array(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength);
  const effectiveSize = statSize >= 0 ? statSize : raw.byteLength;
  const etag = `"${effectiveSize.toString(36)}-${Math.trunc(statMtimeMs).toString(36)}"`;

  let gzipped: Uint8Array | null = null;
  if (isCompressibleContentType(contentType) && raw.byteLength >= MIN_STATIC_COMPRESS_BYTES) {
    const candidate = Bun.gzipSync(raw, { level: 6 });
    if (candidate.byteLength < raw.byteLength) {
      gzipped = candidate;
    }
  }

  const entry: CachedStaticAsset = {
    size: effectiveSize,
    mtimeMs: statMtimeMs,
    etag,
    raw,
    gzipped,
  };

  if (raw.byteLength <= MAX_STATIC_CACHE_FILE_BYTES) {
    if (staticAssetCache.size >= MAX_STATIC_CACHE_ENTRIES) {
      const oldestKey = staticAssetCache.keys().next().value;
      if (oldestKey !== undefined) {
        staticAssetCache.delete(oldestKey);
      }
    }
    staticAssetCache.set(filePath, entry);
  }

  return entry;
}

export function createCachedStaticAssetResponse(
  filePath: string,
  options: {
    contentType: string;
    headers: Record<string, string>;
    acceptEncoding?: string;
    ifNoneMatch?: string;
    method?: string;
  }
): Response {
  const entry = getOrLoadStaticAsset(filePath, options.contentType);
  const baseHeaders = mergeVaryAcceptEncoding({
    ...options.headers,
    "Content-Type": options.contentType,
    ETag: entry.etag,
  });

  if (
    (options.method === "GET" || options.method === "HEAD" || !options.method) &&
    matchesIfNoneMatch(options.ifNoneMatch, entry.etag)
  ) {
    return new Response(null, {
      status: 304,
      headers: baseHeaders,
    });
  }

  const useGzip = Boolean(entry.gzipped && acceptsGzipEncoding(options.acceptEncoding));
  const body = useGzip && entry.gzipped ? entry.gzipped : entry.raw;
  const responseHeaders: Record<string, string> = useGzip
    ? {
        ...baseHeaders,
        "Content-Encoding": "gzip",
        "Content-Length": String(body.byteLength),
      }
    : {
        ...baseHeaders,
        "Content-Length": String(body.byteLength),
      };

  if (options.method === "HEAD") {
    return new Response(null, {
      status: 200,
      headers: responseHeaders,
    });
  }

  return new Response(body, {
    status: 200,
    headers: responseHeaders,
  });
}

export function acceptsGzipEncoding(acceptEncoding: string | undefined): boolean {
  if (!acceptEncoding) return false;
  const parts = acceptEncoding.toLowerCase().split(",");
  for (const part of parts) {
    const [rawName, ...params] = part.trim().split(";");
    const name = rawName?.trim();
    if (name !== "gzip" && name !== "*") continue;
    let allowed = true;
    for (const param of params) {
      const [key, val] = param.trim().split("=");
      if (key?.trim() === "q" && Number(val) === 0) {
        allowed = false;
      }
    }
    if (allowed) return true;
  }
  return false;
}

function mergeVaryAcceptEncoding(headers: Record<string, string>): Record<string, string> {
  const existingKey = Object.keys(headers).find((key) => key.toLowerCase() === "vary");
  if (!existingKey) {
    return { ...headers, Vary: "Accept-Encoding" };
  }
  const existing = headers[existingKey] ?? "";
  if (existing.toLowerCase().includes("accept-encoding")) {
    return headers;
  }
  return {
    ...headers,
    [existingKey]: existing ? `${existing}, Accept-Encoding` : "Accept-Encoding",
  };
}

export function createCompressedApiResponse(
  payloadText: string,
  options: {
    status: number;
    headers: Record<string, string>;
    acceptEncoding?: string;
    method?: string;
  }
): Response {
  const baseHeaders = mergeVaryAcceptEncoding(options.headers);
  if (
    options.method === "HEAD" ||
    options.status === 204 ||
    options.status === 304 ||
    payloadText.length < MIN_COMPRESS_BYTES ||
    !acceptsGzipEncoding(options.acceptEncoding)
  ) {
    return new Response(payloadText, {
      status: options.status,
      headers: baseHeaders,
    });
  }

  const hasContentEncoding = Object.keys(baseHeaders).some(
    (key) => key.toLowerCase() === "content-encoding"
  );
  if (hasContentEncoding) {
    return new Response(payloadText, {
      status: options.status,
      headers: baseHeaders,
    });
  }

  const encoded = new TextEncoder().encode(payloadText);
  if (encoded.byteLength < MIN_COMPRESS_BYTES) {
    return new Response(encoded, {
      status: options.status,
      headers: baseHeaders,
    });
  }

  const compressed = Bun.gzipSync(encoded, { level: 6 });
  if (compressed.byteLength >= encoded.byteLength) {
    return new Response(encoded, {
      status: options.status,
      headers: baseHeaders,
    });
  }

  return new Response(compressed, {
    status: options.status,
    headers: {
      ...baseHeaders,
      "Content-Encoding": "gzip",
      "Content-Length": String(compressed.byteLength),
    },
  });
}
