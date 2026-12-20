import type { ToolContext } from "./tools/types";

export function isMcpServerAllowed(context: ToolContext | undefined, serverId: string): boolean {
  if (context?.allowDynamicTools === false || context?.allowMcpTools === false) return false;
  if (context?.deniedMcpServerIds?.includes(serverId)) return false;
  return (
    context?.allowedMcpServerIds === undefined || context.allowedMcpServerIds.includes(serverId)
  );
}
