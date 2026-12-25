import { parseAgentConfig } from "./agent-internals";
import { config as platformConfig } from "./config";
import { isLegacyBuiltinSnapshot, normalizeExplicitAgentTools } from "./agent-tool-normalization";
import { resolveAgentToolSelection } from "./agent-tool-selection";
import type { Agent, ToolDefinition } from "./database";
import { getToolSchemasForLLM, isToolEnabledForAgent, toolSchemas } from "./tools/registry";

export const TOOL_PROFILE_IDS = [
  "full",
  "coding",
  "research",
  "safe",
  "mcp_operator",
  "planning",
  "ops",
  "conversation",
] as const;
export type ToolProfileId = (typeof TOOL_PROFILE_IDS)[number];

export const TOOLSET_IDS = [
  "files",
  "process",
  "web",
  "memory",
  "sessions",
  "artifacts",
  "wallet",
  "channels",
  "connectors",
  "media",
  "skills",
  "language",
  "planning",
  "discovery",
  "automation",
  "platform",
  "orchestration",
] as const;
export type ToolsetId = (typeof TOOLSET_IDS)[number];

export interface AgentToolPolicy {
  profile: string;
  toolsets: ToolsetId[];
  allowedToolNames: string[];
  offeredTools: ToolDefinition[];
  allowDynamicTools: boolean;
  allowMcpTools: boolean;
  allowedMcpServerIds?: string[];
  deniedMcpServerIds: string[];
  allowSkills: boolean;
  skillsEnabled: boolean;
  allowedSkillNames?: string[];
  deniedSkillNames: string[];
  valid: boolean;
  reason?: string;
}

const exactToolsets: Partial<Record<ToolsetId, string[]>> = {
  process: ["exec", "process", "git", "ssh", "scp", "sandbox_run", "execute_code"],
  sessions: [
    "sessions_spawn",
    "sessions_transfer",
    "sessions_wait",
    "sessions_send",
    "sessions_history",
    "sessions_list",
    "session_status",
    "agents_list",
  ],
  artifacts: ["artifacts"],
  wallet: ["wallet"],
  automation: [
    "cron",
    "kanban_show",
    "kanban_list",
    "kanban_complete",
    "kanban_block",
    "kanban_heartbeat",
    "kanban_comment",
    "kanban_create",
    "kanban_unblock",
    "kanban_link",
  ],
  platform: [
    "nodes",
    "clipboard",
    "http",
    "data",
    "env",
    "gateway",
    "phone",
    "voice_call",
    "ssh",
    "scp",
  ],
};

const categoryToolsets: Partial<Record<ToolsetId, string>> = {
  files: "file",
  process: "process",
  web: "browser",
  memory: "memory",
  channels: "channel",
  connectors: "connector",
  media: "media",
  skills: "skill",
  language: "lsp",
  planning: "planning",
  discovery: "discovery",
  orchestration: "orchestration",
};

const profileToolsets: Record<ToolProfileId, ToolsetId[]> = {
  full: [...TOOLSET_IDS],
  coding: [
    "files",
    "process",
    "web",
    "memory",
    "sessions",
    "artifacts",
    "channels",
    "media",
    "skills",
    "language",
    "planning",
    "discovery",
    "platform",
    "orchestration",
  ],
  research: [
    "web",
    "memory",
    "sessions",
    "artifacts",
    "channels",
    "media",
    "skills",
    "planning",
    "discovery",
    "platform",
  ],
  safe: ["web", "memory", "skills", "planning", "discovery"],
  mcp_operator: ["discovery"],
  planning: ["planning", "memory", "sessions", "discovery"],
  ops: ["process", "platform", "automation", "files", "discovery"],
  conversation: ["memory", "channels", "sessions", "skills"],
};

const researchFileTools = ["read", "file_search", "grep", "workspace_index_search"];
const safeToolNames = new Set([
  ...researchFileTools,
  "web_fetch",
  "web_search",
  "x_search",
  "memory_search",
  "session_search",
  "memory_get",
  "memory_context",
  "todo",
  "clarify",
  "tool_search",
  "tool_describe",
  "tool_call",
  "skill_load",
  "summarization",
  "weather",
  "calc",
  "convert",
  "pdf",
  "ocr",
  "decision_evaluate",
  "decision_list",
]);

