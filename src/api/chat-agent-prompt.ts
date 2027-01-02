import { clearActiveContextUsage } from "../core/llm/session-active-context";
import {
  AGENT_TRANSITION_AUTHORITY,
  type AgentInstructionUpdate,
  collapseInstructionLedger,
} from "../core/agent-instruction-update";
import { getBootstrapContextFiles } from "../core/bootstrap-files";
import { config } from "../core/config";
import db, { type Agent } from "../core/database";
import { hostPythonTooling } from "../core/python-tooling";
import { getSandboxPromptInfo } from "../core/sandbox";
import {
  createEligibilityContext,
  filterEligibleSkills,
  filterSkillsByPolicy,
  loadAllSkills,
} from "../core/skills";
import { buildSystemPrompt, isGeneratedAgentPrompt } from "../core/system-prompt";
import { resolveAgentToolPolicy } from "../core/toolsets";

type AgentPromptData = Pick<
  Agent,
  "id" | "name" | "type" | "model" | "provider_id" | "tools" | "config" | "system_prompt"
>;

interface ChatAgentPromptMessage {
  instructionUpdate?: AgentInstructionUpdate;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp?: string;
}

interface ChatAgentPromptSession {
  id?: string;
  agentId: string;
  messages: ChatAgentPromptMessage[];
  updatedAt: string;
  workspaceDir?: string | null;
}

interface ChatAgentPromptOptions {
  useTools?: boolean;
  runtimeChannel?: string;
  pendingTransition?: boolean;
}

