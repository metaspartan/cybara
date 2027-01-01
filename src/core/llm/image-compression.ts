const DEFAULT_COMPRESSION_THRESHOLD_BYTES = 384 * 1024;
const DEFAULT_COMPRESSION_QUALITY = 82;
const MIN_DIMENSION = 64;

export interface ImageCompressionOptions {
  maxBytes?: number;
  quality?: number;
}

export interface JpegCompressionResult {
  data: string;
  mimeType: "image/jpeg";
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
}

export interface SharpPipeline {
  metadata(): Promise<{ width?: number; height?: number; format?: string }>;
  extract(region: { left: number; top: number; width: number; height: number }): SharpPipeline;
  jpeg(options: { quality: number; mozjpeg?: boolean }): SharpPipeline;
  resize(
    widthOrOptions:
      | number
      | {
          width?: number;
          height?: number;
          fit?: "inside" | "fill";
          withoutEnlargement?: boolean;
        },
    height?: number,
    options?: { fit?: "inside" | "fill" }
  ): SharpPipeline;
  greyscale(): SharpPipeline;
  raw(): SharpPipeline;
  toBuffer(): Promise<Buffer>;
}

export type SharpFactory = (input: Uint8Array) => SharpPipeline;

let cachedSharpFactory: SharpFactory | null | undefined;

export async function loadSharp(): Promise<SharpFactory | undefined> {
  if (cachedSharpFactory !== undefined) return cachedSharpFactory ?? undefined;
  try {
    const imported = (await import("sharp")) as unknown as {
      default?: SharpFactory;
    };
    cachedSharpFactory = typeof imported.default === "function" ? imported.default : null;
  } catch {
    cachedSharpFactory = null;
  }
  return cachedSharpFactory ?? undefined;
}

export function shouldCompressImageBytes(
  byteLength: number,
  maxBytes = DEFAULT_COMPRESSION_THRESHOLD_BYTES
): boolean {
  return Number.isFinite(byteLength) && byteLength > maxBytes && maxBytes > 0;
}

export async function compressImageToJpeg(
  input: Uint8Array,
  options: ImageCompressionOptions = {}
): Promise<JpegCompressionResult | undefined> {
  const quality = options.quality ?? DEFAULT_COMPRESSION_QUALITY;
  const maxBytes = options.maxBytes ?? DEFAULT_COMPRESSION_THRESHOLD_BYTES;
  if (input.length === 0 || !shouldCompressImageBytes(input.length, maxBytes)) return undefined;

  const sharpFactory = await loadSharp();
  if (!sharpFactory) return undefined;

  try {
    const pipeline = sharpFactory(input);
    const metadata = await pipeline.metadata();
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return undefined;
    if (width < MIN_DIMENSION || height < MIN_DIMENSION) return undefined;

    const output = await pipeline
      .resize({ fit: "inside", withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    if (output.length === 0 || output.length >= input.length) return undefined;

    return {
      data: output.toString("base64"),
      mimeType: "image/jpeg",
      width: Math.min(width, metadata.width ?? width),
      height,
      originalBytes: input.length,
      compressedBytes: output.length,
    };
  } catch {
    return undefined;
  }
}

export const IMAGE_COMPRESSION_THRESHOLD_BYTES = DEFAULT_COMPRESSION_THRESHOLD_BYTES;
