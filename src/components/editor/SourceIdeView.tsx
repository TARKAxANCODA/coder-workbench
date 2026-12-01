import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import type { editor as MonacoEditor } from "monaco-editor";
import {
  AlertCircle,
  ExternalLink,
  FileCode2,
  FileJson,
  FileText,
  File as FileIcon,
  FolderOpen,
  Loader2,
  Map as MapIcon,
  Pencil,
  RefreshCw,
  Save,
  Send,
  WifiOff,
  X,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { inferLanguageFromPath, initMonaco, WORKBENCH_MONACO_THEME } from "../../lib/monaco";
import { useWorkbench } from "../../state/store";
import { FileTree } from "./FileTree";
import { InlineAiEditPopover, type InlineEditSelection } from "./InlineAiEditPopover";

initMonaco();

interface OpenBuffer {
  path: string;
  content: string;
  savedContent: string;
  size: number;
  loading: boolean;
  error: string | null;
  dirty: boolean;
}

function getBasename(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx >= 0 ? filePath.slice(idx + 1) : filePath;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildVsCodeHref(rootPath: string, relativeFile?: string | null): string {
  const cleanRoot = rootPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const cleanFile = relativeFile ? relativeFile.replace(/\\/g, "/").replace(/^\/+/, "") : "";
  const combined = cleanFile ? `${cleanRoot}/${cleanFile}` : cleanRoot;
  const prefixed = combined.startsWith("/") ? combined : `/${combined}`;
  return `vscode://file${encodeURI(prefixed)}`;
}

function getTabIcon(filePath: string): React.ReactNode {
  const lower = filePath.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  if (ext === "ts" || ext === "tsx") return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-blue-400/85" />;
  if (ext === "js" || ext === "jsx") return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-amber-300/85" />;
  if (ext === "go") return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-sky-400/85" />;
  if (ext === "json" || ext === "yaml" || ext === "yml") {
    return <FileJson className="h-3.5 w-3.5 shrink-0 text-amber-400/75" />;
  }
  if (ext === "md" || ext === "mdx") return <FileText className="h-3.5 w-3.5 shrink-0 text-[#9AA2B1]" />;
  return <FileIcon className="h-3.5 w-3.5 shrink-0 text-[#687082]" />;
}

export const SourceIdeView: React.FC = () => {
  const {
    api,
    me,
    activeWorkspace,
    activeThread,
    selectedFilePath,
    setSelectedFilePath,
    dispatchPrompt,
    pushToast,
    openRunnerModal,
  } = useWorkbench();

  const [buffers, setBuffers] = useState<OpenBuffer[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [savingPath, setSavingPath] = useState<string | null>(null);
  const [treeRefreshSignal, setTreeRefreshSignal] = useState(0);
  const [showMinimap, setShowMinimap] = useState(true);
  const [cursorPos, setCursorPos] = useState<{ line: number; column: number }>({
    line: 1,
    column: 1,
  });

  // Inline AI Edit popover state
  const [inlineEditOpen, setInlineEditOpen] = useState(false);
  const [inlineEditSelection, setInlineEditSelection] = useState<InlineEditSelection | null>(null);
  const [inlineEditAnchor, setInlineEditAnchor] = useState<{ top: number; left: number } | null>(
    null,
  );

  // Bottom quick-ask bar state
  const [quickAsk, setQuickAsk] = useState("");
  const [quickAskSubmitting, setQuickAskSubmitting] = useState(false);

  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const editorStageRef = useRef<HTMLDivElement | null>(null);
  const activePathRef = useRef<string | null>(null);
  activePathRef.current = activePath;
  const buffersRef = useRef<OpenBuffer[]>([]);
  buffersRef.current = buffers;

  const activeWorkspaceId = activeWorkspace?.id ?? "";
  const activeThreadId = activeThread?.id;
  const contextKey = `${activeWorkspaceId}:${activeThreadId ?? "shared"}`;
  const contextKeyRef = useRef(contextKey);
  contextKeyRef.current = contextKey;

  const activeBuffer = useMemo(
    () => buffers.find((b) => b.path === activePath) ?? null,
    [buffers, activePath],
  );

  const dirtyPaths = useMemo(() => {
    const set = new Set<string>();
    for (const b of buffers) {
      if (b.dirty) set.add(b.path);
    }
    return set;
  }, [buffers]);

  const loadFileIntoBuffer = useCallback(
    async (rawPath: string, forceReload = false) => {
      if (!api || !activeWorkspaceId) return;
      const cleanPath = rawPath.replace(/^\.\//, "");
      if (!cleanPath) return;

      const existing = buffersRef.current.find((b) => b.path === cleanPath);
      setActivePath(cleanPath);
      setSelectedFilePath(cleanPath);

      if (existing && !forceReload && !existing.error) {
        return;
      }

      const reqContext = contextKeyRef.current;

      setBuffers((prev) => {
        const has = prev.some((b) => b.path === cleanPath);
        if (has) {
          return prev.map((b) =>
            b.path === cleanPath ? { ...b, loading: true, error: null } : b,
          );
        }
        return [
          ...prev,
          {
            path: cleanPath,
            content: "",
            savedContent: "",
            size: 0,
            loading: true,
            error: null,
            dirty: false,
          },
        ];
      });

      try {
        const res = await api.getWorkspaceFiles(
          activeWorkspaceId,
          cleanPath,
          activeThreadId,
        );
        if (contextKeyRef.current !== reqContext) return;

        if (res.kind !== "file") {
          setBuffers((prev) =>
            prev.map((b) =>
              b.path === cleanPath
                ? { ...b, loading: false, error: "Selected path is a directory, not a file." }
                : b,
            ),
          );
          return;
        }

        const content = res.content ?? "";
        setBuffers((prev) =>
          prev.map((b) =>
            b.path === cleanPath
              ? {
                  ...b,
                  content,
                  savedContent: content,
                  size: res.size ?? content.length,
                  loading: false,
                  error: null,
                  dirty: false,
                }
              : b,
          ),
        );
      } catch (err) {
        if (contextKeyRef.current !== reqContext) return;
        const msg =
          err instanceof ApiError
            ? err.status === 503 || err.status === 502
              ? "Runner is offline — unable to load file."
              : err.message
            : err instanceof Error
              ? err.message
              : "Failed to load file";
        setBuffers((prev) =>
          prev.map((b) =>
            b.path === cleanPath ? { ...b, loading: false, error: msg } : b,
          ),
        );
      }
    },
    [api, activeWorkspaceId, activeThreadId, setSelectedFilePath],
  );

  // Reset buffers when workspace or thread (worktree) switches, then reopen selectedFilePath if set
  const prevContextRef = useRef<string>("");
  useEffect(() => {
    const changedContext = prevContextRef.current !== contextKey;
    prevContextRef.current = contextKey;

    if (changedContext) {
      setBuffers([]);
      buffersRef.current = [];
      setActivePath(null);
      activePathRef.current = null;
      setInlineEditOpen(false);
    }

    if (selectedFilePath && api && activeWorkspaceId) {
      void loadFileIntoBuffer(selectedFilePath, changedContext);
    }
  }, [contextKey, selectedFilePath, api, activeWorkspaceId, loadFileIntoBuffer]);

  const saveActiveBuffer = useCallback(async () => {
    if (!api || !activeWorkspaceId) return;
    const currentPath = activePathRef.current;
    if (!currentPath) return;

    const buf = buffersRef.current.find((b) => b.path === currentPath);
    if (!buf || buf.loading || buf.error) return;

    const latestContent = editorRef.current?.getValue() ?? buf.content;
    setSavingPath(currentPath);

    try {
      const res = await api.putWorkspaceFile(
        activeWorkspaceId,
        currentPath,
        latestContent,
        activeThreadId,
      );
      setBuffers((prev) =>
        prev.map((b) =>
          b.path === currentPath
            ? {
                ...b,
                content: latestContent,
                savedContent: latestContent,
                size: res.bytes ?? latestContent.length,
                dirty: false,
              }
            : b,
        ),
      );
      setTreeRefreshSignal((n) => n + 1);
      pushToast({
        kind: "success",
        title: `Saved ${getBasename(currentPath)}`,
        detail: `${currentPath} · ${formatBytes(res.bytes ?? latestContent.length)}`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: `Failed to save ${getBasename(currentPath)}`,
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingPath((curr) => (curr === currentPath ? null : curr));
    }
  }, [api, activeWorkspaceId, activeThreadId, pushToast]);

  const openInlineEdit = useCallback((fromToolbar = false) => {
    const currentPath = activePathRef.current;
    if (!currentPath) {
      pushToast({
        kind: "info",
        title: "Open a file first",
        detail: "Select a file from the File Explorer to run Cmd+K Inline Edit.",
      });
      return;
    }

    const editor = editorRef.current;
    const model = editor?.getModel();
    const sel = editor?.getSelection();

    let startLine = 1;
    let endLine = 1;
    let selectedText = "";
    let anchor: { top: number; left: number } | null = null;

    if (editor && model && sel) {
      startLine = sel.startLineNumber;
      endLine = sel.endLineNumber;
      if (!sel.isEmpty()) {
        selectedText = model.getValueInRange(sel);
      } else {
        selectedText = model.getLineContent(startLine);
      }

      if (!fromToolbar) {
        const endPos = sel.getEndPosition();
        const visiblePos = editor.getScrolledVisiblePosition(endPos);
        const stageRect = editorStageRef.current?.getBoundingClientRect();
        if (visiblePos && stageRect) {
          const popoverWidth = 460;
          const popoverHeight = 148;
          const rawTop = visiblePos.top + visiblePos.height + 10;
          const rawLeft = Math.max(24, visiblePos.left - 40);
          anchor = {
            top: Math.min(rawTop, Math.max(16, stageRect.height - popoverHeight - 16)),
            left: Math.min(rawLeft, Math.max(16, stageRect.width - popoverWidth - 16)),
          };
        }
      }
    }

    setInlineEditSelection({
      filePath: currentPath,
      startLine,
      endLine,
      selectedText,
      language: inferLanguageFromPath(currentPath),
    });
    setInlineEditAnchor(anchor);
    setInlineEditOpen(true);
  }, [pushToast]);

  // Keep refs updated for Monaco keyboard commands
  const saveActiveRef = useRef(saveActiveBuffer);
  saveActiveRef.current = saveActiveBuffer;
  const openInlineEditRef = useRef(openInlineEdit);
  openInlineEditRef.current = openInlineEdit;

  const handleEditorMount: OnMount = useCallback((editor, monacoInstance) => {
    editorRef.current = editor;

    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
      void saveActiveRef.current();
    });

    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyK, () => {
      openInlineEditRef.current(false);
    });

    editor.onDidChangeCursorPosition((ev) => {
      setCursorPos({
        line: ev.position.lineNumber,
        column: ev.position.column,
      });
    });
  }, []);

  const handleEditorChange = useCallback((nextVal: string | undefined) => {
    const currentPath = activePathRef.current;
    if (!currentPath || nextVal === undefined) return;
    setBuffers((prev) =>
      prev.map((b) =>
        b.path === currentPath
          ? {
              ...b,
              content: nextVal,
              dirty: nextVal !== b.savedContent,
            }
          : b,
      ),
    );
  }, []);

  const handleCloseTab = useCallback(
    (pathToClose: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      const idx = buffersRef.current.findIndex((b) => b.path === pathToClose);
      if (idx < 0) return;

      const remaining = buffersRef.current.filter((b) => b.path !== pathToClose);
      setBuffers(remaining);

      if (activePathRef.current === pathToClose) {
        const nextTab = remaining[Math.min(idx, remaining.length - 1)] ?? null;
        setActivePath(nextTab?.path ?? null);
        setSelectedFilePath(nextTab?.path ?? null);
        setInlineEditOpen(false);
      }
    },
    [setSelectedFilePath],
  );

  // Prevent browser's Save Page dialog when Cmd+S is pressed anywhere in Source view
  const handleContainerKeyDown = useCallback((e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void saveActiveRef.current();
    }
  }, []);

  const handleQuickAskSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const promptText = quickAsk.trim();
      if (!promptText || quickAskSubmitting) return;

      if (!activeThread) {
        pushToast({
          kind: "warning",
          title: "No active thread",
          detail: "Select or create an agent thread to ask about this file.",
        });
        return;
      }

      setQuickAskSubmitting(true);
      try {
        const fileContext = activeBuffer ? `Regarding \`${activeBuffer.path}\`` : "";
        const sel = editorRef.current?.getSelection();
        const lineContext =
          activeBuffer && sel && !sel.isEmpty()
            ? ` (L${sel.startLineNumber}–L${sel.endLineNumber})`
            : "";

        const fullPrompt = fileContext
          ? `${fileContext}${lineContext}:\n${promptText}`
          : promptText;

        const delivery = activeThread.state === "working" ? "steer" : "queue";
        const res = await dispatchPrompt(activeThread.id, fullPrompt, { delivery });
        if (res) {
          setQuickAsk("");
          pushToast({
            kind: "info",
            title: delivery === "steer" ? "Sent to running agent" : "Queued for agent",
            detail: `${activeThread.title}${activeBuffer ? ` · ${getBasename(activeBuffer.path)}` : ""}`,
          });
        }
      } finally {
        setQuickAskSubmitting(false);
      }
    },
    [quickAsk, quickAskSubmitting, activeThread, activeBuffer, dispatchPrompt, pushToast],
  );

  const activeTierLabel = useMemo(() => {
    if (!activeThread) return null;
    const tier = me?.tiers.find((t) => t.slug === activeThread.selected_tier_slug);
    const tierName = tier?.display_name ?? activeThread.selected_tier_slug;
    const modelName = activeThread.selected_model || tier?.default_model || "";
    return modelName ? `${tierName} · ${modelName}` : tierName;
  }, [activeThread, me?.tiers]);

  // Empty workspace state
  if (!activeWorkspace) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[#0B0D11] p-6 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/[0.08] bg-[#141720] text-[#9AA2B1]">
          <FolderOpen className="h-5 w-5" />
        </div>
        <h2 className="mt-3 text-[14px] font-medium text-[#E8EAEF]">No workspace selected</h2>
        <p className="mt-1 max-w-sm text-[12px] text-[#687082]">
          Connect a runner and attach a workspace directory to browse, edit, and run Cmd+K inline AI
          edits on source files.
        </p>
        <button
          type="button"
          onClick={() => openRunnerModal("workspace")}
          className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[#3B82F6] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#2563EB]"
        >
          Add Workspace
        </button>
      </div>
    );
  }

  const branchLabel = activeThread?.git_branch || activeWorkspace.default_branch || "main";
  const worktreeOrRootPath =
    activeThread?.worktree_mode === "worktree" && activeThread.worktree_path
      ? activeThread.worktree_path
      : activeWorkspace.root_path;
  const vscodeHref = buildVsCodeHref(worktreeOrRootPath, activeBuffer?.path);
  const runnerOffline = activeWorkspace.runner_status === "offline";
  const activeLanguage = activeBuffer ? inferLanguageFromPath(activeBuffer.path) : "plaintext";
  const monacoModelPath = activeBuffer
    ? `inmemory://workbench/${encodeURIComponent(activeWorkspace.id)}/${encodeURIComponent(activeThread?.id ?? "shared")}/${activeBuffer.path}`
    : undefined;

  return (
    <div
      className="flex h-full w-full min-w-0 overflow-hidden bg-[#0B0D11]"
      onKeyDown={handleContainerKeyDown}
    >
      {/* Left File Explorer Pane */}
      <aside className="w-60 shrink-0 border-r border-white/[0.065] bg-[#0F1116]">
        <FileTree
          workspaceId={activeWorkspace.id}
          threadId={activeThread?.id}
          selectedPath={activePath}
          dirtyPaths={dirtyPaths}
          refreshSignal={treeRefreshSignal}
          onSelectFile={(path) => void loadFileIntoBuffer(path, false)}
        />
      </aside>

      {/* Right Editor Stage */}
      <section className="flex min-w-0 flex-1 flex-col bg-[#0B0D11]">
        {/* Runner Offline Banner */}
        {runnerOffline && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/[0.08] px-3 py-1.5 text-[11.5px] text-amber-300">
            <div className="flex items-center gap-2">
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                Runner for <span className="font-medium text-amber-200">{activeWorkspace.name}</span>{" "}
                is offline. File reads and saves require an online runner.
              </span>
            </div>
          </div>
        )}

        {/* Top Editor Toolbar: Open Tabs + Controls */}
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/[0.065] bg-[#0F1116]">
          {/* Open Buffer Tabs */}
          <div className="flex h-full min-w-0 flex-1 items-center overflow-x-auto">
            {buffers.length === 0 ? (
              <div className="flex items-center gap-2 px-3 text-[12px] text-[#687082]">
                <span className="truncate font-mono">{activeWorkspace.name}</span>
                <span className="text-[#4B5263]">·</span>
                <span className="truncate text-[11.5px]">No open buffers</span>
              </div>
            ) : (
              buffers.map((buf) => {
                const isActive = buf.path === activePath;
                return (
                  <div
                    key={buf.path}
                    role="tab"
                    aria-selected={isActive}
                    tabIndex={0}
                    onClick={() => {
                      setActivePath(buf.path);
                      setSelectedFilePath(buf.path);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setActivePath(buf.path);
                        setSelectedFilePath(buf.path);
                      }
                    }}
                    title={buf.path}
                    className={`group relative flex h-full max-w-[200px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-white/[0.065] px-3 text-[12px] transition-colors ${
                      isActive
                        ? "bg-[#0B0D11] text-[#E8EAEF]"
                        : "bg-[#0F1116] text-[#9AA2B1] hover:bg-[#141720] hover:text-[#E8EAEF]"
                    }`}
                  >
                    {isActive && (
                      <span className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-[#3B82F6]" />
                    )}
                    {getTabIcon(buf.path)}
                    <span className="min-w-0 truncate">{getBasename(buf.path)}</span>
                    {buf.dirty && (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                        title="Unsaved changes"
                      />
                    )}
                    <button
                      type="button"
                      onClick={(e) => handleCloseTab(buf.path, e)}
                      className={`ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded transition-colors hover:bg-white/[0.08] hover:text-[#E8EAEF] ${
                        isActive ? "text-[#7A8294]" : "text-[#586070] opacity-0 group-hover:opacity-100"
                      }`}
                      aria-label={`Close ${getBasename(buf.path)}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Right Toolbar Controls */}
          <div className="flex shrink-0 items-center gap-2 border-l border-white/[0.065] px-2.5">
            {/* Cmd+K Inline Edit Trigger */}
            <button
              type="button"
              onClick={() => openInlineEdit(true)}
              disabled={!activeBuffer || activeBuffer.loading || Boolean(activeBuffer.error)}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161921] px-2.5 text-[11.5px] font-medium text-[#E8EAEF] transition-colors hover:border-blue-500/40 hover:bg-[#1C202A] disabled:cursor-not-allowed disabled:opacity-40"
              title="Open Inline AI Edit (Cmd+K)"
            >
              <Pencil className="h-3 w-3 text-blue-400" />
              <span>Cmd+K Inline Edit</span>
            </button>

            {/* Save Status / Action */}
            {activeBuffer && !activeBuffer.loading && !activeBuffer.error && (
              savingPath === activeBuffer.path ? (
                <span className="inline-flex h-7 items-center gap-1.5 px-2 text-[11.5px] text-[#9AA2B1]">
                  <Loader2 className="h-3 w-3 animate-spin text-blue-400" />
                  <span>Saving...</span>
                </span>
              ) : activeBuffer.dirty ? (
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] text-amber-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                    Unsaved
                  </span>
                  <button
                    type="button"
                    onClick={() => void saveActiveBuffer()}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/15 px-2 text-[11.5px] font-medium text-amber-200 transition-colors hover:bg-amber-500/25"
                    title="Save file (Cmd+S)"
                  >
                    <Save className="h-3 w-3" />
                    <span>Save</span>
                    <span className="font-mono text-[10px] opacity-80">⌘S</span>
                  </button>
                </div>
              ) : (
                <span
                  className="hidden items-center gap-1.5 px-1.5 font-mono text-[11px] text-[#9AA2B1] lg:inline-flex"
                  title={`Saved on branch ${branchLabel}`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  <span className="text-[#C9CED8]">Saved</span>
                  <span className="text-[#4B5263]">·</span>
                  <span className="max-w-[120px] truncate text-[#9AA2B1]">{branchLabel}</span>
                </span>
              )
            )}

            {/* Open in VS Code Link */}
            <a
              href={vscodeHref}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161921] px-2.5 text-[11.5px] font-medium text-[#C9CED8] transition-colors hover:border-white/[0.15] hover:bg-[#1C202A] hover:text-[#E8EAEF]"
              title={`Open in VS Code (${vscodeHref})`}
            >
              <ExternalLink className="h-3 w-3 text-[#9AA2B1]" />
              <span>Open in VS Code</span>
            </a>
          </div>
        </div>

        {/* Thin File Breadcrumb & Editor Meta Strip */}
        {activeBuffer && (
          <div className="flex h-7 shrink-0 items-center justify-between border-b border-white/[0.065] bg-[#0B0D11] px-3 text-[11px] text-[#687082]">
            <div className="flex min-w-0 items-center gap-1 font-mono">
              {activeBuffer.path.split("/").map((segment, idx, arr) => (
                <React.Fragment key={`${segment}-${idx}`}>
                  {idx > 0 && <span className="text-[#4B5263]">/</span>}
                  <span
                    className={
                      idx === arr.length - 1
                        ? "truncate font-medium text-[#C9CED8]"
                        : "truncate text-[#687082]"
                    }
                  >
                    {segment}
                  </span>
                </React.Fragment>
              ))}
            </div>

            <div className="flex shrink-0 items-center gap-3 font-mono text-[10.5px] tabular-nums">
              {!activeBuffer.loading && !activeBuffer.error && (
                <>
                  <span>
                    Ln {cursorPos.line}, Col {cursorPos.column}
                  </span>
                  <span className="text-[#4B5263]">·</span>
                  <span>{formatBytes(activeBuffer.size)}</span>
                  <span className="text-[#4B5263]">·</span>
                  <span className="uppercase">{activeLanguage}</span>
                  <button
                    type="button"
                    onClick={() => void loadFileIntoBuffer(activeBuffer.path, true)}
                    className="inline-flex h-5 w-5 items-center justify-center rounded text-[#687082] transition-colors hover:bg-white/[0.06] hover:text-[#E8EAEF]"
                    title="Reload file from disk"
                  >
                    <RefreshCw className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMinimap((v) => !v)}
                    className={`inline-flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-white/[0.06] ${
                      showMinimap ? "text-[#9AA2B1]" : "text-[#4B5263]"
                    }`}
                    title={showMinimap ? "Hide minimap" : "Show minimap"}
                  >
                    <MapIcon className="h-3 w-3" />
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Main Monaco Editor Container */}
        <div ref={editorStageRef} className="relative min-h-0 flex-1 overflow-hidden bg-[#0B0D11]">
          {!activeBuffer ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/[0.065] bg-[#11141B] text-[#687082]">
                <FileCode2 className="h-5 w-5" />
              </div>
              <p className="mt-3 text-[13.5px] font-medium text-[#C9CED8]">
                Select a file to inspect or edit
              </p>
              <p className="mt-1 max-w-xs text-[12px] text-[#687082]">
                Browse files in the explorer on the left. Changes write directly to{" "}
                <span className="font-mono text-[#9AA2B1]">{branchLabel}</span>.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-[11px] text-[#687082]">
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="kbd">⌘S</kbd> Save buffer
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="kbd">⌘K</kbd> Inline AI Edit
                </span>
              </div>
            </div>
          ) : activeBuffer.loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-[12.5px] text-[#9AA2B1]">
              <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
              <span className="font-mono">Loading {activeBuffer.path}...</span>
            </div>
          ) : activeBuffer.error ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <div className="max-w-md rounded-lg border border-red-500/25 bg-red-500/[0.07] p-4">
                <div className="flex items-center justify-center gap-2 text-red-400">
                  <AlertCircle className="h-4 w-4" />
                  <span className="text-[13px] font-medium">Unable to open file</span>
                </div>
                <p className="mt-1.5 font-mono text-[11.5px] text-[#9AA2B1]">{activeBuffer.path}</p>
                <p className="mt-1 text-[12px] text-red-300/90">{activeBuffer.error}</p>
                <div className="mt-3 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadFileIntoBuffer(activeBuffer.path, true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#161921] px-2.5 py-1 text-[11.5px] font-medium text-[#E8EAEF] transition-colors hover:bg-[#1C202A]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCloseTab(activeBuffer.path)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] px-2.5 py-1 text-[11.5px] text-[#9AA2B1] transition-colors hover:bg-white/[0.04] hover:text-[#E8EAEF]"
                  >
                    Close tab
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <Editor
              height="100%"
              width="100%"
              path={monacoModelPath}
              language={activeLanguage}
              value={activeBuffer.content}
              theme={WORKBENCH_MONACO_THEME}
              keepCurrentModel={true}
              saveViewState={true}
              onMount={handleEditorMount}
              onChange={handleEditorChange}
              loading={
                <div className="flex h-full items-center justify-center gap-2 bg-[#0B0D11] text-[12px] text-[#687082]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                  <span>Initializing editor...</span>
                </div>
              }
              options={{
                fontFamily:
                  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                fontSize: 13,
                lineHeight: 20,
                fontLigatures: true,
                minimap: {
                  enabled: showMinimap,
                  renderCharacters: false,
                  scale: 1,
                },
                smoothScrolling: true,
                cursorBlinking: "smooth",
                cursorSmoothCaretAnimation: "on",
                scrollBeyondLastLine: false,
                renderLineHighlight: "line",
                bracketPairColorization: { enabled: true },
                padding: { top: 12, bottom: 16 },
                automaticLayout: true,
                tabSize: 2,
              }}
            />
          )}

          {/* Floating Cmd+K Inline AI Edit Popover */}
          <InlineAiEditPopover
            open={inlineEditOpen}
            selection={inlineEditSelection}
            anchorPosition={inlineEditAnchor}
            onClose={() => {
              setInlineEditOpen(false);
              window.setTimeout(() => editorRef.current?.focus(), 10);
            }}
          />
        </div>

        {/* Bottom Quick-Ask Bar */}
        <form
          onSubmit={(e) => void handleQuickAskSubmit(e)}
          className="flex shrink-0 items-center gap-2 border-t border-white/[0.065] bg-[#0F1116] px-3 py-2"
        >
          <div className="relative flex min-w-0 flex-1 items-center rounded-md border border-white/[0.08] bg-[#0B0D11] transition-colors focus-within:border-[#3B82F6]/55">
            <input
              type="text"
              value={quickAsk}
              onChange={(e) => setQuickAsk(e.target.value)}
              disabled={!activeThread || quickAskSubmitting}
              placeholder={
                activeThread
                  ? `Ask ${activeThread.title} about ${
                      activeBuffer ? getBasename(activeBuffer.path) : activeWorkspace.name
                    }...`
                  : "Select an agent thread to ask about this file..."
              }
              className="h-8 min-w-0 flex-1 bg-transparent px-3 text-[12.5px] text-[#E8EAEF] placeholder-[#586070] focus:outline-none disabled:opacity-50"
            />
            {activeTierLabel && (
              <span
                className="mr-2 hidden max-w-[220px] shrink-0 truncate rounded border border-white/[0.065] bg-[#141720] px-2 py-0.5 font-mono text-[10.5px] text-[#9AA2B1] sm:inline-block"
                title={activeTierLabel}
              >
                {activeTierLabel}
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={!activeThread || !quickAsk.trim() || quickAskSubmitting}
            className="inline-flex h-8 w-9 shrink-0 items-center justify-center rounded-md bg-[#3B82F6] text-white transition-colors hover:bg-[#2563EB] disabled:cursor-not-allowed disabled:opacity-40"
            title="Send question to active agent thread"
            aria-label="Send prompt"
          >
            {quickAskSubmitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
          </button>
        </form>
      </section>
    </div>
  );
};