const directToolNames = new Set([
  "execute_code",
  "read",
  "write",
  "edit",
  "apply_patch",
  "file_search",
  "grep",
  "workspace_index_search",
  "exec",
  "process",
  "git",
  "browser",
  "computer_use",
  "mobile_simulator",
  "image",
  "web_fetch",
  "web_search",
  "memory_search",
  "session_search",
  "memory_get",
  "memory_save",
  "sessions_spawn",
  "sessions_transfer",
  "sessions_wait",
  "agents_list",
  "message",
  "artifacts",
  "todo",
  "clarify",
  "tool_search",
  "tool_describe",
  "tool_call",
  "skill_load",
  "security_scan",
]);

function stringList(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) =>
    typeof item === "string" && item.trim().length > 0 ? [item.trim()] : []
  );
}

interface CustomToolProfile {
  toolsets: ToolsetId[];
  allow?: string[];
  deny?: string[];
  mcpEnabled: boolean;
  mcpAllow?: string[];
  mcpDeny?: string[];
  skillsEnabled: boolean;
  skillsAllow?: string[];
  skillsDeny?: string[];
}

function customToolProfile(value: unknown): CustomToolProfile | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (
    raw.toolsets !== undefined &&
    (!Array.isArray(raw.toolsets) ||
      raw.toolsets.some((item) => typeof item !== "string" || !isToolsetId(item)))
  )
    return null;
  if (
    raw.tools !== undefined &&
    !Array.isArray(raw.tools) &&
    (!raw.tools || typeof raw.tools !== "object")
  )
    return null;
  if (raw.mcp !== undefined && (!raw.mcp || typeof raw.mcp !== "object" || Array.isArray(raw.mcp)))
    return null;
  if (
    raw.skills !== undefined &&
    (!raw.skills || typeof raw.skills !== "object" || Array.isArray(raw.skills))
  )
    return null;
  const tools = Array.isArray(raw.tools)
    ? { allow: raw.tools }
    : raw.tools
      ? (raw.tools as Record<string, unknown>)
      : {};
  const validToolList = (value: unknown): value is string[] =>
    Array.isArray(value) &&
    value.every((item) => typeof item === "string" && item.trim().length > 0);
  if (
    (tools.allow !== undefined && !validToolList(tools.allow)) ||
    (tools.deny !== undefined && !validToolList(tools.deny))
  )
    return null;
  const allow = tools.allow as string[] | undefined;
  const deny = tools.deny as string[] | undefined;
  if ([...(allow ?? []), ...(deny ?? [])].some((name) => !Object.hasOwn(toolSchemas, name)))
    return null;
  const mcp =
    raw.mcp && typeof raw.mcp === "object" && !Array.isArray(raw.mcp)
      ? (raw.mcp as Record<string, unknown>)
      : {};
  const skills =
    raw.skills && typeof raw.skills === "object" && !Array.isArray(raw.skills)
      ? (raw.skills as Record<string, unknown>)
      : {};
  const validSkillList = (value: unknown): value is string[] =>
    Array.isArray(value) &&
    value.every((item) => typeof item === "string" && item.trim().length > 0);
  if (
    (mcp.enabled !== undefined && typeof mcp.enabled !== "boolean") ||
    (mcp.allow !== undefined && !validToolList(mcp.allow)) ||
    (mcp.deny !== undefined && !validToolList(mcp.deny)) ||
    (skills.enabled !== undefined && typeof skills.enabled !== "boolean") ||
    (skills.allow !== undefined && !validSkillList(skills.allow)) ||
    (skills.deny !== undefined && !validSkillList(skills.deny))
  )
    return null;
  return {
    toolsets: (raw.toolsets ?? []) as ToolsetId[],
    allow,
    deny,
    mcpEnabled: mcp.enabled === true,
    mcpAllow: mcp.allow as string[] | undefined,
    mcpDeny: mcp.deny as string[] | undefined,
    skillsEnabled: skills.enabled !== false,
    skillsAllow: skills.allow as string[] | undefined,
    skillsDeny: skills.deny as string[] | undefined,
  };
}

export function validateToolProfiles(value: unknown): { valid: boolean; error?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { valid: false, error: "Tool profiles must be an object" };
  }
  for (const [name, profile] of Object.entries(value)) {
    if (!name.trim() || !customToolProfile(profile)) {
      return { valid: false, error: "Invalid tool profile: " + name };
    }
  }
  return { valid: true };
}

