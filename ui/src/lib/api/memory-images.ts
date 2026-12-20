import { fetchApi } from "@/lib/api-client";
import { getApiAuthToken, withGatewayBasePath } from "@/lib/auth";

export interface MemoryImageRef {
  alt: string;
  url: string;
}

export interface UploadedMemoryImage {
  filename: string;
  url: string;
  alt: string;
  mime_type: string;
  bytes: number;
  markdown: string;
}

export function resolveMemoryImageUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (!trimmed.startsWith("/api/memory/images/")) {
    return trimmed;
  }
  const basePathUrl = withGatewayBasePath(trimmed);
  const token = getApiAuthToken();
  if (!token) return basePathUrl;
  const separator = basePathUrl.includes("?") ? "&" : "?";
  return `${basePathUrl}${separator}token=${encodeURIComponent(token)}`;
}

export function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read image file"));
      }
    };
    reader.onerror = () => reject(new Error("Could not read image file"));
    reader.readAsDataURL(file);
  });
}

export const memoryImageApi = {
  upload: (input: { data_url: string; alt?: string }) =>
    fetchApi<{ success: boolean; image: UploadedMemoryImage }>("/memory/images", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  createMemoryEntry: (input: { file: string; content: string; images?: MemoryImageRef[] }) =>
    fetchApi<{ success: boolean; file: string; appended?: boolean }>("/memory", {
      method: "POST",
      body: JSON.stringify(input),
    }),
};
