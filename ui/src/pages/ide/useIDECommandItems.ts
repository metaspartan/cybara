import { type Dispatch, type RefObject, type SetStateAction, useMemo } from "react";
import type { IdeCommandItem, IDESidebarMode, IdeSettingsSectionId } from "./ideTypes";

interface UseIDECommandItemsOptions {
  currentPath: string;
  workspacePath?: string;
  workspaceSearchPath: string;
  isIdeChatOpen: boolean;
  isSidebarOpen: boolean;
  isTerminalPanelOpen: boolean;
  wordWrap: boolean;
  showMinimap: boolean;
  setSaveRequestToken: Dispatch<SetStateAction<number>>;
  openQuickOpenPalette: () => void;
  openIdeSettings: (section?: IdeSettingsSectionId) => void;
  setCreateParentPath: Dispatch<SetStateAction<string | null>>;
  setCreateType: Dispatch<SetStateAction<"file" | "directory" | null>>;
  handlePromptOpenWorkspace: () => Promise<void>;
  setSidebarMode: Dispatch<SetStateAction<IDESidebarMode>>;
  globalSearchInputRef: RefObject<HTMLInputElement | null>;
  outlineInputRef: RefObject<HTMLInputElement | null>;
  setIsIdeChatOpen: Dispatch<SetStateAction<boolean>>;
  openNewTerminal: () => void;
  toggleTerminalPanel: () => void;
  handleRefresh: () => void;
  setShowIndexerSettings: Dispatch<SetStateAction<boolean>>;
  setIndexSettingsError: Dispatch<SetStateAction<string | null>>;
  setIndexSettingsDirty: Dispatch<SetStateAction<boolean>>;
  fetchIndexStatus: (workspacePath?: string, options?: { silent?: boolean }) => Promise<void>;
  handleExpandTopLevel: () => void;
  handleCollapseAll: () => void;
  handleGoHome: () => void;
  toggleSidebar: () => void;
  toggleWordWrap: () => void;
  toggleMinimap: () => void;
  requestGoToLine: () => void;
  closeActiveTab: () => void;
  handleCloseOtherTabs: () => void;
  handleCloseAllTabs: () => void;
  adjustEditorZoom: (delta: number | null) => void;
  handleCycleTabs: (direction: 1 | -1) => void;
}

