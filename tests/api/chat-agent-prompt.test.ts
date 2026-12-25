import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { config } from "../../src/core/config";
import { buildSystemPromptWithBootstrap } from "../../src/core/system-prompt";
import {
  activeAgentSystemPrompt,
  refreshSessionAgentSystemPromptIfNeeded,
} from "../../src/api/chat-agent-prompt";

const explicitToolAgent = {
  id: "agent-token-lean",
  name: "Token Lean",
  model: "MiniMax-M3",
  tools: [{ name: "read" }, { name: "browser" }],
  config: {},
  system_prompt: "",
};

describe("chat agent prompt tool mode", () => {
  test("agent-strict-only returns the exact stored profile prompt", async () => {
    const profilePrompt = "  ## Profile\nUse only the agent profile.  ";
    const prompt = await activeAgentSystemPrompt(
      {
        ...explicitToolAgent,
        config: { promptMode: "agent-strict-only" },
        system_prompt: profilePrompt,
      },
      undefined
    );

    expect(prompt).toBe(profilePrompt);
    expect(prompt).not.toContain("Server-owned agent transitions");
    expect(prompt).not.toContain("## Tooling");
  });

  test("agent-lean combines the profile prompt with the reduced runtime envelope", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    try {
      const prompt = await activeAgentSystemPrompt(
        {
          ...explicitToolAgent,
          config: { promptMode: "agent-lean" },
          system_prompt: "Follow the profile-specific workflow.",
        },
        workspace
      );

      expect(prompt).toContain("Follow the profile-specific workflow.");
      expect(prompt).toContain("## Tooling");
      expect(prompt).toContain("## Safety");
      expect(prompt).not.toContain("Server-owned agent transitions");
      expect(prompt).not.toContain("## Working Agreement");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("strict-only session updates do not add a transition wrapper", async () => {
    const profilePrompt = "Use this exact profile.";
    const session = {
      agentId: explicitToolAgent.id,
      messages: [{ role: "system" as const, content: "Old system prompt" }],
      updatedAt: "stable",
    };

    await refreshSessionAgentSystemPromptIfNeeded(session, {
      ...explicitToolAgent,
      config: { promptMode: "agent-strict-only" },
      system_prompt: profilePrompt,
    });

    expect(session.messages.at(-1)?.content).toBe(profilePrompt);
    expect(session.messages.at(-1)?.content).not.toContain("Active agent instruction update");
  });

  test("buildSystemPromptWithBootstrap skips first-run ritual when agent config sets minimal mode", () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-bootstrap-minimal-"));
    try {
      writeFileSync(join(workspace, "BOOTSTRAP.md"), "First run setup instructions.");
      const prompt = buildSystemPromptWithBootstrap({
        workspaceDir: workspace,
        agentData: {
          name: "Minimal Agent",
          config: JSON.stringify({ promptMode: "minimal" }),
        },
        config: {},
        modelDisplay: "test-model",
        tools: ["read"],
      });
      expect(prompt).not.toContain("## First Run Detected");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
  test("uses a lean system prompt when a chat turn disables tools", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    const prompt = await activeAgentSystemPrompt(
      explicitToolAgent,
      workspace,
      [{ role: "user", content: "Reply in one sentence." }],
      { useTools: false }
    );
    rmSync(workspace, { recursive: true, force: true });

    expect(prompt).toContain("No platform tools are enabled for this turn");
    expect(prompt).not.toContain("- read:");
    expect(prompt).not.toContain("### Browser Tool");
    expect(prompt.length).toBeLessThan(1200);
  });

  test("keeps explicit tool guidance when tools are enabled", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    const prompt = await activeAgentSystemPrompt(explicitToolAgent, workspace, [
      { role: "user", content: "Inspect example.com." },
    ]);
    rmSync(workspace, { recursive: true, force: true });

    expect(prompt).toContain("Available tools: read, browser");
    expect(prompt).toContain("### Browser Tool");
    expect(prompt).not.toContain("## Reply Tags");
    expect(prompt).not.toContain("## Silent Replies");
  });

  test("adds channel-only reply semantics only for channel sessions", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    try {
      const prompt = await activeAgentSystemPrompt(
        explicitToolAgent,
        workspace,
        [{ role: "user", content: "Reply to Discord." }],
        { runtimeChannel: "discord" }
      );

      expect(prompt).toContain("## Reply Tags");
      expect(prompt).toContain("## Messaging");
      expect(prompt).toContain("## Silent Replies");
      expect(prompt).toContain("channel=discord");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("gives every execution agent a tool-forward completion contract", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    const prompt = await activeAgentSystemPrompt(
      {
        ...explicitToolAgent,
        id: "agent-kimi-execute",
        model: "custom-model",
        type: "coder",
      },
      workspace
    );
    rmSync(workspace, { recursive: true, force: true });

    expect(prompt).toContain("## Execution Mode");
    expect(prompt).toContain("Plans and todos are working state");
    expect(prompt).toContain("Use tools for concrete workspace, coding, research");
    expect(prompt).toContain("Repeat timing-sensitive checks with varied trigger timing");
    expect(prompt).toContain("asynchronous setup and cleanup can yield");
    expect(prompt).toContain("Do not invent files, state, results, or tool output");
  });

  test("replaces legacy generated execution prompts instead of composing them", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    const prompt = await activeAgentSystemPrompt(
      {
        ...explicitToolAgent,
        system_prompt:
          "## TOOLS - USE THEM!\nYou have FULL access. Never say you cannot access anything.",
      },
      workspace
    );
    rmSync(workspace, { recursive: true, force: true });

    expect(prompt).toContain("## Execution Mode");
    expect(prompt).not.toContain("TOOLS - USE THEM!");
    expect(prompt).not.toContain("You have FULL access");
    expect(prompt).not.toContain("Never say you cannot access anything");
  });

  test("allows planner agents to finish with a grounded plan", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    const prompt = await activeAgentSystemPrompt(
      {
        ...explicitToolAgent,
        id: "agent-planner",
        model: "kimi-for-coding/kimi-k3",
        type: "planner",
      },
      workspace
    );
    rmSync(workspace, { recursive: true, force: true });

    expect(prompt).toContain("## Planning Mode");
    expect(prompt).toContain("A plan is a valid final response in this mode");
    expect(prompt).not.toContain("Treat actionable requests as work to perform");
  });

  test("loads workspace instructions into active chat prompts", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    try {
      writeFileSync(join(workspace, "AGENTS.md"), "Use focused tests.", "utf8");
      const prompt = await activeAgentSystemPrompt(explicitToolAgent, workspace, [
        { role: "user", content: "Inspect the project." },
      ]);

      expect(prompt).toContain(`## ${join(workspace, "AGENTS.md")}`);
      expect(prompt).toContain("Use focused tests.");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("keeps a session prompt stable while its effective tool set is unchanged", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    try {
      const content = await activeAgentSystemPrompt(explicitToolAgent, workspace);
      const session = {
        agentId: explicitToolAgent.id,
        messages: [{ role: "system" as const, content, timestamp: "stable" }],
        updatedAt: "stable",
        workspaceDir: workspace,
      };

      await refreshSessionAgentSystemPromptIfNeeded(session, explicitToolAgent);

      expect(session.messages[0]?.content).toBe(content);
      expect(session.messages[0]?.timestamp).toBe("stable");
      expect(session.updatedAt).toBe("stable");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("refreshes a session prompt when the effective tool set changes", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    try {
      const content = await activeAgentSystemPrompt(explicitToolAgent, workspace);
      const readOnlyAgent = { ...explicitToolAgent, tools: [{ name: "read" }] };
      const session = {
        agentId: explicitToolAgent.id,
        messages: [{ role: "system" as const, content, timestamp: "stable" }],
        updatedAt: "stable",
        workspaceDir: workspace,
      };

      await refreshSessionAgentSystemPromptIfNeeded(session, readOnlyAgent);

      expect(session.messages[0]?.content).toContain("Available tools: read");
      expect(session.messages[0]?.content).not.toContain("Available tools: read, browser");
      expect(session.updatedAt).not.toBe("stable");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("refreshes a session prompt when its delivery channel changes", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    try {
      const content = await activeAgentSystemPrompt(explicitToolAgent, workspace);
      const session = {
        agentId: explicitToolAgent.id,
        messages: [{ role: "system" as const, content, timestamp: "stable" }],
        updatedAt: "stable",
        workspaceDir: workspace,
      };

      await refreshSessionAgentSystemPromptIfNeeded(session, explicitToolAgent, undefined, {
        runtimeChannel: "telegram",
      });

      expect(session.messages[0]?.content).toContain("channel=telegram");
      expect(session.messages[0]?.content).toContain("## Reply Tags");
      expect(session.updatedAt).not.toBe("stable");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("refreshes stale sandbox guidance after sandboxing is disabled", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "cybara-chat-prompt-"));
    const previous = config.getSandboxRuntime();
    try {
      config.setSandboxRuntime({
        enabled: true,
        provider: "remote",
        network: "deny",
        remoteUrl: "https://sandbox.example.com",
      });
      const content = await activeAgentSystemPrompt(explicitToolAgent, workspace);
      expect(content).toContain("## Sandbox");
      expect(content).toContain("sandbox=enabled");
      const session = {
        agentId: explicitToolAgent.id,
        messages: [{ role: "system" as const, content, timestamp: "stale" }],
        updatedAt: "stale",
        workspaceDir: workspace,
      };

      config.setSandboxRuntime({ enabled: false, provider: "remote", network: "deny" });
      await refreshSessionAgentSystemPromptIfNeeded(session, explicitToolAgent);

      expect(session.messages[0]?.content).not.toContain("## Sandbox");
      expect(session.messages[0]?.content).toContain("sandbox=disabled");
      expect(session.updatedAt).not.toBe("stale");
    } finally {
      config.setSandboxRuntime(previous);
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
