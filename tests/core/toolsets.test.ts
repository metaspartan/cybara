import { afterEach, describe, expect, test } from "bun:test";
import { agentManager } from "../../src/core/agent";
import type { Agent } from "../../src/core/database";
import { providerManager } from "../../src/core/providers";
import { config } from "../../src/core/config";
import { mcpManager } from "../../src/core/mcp";
import { handleExecuteCode } from "../../src/core/tools/handlers/execute-code";
import {
  handleToolCall,
  handleToolDescribe,
  handleToolSearch,
} from "../../src/core/tools/handlers/tool-discovery";
import { resolveAgentToolPolicy, validateToolProfiles } from "../../src/core/toolsets";
import { searchWithMcp } from "../../src/core/tools/handlers/web-search-mcp";
import {
  WEB_SEARCH_MCP_SERVER_ENV,
  WEB_SEARCH_MCP_TOOL_ENV,
} from "../../src/core/tools/handlers/web-search-backends";

const createdAgentIds: string[] = [];
const createdProviderIds: string[] = [];
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const id of createdAgentIds.splice(0)) agentManager.delete(id);
  for (const id of createdProviderIds.splice(0)) providerManager.delete(id);
});

function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: "toolset-agent",
    name: "Toolset Agent",
    status: "stopped",
    memory_enabled: false,
    ...overrides,
  };
}

