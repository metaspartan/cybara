import { existsSync, readFileSync, realpathSync } from "fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "path";
import { z } from "zod";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

const agentTypes = ["main", "research", "coder", "planner", "ops", "subagent", "worker"] as const;
const keyPattern = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const manifestToolsetIds = [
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

const AgentEntrySchema = z
  .object({
    key: z.string().regex(keyPattern),
    extends: z.string().regex(keyPattern).optional(),
    name: z.string().trim().min(1).max(120),
    type: z.enum(agentTypes).optional(),
    model: z.string().trim().min(1).max(200).optional(),
    provider_id: z.string().trim().min(1).max(200).optional(),
    provider_pool_id: z.string().trim().min(1).max(200).optional(),
    fallback_provider_id: z.string().trim().min(1).max(200).optional(),
    fallback_model: z.string().trim().min(1).max(200).optional(),
    system_prompt: z.string().optional(),
    system_prompt_file: z.string().trim().min(1).optional(),
    memory_enabled: z.boolean().optional(),
    tools: z
      .array(
        z.object({
          name: z.string().min(1),
          description: z.string().optional(),
          input_schema: z.record(z.string(), z.unknown()).optional(),
          handler: z.string().optional(),
        })
      )
      .optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine(
    (entry) => !(entry.system_prompt !== undefined && entry.system_prompt_file !== undefined),
    {
      message: "Use system_prompt or system_prompt_file, not both",
    }
  );

const AgentDefaultsSchema = z
  .object({
    type: z.enum(agentTypes).optional(),
    model: z.string().trim().min(1).max(200).optional(),
    provider_id: z.string().trim().min(1).max(200).optional(),
    provider_pool_id: z.string().trim().min(1).max(200).optional(),
    fallback_provider_id: z.string().trim().min(1).max(200).optional(),
    fallback_model: z.string().trim().min(1).max(200).optional(),
    system_prompt: z.string().optional(),
    system_prompt_file: z.string().trim().min(1).optional(),
    memory_enabled: z.boolean().optional(),
    tools: z
      .array(
        z.object({
          name: z.string().min(1),
          description: z.string().optional(),
          input_schema: z.record(z.string(), z.unknown()).optional(),
          handler: z.string().optional(),
        })
      )
      .optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine(
    (entry) => !(entry.system_prompt !== undefined && entry.system_prompt_file !== undefined),
    {
      message: "Use system_prompt or system_prompt_file, not both",
    }
  );

const BotEntrySchema = z
  .object({
    key: z.string().regex(keyPattern),
    extends: z.string().regex(keyPattern).optional(),
    name: z.string().trim().min(1).max(120),
    title: z.string().trim().max(80).optional(),
    description: z.string().trim().max(2_000).optional(),
    role: z.string().regex(keyPattern).nullable().optional(),
    hidden: z.boolean().optional(),
    pinned: z.boolean().optional(),
    profile_image: z.string().optional(),
    type: z.enum(["main", "research", "coder", "planner", "ops"]).optional(),
    model: z.string().trim().min(1).max(200).optional(),
    provider_id: z.string().trim().min(1).max(200).optional(),
    provider_pool_id: z.string().trim().min(1).max(200).optional(),
    fallback_provider_id: z.string().trim().min(1).max(200).optional(),
    fallback_model: z.string().trim().min(1).max(200).optional(),
    system_prompt: z.string().optional(),
    system_prompt_file: z.string().trim().min(1).optional(),
    memory_enabled: z.boolean().optional(),
    tools: z
      .array(
        z.object({
          name: z.string().min(1),
          description: z.string().optional(),
          input_schema: z.record(z.string(), z.unknown()).optional(),
          handler: z.string().optional(),
        })
      )
      .optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine(
    (entry) => !(entry.system_prompt !== undefined && entry.system_prompt_file !== undefined),
    {
      message: "Use system_prompt or system_prompt_file, not both",
    }
  );

const ToolProfileManifestSchema = z
  .object({
    toolsets: z.array(z.enum(manifestToolsetIds)),
    tools: z
      .object({
        allow: z.array(z.string().min(1)).optional(),
        deny: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
    mcp: z
      .object({
        enabled: z.boolean(),
        allow: z.array(z.string().trim().min(1)).optional(),
        deny: z.array(z.string().trim().min(1)).optional(),
      })
      .strict()
      .optional(),
    skills: z
      .object({
        enabled: z.boolean().optional(),
        allow: z.array(z.string().trim().min(1)).optional(),
        deny: z.array(z.string().trim().min(1)).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const BotRoleManifestSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().max(2_000),
    focus: z.string().trim().max(4_000),
    agentType: z.enum(["main", "research", "coder", "planner", "ops"]).optional(),
    toolProfile: z.string().regex(keyPattern).optional(),
  })
  .strict();

const ManifestSchema = z
  .object({
    version: z.literal(1),
    defaults: AgentDefaultsSchema.optional(),
    templates: z.record(z.string().regex(keyPattern), AgentDefaultsSchema).optional(),
    routines: z
      .array(
        z
          .object({
            key: z.string().regex(keyPattern),
            name: z.string().trim().min(1).max(120),
            agent: z.string().regex(keyPattern),
            schedule: z.string().trim().min(1).max(120),
            action: z.string().trim().min(1).max(10_000),
            description: z.string().trim().max(2_000).optional(),
            enabled: z.boolean().optional(),
            type: z.enum(["scheduled", "triggered", "recurring"]).optional(),
          })
          .strict()
      )
      .optional(),
    tool_profiles: z.record(z.string().regex(keyPattern), ToolProfileManifestSchema).optional(),
    bot_roles: z.record(z.string().regex(keyPattern), BotRoleManifestSchema).optional(),
    agents: z.array(AgentEntrySchema).default([]),
    bots: z.array(BotEntrySchema).default([]),
  })
  .strict()
  .superRefine((manifest, context) => {
    const keys = new Set<string>();
    for (const [index, agent] of manifest.agents.entries()) {
      if (keys.has(agent.key))
        context.addIssue({
          code: "custom",
          path: ["agents", index, "key"],
          message: "Duplicate manifest key: " + agent.key,
        });
      keys.add(agent.key);
    }
    for (const [index, bot] of manifest.bots.entries()) {
      if (keys.has(bot.key))
        context.addIssue({
          code: "custom",
          path: ["bots", index, "key"],
          message: "Duplicate manifest key: " + bot.key,
        });
      keys.add(bot.key);
    }
    const templates = manifest.templates ?? {};
    for (const [collection, entries] of [
      ["agents", manifest.agents],
      ["bots", manifest.bots],
    ] as const) {
      for (const [index, entry] of entries.entries()) {
        if (entry.extends && !templates[entry.extends]) {
          context.addIssue({
            code: "custom",
            path: [collection, index, "extends"],
            message: "Unknown template: " + entry.extends,
          });
        }
      }
    }
    const routineKeys = new Set<string>();
    for (const [index, routine] of (manifest.routines ?? []).entries()) {
      if (routineKeys.has(routine.key))
        context.addIssue({
          code: "custom",
          path: ["routines", index, "key"],
          message: "Duplicate routine key: " + routine.key,
        });
      routineKeys.add(routine.key);
      if (!keys.has(routine.agent))
        context.addIssue({
          code: "custom",
          path: ["routines", index, "agent"],
          message: "Routine agent must reference an agent or bot manifest key: " + routine.agent,
        });
    }
  });

export type AgentManifestEntry = z.infer<typeof AgentEntrySchema>;
export type BotManifestEntry = z.infer<typeof BotEntrySchema>;
export type AgentManifest = z.infer<typeof ManifestSchema>;
export type RoutineManifestEntry = NonNullable<AgentManifest["routines"]>[number];

export interface ExistingManifestAgent {
  id: string;
  name: string;
  type?: string;
  model?: string;
  provider_id?: string;
  provider_pool_id?: string;
  fallback_provider_id?: string;
  fallback_model?: string;
  system_prompt?: string;
  tools?: AgentManifestEntry["tools"];
  memory_enabled?: boolean;
  config?: Record<string, unknown>;
}

export interface ExistingManifestRoutine {
  id: string;
  name: string;
  agent_id?: string;
  schedule?: string;
  type?: "scheduled" | "triggered" | "recurring";
  status?: string;
  config?: Record<string, unknown>;
}

export interface ExistingManifestBot extends ExistingManifestAgent {
  manifest_key?: string | null;
  role?: string | null;
  title?: string;
  description?: string;
  hidden?: boolean;
  pinned?: boolean;
  profile_image?: string;
  manifest_config?: Record<string, unknown>;
}

export interface ManifestOperation {
  action: "create" | "update" | "unchanged";
  key: string;
  name: string;
  id?: string;
  changes?: string[];
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function deepMerge(
  base: Record<string, unknown>,
  updates: Record<string, unknown>
): Record<string, unknown> {
  const result = { ...base };
  for (const [key, value] of Object.entries(updates)) {
    const current = result[key];
    result[key] =
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      current &&
      typeof current === "object" &&
      !Array.isArray(current)
        ? deepMerge(objectRecord(current), objectRecord(value))
        : value;
  }
  return result;
}

function normalized(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(normalized).join(",") + "]";
  if (value && typeof value === "object") {
    return (
      "{" +
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => JSON.stringify(key) + ":" + normalized(item))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value) ?? String(value);
}

export function manifestValuesEqual(left: unknown, right: unknown): boolean {
  return normalized(left) === normalized(right);
}

function isWithinDirectory(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === "" || (path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path));
}

function resolvePromptFile(file: string, manifestPath: string): string {
  if (isAbsolute(file)) throw new Error("Prompt file must be relative to the manifest: " + file);
  const root = realpathSync(dirname(manifestPath));
  const target = resolve(root, file);
  if (!isWithinDirectory(root, target)) {
    throw new Error("Prompt file escapes the manifest directory: " + file);
  }
  if (!existsSync(target)) throw new Error("Prompt file not found: " + target);
  const realTarget = realpathSync(target);
  if (!isWithinDirectory(root, realTarget)) {
    throw new Error("Prompt file escapes the manifest directory: " + file);
  }
  return readFileSync(realTarget, "utf8");
}

export function parseAgentManifest(source: string, filePath: string): AgentManifest {
  const extension = extname(filePath).toLowerCase();
  if (![".json", ".yaml", ".yml"].includes(extension)) {
    throw new Error("Manifest file must use .yaml, .yml, or .json");
  }
  const parsed: unknown = extension === ".json" ? JSON.parse(source) : parseYaml(source);
  const manifest = ManifestSchema.parse(parsed);
  return {
    ...manifest,
    agents: manifest.agents.map((entry) => {
      const template = entry.extends ? manifest.templates?.[entry.extends] : undefined;
      const merged = {
        ...manifest.defaults,
        ...template,
        ...entry,
        config: deepMerge(
          objectRecord(manifest.defaults?.config),
          deepMerge(objectRecord(template?.config), objectRecord(entry.config))
        ),
      };
      delete (merged as Record<string, unknown>).extends;
      if (entry.system_prompt !== undefined) delete merged.system_prompt_file;
      if (entry.system_prompt_file !== undefined) delete merged.system_prompt;
      return {
        ...merged,
        system_prompt: merged.system_prompt_file
          ? resolvePromptFile(merged.system_prompt_file, filePath)
          : merged.system_prompt,
      };
    }),
    bots: manifest.bots.map((entry): BotManifestEntry => {
      const template = entry.extends ? manifest.templates?.[entry.extends] : undefined;
      const merged = {
        ...manifest.defaults,
        ...template,
        ...entry,
        config: deepMerge(
          objectRecord(manifest.defaults?.config),
          deepMerge(objectRecord(template?.config), objectRecord(entry.config))
        ),
      } as BotManifestEntry;
      delete (merged as Record<string, unknown>).extends;
      if (entry.system_prompt !== undefined) delete merged.system_prompt_file;
      if (entry.system_prompt_file !== undefined) delete merged.system_prompt;
      return {
        ...merged,
        system_prompt: merged.system_prompt_file
          ? resolvePromptFile(merged.system_prompt_file, filePath)
          : merged.system_prompt,
      } as BotManifestEntry;
    }),
  };
}

export function readAgentManifest(filePath: string): AgentManifest {
  if (!existsSync(filePath)) throw new Error("Manifest not found: " + filePath);
  return parseAgentManifest(readFileSync(filePath, "utf8"), filePath);
}

export function manifestKey(agent: ExistingManifestAgent): string | undefined {
  const metadata = objectRecord(objectRecord(agent.config)._cybara_manifest);
  return typeof metadata.key === "string" ? metadata.key : undefined;
}

function entryPayload(
  entry: AgentManifestEntry,
  existing?: ExistingManifestAgent
): Record<string, unknown> {
  const config = deepMerge(objectRecord(existing?.config), objectRecord(entry.config));
  config._cybara_manifest = { key: entry.key, kind: "agent", version: 1 };
  const payload: Record<string, unknown> = { name: entry.name, config };
  for (const field of [
    "type",
    "model",
    "provider_id",
    "provider_pool_id",
    "fallback_provider_id",
    "fallback_model",
    "system_prompt",
    "tools",
    "memory_enabled",
  ] as const) {
    if (entry[field] !== undefined) payload[field] = entry[field];
  }
  return payload;
}

export function diffAgentManifest(
  manifest: AgentManifest,
  existingAgents: ExistingManifestAgent[]
): ManifestOperation[] {
  const managed = new Map<string, ExistingManifestAgent>();
  for (const agent of existingAgents) {
    const key = manifestKey(agent);
    if (!key) continue;
    if (managed.has(key))
      throw new Error("Duplicate managed agent manifest key in database: " + key);
    managed.set(key, agent);
  }
  return manifest.agents.map((entry) => {
    const existing = managed.get(entry.key);
    if (!existing) return { action: "create", key: entry.key, name: entry.name };
    const desired = entryPayload(entry, existing);
    const changes = Object.entries(desired)
      .filter(
        ([field, value]) =>
          normalized((existing as unknown as Record<string, unknown>)[field]) !== normalized(value)
      )
      .map(([field]) => field);
    return changes.length
      ? { action: "update", key: entry.key, name: entry.name, id: existing.id, changes }
      : { action: "unchanged", key: entry.key, name: entry.name, id: existing.id };
  });
}

export function buildAgentManifestPayload(
  entry: AgentManifestEntry,
  existing?: ExistingManifestAgent
): Record<string, unknown> {
  return entryPayload(entry, existing);
}

export function diffBotManifest(
  manifest: AgentManifest,
  existingBots: ExistingManifestBot[]
): ManifestOperation[] {
  const managed = new Map<string, ExistingManifestBot>();
  for (const bot of existingBots) {
    const key = bot.manifest_key || undefined;
    if (!key) continue;
    if (managed.has(key)) throw new Error("Duplicate managed bot manifest key in database: " + key);
    managed.set(key, bot);
  }
  return manifest.bots.map((entry) => {
    const existing = managed.get(entry.key);
    if (!existing) return { action: "create", key: entry.key, name: entry.name };
    const desired = buildBotManifestPayload(entry, existing);
    const current: Record<string, unknown> = {
      name: existing.name,
      title: existing.title,
      description: existing.description,
      role: existing.role ?? null,
      hidden: existing.hidden,
      pinned: existing.pinned,
      profile_image: existing.profile_image,
      system_prompt: existing.system_prompt,
      type: existing.type,
      model: existing.model,
      provider_id: existing.provider_id,
      provider_pool_id: existing.provider_pool_id,
      fallback_provider_id: existing.fallback_provider_id,
      fallback_model: existing.fallback_model,
      memory_enabled: existing.memory_enabled,
      tools: existing.tools,
      config: existing.manifest_config ?? {},
    };
    const changes = Object.entries(desired)
      .filter(
        ([field, value]) =>
          field !== "manifest_key" && normalized(current[field]) !== normalized(value)
      )
      .map(([field]) => field);
    return changes.length
      ? { action: "update", key: entry.key, name: entry.name, id: existing.id, changes }
      : { action: "unchanged", key: entry.key, name: entry.name, id: existing.id };
  });
}

export function routineManifestKey(routine: ExistingManifestRoutine): string | undefined {
  const metadata = objectRecord(objectRecord(routine.config)._cybara_manifest);
  return typeof metadata.key === "string" && metadata.kind === "routine" ? metadata.key : undefined;
}

export function buildRoutineManifestPayload(
  entry: RoutineManifestEntry,
  agentId: string,
  existing?: ExistingManifestRoutine
): Record<string, unknown> {
  const config = deepMerge(objectRecord(existing?.config), {
    action: entry.action,
    description: entry.description ?? "",
    _cybara_manifest: { key: entry.key, kind: "routine", version: 1 },
  });
  return {
    name: entry.name,
    agent_id: agentId,
    schedule: entry.schedule,
    type: entry.type ?? "scheduled",
    action: entry.action,
    description: entry.description ?? "",
    config,
    enabled: entry.enabled === true,
  };
}

export function diffRoutineManifest(
  manifest: AgentManifest,
  existingRoutines: ExistingManifestRoutine[],
  agentIds: Map<string, string>
): ManifestOperation[] {
  const managed = new Map<string, ExistingManifestRoutine>();
  for (const routine of existingRoutines) {
    const key = routineManifestKey(routine);
    if (!key) continue;
    if (managed.has(key))
      throw new Error("Duplicate managed routine manifest key in database: " + key);
    managed.set(key, routine);
  }
  return (manifest.routines ?? []).map((entry) => {
    const existing = managed.get(entry.key);
    const agentId = agentIds.get(entry.agent);
    if (!existing) return { action: "create", key: entry.key, name: entry.name };
    if (!agentId)
      return {
        action: "update",
        key: entry.key,
        name: entry.name,
        id: existing.id,
        changes: ["agent_id"],
      };
    const desired = buildRoutineManifestPayload(entry, agentId, existing);
    const current = {
      name: existing.name,
      agent_id: existing.agent_id,
      schedule: existing.schedule,
      type: existing.type ?? "scheduled",
      action: objectRecord(existing.config).action,
      description: objectRecord(existing.config).description ?? "",
      config: existing.config ?? {},
      enabled: existing.status === "pending" || existing.status === "running",
    };
    const changes = Object.entries(desired)
      .filter(
        ([field, value]) => normalized(current[field as keyof typeof current]) !== normalized(value)
      )
      .map(([field]) => field);
    return changes.length
      ? { action: "update", key: entry.key, name: entry.name, id: existing.id, changes }
      : { action: "unchanged", key: entry.key, name: entry.name, id: existing.id };
  });
}

export function buildBotManifestPayload(
  entry: BotManifestEntry,
  existing?: ExistingManifestBot
): Record<string, unknown> {
  const config = deepMerge(existing?.manifest_config ?? {}, objectRecord(entry.config));
  const payload: Record<string, unknown> = {
    name: entry.name,
    manifest_key: entry.key,
    config,
  };
  for (const field of [
    "title",
    "description",
    "role",
    "hidden",
    "pinned",
    "profile_image",
    "type",
    "model",
    "provider_id",
    "provider_pool_id",
    "fallback_provider_id",
    "fallback_model",
    "system_prompt",
    "tools",
    "memory_enabled",
  ] as const) {
    if (entry[field] !== undefined) payload[field] = entry[field];
  }
  return payload;
}

function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(
        ([key]) =>
          !/(api.?key|access.?token|refresh.?token|secret|password|credential|authorization|private.?key|mnemonic|seed.?phrase)/i.test(
            key
          )
      )
      .map(([key, item]) => [key, redactSecrets(item)])
  );
}

export function exportAgentManifest(
  agents: ExistingManifestAgent[],
  bots: ExistingManifestBot[] = [],
  settings?: {
    tool_profiles?: AgentManifest["tool_profiles"];
    bot_roles?: AgentManifest["bot_roles"];
    routines?: ExistingManifestRoutine[];
  }
): AgentManifest {
  const regularAgents = agents.filter((agent) => !objectRecord(agent.config).bot_mode);
  const agentKeys = new Map<string, string>();
  for (const agent of regularAgents) {
    const key = manifestKey(agent);
    if (key) agentKeys.set(agent.id, key);
  }
  for (const bot of bots) if (bot.manifest_key) agentKeys.set(bot.id, bot.manifest_key);
  return {
    version: 1,
    ...(settings?.tool_profiles ? { tool_profiles: settings.tool_profiles } : {}),
    ...(settings?.bot_roles ? { bot_roles: settings.bot_roles } : {}),
    ...(settings?.routines
      ? {
          routines: settings.routines.flatMap((routine) => {
            const key = routineManifestKey(routine);
            const agentKey = routine.agent_id ? agentKeys.get(routine.agent_id) : undefined;
            if (!key || !agentKey || !routine.schedule) return [];
            const config = objectRecord(routine.config);
            const action = typeof config.action === "string" ? config.action : routine.name;
            return [
              {
                key,
                name: routine.name,
                agent: agentKey,
                schedule: routine.schedule,
                action,
                description: typeof config.description === "string" ? config.description : "",
                enabled: routine.status === "pending" || routine.status === "running",
                type: routine.type ?? "scheduled",
              },
            ];
          }),
        }
      : {}),
    agents: regularAgents.map((agent) => {
      const key =
        manifestKey(agent) ||
        (agent.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 60) || "agent") +
          "-" +
          agent.id.slice(0, 8);
      const config = redactSecrets(objectRecord(agent.config)) as Record<string, unknown>;
      delete config._cybara_manifest;
      const entry: AgentManifestEntry = {
        key,
        name: agent.name,
        memory_enabled: agent.memory_enabled,
        config,
        ...(agent.type ? { type: agent.type as AgentManifestEntry["type"] } : {}),
        ...(agent.model ? { model: agent.model } : {}),
        ...(agent.provider_id ? { provider_id: agent.provider_id } : {}),
        ...(agent.provider_pool_id ? { provider_pool_id: agent.provider_pool_id } : {}),
        ...(agent.fallback_provider_id ? { fallback_provider_id: agent.fallback_provider_id } : {}),
        ...(agent.fallback_model ? { fallback_model: agent.fallback_model } : {}),
        ...(agent.tools ? { tools: agent.tools } : {}),
      };
      return entry;
    }),
    bots: bots.map((bot) => {
      const key =
        bot.manifest_key ||
        (bot.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 60) || "bot") +
          "-" +
          bot.id.slice(0, 8);
      const entry: BotManifestEntry = {
        key,
        name: bot.name,
        title: bot.title,
        description: bot.description,
        role: bot.role ?? null,
        hidden: bot.hidden,
        pinned: bot.pinned,
        memory_enabled: bot.memory_enabled,
        ...(bot.system_prompt ? { system_prompt: bot.system_prompt } : {}),
        config: redactSecrets(bot.manifest_config ?? {}) as Record<string, unknown>,
        ...(bot.type ? { type: bot.type as BotManifestEntry["type"] } : {}),
        ...(bot.model ? { model: bot.model } : {}),
        ...(bot.provider_id ? { provider_id: bot.provider_id } : {}),
        ...(bot.provider_pool_id ? { provider_pool_id: bot.provider_pool_id } : {}),
        ...(bot.fallback_provider_id ? { fallback_provider_id: bot.fallback_provider_id } : {}),
        ...(bot.fallback_model ? { fallback_model: bot.fallback_model } : {}),
        ...(bot.tools ? { tools: bot.tools } : {}),
      };
      return entry;
    }),
  };
}

export function stringifyAgentManifest(manifest: AgentManifest, filePath: string): string {
  return extname(filePath).toLowerCase() === ".json"
    ? JSON.stringify(manifest, null, 2) + "\n"
    : stringifyYaml(manifest, { lineWidth: 100 });
}

export function manifestDefaultPath(baseDir: string): string {
  return join(baseDir, "agents", "manifest.yaml");
}
