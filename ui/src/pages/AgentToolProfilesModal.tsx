import { useEffect, useRef, useState } from "react";
import { Button, Modal, Textarea } from "@/components/ui";
import { extractApiError, mcpApi, settingsApi, type MCPServer } from "@/lib/api";

const toolsetIds = [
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
];

export function AgentToolProfilesModal({
  isOpen,
  onClose,
  onSaved,
}: {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [profiles, setProfiles] = useState("{}");
  const original = useRef("{}");
  const [servers, setServers] = useState<MCPServer[]>([]);
  const [serverError, setServerError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setError("");
    setLoading(true);
    void Promise.all([settingsApi.getConfig(), mcpApi.list()])
      .then(([configResult, serverResult]) => {
        if (!active) return;
        if (!configResult.success || !configResult.data) {
          setError(extractApiError(configResult, "Could not load tool profiles"));
          return;
        }
        const value = configResult.data.tool_profiles;
        const text = JSON.stringify(
          value && typeof value === "object" && !Array.isArray(value) ? value : {},
          null,
          2
        );
        setProfiles(text);
        original.current = text;
        setServers(
          serverResult.success && Array.isArray(serverResult.data) ? serverResult.data : []
        );
        setServerError(
          serverResult.success ? "" : extractApiError(serverResult, "Could not load MCP server IDs")
        );
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const save = async (): Promise<void> => {
    setBusy(true);
    setError("");
    try {
      const parsed: unknown = JSON.parse(profiles);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Tool profiles must be a JSON object.");
      }
      const validation = await settingsApi.validateToolProfiles(parsed as Record<string, unknown>);
      if (!validation.success || !validation.data?.success) {
        throw new Error(extractApiError(validation, "Tool profile validation failed"));
      }
      const latest = await settingsApi.getConfig();
      if (!latest.success || !latest.data) throw new Error("Could not reload tool profiles.");
      const latestText = JSON.stringify(
        latest.data.tool_profiles &&
          typeof latest.data.tool_profiles === "object" &&
          !Array.isArray(latest.data.tool_profiles)
          ? latest.data.tool_profiles
          : {},
        null,
        2
      );
      if (latestText !== original.current)
        throw new Error("Tool profiles changed on the gateway. Reopen this editor before saving.");
      const result = await settingsApi.updateConfig({
        tool_profiles: parsed as Record<string, unknown>,
      });
      if (!result.success || !result.data?.success)
        throw new Error(extractApiError(result, "Could not save tool profiles"));
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Tool profiles" size="lg">
      <div className="space-y-4">
        <p className="text-sm text-gray-400">
          Profiles combine toolsets with optional tool, MCP-server, and skill allow/deny policies.
          Deny rules take precedence. MCP and skills are independently disabled unless enabled in a
          custom profile.
        </p>
        <p className="text-xs text-gray-500">Toolsets: {toolsetIds.join(", ")}</p>
        <Textarea
          label="Tool profiles JSON"
          value={profiles}
          onChange={(event) => setProfiles(event.target.value)}
          rows={16}
          disabled={busy || loading}
        />
        <div className="space-y-1 rounded-md border border-white/10 p-3">
          <p className="text-xs font-medium text-gray-400">
            MCP server IDs for mcp.allow / mcp.deny
          </p>
          {serverError ? (
            <p className="text-xs text-red-400">{serverError}</p>
          ) : servers.length ? (
            servers.map((server) => (
              <p key={server.id} className="break-all text-xs text-gray-300">
                <code>{server.id}</code> — {server.name}
              </p>
            ))
          ) : (
            <p className="text-xs text-gray-500">No MCP servers are configured.</p>
          )}
        </div>
        {error ? <p className="text-sm text-red-400">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={busy || loading} onClick={() => void save()}>
            {loading ? "Loading..." : busy ? "Saving..." : "Validate and save"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
