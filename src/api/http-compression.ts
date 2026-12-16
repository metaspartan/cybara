const MIN_COMPRESS_BYTES = 2048;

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