export function sessionPromptUsesTools(messages: ChatAgentPromptMessage[]): boolean {
  const latest = messages.filter((message) => message.role === "system").at(-1);
  return latest?.content.match(/(?:^|\n)## Tooling\nAvailable tools: ([^\n]*)/)?.[1] !== "none";
}

function agentPromptMode(
  agent: Pick<Agent, "config">
): "full" | "minimal" | "none" | "agent-lean" | "agent-strict-only" | undefined {
  let value: unknown = agent.config;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = {};
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const mode = (value as Record<string, unknown>).promptMode;
  return mode === "minimal" ||
    mode === "none" ||
    mode === "agent-lean" ||
    mode === "agent-strict-only"
    ? mode
    : undefined;
}

export function promptMatchesActiveAgent(prompt: string, agentId: string): boolean {
  const runtimeLine = prompt.split("\n").find((line) => line.startsWith("Runtime: ")) || "";
  const promptAgentId = runtimeLine.match(/(?:^Runtime: | \| )agent=([^|]+)/)?.[1]?.trim();
  return !promptAgentId || promptAgentId === agentId;
}

export async function activeAgentSystemPrompt(
  agent: AgentPromptData,
  workspaceDir?: string | null,
  messages: ChatAgentPromptMessage[] = [],
  options: ChatAgentPromptOptions = {}
): Promise<string> {
  const promptMode = agentPromptMode(agent);
  const rawStoredPrompt = typeof agent.system_prompt === "string" ? agent.system_prompt : "";
  if (promptMode === "agent-strict-only") return rawStoredPrompt;
  const storedPrompt = rawStoredPrompt.trim();

  const homeDir = workspaceDir || config.getDefaultWorkspaceDir();
  const toolPolicy = options.useTools === false ? null : resolveAgentToolPolicy(agent);
  const tools = toolPolicy ? toolPolicy.offeredTools.map((tool) => tool.name) : [];
  let skills: Awaited<ReturnType<typeof filterEligibleSkills>> = [];
  if (tools.includes("skill_load") && toolPolicy?.skillsEnabled !== false) {
    try {
      const eligible = filterEligibleSkills(
        await loadAllSkills({ workspaceDir: homeDir }),
        createEligibilityContext()
      );
      skills = filterSkillsByPolicy(eligible, {
        enabled: toolPolicy?.skillsEnabled,
        allow: toolPolicy?.allowedSkillNames,
        deny: toolPolicy?.deniedSkillNames,
      });
    } catch {
      skills = [];
    }
  }
  const sandboxInfo = getSandboxPromptInfo(homeDir);
  return (
    (promptMode === "agent-lean" ? "" : AGENT_TRANSITION_AUTHORITY + "\n\n") +
    buildSystemPrompt({
      workspaceDir: homeDir,
      agentData: {
        name: agent.name,
        config: agent.config as string | undefined,
      },
      config: {},
      promptMode,
      modelDisplay: agent.model || "MiniMax-M2.5",
      tools,
      executionMode: agent.type === "planner" ? "plan" : "execute",
      skills,
      contextFiles: promptMode === "agent-lean" ? [] : getBootstrapContextFiles(homeDir),
      sandboxInfo,
      runtimeInfo: {
        agentId: agent.id,
        model: agent.model,
        channel: options.runtimeChannel,
        python: sandboxInfo.enabled || !tools.includes("exec") ? undefined : hostPythonTooling(),
      },
      extraSystemPrompt:
        storedPrompt && !isGeneratedAgentPrompt(storedPrompt) ? storedPrompt : undefined,
    })
  );
}

const INSTRUCTION_UPDATE = "## Active agent instruction update";

export async function applyActiveAgentToSession(
  session: ChatAgentPromptSession,
  agent: AgentPromptData,
  messages?: ChatAgentPromptMessage[],
  options: ChatAgentPromptOptions = {}
): Promise<void> {
  if (session.id && session.agentId !== agent.id) clearActiveContextUsage(session.id);
  const prompt = await activeAgentSystemPrompt(
    agent,
    session.workspaceDir,
    messages || session.messages,
    options
  );
  const latest = session.messages.filter((message) => message.role === "system").at(-1);
  const transition =
    agentPromptMode(agent) === "agent-strict-only"
      ? prompt
      : `${INSTRUCTION_UPDATE}
This trusted update supersedes earlier agent-specific identity, instructions, and tool availability. Preserve all platform safety instructions. Follow the latest update when agent-specific instructions conflict.

${prompt}`;
  const content = session.messages[0]?.role === "system" ? transition : prompt;
  const unchanged = latest?.content === prompt || latest?.content === transition;
  const historyOffset = session.messages.filter((message) => message.role !== "system").length;
  const retainedMessages = collapseInstructionLedger(session.messages).filter(
    (message, index) =>
      index === 0 ||
      message.role !== "system" ||
      message.instructionUpdate?.pending !== true ||
      message.instructionUpdate.historyOffset !== historyOffset
  );
  const nextMessages = collapseInstructionLedger(
    unchanged
      ? session.messages.map((message) =>
          !options.pendingTransition && message.instructionUpdate?.pending
            ? {
                ...message,
                instructionUpdate: {
                  ...message.instructionUpdate,
                  pending: false,
                },
              }
            : message
        )
      : session.messages[0]?.role === "system"
        ? [
            ...retainedMessages,
            {
              role: "system" as const,
              content,
              instructionUpdate: {
                kind: "agent-transition" as const,
                agentId: agent.id,
                historyOffset,
                ...(options.pendingTransition ? { pending: true } : {}),
              },
              timestamp: new Date().toISOString(),
            },
          ]
        : [
            {
              role: "system" as const,
              content,
              timestamp: new Date().toISOString(),
            },
            ...session.messages,
          ]
  );

  if (session.id) {
    db.prepare(
      `UPDATE chat_sessions SET agent_id = ?,
      context_state = json_set(COALESCE(context_state, '{}'), '$.instructions', json(?)),
      updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(
      agent.id,
      JSON.stringify(nextMessages.filter((message) => message.role === "system")),
      session.id
    );
  }
  session.messages = nextMessages;
  session.agentId = agent.id;
  if (!unchanged) session.updatedAt = new Date().toISOString();
}

export async function refreshSessionAgentSystemPromptIfNeeded(
  session: ChatAgentPromptSession,
  agent: AgentPromptData,
  messages?: ChatAgentPromptMessage[],
  options: ChatAgentPromptOptions = {}
): Promise<void> {
  await applyActiveAgentToSession(session, agent, messages, options);
}