describe("agent toolsets", () => {
  test("advertises the same tools for conversational and coding prompts", async () => {
    const provider = providerManager.create({
      provider: "openai",
      name: "Stable Toolset Provider",
      api_key: "test-key",
      base_url: "https://api.openai.com/v1",
    });
    createdProviderIds.push(provider.id);
    const configuredAgent = agentManager.create({
      name: "Stable Toolset Agent",
      provider_id: provider.id,
      memory_enabled: false,
      config: { tool_profile: "full" },
    });
    createdAgentIds.push(configuredAgent.id);
    const requestBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          id: "stable-toolset",
          object: "chat.completion",
          model: "gpt-test",
          choices: [
            { index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } },
          ],
          usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    await agentManager.execute(configuredAgent.id, [{ role: "user", content: "hello" }], {
      sessionId: "stable-toolset-chat",
    });
    await agentManager.execute(
      configuredAgent.id,
      [{ role: "user", content: "build and test an app in this workspace" }],
      { sessionId: "stable-toolset-code" }
    );

    const names = requestBodies.map((body) =>
      ((body.tools as Array<{ function?: { name?: string } }>) ?? []).map(
        (tool) => tool.function?.name
      )
    );
    expect(names).toHaveLength(2);
    expect(names[0]).toEqual(names[1]);
    expect(names[0]).toContain("read");
    expect(names[0]).toContain("tool_search");
    expect(names[0]).toContain("agents_list");
    expect(names[0]).toContain("sessions_transfer");
  });

  test("uses a stable full profile independent of prompt wording", () => {
    const first = resolveAgentToolPolicy(agent());
    const second = resolveAgentToolPolicy(agent());
    expect(first.allowedToolNames).toEqual(second.allowedToolNames);
    expect(first.allowedToolNames).toContain("artifacts");
    expect(first.allowedToolNames).toContain("write");
    expect(first.offeredTools.map((tool) => tool.name)).not.toContain("kanban_show");
    expect(first.offeredTools.map((tool) => tool.name)).toContain("tool_search");
    expect(first.offeredTools.map((tool) => tool.name)).toContain("computer_use");
    expect(first.offeredTools.map((tool) => tool.name)).toContain("image");
    expect(first.offeredTools.map((tool) => tool.name)).toContain("agents_list");
    expect(first.offeredTools.map((tool) => tool.name)).toContain("sessions_transfer");
    expect(first.offeredTools.map((tool) => tool.name)).toContain("message");
    expect(first.offeredTools.map((tool) => tool.name)).toContain("security_scan");
  });

  test("supports profiles and additive toolsets", () => {
    const coding = resolveAgentToolPolicy(agent({ config: { tool_profile: "coding" } }));
    expect(coding.allowedToolNames).toContain("write");
    expect(coding.offeredTools.map((tool) => tool.name)).toContain("computer_use");
    expect(coding.offeredTools.map((tool) => tool.name)).toContain("message");
    expect(coding.allowedToolNames).not.toContain("wallet");

    const research = resolveAgentToolPolicy(agent({ config: { tool_profile: "research" } }));
    expect(research.offeredTools.map((tool) => tool.name)).toContain("message");

    const codingAutomation = resolveAgentToolPolicy(
      agent({ config: { tool_profile: "coding", toolsets: ["automation"] } })
    );
    expect(codingAutomation.allowedToolNames).toContain("kanban_show");
  });

  test("validates custom tool profile definitions before saving", () => {
    expect(
      validateToolProfiles({
        safe_mcp: {
          toolsets: ["discovery"],
          mcp: { enabled: true, allow: ["server-id"] },
          skills: { enabled: false },
        },
      })
    ).toEqual({ valid: true });
    expect(validateToolProfiles({ invalid: { toolsets: ["unknown"] } }).valid).toBe(false);
    expect(
      validateToolProfiles({ invalid: { tools: { allow: ["not_registered_tool"] } } }).valid
    ).toBe(false);
    expect(validateToolProfiles([]).valid).toBe(false);
  });

  test("loads custom tool profiles without bypassing explicit and inherited restrictions", () => {
    const previous = config.get("tool_profiles");
    config.set("tool_profiles", {
      mcp_only: {
        toolsets: ["discovery"],
        mcp: { enabled: true },
        skills: { enabled: false },
      },
      web_reader: {
        toolsets: ["web", "files"],
        tools: { deny: ["web_search"] },
        mcp: { enabled: false },
        skills: { enabled: true },
      },
      invalid_tool_name: {
        toolsets: ["files"],
        tools: { allow: ["not_registered_tool"] },
      },
    });
    try {
      const mcp = resolveAgentToolPolicy(agent({ config: { tool_profile: "mcp_only" } }));
      expect(mcp.valid).toBe(true);
      expect(mcp.allowedToolNames).toContain("tool_search");
      expect(mcp.allowMcpTools).toBe(true);
      expect(mcp.allowSkills).toBe(false);

      const explicitlyRestricted = resolveAgentToolPolicy(
        agent({
          tools: [{ name: "read" }],
          config: { tool_profile: "mcp_only" },
        })
      );
      expect(explicitlyRestricted.allowMcpTools).toBe(false);
      const explicitlyEnabled = resolveAgentToolPolicy(
        agent({
          tools: [{ name: "read" }],
          config: { tool_profile: "mcp_only", allow_dynamic_tools: true },
        })
      );
      expect(explicitlyEnabled.allowMcpTools).toBe(true);

      expect(
        resolveAgentToolPolicy(agent({ config: { tool_profile: "invalid_tool_name" } })).valid
      ).toBe(false);

      const web = resolveAgentToolPolicy(agent({ config: { tool_profile: "web_reader" } }));
      expect(web.valid).toBe(true);
      expect(web.allowedToolNames).toContain("read");
      expect(web.allowedToolNames).not.toContain("web_search");
      expect(web.allowMcpTools).toBe(false);
      expect(web.allowSkills).toBe(true);

      const inherited = resolveAgentToolPolicy(agent({ config: { tool_profile: "mcp_only" } }), [
        "tool_search",
      ]);
      expect(inherited.allowedToolNames).toEqual(["tool_search"]);
    } finally {
      if (previous === undefined) config.set("tool_profiles", {});
      else config.set("tool_profiles", previous);
    }
  });

  test("accepts compact custom profiles with direct tool allowlists", () => {
    const previous = config.get("tool_profiles");
    config.set("tool_profiles", {
      compact_mcp: {
        tools: ["tool_search", "tool_describe", "tool_call"],
        mcp: { enabled: true, allow: ["server-a"] },
        skills: { enabled: false },
      },
    });
    try {
      const policy = resolveAgentToolPolicy(agent({ config: { tool_profile: "compact_mcp" } }));
      expect(policy.valid).toBe(true);
      expect(policy.toolsets).toEqual([]);
      expect(policy.allowedToolNames.sort()).toEqual(["tool_call", "tool_describe", "tool_search"]);
      expect(policy.offeredTools.map((tool) => tool.name).sort()).toEqual([
        "tool_call",
        "tool_describe",
        "tool_search",
      ]);
      expect(policy.allowMcpTools).toBe(true);
      expect(policy.allowedMcpServerIds).toEqual(["server-a"]);
      expect(policy.allowSkills).toBe(false);
    } finally {
      if (previous === undefined) config.set("tool_profiles", {});
      else config.set("tool_profiles", previous);
    }
  });

  test("scopes MCP servers by stable ID allowlists and deny rules", () => {
    const previous = config.get("tool_profiles");
    config.set("tool_profiles", {
      scoped_mcp: {
        toolsets: ["discovery"],
        mcp: { enabled: true, allow: ["server-a", "server-b"], deny: ["server-b"] },
      },
      no_mcp_servers: { toolsets: ["discovery"], mcp: { enabled: true, allow: [] } },
      malformed_mcp: { toolsets: ["discovery"], mcp: { enabled: true, allow: [" "] } },
    });
    try {
      const policy = resolveAgentToolPolicy(agent({ config: { tool_profile: "scoped_mcp" } }));
      expect(policy.valid).toBe(true);
      expect(policy.allowMcpTools).toBe(true);
      expect(policy.allowedMcpServerIds).toEqual(["server-a", "server-b"]);
      expect(policy.deniedMcpServerIds).toEqual(["server-b"]);
      const inherited = resolveAgentToolPolicy(
        agent({ config: { tool_profile: "scoped_mcp" } }),
        undefined,
        ["server-b", "server-c"],
        ["server-c"]
      );
      expect(inherited.allowedMcpServerIds).toEqual(["server-b"]);
      expect(inherited.deniedMcpServerIds).toEqual(["server-b", "server-c"]);
      const none = resolveAgentToolPolicy(agent({ config: { tool_profile: "no_mcp_servers" } }));
      expect(none.allowMcpTools).toBe(true);
      expect(none.allowedMcpServerIds).toEqual([]);
      expect(
        resolveAgentToolPolicy(agent({ config: { tool_profile: "malformed_mcp" } })).valid
      ).toBe(false);
    } finally {
      if (previous === undefined) config.set("tool_profiles", {});
      else config.set("tool_profiles", previous);
    }
  });

  test("scopes skills by custom profile allowlists and deny rules", () => {
    const previous = config.get("tool_profiles");
    config.set("tool_profiles", {
      config_only: {
        toolsets: ["skills", "discovery"],
        skills: {
          enabled: true,
          allow: ["cybara-configuration", "calc", "weather"],
          deny: ["weather"],
        },
      },
    });
    try {
      const policy = resolveAgentToolPolicy(agent({ config: { tool_profile: "config_only" } }));
      expect(policy.skillsEnabled).toBe(true);
      expect(policy.allowedSkillNames).toEqual(["cybara-configuration", "calc", "weather"]);
      expect(policy.deniedSkillNames).toEqual(["weather"]);
      expect(policy.allowedToolNames).toContain("skill_load");
      expect(policy.allowedToolNames).toContain("calc");
      expect(policy.allowedToolNames).not.toContain("weather");
      expect(policy.allowedToolNames).not.toContain("ocr");
    } finally {
      if (previous === undefined) config.set("tool_profiles", {});
      else config.set("tool_profiles", previous);
    }
  });

  test("intersects per-agent skill policy with the profile allowlist", () => {
    const previous = config.get("tool_profiles");
    config.set("tool_profiles", {
      skill_base: {
        toolsets: ["skills"],
        skills: { allow: ["alpha", "beta", "gamma", "release-qa"], deny: ["gamma"] },
      },
    });
    try {
      const normalized = resolveAgentToolPolicy(
        agent({
          config: {
            tool_profile: "skill_base",
            skill_policy: { allow: ["Release QA"] },
          },
        })
      );
      expect(normalized.allowedSkillNames).toEqual(["release-qa"]);
      expect(normalized.allowedToolNames).toContain("skill_load");
      const policy = resolveAgentToolPolicy(
        agent({
          config: {
            tool_profile: "skill_base",
            skill_policy: { allow: ["beta", "gamma", "delta"], deny: ["beta"] },
          },
        })
      );
      expect(policy.allowedSkillNames).toEqual(["beta", "gamma"]);
      expect(policy.deniedSkillNames).toEqual(["gamma", "beta"]);
    } finally {
      if (previous === undefined) config.set("tool_profiles", {});
      else config.set("tool_profiles", previous);
    }
  });

  test("disables all skill access when the agent skill policy is disabled", () => {
    const policy = resolveAgentToolPolicy(
      agent({ config: { tool_profile: "full", skill_policy: { enabled: false } } })
    );
    expect(policy.skillsEnabled).toBe(false);
    expect(policy.allowedToolNames).not.toContain("skill_load");
    expect(policy.allowedToolNames).not.toContain("calc");
  });

  test("supports built-in bot role profile aliases", () => {
    expect(resolveAgentToolPolicy(agent({ config: { tool_profile: "planning" } })).valid).toBe(
      true
    );
    expect(
      resolveAgentToolPolicy(agent({ config: { tool_profile: "ops" } })).allowedToolNames
    ).toContain("exec");
    expect(
      resolveAgentToolPolicy(agent({ config: { tool_profile: "conversation" } })).allowedToolNames
    ).not.toContain("write");
  });

  test("provides a strict MCP operator profile", () => {
    const policy = resolveAgentToolPolicy(
      agent({ tools: [{ name: "write" }], config: { tool_profile: "mcp_operator" } })
    );
    expect(policy.valid).toBe(true);
    expect(policy.allowedToolNames.sort()).toEqual(["tool_call", "tool_describe", "tool_search"]);
    expect(policy.offeredTools.map((tool) => tool.name).sort()).toEqual([
      "tool_call",
      "tool_describe",
      "tool_search",
    ]);
    expect(policy.allowDynamicTools).toBe(true);
    expect(policy.allowMcpTools).toBe(true);
    expect(policy.allowSkills).toBe(false);
  });

  test("keeps the safe profile read only", () => {
    const policy = resolveAgentToolPolicy(agent({ config: { tool_profile: "safe" } }));
    expect(policy.allowedToolNames).toContain("read");
    expect(policy.allowedToolNames).toContain("web_search");
    expect(policy.allowedToolNames).not.toContain("write");
    expect(policy.allowedToolNames).not.toContain("exec");
    expect(policy.offeredTools.map((tool) => tool.name)).not.toContain("computer_use");
    expect(policy.offeredTools.map((tool) => tool.name)).not.toContain("message");
    expect(policy.allowDynamicTools).toBe(false);
  });

  test("applies allow, deny, and inherited policy as intersections", () => {
    const policy = resolveAgentToolPolicy(
      agent({
        config: {
          tool_profile: "full",
          tool_policy: { allow: ["read", "write", "wallet"], deny: ["wallet"] },
        },
      }),
      ["read", "wallet"]
    );
    expect(policy.allowedToolNames).toEqual(["read"]);
  });

  test("preserves explicit per-agent tool lists", () => {
    const policy = resolveAgentToolPolicy(agent({ tools: [{ name: "read" }, { name: "calc" }] }));
    expect(policy.allowedToolNames.sort()).toEqual(["calc", "read"]);
    expect(policy.offeredTools.map((tool) => tool.name).sort()).toEqual(["calc", "read"]);
    expect(policy.allowDynamicTools).toBe(false);
  });

  test("falls back to the profile when the explicit tool list is empty", () => {
    const stored = resolveAgentToolPolicy(agent({ tools: "[]", config: { tool_profile: "full" } }));
    const inherited = resolveAgentToolPolicy(agent({ config: { tool_profile: "full" } }));
    expect(stored.offeredTools.length).toBeGreaterThan(0);
    expect(stored.allowedToolNames.sort()).toEqual(inherited.allowedToolNames.sort());
    expect(
      resolveAgentToolPolicy(agent({ tools: [], config: { tool_profile: "safe" } })).profile
    ).toBe("safe");
  });

  test("fails closed for malformed profiles and toolsets", () => {
    expect(resolveAgentToolPolicy(agent({ tools: [{ name: "not_registered_tool" }] })).valid).toBe(
      false
    );
    expect(
      resolveAgentToolPolicy(
        agent({ config: { tool_profile: "full", tool_policy: { allow: ["not_registered_tool"] } } })
      ).valid
    ).toBe(false);
    expect(
      resolveAgentToolPolicy(agent({ config: { tool_profile: "unknown" } })).allowedToolNames
    ).toEqual([]);
    expect(
      resolveAgentToolPolicy(agent({ config: { toolsets: ["files", "unknown"] } })).allowedToolNames
    ).toEqual([]);
  });
});

