import { FileText, LayoutGrid, PanelRightOpen, Share2, SlidersHorizontal } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";
import { cn } from "@/lib/utils";
import { ChatEnvironmentOverview } from "./ChatEnvironmentOverview";
import { ChatHeaderTitleMenu } from "./ChatHeaderTitleMenu";
import { SubagentIcon } from "./SubagentIcon";
import { WorkspaceOpenMenu } from "./WorkspaceOpenMenu";

interface ChatPageHeaderProps {
  environmentKey: string;
  environmentOverview: ComponentProps<typeof ChatEnvironmentOverview>;
  fileReviewActive: boolean;
  nearbyEnabled: boolean;
  sessionTitle: ComponentProps<typeof ChatHeaderTitleMenu>;
  workspaceMenu: ComponentProps<typeof WorkspaceOpenMenu>;
  workspacePanelOpen: boolean;
  subagentsActive: boolean;
  onOpenNearbyShare: () => void;
  onOpenMultiChat: () => void;
  onToggleEnvironment: () => void;
  onToggleFileReview: () => void;
  onToggleSubagents: () => void;
  onToggleWorkspacePanel: () => void;
}

export function ChatPageHeader({
  environmentKey,
  environmentOverview,
  fileReviewActive,
  nearbyEnabled,
  sessionTitle,
  workspaceMenu,
  workspacePanelOpen,
  subagentsActive,
  onOpenNearbyShare,
  onOpenMultiChat,
  onToggleEnvironment,
  onToggleFileReview,
  onToggleSubagents,
  onToggleWorkspacePanel,
}: ChatPageHeaderProps): ReactElement {
  return (
    <div className="relative flex items-center justify-between px-3 sm:px-4 py-2 border-b border-white/5 bg-[#0a0a0f]/90 backdrop-blur-xl flex-shrink-0">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <ChatHeaderTitleMenu {...sessionTitle} />
      </div>
      <div className="flex items-center gap-1.5 sm:gap-2">
        <WorkspaceOpenMenu {...workspaceMenu} />
        <div className="flex items-center gap-0.5 rounded-xl border border-[var(--surface-border)] bg-[var(--glass-surface)] p-0.5">
          <button
            type="button"
            aria-label="Open multi-chat"
            onClick={onOpenMultiChat}
            className="theme-muted-icon-button relative cursor-pointer rounded-lg p-1.5 transition-colors"
            title="Open multi-chat"
          >
            <LayoutGrid className="h-4 w-4" />
          </button>
          {nearbyEnabled ? (
            <button
              type="button"
              aria-label="Send chat to nearby Cybara"
              onClick={onOpenNearbyShare}
              className="theme-muted-icon-button relative cursor-pointer rounded-lg p-1.5 transition-colors"
              title="Send to nearby Cybara"
            >
              <Share2 className="h-4 w-4" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="File diffs"
            onClick={onToggleFileReview}
            className={cn(
              "relative cursor-pointer rounded-lg p-1.5 transition-colors hover:bg-[var(--surface-hover)]",
              fileReviewActive
                ? "bg-[rgba(var(--accent-primary),0.14)] text-[rgb(var(--accent-primary))]"
                : "text-[var(--icon-muted)] hover:text-[var(--icon-hover)]"
            )}
            title="File diffs"
          >
            <FileText className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Environment overview"
            onClick={onToggleEnvironment}
            className={cn(
              "relative cursor-pointer rounded-lg p-1.5 transition-colors hover:bg-[var(--surface-hover)]",
              environmentOverview.isOpen
                ? "bg-[rgba(var(--accent-primary),0.14)] text-[rgb(var(--accent-primary))]"
                : "text-[var(--icon-muted)] hover:text-[var(--icon-hover)]"
            )}
            title="Environment overview"
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onToggleSubagents}
            className={cn(
              "relative cursor-pointer rounded-lg p-1.5 transition-colors hover:bg-[var(--surface-hover)]",
              subagentsActive
                ? "bg-[rgba(var(--accent-primary),0.14)] text-[rgb(var(--accent-primary))]"
                : "text-[var(--icon-muted)] hover:text-[var(--icon-hover)]"
            )}
            title="Subagents"
          >
            <SubagentIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onToggleWorkspacePanel}
            className={cn(
              "cursor-pointer rounded-lg p-1.5 transition-colors hover:bg-[var(--surface-hover)]",
              workspacePanelOpen
                ? "bg-[rgba(var(--accent-primary),0.14)] text-[rgb(var(--accent-primary))]"
                : "text-[var(--icon-muted)] hover:text-[var(--icon-hover)]"
            )}
            title="Workspace panel"
            aria-label="Workspace panel"
          >
            <PanelRightOpen className="h-4 w-4" />
          </button>
        </div>
        <ChatEnvironmentOverview key={environmentKey} {...environmentOverview} />
      </div>
    </div>
  );
}