export function useIDECommandItems({
  currentPath,
  workspacePath,
  workspaceSearchPath,
  isIdeChatOpen,
  isSidebarOpen,
  isTerminalPanelOpen,
  wordWrap,
  showMinimap,
  setSaveRequestToken,
  openQuickOpenPalette,
  openIdeSettings,
  setCreateParentPath,
  setCreateType,
  handlePromptOpenWorkspace,
  setSidebarMode,
  globalSearchInputRef,
  outlineInputRef,
  setIsIdeChatOpen,
  openNewTerminal,
  toggleTerminalPanel,
  handleRefresh,
  setShowIndexerSettings,
  setIndexSettingsError,
  setIndexSettingsDirty,
  fetchIndexStatus,
  handleExpandTopLevel,
  handleCollapseAll,
  handleGoHome,
  toggleSidebar,
  toggleWordWrap,
  toggleMinimap,
  requestGoToLine,
  closeActiveTab,
  handleCloseOtherTabs,
  handleCloseAllTabs,
  adjustEditorZoom,
  handleCycleTabs,
}: UseIDECommandItemsOptions): IdeCommandItem[] {
  return useMemo<IdeCommandItem[]>(
    () => [
      {
        id: "save",
        label: "Save Active File",
        shortcut: "Ctrl/Cmd+S",
        run: () => setSaveRequestToken((previous) => previous + 1),
      },
      {
        id: "quick-open",
        label: "Quick Open",
        shortcut: "Ctrl/Cmd+P",
        run: () => openQuickOpenPalette(),
      },
      {
        id: "ide-settings",
        label: "IDE Settings",
        shortcut: "Ctrl/Cmd+,",
        run: () => openIdeSettings("general"),
      },
      {
        id: "new-file",
        label: "New File",
        shortcut: "Ctrl/Cmd+N",
        run: () => {
          setCreateParentPath(workspacePath || currentPath);
          setCreateType("file");
        },
      },
      {
        id: "new-folder",
        label: "New Folder",
        shortcut: "Ctrl/Cmd+Shift+N",
        run: () => {
          setCreateParentPath(workspacePath || currentPath);
          setCreateType("directory");
        },
      },
      {
        id: "open-workspace",
        label: "Open Workspace Folder",
        shortcut: "Ctrl/Cmd+O",
        run: () => {
          void handlePromptOpenWorkspace();
        },
      },
      {
        id: "show-search",
        label: "Show Global Search",
        shortcut: "Ctrl/Cmd+Shift+F",
        run: () => {
          setSidebarMode("search");
          window.requestAnimationFrame(() => {
            globalSearchInputRef.current?.focus();
            globalSearchInputRef.current?.select();
          });
        },
      },
      {
        id: "show-explorer",
        label: "Show Explorer",
        shortcut: "Ctrl/Cmd+Shift+E",
        run: () => setSidebarMode("explorer"),
      },
      {
        id: "show-outline",
        label: "Show Outline",
        shortcut: "Ctrl/Cmd+Shift+O",
        run: () => {
          setSidebarMode("outline");
          window.requestAnimationFrame(() => {
            outlineInputRef.current?.focus();
            outlineInputRef.current?.select();
          });
        },
      },
      {
        id: "toggle-chat",
        label: isIdeChatOpen ? "Hide IDE Chat" : "Show IDE Chat",
        shortcut: "Ctrl/Cmd+\\",
        run: () => setIsIdeChatOpen((previous) => !previous),
      },
      {
        id: "new-terminal",
        label: "New Terminal",
        shortcut: "Ctrl/Cmd+Shift+`",
        run: () => openNewTerminal(),
      },
      {
        id: "toggle-terminal-panel",
        label: isTerminalPanelOpen ? "Hide Terminal Panel" : "Show Terminal Panel",
        shortcut: "Ctrl/Cmd+`",
        run: () => toggleTerminalPanel(),
      },
      {
        id: "refresh-workspace",
        label: "Refresh Workspace",
        run: () => handleRefresh(),
      },
      {
        id: "workspace-indexer",
        label: "Indexer Settings",
        run: () => {
          setShowIndexerSettings(true);
          setIndexSettingsError(null);
          setIndexSettingsDirty(false);
          void fetchIndexStatus(workspaceSearchPath);
        },
      },
      {
        id: "expand-folders",
        label: "Expand Top-Level Folders",
        run: () => handleExpandTopLevel(),
      },
      {
        id: "collapse-folders",
        label: "Collapse All Folders",
        run: () => handleCollapseAll(),
      },
      {
        id: "go-home",
        label: "Go Home Workspace",
        run: () => handleGoHome(),
      },
      {
        id: "toggle-sidebar",
        label: isSidebarOpen ? "Hide Sidebar" : "Show Sidebar",
        shortcut: "Ctrl/Cmd+B",
        run: toggleSidebar,
      },
      {
        id: "toggle-word-wrap",
        label: wordWrap ? "Disable Word Wrap" : "Enable Word Wrap",
        shortcut: "Alt+Z",
        run: toggleWordWrap,
      },
      {
        id: "toggle-minimap",
        label: showMinimap ? "Hide Minimap" : "Show Minimap",
        shortcut: "Ctrl/Cmd+Shift+M",
        run: toggleMinimap,
      },
      {
        id: "go-to-line",
        label: "Go to Line",
        shortcut: "Ctrl/Cmd+G",
        run: requestGoToLine,
      },
      {
        id: "close-tab",
        label: "Close Active Tab",
        shortcut: "Ctrl/Cmd+W",
        run: closeActiveTab,
      },
      {
        id: "close-other-tabs",
        label: "Close Other Tabs",
        run: handleCloseOtherTabs,
      },
      {
        id: "close-all-tabs",
        label: "Close All Tabs",
        run: handleCloseAllTabs,
      },
      {
        id: "zoom-in",
        label: "Zoom In Editor",
        shortcut: "Ctrl/Cmd+=",
        run: () => adjustEditorZoom(1),
      },
      {
        id: "zoom-out",
        label: "Zoom Out Editor",
        shortcut: "Ctrl/Cmd+-",
        run: () => adjustEditorZoom(-1),
      },
      {
        id: "reset-zoom",
        label: "Reset Editor Zoom",
        shortcut: "Ctrl/Cmd+0",
        run: () => adjustEditorZoom(null),
      },
      {
        id: "cycle-tab-next",
        label: "Next Tab",
        shortcut: "Ctrl/Cmd+Tab",
        run: () => handleCycleTabs(1),
      },
      {
        id: "cycle-tab-prev",
        label: "Previous Tab",
        shortcut: "Ctrl/Cmd+Shift+Tab",
        run: () => handleCycleTabs(-1),
      },
    ],
    [
      adjustEditorZoom,
      closeActiveTab,
      currentPath,
      fetchIndexStatus,
      globalSearchInputRef,
      handleCloseAllTabs,
      handleCloseOtherTabs,
      handleCollapseAll,
      handleCycleTabs,
      handleExpandTopLevel,
      handleGoHome,
      handlePromptOpenWorkspace,
      handleRefresh,
      isIdeChatOpen,
      isSidebarOpen,
      isTerminalPanelOpen,
      openIdeSettings,
      openNewTerminal,
      openQuickOpenPalette,
      outlineInputRef,
      requestGoToLine,
      setCreateParentPath,
      setCreateType,
      setIndexSettingsDirty,
      setIndexSettingsError,
      setIsIdeChatOpen,
      setSaveRequestToken,
      setShowIndexerSettings,
      setSidebarMode,
      showMinimap,
      toggleMinimap,
      toggleSidebar,
      toggleTerminalPanel,
      toggleWordWrap,
      wordWrap,
      workspacePath,
      workspaceSearchPath,
    ]
  );
}
