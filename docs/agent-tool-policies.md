# Agent tool policies

Custom tool profiles are stored in the gateway configuration under `tool_profiles`. Assign a profile to an agent with `config.tool_profile`. Each profile can select toolsets, further restrict built-in tools, enable MCP discovery, scope MCP servers by stable server ID, and independently scope skills.

`mcp.enabled` defaults to false for custom profiles. An omitted `mcp.allow` permits every configured MCP server when MCP is enabled; an empty list permits none. `mcp.deny` always takes precedence. Entries are stable MCP server IDs, available in the Tool profiles editor and MCP Servers page.

`skills.enabled` defaults to true for custom profiles. `skills.allow` and `skills.deny` use skill names; an empty allowlist permits no skills. An agent can further restrict skills with `config.skill_policy`. Agent-level deny rules take precedence, and agent-level allow rules intersect the profile allowlist.

The reusable YAML declaration in [`examples/agent-tool-policy.yaml`](../examples/agent-tool-policy.yaml) is a portable configuration artifact. It is not loaded automatically at runtime; use it as the source for recreating profiles through the UI or configuration API. Existing unrelated gateway and agent settings are preserved when profiles are edited.

## Insecure MCP HTTP

Remote MCP connections use HTTPS by default. HTTP is accepted only when every DNS result and the actual connected peer IP are inside the configured `mcpHttpAllowlistCidrs`. IPv4 and IPv6 CIDRs are supported. Redirects are disabled for insecure MCP requests. Keep these ranges as narrow as possible; adding a broad private-network CIDR grants access to every address in that range.

Configure this list in **Settings → MCP Servers → Insecure MCP HTTP destination CIDRs**. Add or remove CIDRs there; changes are persisted in gateway security settings and do not require an environment variable. An empty list rejects all insecure HTTP MCP destinations. For a single IPv4 host, use a `/32` range (for example, `192.168.1.20/32`); for a single IPv6 host, use `/128`.
