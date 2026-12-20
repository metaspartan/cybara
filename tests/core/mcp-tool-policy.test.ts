import { describe, expect, test } from "bun:test";
import { isMcpServerAllowed } from "../../src/core/mcp-tool-policy";

describe("MCP server tool policy", () => {
  test("requires dynamic and MCP access to be enabled", () => {
    expect(isMcpServerAllowed({ allowDynamicTools: false, allowMcpTools: true }, "server-a")).toBe(
      false
    );
    expect(isMcpServerAllowed({ allowDynamicTools: true, allowMcpTools: false }, "server-a")).toBe(
      false
    );
    expect(isMcpServerAllowed({ allowDynamicTools: true, allowMcpTools: true }, "server-a")).toBe(
      true
    );
  });

  test("applies server allow and deny lists", () => {
    expect(
      isMcpServerAllowed({ allowMcpTools: true, allowedMcpServerIds: ["server-a"] }, "server-b")
    ).toBe(false);
    expect(
      isMcpServerAllowed({ allowMcpTools: true, allowedMcpServerIds: ["server-a"] }, "server-a")
    ).toBe(true);
    expect(
      isMcpServerAllowed({ allowMcpTools: true, deniedMcpServerIds: ["server-a"] }, "server-a")
    ).toBe(false);
  });
});