describe("toolset execution boundaries", () => {
  const context = {
    agentId: "restricted-agent",
    allowedToolNames: ["read", "tool_search", "tool_describe", "tool_call", "execute_code"],
    allowDynamicTools: false,
  };

  test("filters search and describe results", async () => {
    const search = await handleToolSearch({ query: "wallet", limit: 10 }, context);
    expect(search.matches).toEqual([]);
    const described = await handleToolDescribe({ name: "wallet" }, context);
    expect(described.found).toBe(false);
  });

  test("blocks nested tool_call execution outside the policy", async () => {
    await expect(handleToolCall({ name: "wallet", arguments: {} }, context)).rejects.toThrow(
      "not enabled for this agent"
    );
    await expect(
      handleToolCall(
        { name: "server-a__search", arguments: {} },
        {
          ...context,
          allowDynamicTools: true,
          allowMcpTools: true,
          allowedMcpServerIds: ["server-b"],
        }
      )
    ).rejects.toThrow("not enabled for this agent");
  });

  test("applies MCP server policy to the configured web-search MCP backend", async () => {
    const originalGetAllTools = mcpManager.getAllTools;
    const originalCallTool = mcpManager.callTool;
    let called = false;
    mcpManager.getAllTools = () => [
      {
        name: "search",
        description: "Search",
        inputSchema: {},
        serverId: "server-a",
        serverName: "A",
      },
    ];
    mcpManager.callTool = async () => {
      called = true;
      return { content: [{ type: "text", text: "[]" }] };
    };
    try {
      await expect(
        searchWithMcp(
          "query",
          5,
          { [WEB_SEARCH_MCP_SERVER_ENV]: "server-a", [WEB_SEARCH_MCP_TOOL_ENV]: "search" },
          { allowDynamicTools: true, allowMcpTools: true, allowedMcpServerIds: ["server-b"] }
        )
      ).rejects.toThrow("not enabled for this agent");
      expect(called).toBe(false);
    } finally {
      mcpManager.getAllTools = originalGetAllTools;
      mcpManager.callTool = originalCallTool;
    }
  });

  test("filters MCP inventory and schema lookup by server ID", async () => {
    const originalGetAllTools = mcpManager.getAllTools;
    const originalGetStatus = mcpManager.getStatus;
    mcpManager.getAllTools = () => [
      {
        name: "search",
        description: "Search A",
        inputSchema: {},
        serverId: "server-a",
        serverName: "A",
      },
      {
        name: "search",
        description: "Search B",
        inputSchema: {},
        serverId: "server-b",
        serverName: "B",
      },
    ];
    mcpManager.getStatus = (id) =>
      id === "server-a" || id === "server-b"
        ? {
            status: "running",
            tools: [{ name: "search", description: "Search " + id, inputSchema: {} }],
          }
        : undefined;
    try {
      const scoped = {
        ...context,
        allowDynamicTools: true,
        allowMcpTools: true,
        allowedMcpServerIds: ["server-a", "server-b"],
        deniedMcpServerIds: ["server-b"],
      };
      const search = await handleToolSearch({ query: "search", limit: 10 }, scoped);
      expect(
        search.matches.filter((match) => match.source === "mcp").map((match) => match.name)
      ).toEqual(["server-a__search"]);
      expect((await handleToolDescribe({ name: "server-b__search" }, scoped)).found).toBe(false);
      expect((await handleToolDescribe({ name: "server-a__search" }, scoped)).found).toBe(true);
    } finally {
      mcpManager.getAllTools = originalGetAllTools;
      mcpManager.getStatus = originalGetStatus;
    }
  });

  test("MCP operator cannot discover or invoke skills", async () => {
    const mcpContext = {
      agentId: "mcp-operator",
      allowedToolNames: ["tool_search", "tool_describe", "tool_call"],
      allowDynamicTools: true,
      allowMcpTools: true,
      allowSkills: false,
    };
    const skillDescription = await handleToolDescribe({ name: "skill__not-available" }, mcpContext);
    expect(skillDescription.found).toBe(false);
    await expect(
      handleToolCall({ name: "skill__not-available", arguments: {} }, mcpContext)
    ).rejects.toThrow("not enabled for this agent");
  });

  test("does not expose blocked tools through execute_code", async () => {
    const result = await handleExecuteCode(
      { code: "typeof cybara.wallet", language: "javascript" },
      context
    );
    expect(result.ok).toBe(true);
    expect(result.result).toBeUndefined();
  });
});

