import { saveMemoryImage } from "../memory/memory-images";
import type { RouteHandler } from "./_shared";

export const memoryImageRoutes: Record<string, RouteHandler> = {
  "POST /api/memory/images": (body) => {
    const data = (body && typeof body === "object" ? body : {}) as {
      data_url?: unknown;
      base64?: unknown;
      alt?: unknown;
    };
    const image = saveMemoryImage({
      dataUrl: typeof data.data_url === "string" ? data.data_url : undefined,
      base64: typeof data.base64 === "string" ? data.base64 : undefined,
      alt: typeof data.alt === "string" ? data.alt : undefined,
    });
    return {
      success: true,
      image,
    };
  },
};
