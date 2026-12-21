import { readAgentExecutionMode, setAgentExecutionMode } from "@/lib/agentExecutionMode";
import { useState, useRef, useEffect, useMemo } from "react";
import { ArrowUpRight, Bot, Trash2, Edit2, Image as ImageIcon } from "lucide-react";
import { Link } from "react-router";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ProviderIcon, hasProviderIcon } from "@/components/ProviderIcon";
import { Select } from "@/components/ui/Input";
import { PageLayout } from "@/components/layout";
import {
  useAgent,
  useAgentSummaries,
  useProviders,
  useProviderAccountPools,
  useProviderModels,
  useCreateAgent,
  useCreateDefaultAgent,
  useUpdateAgent,
  useDeleteAgent,
} from "@/hooks/useApi";
import { useUIStore } from "@/stores/uiStore";
import { settingsApi } from "@/lib/api";
import {
  parseAgentConfig,
  readAgentReasoningEffort,
  reasoningEffortLabel,
  supportedReasoningOptions,
} from "@/lib/reasoning";
import { buildAgentChatPath } from "./chat/chatRoute";
import { AgentToolProfilesModal } from "./AgentToolProfilesModal";
import {
  readSkillPolicy,
  skillListText,
  updateSkillPolicy,
} from "../../../shared/agent-skill-policy";
import type { Agent, AgentSummary, ProviderAccountPool } from "@/types";

const POOL_TARGET_PREFIX = "pool:";

const agentTypes = [
  { value: "main", label: "Main Assistant" },
  { value: "research", label: "Research" },
  { value: "coder", label: "Coder" },
  { value: "planner", label: "Planner" },
  { value: "ops", label: "Operations" },
  { value: "worker", label: "Worker" },
];

const toolProfiles = [
  { value: "full", label: "Full" },
  { value: "coding", label: "Coding" },
  { value: "research", label: "Research" },
  { value: "safe", label: "Read only" },
];

function agentToolProfile(agent: Pick<Agent, "config">): string {
  const value = parseAgentConfig(agent.config).tool_profile;
  return typeof value === "string" && value ? value : "full";
}

function agentImageInputMode(config: unknown): string {
  const value = parseAgentConfig(config).image_input;
  return value === "enabled" || value === "disabled" ? value : "auto";
}

function agentReasoningLabel(agent: AgentSummary): string {
  return reasoningEffortLabel(
    agent.reasoning_effort ?? null,
    agent.provider_type ?? agent.provider,
    agent.model ?? ""
  );
}

function agentImageStatus(agent: AgentSummary): { label: string; enabled: boolean; title: string } {
  const mode = agent.image_input_mode ?? "auto";
  const enabled = agent.supports_images === true;
  if (mode === "enabled") {
    return { label: "Enabled", enabled: true, title: "Enabled for this agent" };
  }
  if (mode === "disabled") {
    return { label: "Disabled", enabled: false, title: "Disabled for this agent" };
  }
  return {
    label: `Auto · ${enabled ? "enabled" : "disabled"}`,
    enabled,
    title: `Automatically ${enabled ? "enabled" : "disabled"} from model metadata`,
  };
}

function buildConfig(formData: FormData, existing?: unknown): Record<string, unknown> {
  const config: Record<string, unknown> = setAgentExecutionMode(
    parseAgentConfig(existing),
    formData.get("tool_execution_mode")
  );
  const modelParams: Record<string, unknown> = {
    ...((config.model_params as Record<string, unknown>) || {}),
  };
  const effort = (formData.get("reasoning_effort") as string) || "";
  if (effort) {
    modelParams.reasoning_effort = effort;
  } else {
    delete modelParams.reasoning_effort;
  }
  if (Object.keys(modelParams).length > 0) {
    config.model_params = modelParams;
  } else {
    delete config.model_params;
  }
  config.tool_profile = (formData.get("tool_profile") as string) || "full";
  const promptMode = String(formData.get("prompt_mode") || "full");
  if (["full", "minimal", "none", "agent-lean", "agent-strict-only"].includes(promptMode)) {
    config.promptMode = promptMode;
  } else {
    delete config.promptMode;
  }
  config.skill_policy = updateSkillPolicy(
    readSkillPolicy(config),
    formData.get("skills_enabled") !== "disabled",
    String(formData.get("skill_allow_mode") || "all"),
    String(formData.get("allowed_skills") || ""),
    String(formData.get("denied_skills") || "")
  );
  delete config.skillPolicy;
  const imageInput = (formData.get("image_input") as string) || "auto";
  if (imageInput === "enabled" || imageInput === "disabled") {
    config.image_input = imageInput;
  } else {
    delete config.image_input;
  }
  const contextTokensRaw = (formData.get("max_context_tokens") as string) || "";
  const contextTokens = Number.parseInt(contextTokensRaw, 10);
  if (Number.isFinite(contextTokens) && contextTokens > 0) {
    config.max_context_tokens = Math.max(1, Math.floor(contextTokens));
  } else {
    delete config.max_context_tokens;
  }
  return config;
}