test("explicit process fusion capability is offered without widening a restricted agent", () => {
  const processOnly = resolveAgentToolPolicy(
    makePolicyAgent({ tool_profile: "full", toolsets: ["process"] })
  );
  for (const name of ["exec", "process", "git", "ssh", "scp", "sandbox_run", "execute_code"])
    expect(processOnly.allowedToolNames).toContain(name);
  const agent = makePolicyAgent({
    tool_profile: "coding",
    tool_policy: { allow: ["read", "write", "execute_code"] },
  });
  const policy = resolveAgentToolPolicy(agent);
  expect(policy.allowedToolNames.sort()).toEqual(["execute_code", "read", "write"]);
  expect(policy.offeredTools.map((tool) => tool.name).sort()).toEqual([
    "execute_code",
    "read",
    "write",
  ]);
  const denied = resolveAgentToolPolicy(
    makePolicyAgent({
      tool_profile: "coding",
      tool_policy: { allow: ["read", "write", "execute_code"], deny: ["execute_code"] },
    })
  );
  expect(denied.offeredTools.some((tool) => tool.name === "execute_code")).toBe(false);
  expect(
    resolveAgentToolPolicy(makePolicyAgent({ tool_profile: "safe" })).allowedToolNames
  ).not.toContain("execute_code");
});

function makePolicyAgent(configValue: Record<string, unknown>): Agent {
  return agentManager.create({
    name: "Process fusion policy fixture",
    model: "fixture",
    config: configValue,
  });
}

test("fused exposure retains the same namespace policy while reducing provider tool schemas", () => {
  const allowed = ["read", "write", "edit", "exec", "grep", "file_search", "execute_code"];
  const direct = resolveAgentToolPolicy(
    makePolicyAgent({ tool_profile: "coding", tool_policy: { allow: allowed } })
  );
  const fused = resolveAgentToolPolicy(
    makePolicyAgent({
      tool_profile: "coding",
      tool_policy: { allow: allowed },
      tool_execution_mode: "fused",
    })
  );
  expect(fused.allowedToolNames).toEqual(direct.allowedToolNames);
  expect(fused.offeredTools.map((tool) => tool.name)).toEqual(["execute_code"]);
  expect(
    resolveAgentToolPolicy(makePolicyAgent({ tool_profile: "safe", tool_execution_mode: "fused" }))
      .valid
  ).toBe(false);
  expect(resolveAgentToolPolicy(makePolicyAgent({ tool_execution_mode: "unknown" })).valid).toBe(
    false
  );
});
