import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  ArrowDownUp,
  Brain,
  Check,
  ChevronRight,
  Copy,
  Database,
  Edit2,
  FilePlus2,
  FileText,
  FolderOpen,
  Moon,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { Input, Select, Textarea } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { PageLayout } from "@/components/layout";
import { memoryApi } from "@/lib/api";
import { dreamApi } from "@/lib/api/dream";
import { useMemory, useSearchMemory, useDeleteMemory, useUpdateMemory } from "../hooks/useApi";
import { useUIStore } from "../stores/uiStore";
import type { MemoryEntry } from "../types";

interface MemoryFileRecord {
  file: string;
  entries: MemoryEntry[];
}

interface MemoryStoreStatus {
  provider?: string;
  model?: string;
  chunks?: number;
  files?: number;
  fallbackReason?: string | null;
}

type MemorySearchResult = {
  file: string;
  entry: MemoryEntry;
};

type CreateMode = "existing" | "new";
type EntrySort = "newest" | "oldest";

const SKELETON_ROWS = ["sk-1", "sk-2", "sk-3", "sk-4"];

function parseMemoryDate(entry: MemoryEntry): Date | null {
  if (entry.date && entry.timestamp) {
    const [hours, minutes, seconds] = entry.timestamp.split(":").map(Number);
    const [year, month, day] = entry.date.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day, hours, minutes, seconds));
    if (Number.isFinite(date.getTime())) return date;
  }
  return null;
}

function formatMemoryDate(entry: MemoryEntry): string {
  const date = parseMemoryDate(entry);
  if (date) {
    return date.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    });
  }
  return entry.timestamp || "Unknown";
}

function formatMemoryRelative(entry: MemoryEntry): string {
  const date = parseMemoryDate(entry);
  if (!date) return entry.timestamp || "Unknown";
  const mins = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rawParts = text.split(new RegExp(`(${escaped})`, "gi"));
  const lowered = trimmed.toLowerCase();
  const segments: Array<{ key: string; part: string; match: boolean }> = [];
  let offset = 0;
  for (const part of rawParts) {
    segments.push({ key: `${offset}:${part.length}`, part, match: part.toLowerCase() === lowered });
    offset += part.length;
  }
  return (
    <>
      {segments.map((segment) =>
        segment.match ? (
          <mark key={segment.key} className="rounded bg-indigo-500/35 px-0.5 text-indigo-100">
            {segment.part}
          </mark>
        ) : (
          <span key={segment.key}>{segment.part}</span>
        )
      )}
    </>
  );
}