function formatContextTokens(tokens: number | null | undefined): string {
  if (!tokens || tokens <= 0) return "Default";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`;
  return String(tokens);
}

export function Agents() {
  const [searchQuery, setSearchQuery] = useState("");
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [toolProfilesOpen, setToolProfilesOpen] = useState(false);
  const [profilesVersion, setProfilesVersion] = useState(0);
  const [toolProfileOptions, setToolProfileOptions] = useState(toolProfiles);
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [deletingAgent, setDeletingAgent] = useState<AgentSummary | null>(null);

  const { data: agents, isLoading } = useAgentSummaries();
  const { data: editingAgent } = useAgent(editingAgentId);
  const { data: providers } = useProviders();
  const { data: providerPools } = useProviderAccountPools();
  const { addToast } = useUIStore();

  const createAgent = useCreateAgent();
  const createDefaultAgent = useCreateDefaultAgent();
  const updateAgent = useUpdateAgent();
  const deleteAgent = useDeleteAgent();

  const [defaultModel, setDefaultModel] = useState("");
  const [savingDefaultModel, setSavingDefaultModel] = useState(false);

  useEffect(() => {
    let mounted = true;
    void settingsApi.getConfig().then((res) => {
      if (mounted && res.success && res.data) {
        if (typeof res.data.default_model === "string") setDefaultModel(res.data.default_model);
        const customProfiles =
          res.data.tool_profiles &&
          typeof res.data.tool_profiles === "object" &&
          !Array.isArray(res.data.tool_profiles)
            ? Object.keys(res.data.tool_profiles as Record<string, unknown>).map((value) => ({
                value,
                label: value,
              }))
            : [];
        setToolProfileOptions([
          ...toolProfiles,
          ...customProfiles.filter(
            (profile) => !toolProfiles.some((builtin) => builtin.value === profile.value)
          ),
        ]);
      }
    });
    return () => {
      mounted = false;
    };
  }, [profilesVersion]);

  const availableModels = Array.from(
    new Set((providers ?? []).flatMap((p) => (Array.isArray(p.models) ? p.models : [])))
  ).sort();

  const saveDefaultModel = async (next: string) => {
    const previous = defaultModel;
    setDefaultModel(next);
    setSavingDefaultModel(true);
    try {
      const res = await settingsApi.updateConfig({ default_model: next });
      if (!res.success || !res.data?.success) throw new Error("save failed");
      addToast("success", next ? `Default model set to ${next}` : "Default model set to auto");
    } catch {
      setDefaultModel(previous);
      addToast("error", "Failed to set default model");
    } finally {
      setSavingDefaultModel(false);
    }
  };

  const filteredAgents = agents?.filter(
    (agent) =>
      !agent.is_bot &&
      (agent.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        Boolean(agent.type?.toLowerCase().includes(searchQuery.toLowerCase())))
  );

  const handleCreate = async (formData: FormData) => {
    try {
      await createAgent.mutateAsync({
        name: formData.get("name") as string,
        type: formData.get("type") as string,
        model: formData.get("model") as string,
        provider_id: formData.get("provider_id") as string,
        provider_pool_id: formData.get("provider_pool_id") as string,
        system_prompt: formData.get("system_prompt") as string,
        config: buildConfig(formData),
      });
      addToast("success", "Agent created successfully");
      setIsCreateModalOpen(false);
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to create agent");
    }
  };

  const handleCreateDefault = async () => {
    try {
      await createDefaultAgent.mutateAsync();
      addToast("success", 'Default agent "Mini" created');
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to create default agent");
    }
  };

  const handleUpdate = async (formData: FormData) => {
    if (!editingAgentId || !editingAgent) return;
    try {
      await updateAgent.mutateAsync({
        id: editingAgentId,
        data: {
          name: formData.get("name") as string,
          type: formData.get("type") as string,
          model: formData.get("model") as string,
          provider_id: formData.get("provider_id") as string,
          provider_pool_id: formData.get("provider_pool_id") as string,
          system_prompt: formData.get("system_prompt") as string,
          config: buildConfig(formData, editingAgent.config),
        },
      });
      addToast("success", "Agent updated successfully");
      setEditingAgentId(null);
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to update agent");
    }
  };

  const handleDelete = async () => {
    if (!deletingAgent) return;
    try {
      await deleteAgent.mutateAsync(deletingAgent.id);
      addToast("success", "Agent deleted successfully");
      setDeletingAgent(null);
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to delete agent");
    }
  };

  return (
    <PageLayout title="Agents">
      <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center mb-6">
        <Input
          placeholder="Search agents..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="max-w-xs"
        />
        <div className="flex items-center gap-2 flex-wrap">
          {availableModels.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-400 whitespace-nowrap">Default model</span>
              <Select
                value={defaultModel}
                onChange={(val) => void saveDefaultModel(val)}
                disabled={savingDefaultModel}
                options={[
                  { value: "", label: "Auto (provider default)" },
                  ...availableModels.map((m) => ({ value: m, label: m })),
                ]}
              />
            </div>
          )}
          <Button variant="ghost" onClick={() => setToolProfilesOpen(true)}>
            Tool profiles
          </Button>
          <Button onClick={() => setIsCreateModalOpen(true)}>Create Agent</Button>
        </div>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <Card key={i}>
              <CardContent className="animate-pulse">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-lg bg-white/10" />
                  <div className="h-5 bg-white/10 rounded w-24" />
                </div>
                <div className="h-4 bg-white/10 rounded w-1/3 mb-2" />
                <div className="h-3 bg-white/10 rounded w-1/2 mb-2" />
                <div className="h-3 bg-white/10 rounded w-2/3" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filteredAgents?.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Bot className="w-12 h-12 text-gray-600 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-white mb-2">No agents yet</h3>
            <p className="text-gray-400 mb-4">
              Start with a ready-to-go default agent, or build a custom one.
            </p>
            <div className="flex flex-col sm:flex-row gap-2 justify-center">
              <Button onClick={handleCreateDefault} isLoading={createDefaultAgent.isPending}>
                Create default agent
              </Button>
              <Button variant="ghost" onClick={() => setIsCreateModalOpen(true)}>
                Custom agent
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredAgents?.map((agent) => (
            <AgentCard
              key={agent.id}
              agent={agent}
              onEdit={() => setEditingAgentId(agent.id)}
              onDelete={() => setDeletingAgent(agent)}
            />
          ))}
        </div>
      )}

      <AgentToolProfilesModal
        isOpen={toolProfilesOpen}
        onClose={() => setToolProfilesOpen(false)}
        onSaved={() => setProfilesVersion((version) => version + 1)}
      />

      <AgentModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onSubmit={handleCreate}
        title="Create Agent"
        providers={providers || []}
        pools={providerPools || []}
        toolProfileOptions={toolProfileOptions}
        isLoading={createAgent.isPending}
      />

      <AgentModal
        key={editingAgent?.id ?? "agent-editor-loading"}
        isOpen={!!editingAgentId && !!editingAgent}
        onClose={() => setEditingAgentId(null)}
        onSubmit={handleUpdate}
        title="Edit Agent"
        providers={providers || []}
        pools={providerPools || []}
        toolProfileOptions={toolProfileOptions}
        isLoading={updateAgent.isPending}
        initialData={editingAgent}
      />

      <ConfirmDialog
        isOpen={!!deletingAgent}
        onClose={() => setDeletingAgent(null)}
        onConfirm={handleDelete}
        title="Delete Agent"
        description={`Are you sure you want to delete "${deletingAgent?.name}"? This action cannot be undone.`}
        confirmText="Delete"
        variant="danger"
        isLoading={deleteAgent.isPending}
      />
    </PageLayout>
  );
}

function AgentCard({
  agent,
  onEdit,
  onDelete,
}: {
  agent: AgentSummary;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const imageStatus = agentImageStatus(agent);
  return (
    <Card hover>
      <CardContent>
        <Link
          to={buildAgentChatPath(agent.id)}
          className="group flex items-start justify-between gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          aria-label={`Open ${agent.name} in Chat`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] border border-white/10 text-white">
              {hasProviderIcon(agent.provider_type ?? agent.provider) ? (
                <ProviderIcon provider={agent.provider_type ?? agent.provider} size={22} />
              ) : (
                <Bot className="h-5 w-5 text-indigo-400" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="truncate font-medium text-white group-hover:text-indigo-200">
                {agent.name}
              </h3>
              <p className="mt-1 text-xs text-gray-500">Ready on demand</p>
            </div>
          </div>
          <ArrowUpRight className="mt-1 h-4 w-4 shrink-0 text-gray-500 transition-colors group-hover:text-indigo-300" />
        </Link>

        <div className="mt-4 space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-gray-500">Type</span>
            <span className="text-gray-300 capitalize">{agent.type || "main"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">Model</span>
            <span className="text-gray-300">{agent.model}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">Provider</span>
            <span className="text-gray-300">
              {agent.provider_pool_name || agent.provider_type || "Default"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">Reasoning</span>
            <span className="text-gray-300">{agentReasoningLabel(agent)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">Tools</span>
            <span className="text-gray-300 capitalize">{agent.tool_profile || "full"}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-gray-500">Images</span>
            <span
              className={imageStatus.enabled ? "text-emerald-300" : "text-gray-400"}
              title={imageStatus.title}
            >
              <span className="inline-flex items-center justify-end gap-1.5">
                <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {imageStatus.label}
              </span>
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">Context</span>
            <span className="text-gray-300">{formatContextTokens(agent.max_context_tokens)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">Created</span>
            <span className="text-gray-300">
              {agent.created_at ? new Date(agent.created_at).toLocaleDateString() : "Unknown"}
            </span>
          </div>
        </div>

        <div className="flex gap-2 mt-4 pt-4 border-t border-white/10">
          <Button
            variant="ghost"
            size="sm"
            className="flex-1"
            leftIcon={<Edit2 className="w-4 h-4" />}
            onClick={onEdit}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-red-400 hover:text-red-300"
            leftIcon={<Trash2 className="w-4 h-4" />}
            onClick={onDelete}
          >
            Delete
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function AgentSkillPolicyFields({ initialData }: { initialData?: Agent }) {
  const skillPolicy = readSkillPolicy(parseAgentConfig(initialData?.config));
  const [allowMode, setAllowMode] = useState(Array.isArray(skillPolicy.allow) ? "list" : "all");

  return (
    <div className="space-y-1.5">
      <Select
        label="Skills"
        name="skills_enabled"
        defaultValue={skillPolicy.enabled === false ? "disabled" : "enabled"}
        options={[
          { value: "enabled", label: "Enabled" },
          { value: "disabled", label: "Disabled" },
        ]}
      />
      <Select
        label="Skill allowlist"
        name="skill_allow_mode"
        value={allowMode}
        onChange={setAllowMode}
        options={[
          { value: "all", label: "All eligible skills" },
          { value: "list", label: "Only listed skills" },
        ]}
      />
      <Input
        label="Allowed skills"
        name="allowed_skills"
        defaultValue={skillListText(skillPolicy.allow)}
        disabled={allowMode === "all"}
        helperText="Comma-separated skill names. An empty list allows no skills."
      />
      <Input
        label="Denied skills"
        name="denied_skills"
        defaultValue={skillListText(skillPolicy.deny)}
        helperText="Comma-separated skill names. Deny takes precedence."
      />
    </div>
  );
}

function AgentToolPolicyFields({
  isOpen,
  initialData,
  toolProfileOptions,
}: {
  isOpen: boolean;
  initialData?: Agent;
  toolProfileOptions: Array<{ value: string; label: string }>;
}) {
  const currentProfile = initialData ? agentToolProfile(initialData) : "full";
  const profileOptions = toolProfileOptions.some((option) => option.value === currentProfile)
    ? toolProfileOptions
    : [...toolProfileOptions, { value: currentProfile, label: currentProfile }];

  return (
    <>
      <Select
        label="Tool Profile"
        name="tool_profile"
        defaultValue={currentProfile}
        options={profileOptions}
      />
      <AgentSkillPolicyFields
        key={(initialData?.id ?? "new") + ":" + (isOpen ? "open" : "closed")}
        initialData={initialData}
      />
      <div className="space-y-1.5">
        <Select
          label="Tool Execution"
          name="tool_execution_mode"
          defaultValue={readAgentExecutionMode(parseAgentConfig(initialData?.config))}
          options={[
            { value: "direct", label: "Direct tools (default)" },
            { value: "fused", label: "Fused code (trusted local work)" },
          ]}
        />
        <p className="text-xs text-gray-500">
          Fused mode groups enabled file and process tools inside one code call to reduce model
          round trips. It is trusted host execution, not a security sandbox. Existing tool
          permissions and approvals still apply; the agent must allow execute_code.
        </p>
      </div>
    </>
  );
}

function AgentModal({
  isOpen,
  onClose,
  onSubmit,
  title,
  providers,
  pools,
  toolProfileOptions,
  isLoading,
  initialData,
}: {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (formData: FormData) => void;
  title: string;
  providers: Array<{ id: string; name: string; provider?: string }>;
  pools: ProviderAccountPool[];
  toolProfileOptions: Array<{ value: string; label: string }>;
  isLoading: boolean;
  initialData?: Agent;
}) {
  const initialTarget = initialData?.provider_pool_id
    ? `${POOL_TARGET_PREFIX}${initialData.provider_pool_id}`
    : initialData?.provider_id || initialData?.provider || providers[0]?.id || "";
  const [selectedTarget, setSelectedTarget] = useState(initialTarget);
  const selectedPoolId = selectedTarget.startsWith(POOL_TARGET_PREFIX)
    ? selectedTarget.slice(POOL_TARGET_PREFIX.length)
    : "";
  const selectedPool = pools.find((pool) => pool.id === selectedPoolId);
  const selectedProvider = selectedPool?.accounts[0]?.provider_id || selectedTarget;
  const [selectedModel, setSelectedModel] = useState(initialData?.model || "");
  const [customModel, setCustomModel] = useState("");
  const [useCustomModel, setUseCustomModel] = useState(false);
  const [imageInputMode, setImageInputMode] = useState(agentImageInputMode(initialData?.config));
  const { data: models, isLoading: modelsLoading } = useProviderModels(selectedProvider);

  const providerChangedRef = useRef(false);
  useEffect(() => {
    if (providerChangedRef.current) {
      setSelectedModel("");
      setCustomModel("");
      setUseCustomModel(false);
    }
    providerChangedRef.current = true;
  }, [selectedTarget]);

  useEffect(() => {
    if (isOpen) {
      setSelectedTarget(
        initialData?.provider_pool_id
          ? `${POOL_TARGET_PREFIX}${initialData.provider_pool_id}`
          : initialData?.provider_id || initialData?.provider || providers[0]?.id || ""
      );
      setSelectedModel(initialData?.model || "");
      setCustomModel("");
      setUseCustomModel(false);
      setImageInputMode(agentImageInputMode(initialData?.config));
      providerChangedRef.current = false;
    }
  }, [isOpen, initialData, providers]);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const modelValue = useCustomModel ? customModel : selectedModel;
    formData.set("model", modelValue);
    formData.set("provider_id", selectedProvider);
    formData.set("provider_pool_id", selectedPoolId);
    onSubmit(formData);
  };

  const modelOptions =
    models?.map((m: { model_id: string; model_name?: string; context_window?: number }) => ({
      value: m.model_id,
      label: m.model_name
        ? `${m.model_name}${m.context_window ? ` (${Math.round(m.context_window / 1024)}K)` : ""}`
        : m.model_id,
    })) || [];

  const activeFormModel = useCustomModel ? customModel : selectedModel;
  const selectedProviderType =
    selectedPool?.provider ??
    providers.find((provider) => provider.id === selectedProvider)?.provider ??
    selectedProvider;
  const reasoningEffortOptions = useMemo(
    () => supportedReasoningOptions(selectedProviderType, activeFormModel),
    [selectedProviderType, activeFormModel]
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="lg">
      <div className="p-6">
        <h2 className="text-xl font-semibold text-white mb-6">{title}</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Name"
            name="name"
            defaultValue={initialData?.name}
            placeholder="My Agent"
            required
          />

          <Select
            label="Type"
            name="type"
            defaultValue={initialData?.type || "main"}
            options={agentTypes}
          />

          <Select
            label="Provider"
            name="provider_target"
            value={selectedTarget}
            onChange={(val) => setSelectedTarget(val)}
            options={[
              ...pools
                .filter((pool) => pool.enabled && pool.accounts.length > 0)
                .map((pool) => ({
                  value: `${POOL_TARGET_PREFIX}${pool.id}`,
                  label: `${pool.name} pool (${pool.accounts.length})`,
                })),
              ...providers.map((provider) => ({
                value: provider.id,
                label: `${provider.name} account`,
              })),
            ]}
          />

          <div className="space-y-2">
            {!useCustomModel ? (
              <>
                <Select
                  label="Model"
                  name="model_display"
                  value={selectedModel}
                  onChange={(val) => setSelectedModel(val)}
                  options={
                    modelsLoading
                      ? [{ value: "", label: "Loading models..." }]
                      : modelOptions.length > 0
                        ? [{ value: "", label: "Select a model..." }, ...modelOptions]
                        : [{ value: "", label: "No models found" }]
                  }
                />
                <button
                  type="button"
                  onClick={() => setUseCustomModel(true)}
                  className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors cursor-pointer"
                >
                  or type a custom model name
                </button>
              </>
            ) : (
              <>
                <Input
                  label="Model"
                  name="model_custom"
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  placeholder="model-name-here"
                />
                {modelOptions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setUseCustomModel(false);
                      setCustomModel("");
                    }}
                    className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors cursor-pointer"
                  >
                    or select from available models
                  </button>
                )}
              </>
            )}
          </div>

          <input type="hidden" name="model" value={useCustomModel ? customModel : selectedModel} />

          <Select
            label="Reasoning Effort"
            name="reasoning_effort"
            defaultValue={readAgentReasoningEffort(initialData?.config) || ""}
            options={reasoningEffortOptions}
          />

          <AgentToolPolicyFields
            isOpen={isOpen}
            initialData={initialData}
            toolProfileOptions={toolProfileOptions}
          />
          <div className="space-y-1.5">
            <Select
              label="Image Input"
              name="image_input"
              value={imageInputMode}
              onChange={setImageInputMode}
              options={[
                { value: "auto", label: "Auto (model metadata)" },
                { value: "enabled", label: "Enabled" },
                { value: "disabled", label: "Disabled" },
              ]}
            />
            <p className="text-xs text-gray-500">
              Enable this for custom or local vision models whose endpoint omits capability
              metadata.
            </p>
          </div>

          <Input
            label="Max Context Length (tokens)"
            name="max_context_tokens"
            type="number"
            min={1024}
            step={1024}
            placeholder="Leave empty to use the model default"
            defaultValue={
              initialData
                ? ((parseAgentConfig(initialData.config).max_context_tokens as
                    | number
                    | undefined) ?? "")
                : ""
            }
          />

          <Select
            label="System Prompt Mode"
            name="prompt_mode"
            defaultValue={
              typeof parseAgentConfig(initialData?.config).promptMode === "string"
                ? String(parseAgentConfig(initialData?.config).promptMode)
                : "full"
            }
            options={[
              { value: "full", label: "Full platform prompt" },
              { value: "minimal", label: "Minimal platform prompt" },
              { value: "none", label: "No platform prompt (fallback)" },
              { value: "agent-lean", label: "Agent lean" },
              { value: "agent-strict-only", label: "Agent strict only" },
            ]}
          />

          <Textarea
            label="System Prompt"
            name="system_prompt"
            defaultValue={initialData?.system_prompt || ""}
            placeholder="You are a helpful AI assistant..."
            rows={6}
          />

          <div className="flex justify-end gap-2 pt-4">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isLoading}>
              {isLoading ? "Saving..." : "Save"}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

export default Agents;
