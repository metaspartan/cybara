import { FilePlus, FolderOpen, ListTree, Search, Sparkles } from "lucide-react";
import type { ReactElement } from "react";

const SHORTCUT_HINTS: ReadonlyArray<{ label: string; keys: string }> = [
  { label: "Quick Open (:line, >cmd)", keys: "Ctrl/Cmd+P" },
  { label: "Command Palette", keys: "Ctrl/Cmd+Shift+P" },
  { label: "Search in Workspace", keys: "Ctrl/Cmd+Shift+F" },
  { label: "Toggle Sidebar", keys: "Ctrl/Cmd+B" },
  { label: "Toggle Terminal", keys: "Ctrl/Cmd+`" },
  { label: "Toggle Word Wrap", keys: "Alt+Z" },
  { label: "Toggle Line Comment", keys: "Ctrl/Cmd+/" },
  { label: "Move / Duplicate Line", keys: "Alt+↑↓ / Alt+Shift+↑↓" },
];

export function IDEWelcomeScreen({
  workspacePath,
  onNewFile,
  onOpenWorkspace,
  onOpenQuickOpen,
  onOpenCommandPalette,
  onOpenSettings,
  onOpenAiSettings,
  onOpenIndexerSettings,
}: {
  workspacePath: string;
  onNewFile: () => void;
  onOpenWorkspace: () => void;
  onOpenQuickOpen?: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings: () => void;
  onOpenAiSettings: () => void;
  onOpenIndexerSettings: () => void;
}): ReactElement {
  const normalizedWorkspace = workspacePath
    .replace(/^\/Users\/[^/]+/, "~")
    .replace(/^C:\\Users\\[^\\]+/, "~");

  return (
    <div className="flex-1 min-h-0 overflow-auto bg-[var(--surface-backdrop)]">
      <div className="mx-auto flex w-full max-w-3xl flex-col px-8 py-12">
        <div className="mb-8">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--surface-border)] bg-[var(--surface-panel)] px-3 py-1 text-[11px] font-medium text-[rgb(var(--accent-primary))] mb-3">
            <Sparkles className="h-3.5 w-3.5" />
            Cybara Studio IDE
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Welcome to Cybara IDE
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Current workspace: {normalizedWorkspace}
          </p>
        </div>

        <div className="mb-7">
          <div className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
            Get Started
          </div>
          <div className="divide-y divide-[var(--surface-border)] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-panel)] overflow-hidden">
            {onOpenQuickOpen && (
              <button
                type="button"
                onClick={onOpenQuickOpen}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <Search className="h-4 w-4 text-[rgb(var(--accent-primary))]" />
                  Quick Open File
                </span>
                <span className="text-xs text-[var(--text-muted)] font-mono">Ctrl/Cmd+P</span>
              </button>
            )}
            <button
              type="button"
              onClick={onNewFile}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors"
            >
              <span className="flex items-center gap-2.5">
                <FilePlus className="h-4 w-4 text-[rgb(var(--accent-primary))]" />
                New File
              </span>
              <span className="text-xs text-[var(--text-muted)] font-mono">Ctrl/Cmd+N</span>
            </button>
            <button
              type="button"
              onClick={onOpenWorkspace}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors"
            >
              <span className="flex items-center gap-2.5">
                <FolderOpen className="h-4 w-4 text-amber-400" />
                Open Workspace
              </span>
              <span className="text-xs text-[var(--text-muted)] font-mono">Ctrl/Cmd+O</span>
            </button>
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors"
            >
              <span className="flex items-center gap-2.5">
                <ListTree className="h-4 w-4 text-[rgb(var(--accent-primary))]" />
                Open Command Palette
              </span>
              <span className="text-xs text-[var(--text-muted)] font-mono">Ctrl/Cmd+Shift+P</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div>
            <div className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
              Configure
            </div>
            <div className="divide-y divide-[var(--surface-border)] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-panel)] overflow-hidden">
              <button
                type="button"
                onClick={onOpenSettings}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors"
              >
                <span>Open Settings</span>
                <span className="text-xs text-[var(--text-muted)] font-mono">Ctrl/Cmd+,</span>
              </button>
              <button
                type="button"
                onClick={onOpenAiSettings}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors"
              >
                <span>AI Provider Settings</span>
                <span className="text-xs text-[var(--text-muted)]">/providers</span>
              </button>
              <button
                type="button"
                onClick={onOpenIndexerSettings}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors"
              >
                <span>Workspace Indexer</span>
                <span className="text-xs text-[var(--text-muted)]">Semantic Search</span>
              </button>
            </div>
          </div>

          <div>
            <div className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
              Shortcuts
            </div>
            <div className="divide-y divide-[var(--surface-border)] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-panel)] overflow-hidden">
              {SHORTCUT_HINTS.map((hint) => (
                <div
                  key={hint.label}
                  className="flex items-center justify-between px-3.5 py-2 text-xs"
                >
                  <span className="text-[var(--text-secondary)]">{hint.label}</span>
                  <kbd className="rounded border border-[var(--surface-border)] bg-[var(--surface-backdrop)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                    {hint.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
