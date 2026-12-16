export interface TUIChatCommandOption {
  name: string;
  detail: string;
}

export const TUI_CHAT_COMMANDS: TUIChatCommandOption[] = [
  { name: "/help", detail: "Show command reference" },
  { name: "/status", detail: "Show session, model, and queue state" },
  { name: "/agents", detail: "List available agents" },
  { name: "/skills", detail: "Show installed and available skills" },
  { name: "/mcp", detail: "Show connected MCP services" },
  { name: "/lsp", detail: "Show language server status" },
  { name: "/ide", detail: "Open the workspace or a file in Cybara IDE" },
  { name: "/memory", detail: "Show memory and indexing health" },
  { name: "/logs", detail: "Show recent gateway logs" },
  { name: "/agent", detail: "Switch the active chat agent" },
  { name: "/transfer", detail: "Transfer this chat to another agent" },
  { name: "/model", detail: "Show or override the model for future turns" },
  { name: "/router", detail: "Use or disable model router for new turns" },
  { name: "/permissions", detail: "Show or change tool approval mode" },
  { name: "/followups", detail: "Show or change queue and steer behavior" },
  { name: "/tools", detail: "Show or change the active agent tool profile" },
  { name: "/reasoning", detail: "Show or change reasoning effort" },
  { name: "/title", detail: "Rename the current session" },
  { name: "/workspace", detail: "Show or change the current workspace" },
  { name: "/context", detail: "Show context, compaction, and token usage" },
  { name: "/usage", detail: "Show token usage for this session" },
  { name: "/environment", detail: "Toggle the environment panel" },
  { name: "/plan", detail: "Show the latest plan state" },
  { name: "/goal", detail: "Manage a persistent session goal" },
  { name: "/loop", detail: "Alias for session goal workflows" },
  { name: "/diff", detail: "Show file changes detected in the session" },
  { name: "/diffs", detail: "Show file changes detected in the session" },
  { name: "/tasks", detail: "Show current tasks" },
  { name: "/subagents", detail: "List or spawn subagents" },
  { name: "/compact", detail: "Show compaction status" },
  { name: "/pending", detail: "Refresh queued follow-ups" },
  { name: "/queue", detail: "Queue a follow-up while the run continues" },
  { name: "/steer", detail: "Inject a queued message into the active run" },
  { name: "/edit", detail: "Edit a queued follow-up" },
  { name: "/delete", detail: "Delete a queued follow-up" },
  { name: "/reorder", detail: "Reorder queued follow-ups" },
  { name: "/stop", detail: "Stop the active run" },
  { name: "/reload", detail: "Refetch session messages" },
  { name: "/search", detail: "Search the conversation transcript" },
  { name: "/find", detail: "Search the conversation transcript" },
  { name: "/copy", detail: "Copy the latest or numbered assistant response" },
  { name: "/export", detail: "Export the conversation as Markdown" },
  { name: "/terminal-info", detail: "Show terminal capability diagnostics" },
  { name: "/mouse", detail: "Show or change transcript mouse scrolling" },
  { name: "/scroll", detail: "Show or change transcript wheel speed" },
  { name: "/raw", detail: "Toggle compact or detailed message rendering" },
  { name: "/review", detail: "Load a workspace review prompt" },
  { name: "/security", detail: "Load an authorized security scan prompt" },
  { name: "/undo", detail: "Rewind this session to before a turn" },
  { name: "/rewind", detail: "Alias for /undo" },
  { name: "/fork", detail: "Fork this session at a turn" },
  { name: "/checkpoint", detail: "List saved session checkpoints" },
  { name: "/theme", detail: "Show or set the terminal color theme" },
  { name: "/doctor", detail: "Run computer-use and runtime diagnostics" },
  { name: "/health", detail: "Show gateway health and subsystem status" },
  { name: "/pqc", detail: "Show post-quantum cryptography status" },
  { name: "/perf", detail: "Show TUI and gateway performance metrics" },
  { name: "/cost", detail: "Show token usage for this session" },
  { name: "/keybinds", detail: "List key bindings and every command" },
  { name: "/details", detail: "Expand or collapse completed work details" },
  { name: "/expand", detail: "Toggle compact or detailed transcript messages" },
  { name: "/clear", detail: "Clear the local view" },
  { name: "/new", detail: "Start a new session in this TUI" },
  { name: "/resume", detail: "Return to the saved session picker" },
  { name: "/sessions", detail: "Return to the saved session picker" },
  { name: "/quit", detail: "Return to the session list" },
  { name: "/exit", detail: "Return to the session list" },
];

function isOrderedSubsequence(query: string, candidate: string): boolean {
  let cursor = 0;
  for (let index = 0; index < candidate.length && cursor < query.length; index += 1) {
    if (candidate[index] === query[cursor]) cursor += 1;
  }
  return cursor === query.length;
}

export function matchingTUIChatCommands(
  input: string,
  limit = TUI_CHAT_COMMANDS.length
): TUIChatCommandOption[] {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/") || /\s/.test(trimmed)) return [];
  const cap = Math.max(0, limit);
  if (cap === 0) return [];
  const lowered = trimmed.toLowerCase();
  const prefixMatches = TUI_CHAT_COMMANDS.filter((command) =>
    command.name.toLowerCase().startsWith(lowered)
  );
  if (prefixMatches.length > 0) return prefixMatches.slice(0, cap);

  const query = lowered.slice(1);
  if (!query) return TUI_CHAT_COMMANDS.slice(0, cap);

  const ranked: Array<{ command: TUIChatCommandOption; score: number; index: number }> = [];
  for (let index = 0; index < TUI_CHAT_COMMANDS.length; index += 1) {
    const command = TUI_CHAT_COMMANDS[index];
    if (!command) continue;
    const nameBody = command.name.slice(1).toLowerCase();
    const detailLower = command.detail.toLowerCase();
    let score = 0;
    if (nameBody.includes(query)) score = 3;
    else if (detailLower.includes(query)) score = 2;
    else if (isOrderedSubsequence(query, nameBody)) score = 1;
    if (score > 0) ranked.push({ command, score, index });
  }
  ranked.sort((left, right) => right.score - left.score || left.index - right.index);
  return ranked.slice(0, cap).map((entry) => entry.command);
}

export function nextTUIChatCommandIndex(current: number, direction: -1 | 1, count: number): number {
  if (count <= 0) return 0;
  return (current + direction + count) % count;
}

export function completeTUIChatCommand(input: string, selectedIndex: number): string | null {
  const matches = matchingTUIChatCommands(input);
  if (matches.length === 0) return null;
  const option = matches[Math.min(Math.max(0, selectedIndex), matches.length - 1)];
  if (!option || input.trim() === option.name) return null;
  return `${option.name} `;
}
