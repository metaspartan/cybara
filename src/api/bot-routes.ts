import { deleteSession, listSessions, setSessionPinned } from "./chat-session-api";
import { agentManager } from "../core/agent";
import {
  buildBotSystemPrompt,
  isBotProfileConfig,
  readBotProfileMetadata,
  withBotProfileMetadata,
} from "../core/bot-profile";
import { taskScheduler } from "../core/scheduler";
import { persistSession } from "../core/session-context";
import { providerManager } from "../core/providers";
import { normalizeCapabilityAlias } from "../core/chat/capability-alias";
import { uniqueCapabilityHandles } from "../core/chat/capability-handles";
import { botSessionId } from "../../shared/bot-mode";
import { BOT_ROLE_LIST, botRolePreset, isBotRoleId } from "../../shared/bot-roles";
import { normalizeBotProfileImage } from "../../shared/bot-profile-image";
import type { RouteHandler } from "./routes/_shared";
import type { Agent } from "../core/database";
import { config } from "../core/config";
import { parseAgentConfig } from "../core/agent-internals";

interface BotInput {
  name?: unknown;
  title?: unknown;
  description?: unknown;
  role?: unknown;
  base_agent_id?: unknown;
  hidden?: unknown;
  pinned?: unknown;
  model?: unknown;
  provider_id?: unknown;
  provider_pool_id?: unknown;
  fallback_provider_id?: unknown;
  fallback_model?: unknown;
  type?: unknown;
  tools?: unknown;
  memory_enabled?: unknown;
  config?: unknown;
  system_prompt?: unknown;
  manifest_key?: unknown;
  profile_image?: unknown;
}

const BOT_AGENT_TYPES = new Set(["main", "research", "coder", "planner", "ops"]);
const BOT_TEAMMATE_DESCRIPTION_MAX = 320;
const BOT_NAME_MAX = 80;

interface BotRoutineSummary {
  routine_count: number;
  active_routine_count: number;
  next_routine_at: string | null;
}

function requiredAgentId(params: Record<string, string> | undefined): string {
  const value = params?.id?.trim();
  if (!value) throw new Error("Validation error: Bot id is required");
  return value;
}

