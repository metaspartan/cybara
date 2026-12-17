import { AlertTriangle, CheckCircle2, Loader2, Mic, MicOff, Paperclip } from "lucide-react";
import type { ClipboardEvent, DragEvent, ReactNode, RefObject } from "react";
import type { ChatHorizontalPadding } from "../../../../shared/chat-appearance";
import type { ChatFileAttachment } from "@/lib/chatImages";
import { dataTransferHasFiles } from "@/lib/fileDrop";
import type { PendingChatMessage } from "@/lib/status-stream";
import { cn } from "@/lib/utils";
import type {
  AgentReasoningEffort,
  AgentSummary,
  ChatImageAttachment,
  ProviderPlanSnapshot,
  SessionContextUsage,
} from "@/types";
import { ChatAgentControls } from "./ChatAgentControls";
import { ChatComposerAttachments } from "./ChatComposerAttachments";
import { ChatCapabilityMenu } from "./ChatCapabilityMenu";
import { ChatComposerActionButton } from "./ChatComposerActionButton";
import {
  ChatApprovalControls,
  PendingChatQueue,
  type ToolApprovalMode,
} from "./ChatFollowUpControls";
import { ChatReasoningControl } from "./ChatReasoningControl";
import { chatHorizontalPaddingClassName } from "./chatAppearanceLayout";
import type { SessionPlanView } from "./chatModel";
import { PlanSummaryCard } from "./PlanSummaryCard";
import type { useChatCapabilityPicker } from "./useChatCapabilityPicker";

export interface ChatComposerProps {
  activeAgent?: AgentSummary;
  agents: AgentSummary[];
  agentUpdating: boolean;
  agentLocked?: boolean;
  agentLockedLabel?: string;
  approvalMode: ToolApprovalMode;
  approvalUpdating: boolean;
  capabilityPicker: ReturnType<typeof useChatCapabilityPicker>;
  composerHasDraft: boolean;
  composerRef: RefObject<HTMLDivElement | null>;
  contextUsage: SessionContextUsage | null;
  currentPlan: SessionPlanView | null;
  currentPlanKey: string | null;
  dictating: boolean;
  dictationEngine: string | null;
  dictationError: string | null;
  dictationLabel: string;
  dictationStatus: string | null;
  dictationTranscribing: boolean;
  dictationUnsupportedReason: string | null;
  followUpBehaviorEnabled: boolean;
  imageDragActive: boolean;
  imageInputRef: RefObject<HTMLInputElement | null>;
  horizontalPadding: ChatHorizontalPadding;
  input: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  isLoading: boolean;
  isStopping: boolean;
  layout?: "default" | "new-chat";
  modelRouterEnabled: boolean;
  mutatingMessageId: string | null;
  pendingFiles: ChatFileAttachment[];
  pendingImages: ChatImageAttachment[];
  pendingMessages: PendingChatMessage[];
  placeholder: string;
  providerPlan: ProviderPlanSnapshot | null;
  queueing: boolean;
  reasoningUpdating: boolean;
  runningTasks?: ReactNode;
  codexFastMode: boolean;
  codexFastModeUpdating: boolean;
  codexUltrafastMode: boolean;
  codexUltrafastModeUpdating: boolean;
  selectedAgentId?: string;
  showPlan: boolean;
  showStop: boolean;
  showWorkingTimeline: boolean;
  steeringMessageId: string | null;
  useModelRouter: boolean;
  onAddAttachmentFiles: (files: Iterable<File>) => void | Promise<void>;
  onApprovalChange: (mode: ToolApprovalMode) => void;
  onDeletePendingMessage: (id: string) => void;
  onDismissPlan: () => void;
  onDragActiveChange: (active: boolean) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onReasoningChange: (effort: AgentReasoningEffort | null) => void;
  onCodexFastModeChange: (enabled: boolean) => void;
  onCodexUltrafastModeChange: (enabled: boolean) => void;
  onRemovePendingFile: (index: number) => void;
  onRemovePendingImage: (index: number) => void;
  onReorderPendingMessages: (orderedIds: string[]) => void;
  onSelectAgent: (agentId?: string) => void;
  onSend: () => void | Promise<void>;
  onSteerPendingMessage: (id: string) => void;
  onStop: () => void;
  onToggleDictation: () => void;
  onUpdatePendingMessage: (id: string, content: string) => void;
}

