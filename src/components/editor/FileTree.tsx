import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileCode2,
  FileJson,
  FileText,
  File as FileIcon,
  Folder,
  FolderOpen,
  FolderTree,
  Loader2,
  RefreshCw,
  Search,
  X,
  AlertCircle,
  ChevronsDownUp,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { useWorkbench } from "../../state/store";

export interface FileTreeProps {
  workspaceId: string;
  threadId?: string;
  selectedPath: string | null;
  dirtyPaths?: ReadonlySet<string>;
  refreshSignal?: number;
  onSelectFile: (fullPath: string) => void;
  onGitStatusLoaded?: (statusMap: Record<string, string>) => void;
}

interface TreeEntry {
  name: string;
  path: string;
  isDir: boolean;
}

const DEFAULT_HIDDEN_NAMES = new Set([".git", "node_modules", ".worktrees"]);

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseGitStatusPorcelain(statusText: string): Record<string, string> {
  const map: Record<string, string> = {};
  if (!statusText) return map;

  for (const rawLine of statusText.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    const x = rawLine[0];
    const y = rawLine[1];
    let filePart = rawLine.slice(3).trim();
    if (!filePart) continue;

    // Handle renames: "old/path.ts -> new/path.ts"
    if (filePart.includes(" -> ")) {
      const parts = filePart.split(" -> ");
      filePart = parts[parts.length - 1] ?? filePart;
    }

    const normalizedPath = stripQuotes(filePart).replace(/^\.\//, "").replace(/\/+$/, "");
    if (!normalizedPath) continue;

    let code = "M";
    if (x === "?" && y === "?") {
      code = "?";
    } else if (x === "R" || y === "R") {
      code = "R";
    } else if (x === "A" || y === "A") {
      code = "A";
    } else if (x === "D" || y === "D") {
      code = "D";
    } else if (x === "M" || y === "M" || x === "U" || y === "U" || x === "T" || y === "T") {
      code = "M";
    }
    map[normalizedPath] = code;
  }

  return map;
}

function normalizeDirEntries(dirPath: string, rawEntries: string[]): TreeEntry[] {
  const cleanDir = dirPath === "." ? "" : dirPath.replace(/^\.\//, "").replace(/\/+$/, "");
  const dedup = new Map<string, TreeEntry>();

  for (const raw of rawEntries) {
    if (!raw) continue;
    const isDir = raw.endsWith("/");
    const trimmed = raw.replace(/^\.\//, "").replace(/\/+$/, "");
    if (!trimmed || trimmed === ".") continue;

    let fullPath: string;
    let name: string;

    if (cleanDir && trimmed.startsWith(`${cleanDir}/`)) {
      fullPath = trimmed;
      const remainder = trimmed.slice(cleanDir.length + 1);
      if (!remainder || remainder.includes("/")) continue;
      name = remainder;
    } else if (trimmed.includes("/")) {
      fullPath = trimmed;
      name = trimmed.slice(trimmed.lastIndexOf("/") + 1);
    } else {
      name = trimmed;
      fullPath = cleanDir ? `${cleanDir}/${name}` : name;
    }

    dedup.set(fullPath, { name, path: fullPath, isDir });
  }

  return Array.from(dedup.values()).sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

function getStatusBadge(code?: string): {
  label: string;
  textClass: string;
  title: string;
} | null {
  switch (code) {
    case "M":
      return { label: "M", textClass: "text-amber-400", title: "Modified" };
    case "A":
      return { label: "A", textClass: "text-emerald-400", title: "Added" };
    case "?":
      return { label: "?", textClass: "text-sky-400", title: "Untracked" };
    case "D":
      return { label: "D", textClass: "text-red-400", title: "Deleted" };
    case "R":
      return { label: "R", textClass: "text-indigo-400", title: "Renamed" };
    default:
      return null;
  }
}

function getFileIcon(name: string): React.ReactNode {
  const lower = name.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";

  if (ext === "ts" || ext === "tsx") {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-blue-400/85" />;
  }
  if (ext === "js" || ext === "jsx" || ext === "mjs" || ext === "cjs") {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-amber-300/85" />;
  }
  if (ext === "go") {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-sky-400/85" />;
  }
  if (ext === "rs") {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-orange-400/85" />;
  }
  if (ext === "py") {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-emerald-400/80" />;
  }
  if (ext === "json" || ext === "yaml" || ext === "yml" || ext === "toml") {
    return <FileJson className="h-3.5 w-3.5 shrink-0 text-amber-400/75" />;
  }
  if (ext === "md" || ext === "mdx" || ext === "txt") {
    return <FileText className="h-3.5 w-3.5 shrink-0 text-[#9AA2B1]" />;
  }
  if (ext === "css" || ext === "scss" || ext === "html" || ext === "svg") {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-indigo-400/80" />;
  }
  return <FileIcon className="h-3.5 w-3.5 shrink-0 text-[#687082]" />;
}

export const FileTree: React.FC<FileTreeProps> = ({
  workspaceId,
  threadId,
  selectedPath,
  dirtyPaths,
  refreshSignal = 0,
  onSelectFile,
  onGitStatusLoaded,
}) => {
  const { api } = useWorkbench();

  const [entriesByDir, setEntriesByDir] = useState<Record<string, TreeEntry[]>>({});
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set());
  const [rootLoading, setRootLoading] = useState(false);
  const [rootError, setRootError] = useState<string | null>(null);
  const [gitStatusMap, setGitStatusMap] = useState<Record<string, string>>({});
  const [filterQuery, setFilterQuery] = useState("");
  const [showHidden, setShowHidden] = useState(false);

  const contextKeyRef = useRef("");
  const contextKey = `${workspaceId}:${threadId ?? "ws"}`;
  const onGitStatusLoadedRef = useRef(onGitStatusLoaded);
  onGitStatusLoadedRef.current = onGitStatusLoaded;
  const inFlightDirsRef = useRef<Set<string>>(new Set());

  const fetchDirectory = useCallback(
    async (dirPath: string): Promise<TreeEntry[]> => {
      if (!api || !workspaceId) return [];
      const reqContext = `${workspaceId}:${threadId ?? "ws"}`;
      const flightKey = `${reqContext}|${dirPath}`;
      if (inFlightDirsRef.current.has(flightKey)) return [];
      inFlightDirsRef.current.add(flightKey);
      setLoadingDirs((prev) => {
        const next = new Set(prev);
        next.add(dirPath);
        return next;
      });
      try {
        const res = await api.getWorkspaceFiles(workspaceId, dirPath, threadId);
        if (contextKeyRef.current !== reqContext) return [];
        if (res.kind !== "dir") return [];
        const normalized = normalizeDirEntries(dirPath, res.entries ?? []);
        setEntriesByDir((prev) => ({ ...prev, [dirPath]: normalized }));
        return normalized;
      } finally {
        inFlightDirsRef.current.delete(flightKey);
        setLoadingDirs((prev) => {
          if (!prev.has(dirPath)) return prev;
          const next = new Set(prev);
          next.delete(dirPath);
          return next;
        });
      }
    },
    [api, workspaceId, threadId],
  );

  const fetchGitStatuses = useCallback(async () => {
    if (!api || !workspaceId) return;
    const reqContext = `${workspaceId}:${threadId ?? "ws"}`;
    const [statusRes, diffStatRes] = await Promise.allSettled([
      api.getGitStatus(workspaceId, threadId),
      api.getGitDiffStat(workspaceId, threadId),
    ]);
    if (contextKeyRef.current !== reqContext) return;

    const merged: Record<string, string> = {};
    if (statusRes.status === "fulfilled" && statusRes.value.status) {
      Object.assign(merged, parseGitStatusPorcelain(statusRes.value.status));
    }
    if (diffStatRes.status === "fulfilled") {
      for (const f of diffStatRes.value.files) {
        const cleanPath = f.path.replace(/^\.\//, "");
        if (!cleanPath) continue;
        if (!merged[cleanPath] || f.status) {
          merged[cleanPath] = f.status || merged[cleanPath] || "M";
        }
      }
    }

    setGitStatusMap(merged);
    onGitStatusLoadedRef.current?.(merged);
  }, [api, workspaceId, threadId]);

  const loadRootAndStatus = useCallback(
    async (preserveExpanded = false) => {
      if (!api || !workspaceId) return;
      const reqContext = `${workspaceId}:${threadId ?? "ws"}`;
      setRootLoading(true);
      setRootError(null);

      try {
        const rootEntries = await fetchDirectory(".");
        if (contextKeyRef.current !== reqContext) return;

        if (!preserveExpanded) {
          setEntriesByDir({ ".": rootEntries });
          setExpandedDirs(new Set());
        } else {
          // Refresh currently expanded directories in parallel
          const dirsToReload = Array.from(expandedDirs);
          await Promise.allSettled(dirsToReload.map((d) => fetchDirectory(d)));
        }

        await fetchGitStatuses();
      } catch (err) {
        if (contextKeyRef.current !== reqContext) return;
        const msg =
          err instanceof ApiError
            ? err.status === 503 || err.status === 502
              ? "Runner is offline — unable to browse workspace files."
              : err.message
            : err instanceof Error
              ? err.message
              : "Failed to load workspace files";
        setRootError(msg);
      } finally {
        if (contextKeyRef.current === reqContext) {
          setRootLoading(false);
        }
      }
    },
    [api, workspaceId, threadId, fetchDirectory, fetchGitStatuses, expandedDirs],
  );

  // Reset and reload when workspace or thread changes
  useEffect(() => {
    contextKeyRef.current = contextKey;
    setEntriesByDir({});
    setExpandedDirs(new Set());
    setGitStatusMap({});
    setRootError(null);

    if (!api || !workspaceId) return;

    let cancelled = false;
    setRootLoading(true);
    Promise.all([
      api.getWorkspaceFiles(workspaceId, ".", threadId),
      api.getGitStatus(workspaceId, threadId).catch(() => ({ status: "" })),
      api.getGitDiffStat(workspaceId, threadId).catch(() => ({
        files: [],
        total_added: 0,
        total_removed: 0,
      })),
    ])
      .then(([rootRes, statusRes, diffStatRes]) => {
        if (cancelled) return;
        if (rootRes.kind === "dir") {
          setEntriesByDir({ ".": normalizeDirEntries(".", rootRes.entries ?? []) });
        }
        const merged = parseGitStatusPorcelain(statusRes.status);
        for (const f of diffStatRes.files) {
          const cleanPath = f.path.replace(/^\.\//, "");
          if (cleanPath && f.status) {
            merged[cleanPath] = f.status;
          }
        }
        setGitStatusMap(merged);
        onGitStatusLoadedRef.current?.(merged);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg =
          err instanceof ApiError
            ? err.status === 503 || err.status === 502
              ? "Runner is offline — unable to browse workspace files."
              : err.message
            : err instanceof Error
              ? err.message
              : "Failed to load files";
        setRootError(msg);
      })
      .finally(() => {
        if (!cancelled) setRootLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [api, workspaceId, threadId, contextKey]);

  // Refresh git status badges when parent signals a save/change
  useEffect(() => {
    if (refreshSignal === 0) return;
    void fetchGitStatuses();
  }, [refreshSignal, fetchGitStatuses]);

  // Auto-expand ancestor folders when a file is selected externally
  useEffect(() => {
    if (!selectedPath || !api || !workspaceId) return;
    const clean = selectedPath.replace(/^\.\//, "");
    const parts = clean.split("/");
    if (parts.length <= 1) return;

    const ancestors: string[] = [];
    for (let i = 0; i < parts.length - 1; i++) {
      ancestors.push(parts.slice(0, i + 1).join("/"));
    }

    setExpandedDirs((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const anc of ancestors) {
        if (!next.has(anc)) {
          next.add(anc);
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    for (const anc of ancestors) {
      if (!entriesByDir[anc]) {
        void fetchDirectory(anc);
      }
    }
  }, [selectedPath, api, workspaceId, entriesByDir, fetchDirectory]);

  const toggleDirectory = useCallback(
    async (dirPath: string) => {
      const isExpanded = expandedDirs.has(dirPath);
      if (isExpanded) {
        setExpandedDirs((prev) => {
          const next = new Set(prev);
          next.delete(dirPath);
          return next;
        });
        return;
      }

      setExpandedDirs((prev) => {
        const next = new Set(prev);
        next.add(dirPath);
        return next;
      });

      if (!entriesByDir[dirPath]) {
        try {
          await fetchDirectory(dirPath);
        } catch {
          // Keep empty fallback silently
        }
      }
    },
    [expandedDirs, entriesByDir, fetchDirectory],
  );

  const collapseAll = useCallback(() => {
    setExpandedDirs(new Set());
  }, []);

  // Precompute folders that contain modified/changed descendants
  const dirtyFolderSet = useMemo(() => {
    const folders = new Set<string>();
    for (const filePath of Object.keys(gitStatusMap)) {
      const parts = filePath.split("/");
      for (let i = 1; i < parts.length; i++) {
        folders.add(parts.slice(0, i).join("/"));
      }
    }
    return folders;
  }, [gitStatusMap]);

  // Flat search across all loaded files when filterQuery is non-empty
  const trimmedQuery = filterQuery.trim().toLowerCase();
  const filteredMatches = useMemo(() => {
    if (!trimmedQuery) return null;
    const results: TreeEntry[] = [];
    const seen = new Set<string>();

    for (const list of Object.values(entriesByDir)) {
      for (const entry of list) {
        if (entry.isDir) continue;
        if (!showHidden) {
          const segments = entry.path.split("/");
          if (segments.some((seg) => DEFAULT_HIDDEN_NAMES.has(seg))) continue;
        }
        if (seen.has(entry.path)) continue;
        if (
          entry.name.toLowerCase().includes(trimmedQuery) ||
          entry.path.toLowerCase().includes(trimmedQuery)
        ) {
          seen.add(entry.path);
          results.push(entry);
        }
      }
    }

    return results.sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));
  }, [trimmedQuery, entriesByDir, showHidden]);

  const hiddenCount = useMemo(() => {
    const root = entriesByDir["."] ?? [];
    return root.filter((e) => DEFAULT_HIDDEN_NAMES.has(e.name)).length;
  }, [entriesByDir]);

  const renderDirNodes = (dirPath: string, depth: number): React.ReactNode => {
    const list = entriesByDir[dirPath];
    if (!list) return null;

    const visible = showHidden
      ? list
      : list.filter((entry) => !DEFAULT_HIDDEN_NAMES.has(entry.name));

    if (visible.length === 0 && depth > 0) {
      return (
        <div
          className="py-1 text-[11px] italic text-[#4B5263]"
          style={{ paddingLeft: `${depth * 14 + 26}px` }}
        >
          Empty folder
        </div>
      );
    }

    return visible.map((entry) => {
      const isHiddenItem = DEFAULT_HIDDEN_NAMES.has(entry.name);

      if (entry.isDir) {
        const isOpen = expandedDirs.has(entry.path);
        const isLoading = loadingDirs.has(entry.path);
        const hasChangedChild = dirtyFolderSet.has(entry.path);

        return (
          <div key={entry.path}>
            <button
              type="button"
              onClick={() => void toggleDirectory(entry.path)}
              className={`group flex w-full items-center gap-1.5 rounded-[5px] py-[5px] pr-2 text-left text-[12.5px] transition-colors hover:bg-[#161921] ${
                isHiddenItem ? "text-[#687082]" : "text-[#C9CED8]"
              }`}
              style={{ paddingLeft: `${depth * 14 + 8}px` }}
              title={entry.path}
            >
              <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[#687082]">
                {isLoading ? (
                  <Loader2 className="h-3 w-3 animate-spin text-[#9AA2B1]" />
                ) : isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </span>
              {isOpen ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#9AA2B1]" />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0 text-[#7A8294]" />
              )}
              <span className="min-w-0 flex-1 truncate">{entry.name}/</span>
              {hasChangedChild && !isOpen && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400/80"
                  title="Contains modified files"
                />
              )}
            </button>
            {isOpen && <div>{renderDirNodes(entry.path, depth + 1)}</div>}
          </div>
        );
      }

      const isSelected = selectedPath === entry.path;
      const isDirty = dirtyPaths?.has(entry.path) ?? false;
      const statusBadge = getStatusBadge(gitStatusMap[entry.path]);

      return (
        <button
          key={entry.path}
          type="button"
          onClick={() => onSelectFile(entry.path)}
          className={`group flex w-full items-center gap-1.5 rounded-[5px] py-[5px] pr-2 text-left text-[12.5px] transition-colors ${
            isSelected
              ? "bg-[#1C212E] text-[#E8EAEF]"
              : isHiddenItem
                ? "text-[#687082] hover:bg-[#161921] hover:text-[#9AA2B1]"
                : "text-[#B6BDCB] hover:bg-[#161921] hover:text-[#E8EAEF]"
          }`}
          style={{ paddingLeft: `${depth * 14 + 24}px` }}
          title={entry.path}
        >
          {getFileIcon(entry.name)}
          <span
            className={`min-w-0 flex-1 truncate ${
              statusBadge?.label === "D" ? "line-through opacity-70" : ""
            }`}
          >
            {entry.name}
          </span>
          {isDirty && (
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
              title="Unsaved changes"
            />
          )}
          {statusBadge && (
            <span
              className={`shrink-0 font-mono text-[10.5px] font-semibold tabular-nums ${statusBadge.textClass}`}
              title={statusBadge.title}
            >
              {statusBadge.label}
            </span>
          )}
        </button>
      );
    });
  };

  const rootEntries = entriesByDir["."] ?? [];

  return (
    <div className="flex h-full flex-col bg-[#0F1116] select-none">
      {/* Explorer Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/[0.065] px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <FolderTree className="h-3.5 w-3.5 shrink-0 text-[#687082]" />
          <span className="truncate text-[11px] font-semibold tracking-wider text-[#9AA2B1] uppercase">
            File Explorer
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => setShowHidden((v) => !v)}
            className={`flex h-6 w-6 items-center justify-center rounded text-[#687082] transition-colors hover:bg-[#161921] hover:text-[#E8EAEF] ${
              showHidden ? "bg-[#161921] text-[#E8EAEF]" : ""
            }`}
            title={showHidden ? "Hide .git, node_modules, .worktrees" : "Show hidden directories"}
            aria-label="Toggle hidden files"
          >
            {showHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={collapseAll}
            className="flex h-6 w-6 items-center justify-center rounded text-[#687082] transition-colors hover:bg-[#161921] hover:text-[#E8EAEF]"
            title="Collapse all folders"
            aria-label="Collapse all folders"
          >
            <ChevronsDownUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void loadRootAndStatus(true)}
            disabled={rootLoading}
            className="flex h-6 w-6 items-center justify-center rounded text-[#687082] transition-colors hover:bg-[#161921] hover:text-[#E8EAEF] disabled:opacity-40"
            title="Refresh file tree & git status"
            aria-label="Refresh files"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${rootLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Compact Filter Input */}
      <div className="shrink-0 border-b border-white/[0.065] px-2.5 py-2">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#687082]" />
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter loaded files..."
            className="h-7 w-full rounded-[6px] border border-white/[0.065] bg-[#0B0D11] pr-6 pl-7 text-[12px] text-[#E8EAEF] placeholder-[#586070] transition-colors focus:border-[#3B82F6]/55 focus:outline-none"
          />
          {filterQuery && (
            <button
              type="button"
              onClick={() => setFilterQuery("")}
              className="absolute right-1.5 flex h-4 w-4 items-center justify-center rounded text-[#687082] hover:text-[#E8EAEF]"
              aria-label="Clear filter"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Tree Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {rootLoading && rootEntries.length === 0 ? (
          <div className="space-y-1.5 px-2 py-2">
            {[72, 56, 84, 64, 76, 48].map((w, idx) => (
              <div
                key={idx}
                className="h-5 animate-pulse rounded bg-white/[0.04]"
                style={{ width: `${w}%` }}
              />
            ))}
          </div>
        ) : rootError ? (
          <div className="mx-1.5 my-2 rounded-md border border-red-500/25 bg-red-500/[0.07] p-2.5 text-[11.5px]">
            <div className="flex items-start gap-2 text-red-300">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
              <span className="leading-snug">{rootError}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadRootAndStatus(false)}
              className="mt-2 inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161921] px-2 py-1 text-[11px] font-medium text-[#E8EAEF] transition-colors hover:bg-[#1C202A]"
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </button>
          </div>
        ) : filteredMatches ? (
          filteredMatches.length === 0 ? (
            <div className="px-3 py-6 text-center text-[11.5px] text-[#687082]">
              No loaded files match &ldquo;{filterQuery.trim()}&rdquo;
            </div>
          ) : (
            <div className="space-y-0.5">
              {filteredMatches.map((entry) => {
                const isSelected = selectedPath === entry.path;
                const isDirty = dirtyPaths?.has(entry.path) ?? false;
                const statusBadge = getStatusBadge(gitStatusMap[entry.path]);
                const slashIdx = entry.path.lastIndexOf("/");
                const dirPart = slashIdx >= 0 ? entry.path.slice(0, slashIdx) : "";

                return (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={() => onSelectFile(entry.path)}
                    className={`flex w-full items-center gap-1.5 rounded-[5px] px-2 py-1.5 text-left transition-colors ${
                      isSelected
                        ? "bg-[#1C212E] text-[#E8EAEF]"
                        : "text-[#B6BDCB] hover:bg-[#161921] hover:text-[#E8EAEF]"
                    }`}
                    title={entry.path}
                  >
                    {getFileIcon(entry.name)}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] leading-tight">{entry.name}</div>
                      {dirPart && (
                        <div className="truncate font-mono text-[10px] text-[#5E6677]">
                          {dirPart}
                        </div>
                      )}
                    </div>
                    {isDirty && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                    )}
                    {statusBadge && (
                      <span
                        className={`shrink-0 font-mono text-[10.5px] font-semibold tabular-nums ${statusBadge.textClass}`}
                      >
                        {statusBadge.label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )
        ) : rootEntries.length === 0 ? (
          <div className="px-3 py-8 text-center text-[12px] text-[#687082]">
            Workspace directory is empty
          </div>
        ) : (
          <div className="space-y-[1px]">{renderDirNodes(".", 0)}</div>
        )}
      </div>

      {/* Subtle Footer Toggle for Hidden Dirs */}
      {hiddenCount > 0 && (
        <div className="flex h-7 shrink-0 items-center justify-between border-t border-white/[0.065] px-2.5 text-[10.5px] text-[#687082]">
          <button
            type="button"
            onClick={() => setShowHidden((v) => !v)}
            className="inline-flex items-center gap-1.5 transition-colors hover:text-[#C9CED8]"
          >
            {showHidden ? "Showing hidden dirs" : `Show hidden (${hiddenCount})`}
          </button>
          {Object.keys(gitStatusMap).length > 0 && (
            <span className="font-mono tabular-nums text-[#7A8294]">
              {Object.keys(gitStatusMap).length} changed
            </span>
          )}
        </div>
      )}
    </div>
  );
};