function boundedText(value: unknown, maximum: number): string {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function validatedProviderId(value: unknown): string {
  const providerId = boundedText(value, 100);
  if (providerId && !providerManager.get(providerId)) {
    throw new Error("Validation error: Provider not found");
  }
  return providerId;
}

function mergeBotConfig(
  current: Record<string, unknown>,
  updates: Record<string, unknown>
): Record<string, unknown> {
  const result = { ...current };
  for (const [key, value] of Object.entries(updates)) {
    const existing = result[key];
    result[key] =
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      existing &&
      typeof existing === "object" &&
      !Array.isArray(existing)
        ? mergeBotConfig(existing as Record<string, unknown>, value as Record<string, unknown>)
        : value;
  }
  return result;
}

function customBotRole(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const role = value as Record<string, unknown>;
  return typeof role.title === "string" &&
    typeof role.description === "string" &&
    typeof role.focus === "string"
    ? role
    : null;
}

function validatedProfileImage(value: unknown): string {
  const image = normalizeBotProfileImage(value);
  if (image === null) {
    throw new Error("Validation error: Profile picture must be a PNG, JPEG, or WebP up to 2 MB");
  }
  return image;
}

function isBotAgent(agent: ReturnType<typeof agentManager.list>[number]): boolean {
  return BOT_AGENT_TYPES.has(agent.type || "main") && isBotProfileConfig(agent.config);
}

function botAgents(): ReturnType<typeof agentManager.list> {
  return agentManager.list().filter(isBotAgent);
}

function botHandleConflict(name: string, excludedId?: string): string | null {
  const handle = normalizeCapabilityAlias(name);
  if (!handle) return null;
  const conflict = botAgents().find(
    (agent) => agent.id !== excludedId && normalizeCapabilityAlias(agent.name) === handle
  );
  return conflict ? `Validation error: @${handle} is already used by ${conflict.name}` : null;
}

function validatedBotName(value: unknown, excludedId?: string): string {
  const name = boundedText(value, BOT_NAME_MAX);
  if (!name) throw new Error("Validation error: Bot name is required");
  const conflict = botHandleConflict(name, excludedId);
  if (conflict) throw new Error(conflict);
  return name;
}

function availableBotCopyName(sourceName: string): string {
  for (let copyNumber = 1; copyNumber < 10_000; copyNumber += 1) {
    const suffix = copyNumber === 1 ? " copy" : ` copy ${copyNumber}`;
    const prefix = sourceName.slice(0, BOT_NAME_MAX - suffix.length).trim();
    const candidate = `${prefix}${suffix}`;
    if (!botHandleConflict(candidate)) return candidate;
  }
  throw new Error("Could not create a unique bot copy name");
}

function botRoutineSummary(
  id: string,
  tasks: ReturnType<typeof taskScheduler.list> = taskScheduler.list()
): BotRoutineSummary {
  const sessionId = botSessionId(id);
  const owned = tasks.filter((task) => task.agent_id === id || task.session_id === sessionId);
  const active = owned.filter((task) => task.status === "pending" || task.status === "running");
  const nextRun = owned
    .map((task) => task.next_run)
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .sort((left, right) => Date.parse(left) - Date.parse(right))[0];
  return {
    routine_count: owned.length,
    active_routine_count: active.length,
    next_routine_at: nextRun ?? null,
  };
}

function botTeammates(
  excludedId: string,
  bots: ReturnType<typeof agentManager.list> = agentManager.list().filter(isBotAgent)
): string {
  const handles = uniqueCapabilityHandles(bots);
  const teammates = bots
    .filter((agent) => agent.id !== excludedId)
    .map((agent) => {
      const metadata = readBotProfileMetadata(agent.config);
      const description = metadata.description.slice(0, BOT_TEAMMATE_DESCRIPTION_MAX);
      const role = [metadata.title, description].filter(Boolean).join(": ");
      const handle = handles.get(agent.id) ?? normalizeCapabilityAlias(agent.name);
      return `- @${handle} — ${agent.name} (agentId: ${agent.id})${role ? ` — ${role}` : ""}`;
    });
  if (teammates.length === 0) return "You currently have no other bot teammates.";
  return [
    "Your bot teammates are listed below. When delegation is useful, use sessions_spawn with the teammate's agentId, preserve the user's exact scope and limits in the child task, wait with sessions_wait, and incorporate the result. Set maxToolIterations only when the child genuinely needs a tighter bound than the standard limit, and size it to the work you delegated; omitting it gives the child the standard budget.",
    ...teammates,
  ].join("\n");
}

function refreshBotSystemPrompts(): void {
  const bots = agentManager.list().filter(isBotAgent);
  for (const agent of bots) {
    const metadata = readBotProfileMetadata(agent.config);
    agentManager.update(agent.id, {
      system_prompt: buildBotSystemPrompt(
        metadata.baseSystemPrompt,
        agent.name,
        metadata.title,
        metadata.description,
        botTeammates(agent.id, bots),
        metadata.role
      ),
    });
  }
}

function safeManifestConfig(value: unknown): Record<string, unknown> {
  const parsed = parseAgentConfig(value);
  return Object.fromEntries(
    Object.entries(parsed)
      .filter(
        ([key]) =>
          !/(api.?key|access.?token|refresh.?token|secret|password|credential|authorization|private.?key|mnemonic|seed.?phrase)/i.test(
            key
          )
      )
      .filter(([key]) => key !== "bot_mode" && key !== "_cybara_manifest")
      .map(([key, item]) => [
        key,
        Array.isArray(item)
          ? item.map((child) =>
              child && typeof child === "object" ? safeManifestConfig(child) : child
            )
          : item && typeof item === "object"
            ? safeManifestConfig(item)
            : item,
      ])
  );
}

function serializeBot(
  agent: ReturnType<typeof agentManager.list>[number],
  session: Awaited<ReturnType<typeof listSessions>>[number] | undefined,
  mentionHandle = uniqueCapabilityHandles([agent]).get(agent.id) ??
    normalizeCapabilityAlias(agent.name),
  routines = botRoutineSummary(agent.id)
) {
  const metadata = readBotProfileMetadata(agent.config);
  const agentConfig = parseAgentConfig(agent.config);
  let tools = agent.tools;
  if (typeof tools === "string") {
    try {
      const parsed = JSON.parse(tools);
      tools = Array.isArray(parsed) ? parsed : [];
    } catch {
      tools = [];
    }
  }
  return {
    id: agent.id,
    name: agent.name,
    title: metadata.title || agent.type || "Assistant",
    description: metadata.description,
    profile_image: metadata.profileImage,
    system_prompt: metadata.baseSystemPrompt,
    role: metadata.role,
    hidden: metadata.hidden,
    pinned: metadata.pinned,
    model: agent.model,
    provider: agent.provider,
    provider_id: agent.provider_id,
    manifest_key:
      agentConfig._cybara_manifest && typeof agentConfig._cybara_manifest === "object"
        ? ((agentConfig._cybara_manifest as Record<string, unknown>).key ?? null)
        : null,
    provider_pool_id: agentConfig.provider_account_pool_id ?? null,
    fallback_provider_id: agent.fallback_provider_id,
    fallback_model: agent.fallback_model,
    type: agent.type,
    tool_profile: agentConfig.tool_profile ?? "full",
    manifest_config: safeManifestConfig(agentConfig),
    status: agent.status,
    mention_handle: mentionHandle,
    tools: tools ?? [],
    tool_count: Array.isArray(tools) ? tools.length : 0,
    memory_enabled: Boolean(agent.memory_enabled),
    ...routines,
    session_id: botSessionId(agent.id),
    session: session
      ? {
          title: session.title,
          updated_at: session.updatedAt,
          message_count: session.messageCount,
          unread: session.unread,
          last_message: session.lastMessage,
        }
      : null,
  };
}

async function botRoster() {
  const sessions = await listSessions();
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  const bots = botAgents();
  const handles = uniqueCapabilityHandles(bots);
  const tasks = taskScheduler.list();
  return bots
    .map((agent) =>
      serializeBot(
        agent,
        sessionsById.get(botSessionId(agent.id)),
        handles.get(agent.id),
        botRoutineSummary(agent.id, tasks)
      )
    )
    .sort((left, right) => {
      if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
      const leftTime = Date.parse(left.session?.updated_at || "");
      const rightTime = Date.parse(right.session?.updated_at || "");
      const safeLeft = Number.isFinite(leftTime) ? leftTime : 0;
      const safeRight = Number.isFinite(rightTime) ? rightTime : 0;
      return safeRight - safeLeft || left.name.localeCompare(right.name);
    });
}

async function ensureBotSession(id: string) {
  const agent = agentManager.get(id);
  if (!agent || !isBotAgent(agent)) {
    throw new Error("Bot not found");
  }
  const sessionId = botSessionId(id);
  const created = await persistSession(sessionId, id, [], undefined, agent.name);
  if (!created) throw new Error("Could not prepare bot conversation");
  await setSessionPinned(sessionId, true);
  return { success: true, bot_id: id, session_id: sessionId };
}

function taskConfigText(config: unknown, key: string): string | undefined {
  if (!config || typeof config !== "object" || Array.isArray(config)) return undefined;
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function duplicateBotTasks(sourceId: string, duplicateId: string): number {
  const sourceSessionId = botSessionId(sourceId);
  const duplicateSessionId = botSessionId(duplicateId);
  const sourceTasks = taskScheduler
    .list()
    .filter((task) => task.agent_id === sourceId || task.session_id === sourceSessionId);
  for (const task of sourceTasks) {
    taskScheduler.create({
      name: task.name,
      description: task.description ?? taskConfigText(task.config, "description"),
      action: task.action ?? taskConfigText(task.config, "action"),
      type: task.type,
      agent_id: duplicateId,
      session_id: task.session_id === sourceSessionId ? duplicateSessionId : undefined,
      schedule: task.schedule,
      config: task.config,
      enabled: false,
    });
  }
  return sourceTasks.length;
}

function deleteBotTasks(id: string): number {
  const sessionId = botSessionId(id);
  const ownedTasks = taskScheduler
    .list()
    .filter((task) => task.agent_id === id || task.session_id === sessionId);
  for (const task of ownedTasks) taskScheduler.delete(task.id);
  return ownedTasks.length;
}

export const botRoutes: Record<string, RouteHandler> = {
  "GET /api/bots": async () => ({ bots: await botRoster() }),
  "GET /api/bots/roles": () => {
    const custom = config.get<Record<string, unknown>>("bot_roles") ?? {};
    const roles = Object.entries(custom).flatMap(([id, value]) => {
      if (
        !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(id) ||
        !value ||
        typeof value !== "object" ||
        Array.isArray(value)
      )
        return [];
      const role = customBotRole(value);
      if (!role) return [];
      return [
        {
          id,
          title: role.title,
          description: role.description,
          focus: role.focus,
          agentType:
            typeof role.agentType === "string" && BOT_AGENT_TYPES.has(role.agentType)
              ? role.agentType
              : "main",
          toolProfile: typeof role.toolProfile === "string" ? role.toolProfile : "safe",
        },
      ];
    });
    return { roles: [...BOT_ROLE_LIST, ...roles] };
  },
  "POST /api/bots": async (body) => {
    const input = (body || {}) as BotInput;
    const name = validatedBotName(input.name);
    const baseId = boundedText(input.base_agent_id, 100);
    const configuredAgents = agentManager
      .list()
      .filter((agent) => !isBotProfileConfig(agent.config));
    const base = baseId
      ? configuredAgents.find((agent) => agent.id === baseId)
      : configuredAgents[0];
    if (baseId && !base) throw new Error("Validation error: Base agent not found");
    const customRoles = config.get<Record<string, unknown>>("bot_roles") ?? {};
    const role =
      isBotRoleId(input.role) ||
      (typeof input.role === "string" &&
        customBotRole(customRoles[input.role]) &&
        /^[a-z0-9][a-z0-9._-]{0,79}$/.test(input.role))
        ? (input.role as string)
        : null;
    const customPreset = role ? customBotRole(customRoles[role]) : null;
    const preset =
      botRolePreset(role) ??
      (customPreset
        ? {
            title: typeof customPreset.title === "string" ? customPreset.title : role,
            description:
              typeof customPreset.description === "string" ? customPreset.description : "",
            focus: typeof customPreset.focus === "string" ? customPreset.focus : "",
            agentType:
              typeof customPreset.agentType === "string" &&
              BOT_AGENT_TYPES.has(customPreset.agentType)
                ? customPreset.agentType
                : "main",
            toolProfile:
              typeof customPreset.toolProfile === "string" ? customPreset.toolProfile : "safe",
          }
        : null);
    const profileImage =
      input.profile_image === undefined || input.profile_image === null
        ? ""
        : validatedProfileImage(input.profile_image);
    const title = boundedText(input.title, 80) || preset?.title || "";
    const description = boundedText(input.description, 2_000) || preset?.description || "";
    const model = boundedText(input.model, 200) || base?.model;
    const providerId = validatedProviderId(input.provider_id) || base?.provider_id;
    const providerPoolId = boundedText(input.provider_pool_id, 100) || undefined;
    const fallbackProviderId =
      input.fallback_provider_id === undefined
        ? base?.fallback_provider_id
        : validatedProviderId(input.fallback_provider_id) || undefined;
    const fallbackModel =
      input.fallback_model === undefined
        ? base?.fallback_model
        : boundedText(input.fallback_model, 200) || undefined;
    const presetType =
      preset &&
      "agentType" in preset &&
      typeof preset.agentType === "string" &&
      BOT_AGENT_TYPES.has(preset.agentType)
        ? (preset.agentType as Agent["type"])
        : "main";
    const type =
      typeof input.type === "string" && BOT_AGENT_TYPES.has(input.type)
        ? (input.type as Agent["type"])
        : presetType;
    const memoryEnabled =
      typeof input.memory_enabled === "boolean"
        ? input.memory_enabled
        : (base?.memory_enabled ?? true);
    const baseSystemPrompt = boundedText(input.system_prompt, 20_000) || base?.system_prompt || "";
    const extraConfig =
      input.config && typeof input.config === "object" && !Array.isArray(input.config)
        ? (input.config as Record<string, unknown>)
        : {};
    const botConfig = { ...(base?.config ?? {}), ...extraConfig };
    if (input.provider_id !== undefined && input.provider_pool_id === undefined) {
      delete botConfig.provider_account_pool_id;
    }
    delete botConfig._cybara_manifest;
    const manifestKey = boundedText(input.manifest_key, 80);
    if (manifestKey && !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(manifestKey))
      throw new Error("Validation error: Invalid manifest key");
    const tools = Array.isArray(input.tools) ? (input.tools as Agent["tools"]) : base?.tools;
    const agent = agentManager.create({
      name,
      type,
      model,
      provider_id: providerId,
      provider_pool_id: providerPoolId,
      fallback_provider_id: fallbackProviderId,
      fallback_model: fallbackModel,
      system_prompt: buildBotSystemPrompt(baseSystemPrompt, name, title, description, "", role),
      tools,
      memory_enabled: memoryEnabled,
      config: {
        ...withBotProfileMetadata(botConfig, {
          title,
          description,
          hidden: input.hidden === true,
          pinned: input.pinned === true,
          baseSystemPrompt,
          role,
          profileImage,
        }),
        tool_profile:
          (preset as { toolProfile?: string } | null)?.toolProfile ||
          botConfig.tool_profile ||
          "full",
        ...(manifestKey ? { _cybara_manifest: { key: manifestKey, kind: "bot", version: 1 } } : {}),
      },
    });
    refreshBotSystemPrompts();
    const session = await ensureBotSession(agent.id);
    return { bot: serializeBot(agentManager.get(agent.id) ?? agent, undefined), ...session };
  },
  "PUT /api/bots/:id": async (body, params) => {
    const id = requiredAgentId(params);
    const agent = agentManager.get(id);
    if (!agent || !isBotAgent(agent)) throw new Error("Bot not found");
    const input = (body || {}) as BotInput;
    const name = input.name === undefined ? agent.name : validatedBotName(input.name, id);
    const metadata = readBotProfileMetadata(agent.config);
    const title = input.title === undefined ? metadata.title : boundedText(input.title, 80);
    const description =
      input.description === undefined
        ? metadata.description
        : boundedText(input.description, 2_000);
    const customRoles = config.get<Record<string, unknown>>("bot_roles") ?? {};
    const role =
      input.role === undefined
        ? metadata.role
        : isBotRoleId(input.role) ||
            (typeof input.role === "string" &&
              customBotRole(customRoles[input.role]) &&
              /^[a-z0-9][a-z0-9._-]{0,79}$/.test(input.role))
          ? (input.role as string)
          : null;
    const baseSystemPrompt =
      input.system_prompt === undefined
        ? metadata.baseSystemPrompt
        : boundedText(input.system_prompt, 20_000);
    const profileImage =
      input.profile_image === null
        ? ""
        : input.profile_image === undefined
          ? metadata.profileImage
          : validatedProfileImage(input.profile_image);
    const rolePresetForType = botRolePreset(role);
    const customRoleForType = role ? customBotRole(customRoles[role]) : null;
    const roleAgentType =
      rolePresetForType?.agentType ??
      (typeof customRoleForType?.agentType === "string" ? customRoleForType.agentType : undefined);
    const nextType: Agent["type"] =
      input.type === undefined
        ? role !== metadata.role && roleAgentType && BOT_AGENT_TYPES.has(roleAgentType)
          ? (roleAgentType as Agent["type"])
          : agent.type
        : typeof input.type === "string" && BOT_AGENT_TYPES.has(input.type)
          ? (input.type as Agent["type"])
          : agent.type;
    const nextMemory =
      input.memory_enabled === undefined ? agent.memory_enabled : input.memory_enabled === true;
    const nextTools =
      input.tools === undefined
        ? agent.tools
        : Array.isArray(input.tools)
          ? (input.tools as Agent["tools"])
          : agent.tools;
    const extraConfig =
      input.config && typeof input.config === "object" && !Array.isArray(input.config)
        ? (input.config as Record<string, unknown>)
        : {};
    delete extraConfig._cybara_manifest;
    if (
      input.manifest_key !== undefined &&
      boundedText(input.manifest_key, 80) &&
      !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(boundedText(input.manifest_key, 80))
    ) {
      throw new Error("Validation error: Invalid manifest key");
    }
    const customPreset = customRoleForType;
    const selectedPreset =
      rolePresetForType ??
      (customPreset
        ? {
            toolProfile:
              typeof customPreset.toolProfile === "string" ? customPreset.toolProfile : "safe",
          }
        : null);
    const updated = agentManager.update(id, {
      name,
      type: nextType,
      model: input.model === undefined ? agent.model : boundedText(input.model, 200),
      provider_pool_id:
        input.provider_pool_id === undefined ? undefined : boundedText(input.provider_pool_id, 100),
      fallback_provider_id:
        input.fallback_provider_id === undefined
          ? agent.fallback_provider_id
          : validatedProviderId(input.fallback_provider_id),
      fallback_model:
        input.fallback_model === undefined
          ? agent.fallback_model
          : boundedText(input.fallback_model, 200) || undefined,
      memory_enabled: nextMemory,
      tools: nextTools,
      provider_id:
        input.provider_id === undefined
          ? agent.provider_id
          : validatedProviderId(input.provider_id),
      system_prompt: buildBotSystemPrompt(
        baseSystemPrompt,
        name,
        title,
        description,
        botTeammates(id),
        role
      ),
      config: {
        ...withBotProfileMetadata(mergeBotConfig(parseAgentConfig(agent.config), extraConfig), {
          title,
          description,
          hidden: input.hidden === undefined ? metadata.hidden : input.hidden === true,
          pinned: input.pinned === undefined ? metadata.pinned : input.pinned === true,
          baseSystemPrompt,
          role,
          profileImage,
        }),
        tool_profile:
          role !== metadata.role
            ? selectedPreset?.toolProfile || "full"
            : (agent.config as Record<string, unknown> | undefined)?.tool_profile || "full",
        ...(input.manifest_key === undefined
          ? {}
          : boundedText(input.manifest_key, 80)
            ? {
                _cybara_manifest: {
                  key: boundedText(input.manifest_key, 80),
                  kind: "bot",
                  version: 1,
                },
              }
            : { _cybara_manifest: undefined }),
      },
    });
    if (!updated) throw new Error("Bot not found");
    const rosterChanged =
      name !== agent.name || title !== metadata.title || description !== metadata.description;
    if (rosterChanged) refreshBotSystemPrompts();
    return { success: true, bot: serializeBot(updated, undefined) };
  },
  "POST /api/bots/:id/duplicate": async (body, params) => {
    const sourceId = requiredAgentId(params);
    const source = agentManager.get(sourceId);
    if (!source || !isBotAgent(source)) throw new Error("Bot not found");
    const input = (body || {}) as BotInput;
    const metadata = readBotProfileMetadata(source.config);
    const requestedName = boundedText(input.name, BOT_NAME_MAX);
    const name = requestedName
      ? validatedBotName(requestedName)
      : availableBotCopyName(source.name);
    const title = metadata.title;
    const description = metadata.description;
    const baseSystemPrompt = metadata.baseSystemPrompt;
    const duplicateConfig = { ...(source.config ?? {}) };
    delete duplicateConfig._cybara_manifest;
    const duplicate = agentManager.create({
      name,
      type: source.type,
      model: source.model,
      provider_id: source.provider_id,
      fallback_provider_id: source.fallback_provider_id,
      fallback_model: source.fallback_model,
      system_prompt: buildBotSystemPrompt(
        baseSystemPrompt,
        name,
        title,
        description,
        "",
        metadata.role
      ),
      tools: source.tools,
      memory_enabled: source.memory_enabled,
      config: withBotProfileMetadata(duplicateConfig, {
        title,
        description,
        hidden: false,
        pinned: false,
        baseSystemPrompt,
      }),
    });
    refreshBotSystemPrompts();
    const session = await ensureBotSession(duplicate.id);
    const duplicatedTasks = duplicateBotTasks(sourceId, duplicate.id);
    return {
      bot: serializeBot(duplicate, undefined),
      duplicated_tasks: duplicatedTasks,
      ...session,
    };
  },
  "DELETE /api/bots/:id": async (_body, params) => {
    const id = requiredAgentId(params);
    const agent = agentManager.get(id);
    if (!agent || !isBotAgent(agent)) throw new Error("Bot not found");
    const deletedTasks = deleteBotTasks(id);
    const deleted = agentManager.delete(id);
    if (!deleted) throw new Error("Could not delete bot");
    await deleteSession(botSessionId(id));
    refreshBotSystemPrompts();
    return { success: true, bot_id: id, deleted_tasks: deletedTasks };
  },
  "POST /api/bots/:id/session": async (_body, params) => ensureBotSession(requiredAgentId(params)),
};
