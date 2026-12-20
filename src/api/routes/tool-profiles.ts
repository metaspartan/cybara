import { validateToolProfiles } from "../../core/toolsets";
import type { RouteHandler } from "./_shared";

export const toolProfileRoutes: Record<string, RouteHandler> = {
  "POST /api/agents/tool-profiles/validate": (body) => {
    const data = (body || {}) as { tool_profiles?: unknown };
    const validation = validateToolProfiles(data.tool_profiles);
    if (!validation.valid) throw new Error(validation.error || "Invalid tool profiles");
    return { success: true };
  },
};