function MemoryStatusPanel({
  fileCount,
  totalEntries,
  memStatus,
}: {
  fileCount: number;
  totalEntries: number;
  memStatus: MemoryStoreStatus | null;
}) {
  const semanticSearchActive =
    memStatus?.provider && memStatus.provider !== "none" && memStatus.provider !== "local";
  const searchModeLabel = semanticSearchActive
    ? "Semantic + keyword"
    : memStatus?.provider === "local"
      ? "Keyword (local, no model)"
      : "Keyword";
  const searchModeDetail = semanticSearchActive
    ? `${memStatus?.provider === "transformers_js" ? "Transformers.js" : memStatus?.provider} · ${memStatus?.model}`
    : "No embedding model needed";

  return (
    <Card className="mb-5" variant="liquid">
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="h-4 w-4 text-indigo-300" />
              Memory Store
            </CardTitle>
            <CardDescription className="text-xs">
              Memories always live on this machine as markdown files plus a local SQLite search
              index. Configure how they are searched in Settings &gt; AI &amp; Memory.
            </CardDescription>
          </div>
          {memStatus ? (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-gray-300">
              <Sparkles className="h-3.5 w-3.5 text-indigo-300" />
              {searchModeLabel}
            </div>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
            <p className="text-[11px] text-gray-400">Memory Files</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-white">{fileCount}</p>
            <p className="mt-0.5 text-[11px] text-gray-500">Markdown notes</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
            <p className="text-[11px] text-gray-400">Total Entries</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-white">{totalEntries}</p>
            <p className="mt-0.5 text-[11px] text-gray-500">Recallable items</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
            <p className="text-[11px] text-gray-400">Indexed</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-white">
              {memStatus?.chunks ?? 0}
            </p>
            <p className="mt-0.5 text-[11px] text-gray-500">
              chunks across {memStatus?.files ?? 0} files
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
            <p className="text-[11px] text-gray-400">Search Engine</p>
            <p className="mt-1 truncate text-sm font-semibold text-white">{searchModeLabel}</p>
            <p className="mt-0.5 truncate text-[11px] text-gray-500" title={searchModeDetail}>
              {searchModeDetail}
            </p>
          </div>
        </div>
        {memStatus?.fallbackReason ? (
          <p className="mt-3 rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-1.5 text-xs text-amber-200">
            Fallback active: {memStatus.fallbackReason}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function MemoryFileSidebar({
  files,
  visibleFiles,
  totalEntries,
  selectedFile,
  fileFilter,
  onSelectFile,
  onChangeFileFilter,
}: {
  files: MemoryFileRecord[];
  visibleFiles: MemoryFileRecord[];
  totalEntries: number;
  selectedFile: string | null;
  fileFilter: string;
  onSelectFile: (file: string) => void;
  onChangeFileFilter: (value: string) => void;
}) {
  return (
    <div className="space-y-3 lg:col-span-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
          Memory Files ({visibleFiles.length})
        </h3>
        {files.length > 4 ? (
          <span className="text-[11px] text-gray-500">{totalEntries} total</span>
        ) : null}
      </div>

      {files.length > 3 ? (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-500" />
          <input
            aria-label="Filter memory files"
            value={fileFilter}
            onChange={(e) => onChangeFileFilter(e.target.value)}
            placeholder="Filter files..."
            className="h-8 w-full rounded-xl border border-white/10 bg-white/[0.04] pl-8 pr-7 text-xs text-gray-200 outline-none placeholder:text-gray-500 focus:border-indigo-400/50"
          />
          {fileFilter ? (
            <button
              type="button"
              onClick={() => onChangeFileFilter("")}
              aria-label="Clear file filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="max-h-[620px] space-y-1.5 overflow-y-auto pr-0.5">
        {visibleFiles.map((mem) => {
          const isSelected = selectedFile === mem.file;
          const latest = mem.entries[mem.entries.length - 1];
          return (
            <div
              key={mem.file}
              className={`flex items-center gap-1 rounded-xl border transition-all ${
                isSelected
                  ? "border-indigo-500/40 bg-indigo-500/15 shadow-sm"
                  : "border-white/5 bg-white/[0.04] hover:border-white/15 hover:bg-white/[0.08]"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectFile(mem.file)}
                className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left"
              >
                <FileText
                  className={`h-4 w-4 shrink-0 ${isSelected ? "text-indigo-300" : "text-gray-500"}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p
                      className={`truncate text-sm font-medium ${
                        isSelected ? "text-white" : "text-gray-200"
                      }`}
                    >
                      {mem.file}
                    </p>
                    <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] tabular-nums text-gray-300">
                      {mem.entries.length}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-gray-500">
                    {latest ? latest.content : "Empty file"}
                  </p>
                </div>
                <ChevronRight
                  className={`h-4 w-4 shrink-0 transition-transform ${
                    isSelected ? "text-indigo-300" : "text-gray-600"
                  }`}
                />
              </button>
            </div>
          );
        })}
        {visibleFiles.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 py-6 text-center text-xs text-gray-500">
            No files match &ldquo;{fileFilter}&rdquo;
          </p>
        ) : null}
      </div>
    </div>
  );
}

function MemoryEntryCard({
  file,
  entry,
  isEditing,
  isCopied,
  isUpdating,
  onSaveEdit,
  onCancelEdit,
  onStartEdit,
  onCopy,
  onDelete,
}: {
  file: string;
  entry: MemoryEntry;
  isEditing: boolean;
  isCopied: boolean;
  isUpdating: boolean;
  onSaveEdit: (file: string, index: number, content: string) => Promise<void>;
  onCancelEdit: () => void;
  onStartEdit: () => void;
  onCopy: () => Promise<void>;
  onDelete: () => void;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4 transition-colors hover:border-white/20">
      {isEditing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const formData = new FormData(e.currentTarget);
            void onSaveEdit(file, entry.index, String(formData.get("content") ?? ""));
          }}
          className="space-y-3"
        >
          <Textarea
            name="content"
            aria-label={`Edit memory entry ${entry.index + 1}`}
            defaultValue={entry.content}
            rows={4}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                onCancelEdit();
              } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-gray-500">
              Ctrl/⌘ + Enter to save · Esc to cancel
            </span>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onCancelEdit}>
                Cancel
              </Button>
              <Button type="submit" size="sm" isLoading={isUpdating}>
                <Save className="h-3.5 w-3.5" />
                Save
              </Button>
            </div>
          </div>
        </form>
      ) : (
        <>
          <p className="whitespace-pre-wrap text-sm leading-6 text-gray-200">{entry.content}</p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
            <div className="flex items-center gap-2 text-xs text-gray-500">
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-gray-300">
                #{entry.index + 1}
              </span>
              <span title={formatMemoryDate(entry)}>{formatMemoryRelative(entry)}</span>
              <span className="hidden text-gray-600 sm:inline">·</span>
              <span className="hidden text-[11px] text-gray-500 sm:inline">
                {formatMemoryDate(entry)}
              </span>
            </div>
            <div className="flex gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void onCopy()}
                aria-label={`Copy memory entry ${entry.index + 1}`}
              >
                {isCopied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onStartEdit}
                aria-label={`Edit memory entry ${entry.index + 1}`}
              >
                <Edit2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onDelete}
                aria-label={`Delete memory entry ${entry.index + 1}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function MemoryCreateModal({
  isOpen,
  createMode,
  memory,
  selectedFile,
  onClose,
  onChangeMode,
  onSubmit,
}: {
  isOpen: boolean;
  createMode: CreateMode;
  memory: MemoryFileRecord[];
  selectedFile: string | null;
  onClose: () => void;
  onChangeMode: (mode: CreateMode) => void;
  onSubmit: (formData: FormData) => Promise<void>;
}) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={createMode === "new" ? "Create Memory File" : "New Memory Entry"}
      size="md"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSubmit(new FormData(e.currentTarget));
        }}
        className="space-y-4"
      >
        {memory.length > 0 ? (
          <div className="inline-flex rounded-xl border border-white/10 bg-white/5 p-1">
            <button
              type="button"
              onClick={() => onChangeMode("existing")}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                createMode === "existing"
                  ? "bg-[rgb(var(--accent-primary))] text-white"
                  : "text-gray-400 hover:text-white"
              }`}
            >
              Existing file
            </button>
            <button
              type="button"
              onClick={() => onChangeMode("new")}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                createMode === "new"
                  ? "bg-[rgb(var(--accent-primary))] text-white"
                  : "text-gray-400 hover:text-white"
              }`}
            >
              New file
            </button>
          </div>
        ) : null}

        {createMode === "new" || memory.length === 0 ? (
          <Input
            name="file"
            label="File Name"
            placeholder="e.g., preferences, architecture-notes"
            required
          />
        ) : (
          <Select
            name="file"
            label="Memory File"
            defaultValue={selectedFile ?? memory[0]?.file ?? ""}
            options={memory.map((m) => ({ value: m.file, label: m.file }))}
            required
          />
        )}

        <Textarea
          name="content"
          label="Content"
          placeholder="Enter durable memory content..."
          rows={6}
          required
        />
        <div className="flex justify-end gap-3">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">{createMode === "new" ? "Create File" : "Save Entry"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function Memory() {
  const [searchQuery, setSearchQuery] = useState("");
  const [fileFilter, setFileFilter] = useState("");
  const [entrySort, setEntrySort] = useState<EntrySort>("newest");
  const [createMode, setCreateMode] = useState<CreateMode>("existing");
  const [quickDraft, setQuickDraft] = useState("");
  const [isQuickSaving, setIsQuickSaving] = useState(false);
  const [isDreaming, setIsDreaming] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [memStatus, setMemStatus] = useState<MemoryStoreStatus | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<{ file: string; entry: MemoryEntry } | null>(
    null
  );
  const [deletingEntry, setDeletingEntry] = useState<{ file: string; index: number } | null>(null);
  const [deletingFile, setDeletingFile] = useState<string | null>(null);
  const [isDeletingFile, setIsDeletingFile] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const refreshStatus = useCallback(async () => {
    const res = await memoryApi.status();
    if (res?.success && res.data?.success) {
      setMemStatus({
        provider: res.data.provider,
        model: res.data.model,
        chunks: res.data.chunks,
        files: res.data.files,
        fallbackReason: res.data.fallbackReason,
      });
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshStatus();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshStatus]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (event.key === "/" && !isEditable && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const { data: memoryData, isLoading, refetch: refetchMemory } = useMemory();
  const { data: searchResults, isFetching: isSearching } = useSearchMemory(searchQuery);
  const { addToast } = useUIStore();

  const deleteMemory = useDeleteMemory();
  const updateMemory = useUpdateMemory();

  const memory = useMemo(() => (Array.isArray(memoryData) ? memoryData : []), [memoryData]);
  const memorySearchResults = Array.isArray(searchResults)
    ? (searchResults as MemorySearchResult[])
    : [];

  const totalEntries = useMemo(
    () => memory.reduce((sum, file) => sum + file.entries.length, 0),
    [memory]
  );

  const visibleFiles = useMemo(() => {
    const needle = fileFilter.trim().toLowerCase();
    if (!needle) return memory;
    return memory.filter((mem) => mem.file.toLowerCase().includes(needle));
  }, [fileFilter, memory]);

  useEffect(() => {
    if (isLoading) return;
    if (!selectedFile && memory.length > 0) {
      setSelectedFile(memory[0].file);
      return;
    }
    if (selectedFile && !memory.some((mem) => mem.file === selectedFile)) {
      setSelectedFile(memory[0]?.file ?? null);
    }
  }, [isLoading, memory, selectedFile]);

  const handleRefreshAll = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([refetchMemory(), refreshStatus()]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleDreamNow = async () => {
    setIsDreaming(true);
    try {
      const res = await dreamApi.runNow({ force: true });
      if (!res.success || !res.data?.run || res.data.run.status === "failed") {
        throw new Error(
          res.error || res.data?.error || res.data?.run?.error || "Dream cycle failed"
        );
      }
      const run = res.data.run;
      addToast(
        "success",
        run.status === "pending_review"
          ? `Dream proposal ready in Settings: +${run.memories_added} entries`
          : `Dream consolidated: +${run.memories_added} added, ${run.links_discovered} links`
      );
      await Promise.all([refetchMemory(), refreshStatus()]);
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to run dream cycle");
    } finally {
      setIsDreaming(false);
    }
  };

  const handleCopyEntry = async (key: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      addToast("error", "Could not copy to clipboard");
    }
  };

  const handleUpdate = async (file: string, index: number, content: string) => {
    try {
      await updateMemory.mutateAsync({ file, index, content });
      addToast("success", "Memory entry updated");
      setEditingEntry(null);
      await Promise.all([refetchMemory(), refreshStatus()]);
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to update memory");
    }
  };

  const handleDelete = async () => {
    if (!deletingEntry) return;
    try {
      await deleteMemory.mutateAsync({
        file: deletingEntry.file,
        index: deletingEntry.index,
      });
      addToast("success", "Memory entry deleted");
      setDeletingEntry(null);
      await Promise.all([refetchMemory(), refreshStatus()]);
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to delete memory");
    }
  };

  const handleDeleteFile = async () => {
    if (!deletingFile) return;
    setIsDeletingFile(true);
    try {
      const result = await memoryApi.delete(deletingFile);
      if (!result.success) {
        throw new Error(result.error || "Failed to delete memory file");
      }
      addToast("success", `Deleted ${deletingFile}`);
      if (selectedFile === deletingFile) setSelectedFile(null);
      setDeletingFile(null);
      await Promise.all([refetchMemory(), refreshStatus()]);
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to delete memory file");
    } finally {
      setIsDeletingFile(false);
    }
  };

  const handleCreate = async (formData: FormData) => {
    const file = String(formData.get("file") ?? "").trim();
    const content = String(formData.get("content") ?? "").trim();
    if (!file || !content) return;
    try {
      const result = await memoryApi.createFile(file, content);
      if (!result.success || !result.data?.success) {
        throw new Error(result.error || "Failed to create memory");
      }
      addToast("success", result.data.appended ? "Memory entry added" : "Memory file created");
      setSelectedFile(result.data.file);
      setIsCreating(false);
      await Promise.all([refetchMemory(), refreshStatus()]);
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to create memory");
    }
  };

  const handleQuickAppend = async () => {
    const content = quickDraft.trim();
    if (!selectedFile || !content || isQuickSaving) return;
    setIsQuickSaving(true);
    try {
      const result = await memoryApi.createFile(selectedFile, content);
      if (!result.success || !result.data?.success) {
        throw new Error(result.error || "Failed to add memory entry");
      }
      setQuickDraft("");
      addToast("success", `Added entry to ${selectedFile}`);
      await Promise.all([refetchMemory(), refreshStatus()]);
    } catch (error) {
      addToast("error", error instanceof Error ? error.message : "Failed to add memory entry");
    } finally {
      setIsQuickSaving(false);
    }
  };

  const openCreateModal = (mode: CreateMode) => {
    setCreateMode(memory.length === 0 ? "new" : mode);
    setIsCreating(true);
  };

  const selectedMemory = memory.find((m) => m.file === selectedFile);
  const sortedSelectedEntries = useMemo(() => {
    if (!selectedMemory) return [];
    const list = [...selectedMemory.entries];
    return entrySort === "newest" ? list.reverse() : list;
  }, [entrySort, selectedMemory]);

  const semanticSearchActive =
    memStatus?.provider && memStatus.provider !== "none" && memStatus.provider !== "local";

  if (!isLoading && memory.length === 0) {
    return (
      <PageLayout
        title="Memory"
        subtitle="Durable markdown knowledge recalled by your agents"
        actions={
          <Button onClick={() => openCreateModal("new")} size="sm">
            <FilePlus2 className="h-4 w-4" />
            Create Memory File
          </Button>
        }
      >
        <MemoryStatusPanel fileCount={0} totalEntries={0} memStatus={memStatus} />
        <div className="flex min-h-[50vh] items-center justify-center">
          <Card className="w-full max-w-lg" variant="liquid">
            <CardContent className="px-8 py-12 text-center">
              <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-2xl border border-white/10 bg-gradient-to-br from-indigo-500/20 to-teal-500/20">
                <FolderOpen className="h-10 w-10 text-indigo-300" />
              </div>
              <h3 className="mb-3 text-xl font-semibold text-white">No Memory Files</h3>
              <p className="mb-6 text-sm text-gray-400">
                Memory files store important facts, preferences, and project context that agents can
                recall across conversations.
              </p>
              <Button onClick={() => openCreateModal("new")}>
                <Plus className="h-4 w-4" />
                Create Memory File
              </Button>
            </CardContent>
          </Card>
        </div>

        <MemoryCreateModal
          isOpen={isCreating}
          createMode="new"
          memory={memory}
          selectedFile={selectedFile}
          onClose={() => setIsCreating(false)}
          onChangeMode={setCreateMode}
          onSubmit={handleCreate}
        />
      </PageLayout>
    );
  }

  return (
    <PageLayout
      title="Memory"
      subtitle="Durable markdown knowledge recalled by your agents"
      actions={
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void handleDreamNow()}
            isLoading={isDreaming}
            aria-label="Run memory dreaming now"
          >
            <Moon className="h-4 w-4 text-violet-300" />
            Dream Now
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void handleRefreshAll()}
            aria-label="Refresh memory"
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button variant="secondary" size="sm" onClick={() => openCreateModal("new")}>
            <FilePlus2 className="h-4 w-4" />
            New File
          </Button>
          <Button size="sm" onClick={() => openCreateModal("existing")}>
            <Plus className="h-4 w-4" />
            New Entry
          </Button>
        </div>
      }
    >
      <MemoryStatusPanel
        fileCount={memory.length}
        totalEntries={totalEntries}
        memStatus={memStatus}
      />

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-xl flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          <Input
            ref={searchInputRef}
            aria-label="Search memories"
            placeholder={
              semanticSearchActive
                ? "Search memories semantically or by keyword... (press /)"
                : "Search memories by keyword... (press /)"
            }
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setSearchQuery("");
            }}
            className="pl-10 pr-10"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear memory search"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-gray-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        {searchQuery ? (
          <div className="text-xs text-gray-400">
            {isSearching
              ? "Searching..."
              : `${memorySearchResults.length} ${memorySearchResults.length === 1 ? "match" : "matches"}`}
          </div>
        ) : null}
      </div>

      {searchQuery ? (
        <Card className="mb-6" variant="liquid">
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">
                  Search Results ({memorySearchResults.length})
                </CardTitle>
                <CardDescription className="text-xs">
                  Matching entries for &ldquo;{searchQuery.trim()}&rdquo;
                </CardDescription>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setSearchQuery("")}>
                Clear
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {memorySearchResults.length === 0 && !isSearching ? (
              <div className="rounded-xl border border-dashed border-white/10 py-8 text-center">
                <Search className="mx-auto h-5 w-5 text-gray-500" />
                <p className="mt-2 text-sm text-gray-300">No matching memory entries</p>
                <p className="mt-1 text-xs text-gray-500">
                  Try broader terms or browse your memory files below.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {memorySearchResults.map(({ file, entry }) => {
                  const stableId = `${file}:${entry.index ?? 0}:${entry.timestamp ?? entry.content.slice(0, 24)}`;
                  const key = `search:${stableId}`;
                  return (
                    <div
                      key={stableId}
                      className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5 transition-colors hover:border-indigo-400/30"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="mb-1.5 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedFile(file);
                                setSearchQuery("");
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/25"
                            >
                              <FileText className="h-3 w-3" />
                              {file}
                            </button>
                            <span
                              className="text-[11px] text-gray-500"
                              title={formatMemoryDate(entry)}
                            >
                              {formatMemoryRelative(entry)}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap text-sm leading-6 text-gray-200">
                            <HighlightedText text={entry.content} query={searchQuery} />
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleCopyEntry(key, entry.content)}
                            aria-label={`Copy memory entry in ${file}`}
                          >
                            {copiedKey === key ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setSelectedFile(file);
                              setEditingEntry({ file, entry });
                            }}
                            aria-label={`Edit memory entry in ${file}`}
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeletingEntry({ file, index: entry.index ?? 0 })}
                            aria-label={`Delete memory entry in ${file}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-4">
            {SKELETON_ROWS.map((rowId) => (
              <div
                key={rowId}
                className="h-16 animate-pulse rounded-xl border border-white/10 bg-white/5"
              />
            ))}
          </div>
          <div className="h-[460px] animate-pulse rounded-2xl border border-white/10 bg-white/5 lg:col-span-8" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <MemoryFileSidebar
            files={memory}
            visibleFiles={visibleFiles}
            totalEntries={totalEntries}
            selectedFile={selectedFile}
            fileFilter={fileFilter}
            onSelectFile={setSelectedFile}
            onChangeFileFilter={setFileFilter}
          />

          <div className="lg:col-span-8">
            {selectedMemory ? (
              <Card variant="liquid">
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <CardTitle className="flex items-center gap-2 truncate text-base">
                        <FileText className="h-4 w-4 shrink-0 text-indigo-300" />
                        <span className="truncate">{selectedMemory.file}</span>
                      </CardTitle>
                      <CardDescription className="text-xs">
                        {selectedMemory.entries.length}{" "}
                        {selectedMemory.entries.length === 1 ? "entry" : "entries"}
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setEntrySort((current) => (current === "newest" ? "oldest" : "newest"))
                        }
                        aria-label="Toggle memory sort order"
                      >
                        <ArrowDownUp className="h-3.5 w-3.5" />
                        {entrySort === "newest" ? "Newest" : "Oldest"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDeletingFile(selectedMemory.file)}
                        aria-label={`Delete file ${selectedMemory.file}`}
                        className="text-red-300/80 hover:bg-red-500/15 hover:text-red-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete file
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    <Textarea
                      aria-label={`Quickly append a durable memory to ${selectedMemory.file}`}
                      value={quickDraft}
                      onChange={(e) => setQuickDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          void handleQuickAppend();
                        }
                      }}
                      placeholder={`Quickly append a durable memory to ${selectedMemory.file}...`}
                      rows={2}
                    />
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-gray-500">
                        Press Ctrl/⌘ + Enter to save
                      </span>
                      <Button
                        size="sm"
                        onClick={() => void handleQuickAppend()}
                        disabled={!quickDraft.trim()}
                        isLoading={isQuickSaving}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Entry
                      </Button>
                    </div>
                  </div>

                  <div className="max-h-[560px] space-y-3 overflow-y-auto pr-1">
                    {sortedSelectedEntries.map((entry) => {
                      const entryKey = `${selectedMemory.file}:${entry.index}`;
                      return (
                        <MemoryEntryCard
                          key={entry.index}
                          file={selectedMemory.file}
                          entry={entry}
                          isEditing={
                            editingEntry?.file === selectedMemory.file &&
                            editingEntry?.entry.index === entry.index
                          }
                          isCopied={copiedKey === entryKey}
                          isUpdating={updateMemory.isPending}
                          onSaveEdit={handleUpdate}
                          onCancelEdit={() => setEditingEntry(null)}
                          onStartEdit={() => setEditingEntry({ file: selectedMemory.file, entry })}
                          onCopy={() => handleCopyEntry(entryKey, entry.content)}
                          onDelete={() =>
                            setDeletingEntry({ file: selectedMemory.file, index: entry.index })
                          }
                        />
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card
                className="flex h-full min-h-[400px] items-center justify-center"
                variant="liquid"
              >
                <CardContent className="text-center">
                  <Brain className="mx-auto mb-4 h-12 w-12 text-gray-600" />
                  <h3 className="mb-2 text-lg font-medium text-white">Select a memory file</h3>
                  <p className="text-sm text-gray-400">
                    Choose a file from the list to view, append, and edit entries
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}

      <MemoryCreateModal
        isOpen={isCreating}
        createMode={createMode}
        memory={memory}
        selectedFile={selectedFile}
        onClose={() => setIsCreating(false)}
        onChangeMode={setCreateMode}
        onSubmit={handleCreate}
      />

      <ConfirmDialog
        isOpen={!!deletingEntry}
        onClose={() => setDeletingEntry(null)}
        onConfirm={handleDelete}
        title="Delete Memory Entry"
        description="Are you sure you want to delete this memory entry? This action cannot be undone."
        confirmText="Delete"
        isLoading={deleteMemory.isPending}
        variant="danger"
      />

      <ConfirmDialog
        isOpen={!!deletingFile}
        onClose={() => setDeletingFile(null)}
        onConfirm={handleDeleteFile}
        title="Delete Memory File"
        description={`Are you sure you want to delete "${deletingFile ?? ""}" and all of its entries? This action cannot be undone.`}
        confirmText="Delete File"
        isLoading={isDeletingFile}
        variant="danger"
      />
    </PageLayout>
  );
}

export default Memory;