function isBuiltinProfile(value: unknown): value is ToolProfileId {
  return typeof value === "string" && TOOL_PROFILE_IDS.includes(value as ToolProfileId);
}

function isToolsetId(value: string): value is ToolsetId {
  return TOOLSET_IDS.includes(value as ToolsetId);
}

function currentTools(): ToolDefinition[] {
  return getToolSchemasForLLM()
    .filter((tool) => isToolEnabledForAgent(tool.name))
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.input_schema,
    }));
}

function namesForToolsets(toolsets: ToolsetId[], tools: ToolDefinition[]): Set<string> {
  const names = new Set<string>();
  const schemas = new Map(getToolSchemasForLLM().map((tool) => [tool.name, tool]));
  for (const toolset of toolsets) {
    for (const name of exactToolsets[toolset] ?? []) names.add(name);
    const category = categoryToolsets[toolset];
    if (!category) continue;
    for (const tool of tools) {
      if (schemas.get(tool.name)?.category === category) names.add(tool.name);
    }
  }
  return names;
}

function invalidPolicy(reason: string): AgentToolPolicy {
  return {
    profile: "safe",
    toolsets: [],
    allowedToolNames: [],
    offeredTools: [],
    allowDynamicTools: false,
    allowMcpTools: false,
    allowedMcpServerIds: [],
    deniedMcpServerIds: [],
    allowSkills: false,
    skillsEnabled: false,
    deniedSkillNames: [],
    valid: false,
    reason,
  };
}