export function ChatComposer({
  activeAgent,
  agents,
  agentUpdating,
  agentLocked,
  agentLockedLabel,
  approvalMode,
  approvalUpdating,
  capabilityPicker,
  composerHasDraft,
  composerRef,
  contextUsage,
  currentPlan,
  currentPlanKey,
  dictating,
  dictationEngine,
  dictationError,
  dictationLabel,
  dictationStatus,
  dictationTranscribing,
  dictationUnsupportedReason,
  followUpBehaviorEnabled,
  imageDragActive,
  imageInputRef,
  horizontalPadding,
  input,
  inputRef,
  isLoading,
  isStopping,
  layout = "default",
  modelRouterEnabled,
  mutatingMessageId,
  pendingFiles,
  pendingImages,
  pendingMessages,
  placeholder,
  providerPlan,
  queueing,
  reasoningUpdating,
  runningTasks,
  codexFastMode,
  codexFastModeUpdating,
  codexUltrafastMode,
  codexUltrafastModeUpdating,
  selectedAgentId,
  showPlan,
  showStop,
  showWorkingTimeline,
  steeringMessageId,
  useModelRouter,
  onAddAttachmentFiles,
  onApprovalChange,
  onDeletePendingMessage,
  onDismissPlan,
  onDragActiveChange,
  onDrop,
  onPaste,
  onReasoningChange,
  onCodexFastModeChange,
  onCodexUltrafastModeChange,
  onRemovePendingFile,
  onRemovePendingImage,
  onReorderPendingMessages,
  onSelectAgent,
  onSend,
  onSteerPendingMessage,
  onStop,
  onToggleDictation,
  onUpdatePendingMessage,
}: ChatComposerProps) {
  return (
    <div
      ref={composerRef}
      data-layout={layout}
      className={cn(
        "chat-composer-responsive flex-shrink-0",
        layout === "new-chat"
          ? "w-full bg-transparent p-0"
          : cn(
              "w-full border-t border-white/5 bg-[#0a0a0f]/80 py-3 backdrop-blur-xl",
              chatHorizontalPaddingClassName(horizontalPadding)
            )
      )}
    >
      {showPlan && currentPlan && currentPlanKey ? (
        <PlanSummaryCard
          plan={currentPlan}
          compact
          dismissible
          expandable
          onDismiss={onDismissPlan}
        />
      ) : null}
      <PendingChatQueue
        messages={pendingMessages}
        onSteer={onSteerPendingMessage}
        onReorder={onReorderPendingMessages}
        onUpdate={onUpdatePendingMessage}
        onDelete={onDeletePendingMessage}
        steeringMessageId={steeringMessageId}
        mutatingMessageId={mutatingMessageId}
      />
      {dictationError || dictationStatus ? (
        <div
          className={cn(
            "mb-2 flex items-center gap-2 rounded-lg border px-3 py-2 text-[12px]",
            dictationError
              ? "border-red-500/25 bg-red-500/10 text-red-200"
              : "border-emerald-500/20 bg-emerald-500/10 text-emerald-200"
          )}
          role={dictationError ? "alert" : "status"}
        >
          {dictationError ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          ) : dictating ? (
            <Mic className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate">{dictationError || dictationStatus}</span>
        </div>
      ) : null}
      {runningTasks}
      <div
        className={cn(
          "chat-composer-surface relative rounded-[22px] border border-[var(--surface-border)] px-3.5 py-2 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.06)] transition-[border-color,box-shadow] focus-within:border-[rgba(var(--accent-primary),0.5)] focus-within:shadow-[0_20px_50px_-16px_rgba(0,0,0,0.42),0_0_0_3px_rgba(var(--accent-primary),0.12)]",
          imageDragActive && "border-[rgba(var(--accent-primary),0.6)]"
        )}
        onDragOver={(event) => {
          if (dataTransferHasFiles(event.dataTransfer)) {
            event.preventDefault();
            onDragActiveChange(true);
          }
        }}
        onDragLeave={() => onDragActiveChange(false)}
        onDrop={onDrop}
      >
        <ChatComposerAttachments
          imageInputRef={imageInputRef}
          pendingFiles={pendingFiles}
          pendingImages={pendingImages}
          onAddAttachmentFiles={onAddAttachmentFiles}
          onRemovePendingFile={onRemovePendingFile}
          onRemovePendingImage={onRemovePendingImage}
        />
        <textarea
          ref={inputRef}
          data-chat-composer-input="true"
          value={input}
          onChange={capabilityPicker.onChange}
          onKeyDown={capabilityPicker.onKeyDown}
          onClick={(event) => capabilityPicker.onCursorChange(event.currentTarget.selectionStart)}
          onKeyUp={(event) => capabilityPicker.onCursorChange(event.currentTarget.selectionStart)}
          onPaste={onPaste}
          placeholder={placeholder}
          rows={1}
          className="w-full min-h-[38px] max-h-[220px] overflow-y-auto resize-none bg-transparent px-0 py-1 text-[13px] leading-5 text-[var(--text-primary)] !outline-none"
        />
        {capabilityPicker.menuOpen ? (
          <ChatCapabilityMenu
            options={capabilityPicker.options}
            selectedIndex={capabilityPicker.selectedIndex}
            loading={capabilityPicker.loading}
            onSelect={capabilityPicker.select}
          />
        ) : null}
        <div className="mt-0.5 flex min-h-8 items-center gap-1.5">
          <ChatApprovalControls
            mode={approvalMode}
            onChange={onApprovalChange}
            updating={approvalUpdating}
          />
          <div className="min-w-0 flex-1" />
          <ChatAgentControls
            agents={agents}
            selectedAgentId={selectedAgentId}
            modelRouterEnabled={modelRouterEnabled}
            useModelRouter={useModelRouter}
            contextUsage={contextUsage}
            providerPlan={providerPlan}
            onSelectAgent={onSelectAgent}
            updating={agentUpdating}
            locked={agentLocked}
            lockedLabel={agentLockedLabel}
            fastMode={codexFastMode}
            fastModeUpdating={codexFastModeUpdating}
            onFastModeChange={onCodexFastModeChange}
            ultrafastMode={codexUltrafastMode}
            ultrafastModeUpdating={codexUltrafastModeUpdating}
            onUltrafastModeChange={onCodexUltrafastModeChange}
          />
          <ChatReasoningControl
            effort={activeAgent?.reasoning_effort}
            provider={
              activeAgent?.provider_type ?? activeAgent?.provider ?? activeAgent?.provider_id
            }
            model={activeAgent?.model}
            mode={activeAgent?.reasoning_mode}
            supportedEfforts={activeAgent?.reasoning_efforts}
            disabled={useModelRouter || !activeAgent}
            updating={reasoningUpdating}
            onChange={onReasoningChange}
          />
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            className="composer-icon-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-transparent text-gray-400 cursor-pointer hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            title="Attach image or file"
            aria-label="Attach image or file"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleDictation}
            disabled={showWorkingTimeline || dictationTranscribing}
            className={cn(
              "composer-icon-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-transparent text-gray-400 cursor-pointer hover:text-white disabled:cursor-not-allowed disabled:opacity-50",
              dictating
                ? "bg-red-500/20 text-red-300"
                : !dictationEngine
                  ? "text-amber-200 hover:bg-amber-500/15"
                  : ""
            )}
            title={
              dictationTranscribing
                ? "Transcribing..."
                : dictating
                  ? "Stop dictation"
                  : dictationEngine
                    ? `Start ${dictationLabel.toLowerCase()}`
                    : dictationUnsupportedReason || "Dictation unavailable"
            }
            aria-label={
              dictationTranscribing
                ? "Transcribing dictation"
                : dictating
                  ? "Stop dictation"
                  : dictationEngine
                    ? `Start ${dictationLabel.toLowerCase()}`
                    : "Show dictation support issue"
            }
          >
            {dictationTranscribing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : dictating ? (
              <MicOff className="w-4 h-4" />
            ) : (
              <Mic className="w-4 h-4" />
            )}
          </button>
          <ChatComposerActionButton
            disabled={
              !composerHasDraft ||
              (showWorkingTimeline && !followUpBehaviorEnabled) ||
              (isLoading && !queueing)
            }
            isStopping={isStopping}
            onSend={onSend}
            onStop={onStop}
            queueing={queueing}
            showStop={showStop}
          />
        </div>
      </div>
    </div>
  );
}