export function resolveAgentToolPolicy(
  agent: Pick<Agent, "id" | "tools" | "config">,
  inheritedAllowedToolNames?: string[],
  inheritedAllowedMcpServerIds?: string[],
  inheritedDeniedMcpServerIds: string[] = []
): AgentToolPolicy {
  const tools = currentTools();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const selection = resolveAgentToolSelection(agent.tools);
  const config = parseAgentConfig(agent.config, agent.id);
  const configuredProfile = config.tool_profile ?? config.toolProfile;
  const customProfiles = platformConfig.get<Record<string, unknown>>("tool_profiles") ?? {};
  const customProfile =
    typeof configuredProfile === "string" && !isBuiltinProfile(configuredProfile)
      ? customToolProfile(customProfiles[configuredProfile])
      : null;
  const profile = isBuiltinProfile(configuredProfile)
    ? configuredProfile
    : customProfile
      ? String(configuredProfile)
      : configuredProfile === undefined
        ? "full"
        : "";

  if (!profile) return invalidPolicy("invalid tool profile");
  if (selection.kind === "malformed") return invalidPolicy(`${selection.reason} tools config`);

  const configuredToolsetsValue = config.toolsets ?? config.tool_sets ?? config.toolSets;
  const disabledToolsetsValue =
    config.disabled_toolsets ?? config.disabled_tool_sets ?? config.disabledToolsets;
  if (configuredToolsetsValue !== undefined && !Array.isArray(configuredToolsetsValue)) {
    return invalidPolicy("invalid toolsets config");
  }
  if (disabledToolsetsValue !== undefined && !Array.isArray(disabledToolsetsValue)) {
    return invalidPolicy("invalid disabled toolsets config");
  }
  const configuredToolsets = stringList(configuredToolsetsValue);
  const disabledToolsets = stringList(disabledToolsetsValue);
  if (configuredToolsets?.some((name) => !isToolsetId(name))) {
    return invalidPolicy("invalid toolset");
  }
  if (disabledToolsets?.some((name) => !isToolsetId(name))) {
    return invalidPolicy("invalid disabled toolset");
  }

  const explicitSelection =
    selection.kind === "explicit" &&
    selection.tools.length > 0 &&
    !isLegacyBuiltinSnapshot(selection.tools);
  if (explicitSelection) {
    const unknown = normalizeExplicitAgentTools(selection.tools)
      .map((tool) => tool.name)
      .find((name) => !Object.hasOwn(toolSchemas, name));
    if (unknown) return invalidPolicy("unknown tool name: " + unknown);
  }
  const baseToolsets = customProfile
    ? customProfile.toolsets
    : profileToolsets[profile as ToolProfileId];
  const selectedToolsets = Array.from(
    new Set([...baseToolsets, ...(configuredToolsets ?? []).filter(isToolsetId)])
  ).filter((toolset) => !(disabledToolsets ?? []).includes(toolset));
  let allowed = explicitSelection
    ? new Set(
        normalizeExplicitAgentTools(selection.tools)
          .filter((tool) => isToolEnabledForAgent(tool.name))
          .map((tool) => tool.name)
      )
    : customProfile && selectedToolsets.length === 0 && customProfile.allow !== undefined
      ? new Set(customProfile.allow.filter((name) => byName.has(name)))
      : namesForToolsets(selectedToolsets, tools);

  if (!explicitSelection && profile === "research") {
    for (const name of researchFileTools) allowed.add(name);
  }
  if (!explicitSelection && profile === "safe") {
    allowed = new Set([...allowed].filter((name) => safeToolNames.has(name)));
    for (const name of researchFileTools) allowed.add(name);
  }
  if (profile === "mcp_operator") {
    allowed = new Set(
      ["tool_search", "tool_describe", "tool_call"].filter((name) => byName.has(name))
    );
  }

  if (customProfile?.allow)
    allowed = new Set([...allowed].filter((name) => customProfile.allow!.includes(name)));
  for (const name of customProfile?.deny ?? []) allowed.delete(name);

  const policyValue = config.tool_policy ?? config.toolPolicy;
  if (policyValue !== undefined && (typeof policyValue !== "object" || policyValue === null)) {
    return invalidPolicy("invalid tool policy");
  }
  const policy = (policyValue ?? {}) as Record<string, unknown>;
  if (policy.allow !== undefined && !Array.isArray(policy.allow)) {
    return invalidPolicy("invalid tool allow list");
  }
  if (policy.deny !== undefined && !Array.isArray(policy.deny)) {
    return invalidPolicy("invalid tool deny list");
  }
  const allow = stringList(policy.allow);
  const deny = stringList(policy.deny);
  const unknownPolicyTool = [...(allow ?? []), ...(deny ?? [])].find(
    (name) => !Object.hasOwn(toolSchemas, name)
  );
  if (unknownPolicyTool) return invalidPolicy("unknown tool name: " + unknownPolicyTool);
  if (allow && allow.length === 0 && Array.isArray(policy.allow) && policy.allow.length > 0) {
    return invalidPolicy("invalid tool allow list");
  }
  if (deny && deny.length === 0 && Array.isArray(policy.deny) && policy.deny.length > 0) {
    return invalidPolicy("invalid tool deny list");
  }
  if (allow) allowed = new Set([...allowed].filter((name) => allow.includes(name)));
  for (const name of deny ?? []) allowed.delete(name);
  if (inheritedAllowedToolNames) {
    const inherited = new Set(inheritedAllowedToolNames);
    allowed = new Set([...allowed].filter((name) => inherited.has(name)));
  }

  const skillPolicyValue = config.skill_policy ?? config.skillPolicy;
  if (
    skillPolicyValue !== undefined &&
    (typeof skillPolicyValue !== "object" ||
      skillPolicyValue === null ||
      Array.isArray(skillPolicyValue))
  )
    return invalidPolicy("invalid skill policy");
  const skillPolicy = (skillPolicyValue ?? {}) as Record<string, unknown>;
  const validSkillList = (value: unknown): value is string[] =>
    Array.isArray(value) &&
    value.every((item) => typeof item === "string" && item.trim().length > 0);
  if (
    (skillPolicy.enabled !== undefined && typeof skillPolicy.enabled !== "boolean") ||
    (skillPolicy.allow !== undefined && !validSkillList(skillPolicy.allow)) ||
    (skillPolicy.deny !== undefined && !validSkillList(skillPolicy.deny))
  )
    return invalidPolicy("invalid skill policy");

  const normalizeSkillName = (name: string) =>
    name
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, "-");
  const combineSkillAllow = (left?: string[], right?: string[]): string[] | undefined => {
    if (left === undefined) return right?.map((name) => name.trim());
    if (right === undefined) return left.map((name) => name.trim());
    const rightNames = new Set(right.map((name) => normalizeSkillName(name)));
    return left
      .map((name) => name.trim())
      .filter((name) => rightNames.has(normalizeSkillName(name)));
  };
  const profileMcpAllow = customProfile?.mcpAllow?.map((id) => id.trim());
  const allowedMcpServerIds =
    profileMcpAllow === undefined
      ? inheritedAllowedMcpServerIds
      : inheritedAllowedMcpServerIds === undefined
        ? profileMcpAllow
        : profileMcpAllow.filter((id) => inheritedAllowedMcpServerIds.includes(id));
  const deniedMcpServerIds = [
    ...new Set([
      ...(customProfile?.mcpDeny ?? []).map((id) => id.trim()),
      ...inheritedDeniedMcpServerIds,
    ]),
  ];
  const allowedSkillNames = combineSkillAllow(
    customProfile?.skillsAllow,
    skillPolicy.allow as string[] | undefined
  );
  const deniedSkillNames = [
    ...new Set(
      [
        ...(customProfile?.skillsDeny ?? []),
        ...((skillPolicy.deny as string[] | undefined) ?? []),
      ].map((name) => name.trim())
    ),
  ];
  const skillsEnabled = customProfile?.skillsEnabled !== false && skillPolicy.enabled !== false;
  const allowedSkillSet =
    allowedSkillNames === undefined
      ? undefined
      : new Set(allowedSkillNames.map(normalizeSkillName));
  const deniedSkillSet = new Set(deniedSkillNames.map(normalizeSkillName));
  for (const tool of getToolSchemasForLLM()) {
    if (tool.category !== "skill") continue;
    const toolName = normalizeSkillName(tool.name);
    if (
      !skillsEnabled ||
      deniedSkillSet.has(toolName) ||
      (tool.name !== "skill_load" &&
        allowedSkillSet !== undefined &&
        !allowedSkillSet.has(toolName))
    ) {
      allowed.delete(tool.name);
    }
  }

  const allowedToolNames = [...allowed].filter((name) => byName.has(name));
  let offeredTools = explicitSelection
    ? allowedToolNames.flatMap((name) => {
        const tool = byName.get(name);
        return tool ? [tool] : [];
      })
    : allowedToolNames.flatMap((name) => {
        const tool = directToolNames.has(name) ? byName.get(name) : undefined;
        return tool ? [tool] : [];
      });
  const executionMode = config.tool_execution_mode;
  if (executionMode !== undefined && executionMode !== "direct" && executionMode !== "fused")
    return invalidPolicy("invalid tool execution mode");
  if (executionMode === "fused") {
    if (!allowedToolNames.includes("execute_code"))
      return invalidPolicy("fused tool execution requires execute_code");
    const fusedNames = new Set([
      "read",
      "write",
      "edit",
      "apply_patch",
      "exec",
      "process",
      "git",
      "grep",
      "file_search",
      "workspace_index_search",
    ]);
    offeredTools = offeredTools.filter((tool) => !fusedNames.has(tool.name));
    const codeTool = byName.get("execute_code");
    if (codeTool && !offeredTools.some((tool) => tool.name === "execute_code"))
      offeredTools.push(codeTool);
  }
  const dynamicSetting = config.allow_dynamic_tools ?? config.allowDynamicTools;
  if (dynamicSetting !== undefined && typeof dynamicSetting !== "boolean") {
    return invalidPolicy("invalid dynamic tool setting");
  }

  const customDynamicEnabled =
    dynamicSetting === true || (dynamicSetting !== false && !explicitSelection);
  return {
    profile,
    toolsets: selectedToolsets,
    allowedToolNames,
    offeredTools,
    allowDynamicTools:
      profile === "mcp_operator"
        ? dynamicSetting !== false
        : customProfile
          ? customDynamicEnabled && (customProfile.mcpEnabled || customProfile.skillsEnabled)
          : dynamicSetting === true ||
            (dynamicSetting !== false && !explicitSelection && profile !== "safe"),
    allowMcpTools:
      profile === "mcp_operator"
        ? dynamicSetting !== false
        : customProfile
          ? customDynamicEnabled && customProfile.mcpEnabled
          : dynamicSetting === true ||
            (dynamicSetting !== false && !explicitSelection && profile !== "safe"),
    ...(allowedMcpServerIds !== undefined ? { allowedMcpServerIds } : {}),
    deniedMcpServerIds,
    allowSkills: !skillsEnabled
      ? false
      : profile === "mcp_operator"
        ? false
        : customProfile
          ? customDynamicEnabled && customProfile.skillsEnabled
          : dynamicSetting === true ||
            (dynamicSetting !== false && !explicitSelection && profile !== "safe"),
    skillsEnabled,
    ...(allowedSkillNames !== undefined ? { allowedSkillNames } : {}),
    deniedSkillNames,
    valid: true,
  };
}
