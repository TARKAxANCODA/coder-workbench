import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Columns2,
  Copy,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitMerge,
  Layers,
  Loader2,
  RefreshCw,
  Rows2,
  Send,
  Sparkles,
  WifiOff,
  X,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { inferLanguageFromPath, initMonaco, WORKBENCH_MONACO_THEME } from "../../lib/monaco";
import type {
  BlockContribution,
  DiffFileStat,
  DiffStatResp,
  HunkAction,
  SwarmFileOwnership,
  WorktreeMergeResp,
} from "../../lib/types";
import { useWorkbench } from "../../state/store";
import { BlockDiffReviewer, type DiffHunkBlock } from "./BlockDiffReviewer";

initMonaco();

export interface DiffsReviewViewProps {
  onDiffCountChange?: (count: number) => void;
}

interface ParsedHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: string[];
}

interface ResolvedDiffContent {
  mode: "monaco" | "unified-fallback" | "empty-staged";
  original: string;
  modified: string;
  rawDiff: string;
  fallbackReason?: string;
}

function getBasename(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx >= 0 ? filePath.slice(idx + 1) : filePath;
}

function getDirname(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx >= 0 ? filePath.slice(0, idx) : "";
}

function getStatusBadgeMeta(status: string): {
  label: string;
  badgeClass: string;
  title: string;
} {
  switch (status) {
    case "A":
      return {
        label: "A",
        badgeClass: "border-emerald-500/30 bg-emerald-500/12 text-emerald-400",
        title: "Added",
      };
    case "D":
      return {
        label: "D",
        badgeClass: "border-red-500/30 bg-red-500/12 text-red-400",
        title: "Deleted",
      };
    case "?":
      return {
        label: "?",
        badgeClass: "border-sky-500/30 bg-sky-500/12 text-sky-400",
        title: "Untracked",
      };
    case "R":
      return {
        label: "R",
        badgeClass: "border-indigo-500/30 bg-indigo-500/12 text-indigo-400",
        title: "Renamed",
      };
    default:
      return {
        label: status || "M",
        badgeClass: "border-amber-500/30 bg-amber-500/12 text-amber-400",
        title: "Modified",
      };
  }
}

function parseUnifiedDiffHunks(unifiedDiff: string): ParsedHunk[] {
  const hunks: ParsedHunk[] = [];
  const rawLines = unifiedDiff.replace(/\r\n/g, "\n").split("\n");
  const headerRe = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

  let i = 0;
  while (i < rawLines.length) {
    const match = headerRe.exec(rawLines[i]);
    if (!match) {
      i++;
      continue;
    }

    const oldStart = Number(match[1]);
    const oldCount = match[2] !== undefined ? Number(match[2]) : 1;
    const newStart = Number(match[3]);
    const newCount = match[4] !== undefined ? Number(match[4]) : 1;

    i++;
    const lines: string[] = [];
    let oldSeen = 0;
    let newSeen = 0;

    while (i < rawLines.length) {
      const line = rawLines[i];
      if (line.startsWith("@@ ") || line.startsWith("diff --git ")) {
        break;
      }
      if (line.startsWith("\\ No newline at end of file")) {
        lines.push(line);
        i++;
        continue;
      }
      if (oldSeen >= oldCount && newSeen >= newCount) {
        break;
      }

      if (line.startsWith("+")) {
        lines.push(line);
        newSeen++;
      } else if (line.startsWith("-")) {
        lines.push(line);
        oldSeen++;
      } else if (line.startsWith(" ") || line === "") {
        lines.push(line === "" ? " " : line);
        oldSeen++;
        newSeen++;
      } else {
        break;
      }
      i++;
    }

    hunks.push({ oldStart, oldCount, newStart, newCount, lines });
  }

  return hunks;
}

function extractLinesFromHunks(hunks: ParsedHunk[], side: "original" | "modified"): string {
  const out: string[] = [];
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith("\\ No newline")) continue;
      if (side === "original") {
        if (line.startsWith("-") || line.startsWith(" ")) {
          out.push(line.slice(1));
        }
      } else {
        if (line.startsWith("+") || line.startsWith(" ")) {
          out.push(line.slice(1));
        }
      }
    }
  }
  return out.join("\n");
}

function reconstructOriginalFromDiff(
  modifiedContent: string,
  unifiedDiff: string,
): { ok: boolean; original: string } {
  const hunks = parseUnifiedDiffHunks(unifiedDiff);
  if (hunks.length === 0) {
    return { ok: false, original: "" };
  }

  const normalizedMod = modifiedContent.replace(/\r\n/g, "\n");
  const modEndsWithNewline = normalizedMod.endsWith("\n");
  const modLines =
    normalizedMod.length === 0
      ? []
      : (modEndsWithNewline ? normalizedMod.slice(0, -1) : normalizedMod).split("\n");

  const origLines: string[] = [];
  let modCursor = 0;
  let origNoTrailingNewline = !modEndsWithNewline;

  for (const hunk of hunks) {
    const targetModIdx = hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1;
    if (targetModIdx < modCursor || targetModIdx > modLines.length) {
      return { ok: false, original: "" };
    }

    for (let idx = modCursor; idx < targetModIdx; idx++) {
      origLines.push(modLines[idx]);
    }
    modCursor = targetModIdx;

    let lastPrefix: "+" | "-" | " " | null = null;
    for (const line of hunk.lines) {
      if (line.startsWith("\\ No newline at end of file")) {
        if (lastPrefix === "-") {
          origNoTrailingNewline = true;
        } else if (lastPrefix === "+") {
          origNoTrailingNewline = false;
        }
        continue;
      }

      if (line.startsWith("+")) {
        const expected = line.slice(1);
        if (modCursor >= modLines.length || modLines[modCursor] !== expected) {
          return { ok: false, original: "" };
        }
        modCursor++;
        lastPrefix = "+";
      } else if (line.startsWith("-")) {
        origLines.push(line.slice(1));
        lastPrefix = "-";
      } else {
        const expected = line.startsWith(" ") ? line.slice(1) : "";
        if (modCursor >= modLines.length || modLines[modCursor] !== expected) {
          return { ok: false, original: "" };
        }
        origLines.push(expected);
        modCursor++;
        lastPrefix = " ";
      }
    }
  }

  for (let idx = modCursor; idx < modLines.length; idx++) {
    origLines.push(modLines[idx]);
  }

  const joined = origLines.join("\n");
  const original =
    origLines.length > 0 && !origNoTrailingNewline ? `${joined}\n` : joined;

  return { ok: true, original };
}

function resolveDiffSides(params: {
  fileStat: DiffFileStat | null;
  unifiedDiff: string;
  currentContent: string | null;
  staged: boolean;
}): ResolvedDiffContent {
  const { fileStat, unifiedDiff, currentContent, staged } = params;
  const trimmedDiff = unifiedDiff.trim();
  const status = fileStat?.status ?? "M";

  const isBinary =
    trimmedDiff.includes("GIT binary patch") ||
    /^Binary files .* differ$/m.test(trimmedDiff);
  if (isBinary) {
    return {
      mode: "unified-fallback",
      original: "",
      modified: "",
      rawDiff: unifiedDiff,
      fallbackReason: "Binary file diff",
    };
  }

  const isAdded =
    status === "A" ||
    status === "?" ||
    /^new file mode /m.test(trimmedDiff) ||
    /^--- \/dev\/null$/m.test(trimmedDiff);

  const isDeleted =
    status === "D" ||
    /^deleted file mode /m.test(trimmedDiff) ||
    /^\+\+\+ \/dev\/null$/m.test(trimmedDiff);

  if (staged && trimmedDiff === "") {
    return {
      mode: "empty-staged",
      original: "",
      modified: "",
      rawDiff: "",
    };
  }

  if (isAdded) {
    const hunks = parseUnifiedDiffHunks(unifiedDiff);
    const modified =
      currentContent !== null
        ? currentContent
        : extractLinesFromHunks(hunks, "modified");
    return {
      mode: "monaco",
      original: "",
      modified,
      rawDiff: unifiedDiff,
    };
  }

  if (isDeleted) {
    const hunks = parseUnifiedDiffHunks(unifiedDiff);
    const original = extractLinesFromHunks(hunks, "original");
    return {
      mode: "monaco",
      original,
      modified: "",
      rawDiff: unifiedDiff,
    };
  }

  if (trimmedDiff === "") {
    const content = currentContent ?? "";
    return {
      mode: "monaco",
      original: content,
      modified: content,
      rawDiff: "",
    };
  }

  if (currentContent !== null) {
    const reconstructed = reconstructOriginalFromDiff(currentContent, unifiedDiff);
    if (reconstructed.ok) {
      return {
        mode: "monaco",
        original: reconstructed.original,
        modified: currentContent,
        rawDiff: unifiedDiff,
      };
    }
  }

  return {
    mode: "unified-fallback",
    original: "",
    modified: "",
    rawDiff: unifiedDiff,
    fallbackReason: staged
      ? "Showing staged patch (working tree contains additional unstaged edits)"
      : "Showing unified patch",
  };
}

const UnifiedPatchFallback: React.FC<{ diffText: string; reason?: string }> = ({
  diffText,
  reason,
}) => {
  const lines = useMemo(() => diffText.replace(/\r\n/g, "\n").split("\n"), [diffText]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#0B0D11]">
      {reason && (
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.065] bg-[#11141C] px-3 py-1.5 text-[11px] text-[#9AA2B1]">
          <span>{reason}</span>
          <span className="font-mono text-[10px] uppercase text-[#687082]">Unified Patch</span>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto font-mono text-[12.5px] leading-[20px]">
        {lines.map((line, idx) => {
          let rowClass = "text-[#C9CED8]";
          if (line.startsWith("@@")) {
            rowClass = "bg-blue-500/[0.08] text-blue-300";
          } else if (line.startsWith("+") && !line.startsWith("+++")) {
            rowClass = "bg-emerald-500/[0.09] text-emerald-300";
          } else if (line.startsWith("-") && !line.startsWith("---")) {
            rowClass = "bg-red-500/[0.1] text-red-300";
          } else if (
            line.startsWith("diff --git") ||
            line.startsWith("index ") ||
            line.startsWith("---") ||
            line.startsWith("+++")
          ) {
            rowClass = "text-[#687082]";
          }

          return (
            <div key={idx} className={`flex min-w-max px-3 ${rowClass}`}>
              <span className="mr-4 w-8 shrink-0 select-none text-right text-[11px] tabular-nums text-[#4A5264]">
                {idx + 1}
              </span>
              <span className="whitespace-pre">{line || " "}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const DiffsReviewView: React.FC<DiffsReviewViewProps> = ({ onDiffCountChange }) => {
  const {
    api,
    me,
    activeWorkspace,
    activeThread,
    selectedDiffPath,
    setSelectedDiffPath,
    openFileInSource,
    openFileInDiffs,
    inspectThread,
    setActiveView,
    dispatchPrompt,
    refreshThreads,
    pushToast,
    openRunnerModal,
  } = useWorkbench();

  const [diffStat, setDiffStat] = useState<DiffStatResp>({
    files: [],
    total_added: 0,
    total_removed: 0,
  });
  const [statLoading, setStatLoading] = useState(false);
  const [statError, setStatError] = useState<string | null>(null);

  const [staged, setStaged] = useState(false);
  const [viewMode, setViewMode] = useState<"blocks" | "side-by-side" | "unified">("blocks");
  const [selectedFile, setSelectedFile] = useState<string | null>(null);

  const [resolvedDiff, setResolvedDiff] = useState<ResolvedDiffContent | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [contributions, setContributions] = useState<BlockContribution[]>([]);
  const [swarmCollisionsByPath, setSwarmCollisionsByPath] = useState<
    Record<string, SwarmFileOwnership>
  >({});
  const [busyHunkKey, setBusyHunkKey] = useState<string | null>(null);
  const [appliedToTargetKeys, setAppliedToTargetKeys] = useState<Record<string, boolean>>({});
  const reviewInputRef = useRef<HTMLInputElement | null>(null);

  // Merge worktree options & outcome state
  const [mergePopoverOpen, setMergePopoverOpen] = useState(false);
  const [merging, setMerging] = useState(false);
  const [mergeResult, setMergeResult] = useState<WorktreeMergeResp | null>(null);
  const [targetBranch, setTargetBranch] = useState("main");
  const [squashMerge, setSquashMerge] = useState(false);
  const [removeWorktree, setRemoveWorktree] = useState(false);
  const [autoCommit, setAutoCommit] = useState(true);
  const [commitMessage, setCommitMessage] = useState("");
  const [copiedSha, setCopiedSha] = useState(false);
  const [resolvingConflicts, setResolvingConflicts] = useState(false);
  const [showRawMergeOutput, setShowRawMergeOutput] = useState(false);

  // Bottom quick-review bar
  const [reviewComment, setReviewComment] = useState("");
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  const mergePopoverRef = useRef<HTMLDivElement | null>(null);
  const onDiffCountChangeRef = useRef(onDiffCountChange);
  onDiffCountChangeRef.current = onDiffCountChange;
  const selectedDiffPathRef = useRef(selectedDiffPath);
  selectedDiffPathRef.current = selectedDiffPath;
  const selectedFileRef = useRef<string | null>(selectedFile);
  selectedFileRef.current = selectedFile;
  const diffStatFilesRef = useRef<DiffFileStat[]>(diffStat.files);
  diffStatFilesRef.current = diffStat.files;
  const diffReqSeqRef = useRef(0);

  const activeWorkspaceId = activeWorkspace?.id ?? "";
  const activeThreadId = activeThread?.id;
  const contextKey = `${activeWorkspaceId}:${activeThreadId ?? "shared"}`;
  const contextKeyRef = useRef(contextKey);
  contextKeyRef.current = contextKey;

  // Keep target branch synced with active workspace default branch
  useEffect(() => {
    setTargetBranch(activeWorkspace?.default_branch || "main");
    setMergeResult(null);
    setShowRawMergeOutput(false);
  }, [activeWorkspaceId, activeWorkspace?.default_branch, activeThreadId]);

  // Close merge options popover on Escape or outside click
  useEffect(() => {
    if (!mergePopoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMergePopoverOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (mergePopoverRef.current && !mergePopoverRef.current.contains(e.target as Node)) {
        setMergePopoverOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [mergePopoverOpen]);

  const fetchDiffStat = useCallback(async () => {
    if (!api || !activeWorkspaceId) {
      setDiffStat({ files: [], total_added: 0, total_removed: 0 });
      onDiffCountChangeRef.current?.(0);
      return;
    }

    const reqContext = contextKeyRef.current;
    setStatLoading(true);
    setStatError(null);

    try {
      const stat = await api.getGitDiffStat(activeWorkspaceId, activeThreadId);
      if (contextKeyRef.current !== reqContext) return;

      setDiffStat(stat);
      onDiffCountChangeRef.current?.(stat.files.length);

      setSelectedFile((curr) => {
        const externalPath = selectedDiffPathRef.current;
        if (externalPath && stat.files.some((f) => f.path === externalPath)) {
          return externalPath;
        }
        if (curr && stat.files.some((f) => f.path === curr)) {
          return curr;
        }
        return stat.files[0]?.path ?? null;
      });
    } catch (err) {
      if (contextKeyRef.current !== reqContext) return;
      const msg =
        err instanceof ApiError
          ? err.status === 503 || err.status === 502
            ? "Runner is offline — unable to inspect git diffs."
            : err.message
          : err instanceof Error
            ? err.message
            : "Failed to load git diff statistics";
      setStatError(msg);
      setDiffStat({ files: [], total_added: 0, total_removed: 0 });
      onDiffCountChangeRef.current?.(0);
    } finally {
      if (contextKeyRef.current === reqContext) {
        setStatLoading(false);
      }
    }
  }, [api, activeWorkspaceId, activeThreadId]);

  // Initial & context-change fetch of changed files
  useEffect(() => {
    setSelectedFile(selectedDiffPathRef.current ?? null);
    setResolvedDiff(null);
    void fetchDiffStat();
  }, [contextKey, fetchDiffStat]);

  // Sync when selectedDiffPath updates externally (e.g. clicking FileDiffData in Agent Chat)
  useEffect(() => {
    if (!selectedDiffPath) return;
    if (selectedDiffPath !== selectedFileRef.current) {
      setSelectedFile(selectedDiffPath);
      if (!diffStatFilesRef.current.some((f) => f.path === selectedDiffPath)) {
        void fetchDiffStat();
      }
    }
  }, [selectedDiffPath, fetchDiffStat]);

  const selectedFileStat = useMemo(
    () => diffStat.files.find((f) => f.path === selectedFile) ?? null,
    [diffStat.files, selectedFile],
  );

  // Fetch diff + current file content for the selected file
  const fetchSelectedFileDiff = useCallback(async () => {
    if (!api || !activeWorkspaceId || !selectedFile) {
      setResolvedDiff(null);
      setDiffError(null);
      return;
    }

    const reqId = ++diffReqSeqRef.current;
    setDiffLoading(true);
    setDiffError(null);

    try {
      const [diffResp, fileResp, provResp] = await Promise.all([
        api.getGitDiff(activeWorkspaceId, {
          path: selectedFile,
          staged,
          threadId: activeThreadId,
        }),
        api
          .getWorkspaceFiles(activeWorkspaceId, selectedFile, activeThreadId)
          .catch(() => null),
        api
          .getGitProvenance(activeWorkspaceId, selectedFile, activeThreadId)
          .catch(() => [] as BlockContribution[]),
      ]);

      if (diffReqSeqRef.current !== reqId) return;

      const currentContent =
        fileResp && fileResp.kind === "file" ? (fileResp.content ?? "") : null;

      const resolved = resolveDiffSides({
        fileStat: selectedFileStat,
        unifiedDiff: diffResp.diff ?? "",
        currentContent,
        staged,
      });

      setResolvedDiff(resolved);
      setContributions(provResp);
    } catch (err) {
      if (diffReqSeqRef.current !== reqId) return;
      const msg =
        err instanceof ApiError
          ? err.status === 503 || err.status === 502
            ? "Runner is offline — unable to fetch diff."
            : err.message
          : err instanceof Error
            ? err.message
            : "Failed to load file diff";
      setDiffError(msg);
      setResolvedDiff(null);
    } finally {
      if (diffReqSeqRef.current === reqId) {
        setDiffLoading(false);
      }
    }
  }, [api, activeWorkspaceId, activeThreadId, selectedFile, selectedFileStat, staged]);

  useEffect(() => {
    void fetchSelectedFileDiff();
  }, [fetchSelectedFileDiff]);

  // Fetch Swarm File-Collision Radar metadata whenever inspecting a swarm thread
  useEffect(() => {
    if (!api || !activeThread?.swarm_id) {
      setSwarmCollisionsByPath({});
      return;
    }
    let cancelled = false;
    void api
      .getSwarmCollisions(activeThread.swarm_id)
      .then((res) => {
        if (cancelled) return;
        const map: Record<string, SwarmFileOwnership> = {};
        for (const f of res.files) {
          if (f.collision) map[f.path] = f;
        }
        setSwarmCollisionsByPath(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api, activeThread?.swarm_id, diffStat.files.length]);

  // Surgical per-block stage / unstage / revert / accept-to-target handler
  const handleHunkAction = useCallback(
    async (blockKey: string, action: HunkAction, patch: string) => {
      if (!api || !activeWorkspaceId || !selectedFile || busyHunkKey) return;
      setBusyHunkKey(`${blockKey}:${action}`);
      try {
        const res = await api.applyGitHunk(activeWorkspaceId, {
          thread_id: activeThreadId,
          path: selectedFile,
          action,
          patch,
        });
        if (!res.applied) {
          pushToast({
            kind: "warning",
            title:
              action === "accept_to_target"
                ? `Block conflicted on ${targetBranch}`
                : `Could not ${action} block`,
            detail: res.output || "Hunk context no longer matches cleanly.",
          });
          return;
        }
        if (action === "accept_to_target") {
          setAppliedToTargetKeys((prev) => ({ ...prev, [blockKey]: true }));
          pushToast({
            kind: "success",
            title: `Block accepted → ${targetBranch}`,
            detail: `${selectedFile} updated cleanly on ${targetBranch}.`,
          });
        } else {
          pushToast({
            kind: "success",
            title:
              action === "stage"
                ? "Block staged"
                : action === "unstage"
                  ? "Block unstaged"
                  : "Block rejected & reverted",
            detail: selectedFile,
          });
          await Promise.all([fetchDiffStat(), fetchSelectedFileDiff()]);
        }
      } catch (err) {
        pushToast({
          kind: "error",
          title: `Block ${action} failed`,
          detail: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setBusyHunkKey(null);
      }
    },
    [
      api,
      activeWorkspaceId,
      activeThreadId,
      selectedFile,
      busyHunkKey,
      targetBranch,
      pushToast,
      fetchDiffStat,
      fetchSelectedFileDiff,
    ],
  );

  const handleAskAgentAboutBlock = useCallback(
    (block: DiffHunkBlock, contributor: BlockContribution | null) => {
      if (!selectedFile) return;
      const lineRange = `L${block.newStart}-${block.newStart + Math.max(block.newCount - 1, 0)}`;
      const who = contributor ? ` (${contributor.thread_title})` : "";
      setReviewComment(`[Block #${block.index + 1} ${lineRange} in ${selectedFile}${who}] `);
      window.setTimeout(() => reviewInputRef.current?.focus(), 20);
    },
    [selectedFile],
  );

  const handleSelectFile = useCallback(
    (filePath: string) => {
      setSelectedFile(filePath);
      setSelectedDiffPath(filePath);
    },
    [setSelectedDiffPath],
  );

  const handleMergeWorktree = useCallback(async () => {
    if (!api || !activeWorkspace || !activeThread || merging) return;

    setMerging(true);
    setMergePopoverOpen(false);
    setShowRawMergeOutput(false);

    try {
      const res = await api.mergeThreadWorktree(activeWorkspace.id, activeThread.id, {
        target_branch: targetBranch.trim() || activeWorkspace.default_branch || "main",
        auto_commit: autoCommit,
        commit_message: commitMessage.trim() || undefined,
        squash: squashMerge,
        remove_worktree: removeWorktree,
      });

      setMergeResult(res);

      if (res.merged) {
        pushToast({
          kind: "success",
          title: `Merged into ${res.target_branch}`,
          detail: res.commit_sha ? `Commit ${res.commit_sha.slice(0, 8)}` : "Worktree merged cleanly.",
        });
        await Promise.allSettled([fetchDiffStat(), refreshThreads(activeWorkspace.id)]);
      } else {
        pushToast({
          kind: "warning",
          title: `Merge conflict into ${res.target_branch}`,
          detail: `${res.conflicts?.length ?? 0} conflicting file(s). Target branch safely preserved.`,
        });
      }
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Worktree merge failed",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setMerging(false);
    }
  }, [
    api,
    activeWorkspace,
    activeThread,
    merging,
    targetBranch,
    autoCommit,
    commitMessage,
    squashMerge,
    removeWorktree,
    pushToast,
    fetchDiffStat,
    refreshThreads,
  ]);

  const handleAskAgentResolveConflicts = useCallback(async () => {
    if (!activeThread || !mergeResult || mergeResult.merged || resolvingConflicts) return;

    const conflicts = mergeResult.conflicts ?? [];
    const target = mergeResult.target_branch || targetBranch || "main";
    const source = activeThread.git_branch || "the current worktree branch";

    setResolvingConflicts(true);
    try {
      const prompt = [
        `Merging \`${source}\` into \`${target}\` failed with git merge conflicts (the merge into \`${target}\` was cleanly aborted).`,
        conflicts.length > 0
          ? `\nConflicting files:\n${conflicts.map((c) => `- \`${c}\``).join("\n")}`
          : "",
        mergeResult.output ? `\nGit output:\n\`\`\`\n${mergeResult.output.slice(0, 2000)}\n\`\`\`` : "",
        `\nPlease merge or rebase \`${target}\` into this worktree branch (\`${source}\`), resolve every conflict carefully while preserving both sets of changes, run relevant checks/tests, and let me know when the branch is clean and ready to merge.`,
      ]
        .filter(Boolean)
        .join("\n");

      const delivery = activeThread.state === "working" ? "steer" : "queue";
      const res = await dispatchPrompt(activeThread.id, prompt, { delivery });
      if (res) {
        pushToast({
          kind: "info",
          title: "Conflict resolution dispatched",
          detail: `${activeThread.title} is resolving ${conflicts.length || "merge"} conflict(s).`,
        });
      }
    } finally {
      setResolvingConflicts(false);
    }
  }, [activeThread, mergeResult, resolvingConflicts, targetBranch, dispatchPrompt, pushToast]);

  const handleCopySha = useCallback(async (sha: string) => {
    try {
      await navigator.clipboard.writeText(sha);
      setCopiedSha(true);
      window.setTimeout(() => setCopiedSha(false), 1800);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts
    }
  }, []);

  const handleReviewSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const text = reviewComment.trim();
      if (!text || reviewSubmitting) return;

      if (!activeThread) {
        pushToast({
          kind: "warning",
          title: "No active agent thread",
          detail: "Select a thread to send diff review feedback.",
        });
        return;
      }

      setReviewSubmitting(true);
      try {
        const header = selectedFile
          ? `Diff review feedback on \`${selectedFile}\` (${staged ? "staged" : "unstaged"} changes):`
          : "Diff review feedback on the current changes:";
        const prompt = `${header}\n${text}\n\nPlease apply the requested changes cleanly.`;

        const delivery = activeThread.state === "working" ? "steer" : "queue";
        const res = await dispatchPrompt(activeThread.id, prompt, { delivery });
        if (res) {
          setReviewComment("");
          pushToast({
            kind: "success",
            title: delivery === "steer" ? "Review steered to agent" : "Review changes requested",
            detail: selectedFile
              ? `${getBasename(selectedFile)} → ${activeThread.title}`
              : activeThread.title,
          });
        }
      } finally {
        setReviewSubmitting(false);
      }
    },
    [reviewComment, reviewSubmitting, activeThread, selectedFile, staged, dispatchPrompt, pushToast],
  );

  const activeTierLabel = useMemo(() => {
    if (!activeThread) return null;
    const tier = me?.tiers.find((t) => t.slug === activeThread.selected_tier_slug);
    const tierName = tier?.display_name ?? activeThread.selected_tier_slug;
    const modelName = activeThread.selected_model || tier?.default_model || "";
    return modelName ? `${tierName} · ${modelName}` : tierName;
  }, [activeThread, me?.tiers]);

  if (!activeWorkspace) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[#0B0D11] p-6 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/[0.08] bg-[#141720] text-[#9AA2B1]">
          <FolderOpen className="h-5 w-5" />
        </div>
        <h2 className="mt-3 text-[14px] font-medium text-[#E8EAEF]">No workspace selected</h2>
        <p className="mt-1 max-w-sm text-[12px] text-[#687082]">
          Attach a workspace to review side-by-side diffs and merge isolated agent worktrees safely.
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

  const sourceBranch = activeThread?.git_branch || activeWorkspace.default_branch || "HEAD";
  const effectiveTargetBranch = targetBranch.trim() || activeWorkspace.default_branch || "main";
  const canMergeWorktree = Boolean(
    activeThread && (activeThread.worktree_mode === "worktree" || activeThread.git_branch),
  );
  const runnerOffline = activeWorkspace.runner_status === "offline";
  const selectedLanguage = selectedFile ? inferLanguageFromPath(selectedFile) : "plaintext";

  return (
    <div className="flex h-full w-full min-w-0 overflow-hidden bg-[#0B0D11]">
      {/* Left Changed Files Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-white/[0.065] bg-[#0F1116]">
        {/* Header */}
        <div className="shrink-0 border-b border-white/[0.065] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[11px] font-semibold tracking-wider text-[#9AA2B1] uppercase">
                Changed Files ({diffStat.files.length})
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {(diffStat.total_added > 0 || diffStat.total_removed > 0) && (
                <span className="font-mono text-[11px] tabular-nums">
                  <span className="text-emerald-400">+{diffStat.total_added}</span>{" "}
                  <span className="text-red-400">-{diffStat.total_removed}</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => void fetchDiffStat()}
                disabled={statLoading}
                className="flex h-6 w-6 items-center justify-center rounded text-[#687082] transition-colors hover:bg-[#161921] hover:text-[#E8EAEF] disabled:opacity-40"
                title="Refresh changed files"
                aria-label="Refresh diffs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${statLoading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          {/* Unstaged / Staged Segmented Toggle */}
          <div className="mt-2 grid grid-cols-2 rounded-md border border-white/[0.065] bg-[#0B0D11] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setStaged(false)}
              className={`rounded-[4px] py-1 font-medium transition-colors ${
                !staged
                  ? "bg-[#161921] text-[#E8EAEF]"
                  : "text-[#687082] hover:text-[#9AA2B1]"
              }`}
            >
              Unstaged
            </button>
            <button
              type="button"
              onClick={() => setStaged(true)}
              className={`rounded-[4px] py-1 font-medium transition-colors ${
                staged
                  ? "bg-[#161921] text-[#E8EAEF]"
                  : "text-[#687082] hover:text-[#9AA2B1]"
              }`}
            >
              Staged
            </button>
          </div>
        </div>

        {/* File Rows */}
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
          {statLoading && diffStat.files.length === 0 ? (
            <div className="space-y-1.5 px-2 py-2">
              {[82, 68, 76, 62].map((w, idx) => (
                <div
                  key={idx}
                  className="h-8 animate-pulse rounded bg-white/[0.04]"
                  style={{ width: `${w}%` }}
                />
              ))}
            </div>
          ) : statError ? (
            <div className="mx-1.5 my-2 rounded-md border border-red-500/25 bg-red-500/[0.07] p-2.5 text-[11.5px]">
              <div className="flex items-start gap-2 text-red-300">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                <span className="leading-snug">{statError}</span>
              </div>
              <button
                type="button"
                onClick={() => void fetchDiffStat()}
                className="mt-2 inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161921] px-2 py-1 text-[11px] font-medium text-[#E8EAEF] hover:bg-[#1C202A]"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            </div>
          ) : diffStat.files.length === 0 ? (
            <div className="px-3 py-8 text-center text-[11.5px] text-[#687082]">
              No pending file changes
            </div>
          ) : (
            <div className="space-y-0.5">
              {diffStat.files.map((file) => {
                const isSelected = file.path === selectedFile;
                const badge = getStatusBadgeMeta(file.status);
                const basename = getBasename(file.path);
                const dir = getDirname(file.path);

                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => handleSelectFile(file.path)}
                    title={file.path}
                    className={`group flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors ${
                      isSelected
                        ? "bg-[#1C212E] text-[#E8EAEF]"
                        : "text-[#B6BDCB] hover:bg-[#161921] hover:text-[#E8EAEF]"
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border font-mono text-[10px] font-semibold ${badge.badgeClass}`}
                      title={badge.title}
                    >
                      {badge.label}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`truncate text-[12px] leading-tight ${
                            file.status === "D" ? "line-through opacity-75" : ""
                          }`}
                        >
                          {basename}
                        </span>
                        {swarmCollisionsByPath[file.path] && (
                          <span
                            title={`Collision: ${swarmCollisionsByPath[file.path].contributors.map((c) => c.title).join(", ")}`}
                            className="shrink-0 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-1 py-0 font-mono text-[9px] font-semibold text-[#FCD34D]"
                          >
                            !
                          </span>
                        )}
                      </div>
                      {dir && (
                        <div className="truncate font-mono text-[10px] text-[#5E6677]">{dir}</div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1 font-mono text-[10.5px] tabular-nums">
                      <span className="text-emerald-400">+{file.added}</span>
                      <span className="text-red-400">-{file.removed}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Right Diff Reviewer Stage */}
      <section className="flex min-w-0 flex-1 flex-col bg-[#0B0D11]">
        {/* Offline Runner Notice */}
        {runnerOffline && (
          <div className="flex shrink-0 items-center gap-2 border-b border-amber-500/25 bg-amber-500/[0.08] px-3 py-1.5 text-[11.5px] text-amber-300">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              Runner for <span className="font-medium text-amber-200">{activeWorkspace.name}</span>{" "}
              is offline. Diff loading and worktree merges require an online runner.
            </span>
          </div>
        )}

        {/* Top Action Bar */}
        <div className="flex min-h-[42px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.065] bg-[#0F1116] px-3 py-1.5">
          {/* Left: Branch Transfer Pill */}
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161921] px-2.5 py-1 font-mono text-[11px] text-[#E8EAEF]"
              title={`Merge ${sourceBranch} into ${effectiveTargetBranch}`}
            >
              <GitBranch className="h-3 w-3 shrink-0 text-blue-400" />
              <span className="max-w-[140px] truncate">{sourceBranch}</span>
              <ArrowRight className="h-3 w-3 shrink-0 text-[#687082]" />
              <span className="max-w-[120px] truncate text-[#9AA2B1]">{effectiveTargetBranch}</span>
            </div>

            {selectedFile && (
              <span
                className="hidden min-w-0 truncate font-mono text-[11.5px] text-[#7A8294] xl:inline-block"
                title={selectedFile}
              >
                {selectedFile}
              </span>
            )}
          </div>

          {/* Right: View Toggle + Open in Source + Merge Worktree */}
          <div className="flex shrink-0 items-center gap-2">
            {/* Blocks / Side-by-Side / Unified Segmented Toggle */}
            <div className="flex items-center rounded-md border border-white/[0.065] bg-[#0B0D11] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode("blocks")}
                className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-1 font-medium transition-colors ${
                  viewMode === "blocks"
                    ? "bg-[#161921] text-[#E8EAEF]"
                    : "text-[#687082] hover:text-[#9AA2B1]"
                }`}
              >
                <Layers className="h-3 w-3" />
                <span>Blocks</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("side-by-side")}
                className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-1 font-medium transition-colors ${
                  viewMode === "side-by-side"
                    ? "bg-[#161921] text-[#E8EAEF]"
                    : "text-[#687082] hover:text-[#9AA2B1]"
                }`}
              >
                <Columns2 className="h-3 w-3" />
                <span>Side-by-Side</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("unified")}
                className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-1 font-medium transition-colors ${
                  viewMode === "unified"
                    ? "bg-[#161921] text-[#E8EAEF]"
                    : "text-[#687082] hover:text-[#9AA2B1]"
                }`}
              >
                <Rows2 className="h-3 w-3" />
                <span>Unified</span>
              </button>
            </div>

            {/* Open in Source */}
            <button
              type="button"
              disabled={!selectedFile}
              onClick={() => {
                if (selectedFile) openFileInSource(selectedFile, activeThread?.id);
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161921] px-2.5 text-[11.5px] font-medium text-[#C9CED8] transition-colors hover:border-white/[0.14] hover:bg-[#1C202A] hover:text-[#E8EAEF] disabled:cursor-not-allowed disabled:opacity-40"
              title="Open selected file in Source IDE"
            >
              <FileCode2 className="h-3.5 w-3.5 text-[#9AA2B1]" />
              <span>Open in Source</span>
            </button>

            {/* Conflict-safe 1-Click Merge Worktree Split Button + Options Popover */}
            <div ref={mergePopoverRef} className="relative flex items-center">
              <div className="inline-flex h-7 overflow-hidden rounded-md bg-emerald-600 text-[11.5px] font-medium text-white">
                <button
                  type="button"
                  disabled={!canMergeWorktree || merging || runnerOffline}
                  onClick={() => void handleMergeWorktree()}
                  title={
                    !activeThread
                      ? "Select an agent thread to merge"
                      : !canMergeWorktree
                        ? "Thread is in shared workspace mode (no isolated worktree branch)"
                        : `Conflict-safe merge ${sourceBranch} → ${effectiveTargetBranch}`
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-emerald-800/40 disabled:text-emerald-200/50"
                >
                  {merging ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <GitMerge className="h-3.5 w-3.5" />
                  )}
                  <span>{merging ? "Merging..." : "Merge Worktree"}</span>
                </button>
                <button
                  type="button"
                  disabled={!canMergeWorktree || merging || runnerOffline}
                  onClick={() => setMergePopoverOpen((v) => !v)}
                  aria-label="Merge options"
                  title="Configure merge options"
                  className="flex w-6 items-center justify-center border-l border-emerald-400/25 transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-emerald-800/40 disabled:text-emerald-200/50"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Merge Options Popover */}
              {mergePopoverOpen && (
                <div className="absolute top-9 right-0 z-40 w-80 rounded-lg border border-white/[0.1] bg-[#141720] p-3 shadow-xl">
                  <div className="flex items-center justify-between border-b border-white/[0.065] pb-2">
                    <span className="text-[12px] font-medium text-[#E8EAEF]">
                      Worktree Merge Options
                    </span>
                    <button
                      type="button"
                      onClick={() => setMergePopoverOpen(false)}
                      className="text-[#687082] hover:text-[#E8EAEF]"
                      aria-label="Close merge options"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="mt-2.5 space-y-2.5 text-[12px]">
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-[#9AA2B1]">Target branch</span>
                      <input
                        type="text"
                        value={targetBranch}
                        onChange={(e) => setTargetBranch(e.target.value)}
                        placeholder={activeWorkspace.default_branch || "main"}
                        className="h-8 w-full rounded-md border border-white/[0.08] bg-[#0B0D11] px-2.5 font-mono text-[12px] text-[#E8EAEF] focus:border-[#3B82F6]/55 focus:outline-none"
                      />
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-[11px] text-[#9AA2B1]">
                        Commit message (optional)
                      </span>
                      <input
                        type="text"
                        value={commitMessage}
                        onChange={(e) => setCommitMessage(e.target.value)}
                        placeholder={`Merge ${sourceBranch} into ${effectiveTargetBranch}`}
                        className="h-8 w-full rounded-md border border-white/[0.08] bg-[#0B0D11] px-2.5 text-[12px] text-[#E8EAEF] placeholder-[#586070] focus:border-[#3B82F6]/55 focus:outline-none"
                      />
                    </label>

                    <div className="space-y-1.5 pt-0.5 text-[11.5px] text-[#C9CED8]">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={autoCommit}
                          onChange={(e) => setAutoCommit(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-white/20 bg-[#0B0D11] accent-emerald-500"
                        />
                        <span>Auto-commit uncommitted changes</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={squashMerge}
                          onChange={(e) => setSquashMerge(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-white/20 bg-[#0B0D11] accent-emerald-500"
                        />
                        <span>Squash commits on merge</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={removeWorktree}
                          onChange={(e) => setRemoveWorktree(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-white/20 bg-[#0B0D11] accent-emerald-500"
                        />
                        <span>Remove worktree after clean merge</span>
                      </label>
                    </div>

                    <div className="pt-1">
                      <button
                        type="button"
                        disabled={merging}
                        onClick={() => void handleMergeWorktree()}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 text-[12px] font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
                      >
                        <GitMerge className="h-3.5 w-3.5" />
                        <span>
                          Merge into <span className="font-mono">{effectiveTargetBranch}</span>
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Merge Outcome Banner (Clean Merge OR 409 Conflict) */}
        {mergeResult &&
          (mergeResult.merged ? (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-emerald-500/30 bg-emerald-500/[0.1] px-4 py-2.5 text-[12px]">
              <div className="flex min-w-0 items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="font-medium text-emerald-200">
                  Merged into{" "}
                  <span className="font-mono text-emerald-100">{mergeResult.target_branch}</span>
                </span>
                {mergeResult.commit_sha && (
                  <button
                    type="button"
                    onClick={() => void handleCopySha(mergeResult.commit_sha!)}
                    className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-[#0B0D11]/70 px-2 py-0.5 font-mono text-[11px] tabular-nums text-emerald-300 transition-colors hover:border-emerald-400/50"
                    title="Copy commit SHA"
                  >
                    <span>{mergeResult.commit_sha.slice(0, 10)}</span>
                    {copiedSha ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3 opacity-70" />
                    )}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setMergeResult(null)}
                className="text-emerald-300/70 transition-colors hover:text-emerald-100"
                aria-label="Dismiss merge banner"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="shrink-0 border-b border-red-500/30 bg-red-500/[0.09] px-4 py-3 text-[12px]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                  <div className="min-w-0">
                    <div className="font-medium text-red-200">
                      Merge conflict into{" "}
                      <span className="font-mono text-red-100">{mergeResult.target_branch}</span> —
                      target branch safely aborted &amp; kept clean
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-amber-200/80">
                      The runner detected conflicting hunks and cleanly rolled back the merge so{" "}
                      <span className="font-mono">{mergeResult.target_branch}</span> remains
                      untouched.
                    </p>

                    {mergeResult.conflicts && mergeResult.conflicts.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {mergeResult.conflicts.map((conflictPath) => (
                          <button
                            key={conflictPath}
                            type="button"
                            onClick={() => handleSelectFile(conflictPath)}
                            className="inline-flex items-center gap-1 rounded border border-red-500/30 bg-[#0B0D11]/80 px-2 py-0.5 font-mono text-[11px] text-red-200 transition-colors hover:border-amber-400/50 hover:text-white"
                            title={`Inspect ${conflictPath}`}
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
                            <span>{conflictPath}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!activeThread || resolvingConflicts}
                        onClick={() => void handleAskAgentResolveConflicts()}
                        className="inline-flex h-7 items-center gap-1.5 rounded-md bg-amber-500 px-3 text-[11.5px] font-semibold text-[#090A0D] transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {resolvingConflicts ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        <span>Ask agent to resolve conflicts</span>
                      </button>

                      {mergeResult.output && (
                        <button
                          type="button"
                          onClick={() => setShowRawMergeOutput((v) => !v)}
                          className="text-[11px] text-[#9AA2B1] underline decoration-white/20 underline-offset-2 hover:text-[#E8EAEF]"
                        >
                          {showRawMergeOutput ? "Hide git output" : "View git output"}
                        </button>
                      )}
                    </div>

                    {showRawMergeOutput && mergeResult.output && (
                      <pre className="mt-2 max-h-32 overflow-auto rounded border border-white/[0.08] bg-[#0B0D11] p-2 font-mono text-[11px] text-[#9AA2B1]">
                        {mergeResult.output}
                      </pre>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setMergeResult(null)}
                  className="shrink-0 text-red-300/70 transition-colors hover:text-red-100"
                  aria-label="Dismiss conflict banner"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}

        {/* Main Diff Stage */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#0B0D11]">
          {diffStat.files.length === 0 && !statLoading && !statError ? (
            /* Zero-Diff Clean State */
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h3 className="mt-3 text-[14px] font-medium text-[#E8EAEF]">
                Working tree clean — no pending changes
              </h3>
              <p className="mt-1 max-w-sm text-[12px] text-[#687082]">
                Branch <span className="font-mono text-[#9AA2B1]">{sourceBranch}</span> has no
                uncommitted or unstaged modifications.
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void fetchDiffStat()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161921] px-3 text-[12px] font-medium text-[#E8EAEF] transition-colors hover:bg-[#1C202A]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("source")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] px-3 text-[12px] text-[#9AA2B1] transition-colors hover:bg-white/[0.04] hover:text-[#E8EAEF]"
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  Browse Source Files
                </button>
              </div>
            </div>
          ) : !selectedFile ? (
            <div className="flex h-full items-center justify-center text-[12.5px] text-[#687082]">
              Select a changed file on the left to inspect its diff.
            </div>
          ) : (
            <>
              {/* Split / Unified Diff Column Header */}
              <div className="flex shrink-0 border-b border-white/[0.065] bg-[#0F1116]/70 font-mono text-[11px]">
                {viewMode === "side-by-side" && resolvedDiff?.mode === "monaco" ? (
                  <>
                    <div className="flex min-w-0 flex-1 items-center justify-between border-r border-white/[0.065] px-3 py-1.5">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#C9CED8]">
                          {staged ? "HEAD" : effectiveTargetBranch}
                        </div>
                        <div className="truncate text-[10.5px] text-[#687082]">{selectedFile}</div>
                      </div>
                      <span className="shrink-0 rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] text-red-400">
                        Base
                      </span>
                    </div>
                    <div className="flex min-w-0 flex-1 items-center justify-between px-3 py-1.5">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#E8EAEF]">
                          {sourceBranch} {staged ? "(staged)" : ""}
                        </div>
                        <div className="truncate text-[10.5px] text-[#687082]">{selectedFile}</div>
                      </div>
                      {selectedFileStat && (
                        <span className="shrink-0 tabular-nums">
                          <span className="text-emerald-400">+{selectedFileStat.added}</span>{" "}
                          <span className="text-red-400">-{selectedFileStat.removed}</span>
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex w-full items-center justify-between px-3 py-1.5">
                    <span className="truncate text-[#C9CED8]">{selectedFile}</span>
                    {selectedFileStat && (
                      <span className="shrink-0 tabular-nums">
                        <span className="text-emerald-400">+{selectedFileStat.added}</span>{" "}
                        <span className="text-red-400">-{selectedFileStat.removed}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Editor / Patch Body */}
              <div className="relative min-h-0 flex-1 overflow-hidden">
                {diffLoading ? (
                  <div className="flex h-full items-center justify-center gap-2 text-[12px] text-[#9AA2B1]">
                    <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
                    <span className="font-mono">Loading diff for {getBasename(selectedFile)}...</span>
                  </div>
                ) : diffError ? (
                  <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                    <div className="max-w-md rounded-lg border border-red-500/25 bg-red-500/[0.07] p-4">
                      <div className="flex items-center justify-center gap-2 text-red-400">
                        <AlertCircle className="h-4 w-4" />
                        <span className="text-[13px] font-medium">Unable to load diff</span>
                      </div>
                      <p className="mt-1.5 text-[12px] text-red-300/90">{diffError}</p>
                      <button
                        type="button"
                        onClick={() => void fetchSelectedFileDiff()}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#161921] px-2.5 py-1 text-[11.5px] font-medium text-[#E8EAEF] hover:bg-[#1C202A]"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Retry
                      </button>
                    </div>
                  </div>
                ) : resolvedDiff?.mode === "empty-staged" ? (
                  <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                    <p className="text-[13px] font-medium text-[#C9CED8]">
                      No staged changes for <span className="font-mono">{getBasename(selectedFile)}</span>
                    </p>
                    <p className="mt-1 text-[12px] text-[#687082]">
                      Modifications for this file are currently in the unstaged working tree.
                    </p>
                    <button
                      type="button"
                      onClick={() => setStaged(false)}
                      className="mt-3 inline-flex h-7 items-center rounded-md border border-white/[0.1] bg-[#161921] px-3 text-[11.5px] font-medium text-[#E8EAEF] hover:bg-[#1C202A]"
                    >
                      Switch to Unstaged
                    </button>
                  </div>
                ) : viewMode === "blocks" && resolvedDiff?.rawDiff ? (
                  <BlockDiffReviewer
                    filePath={selectedFile}
                    rawDiff={resolvedDiff.rawDiff}
                    staged={staged}
                    canAcceptToTarget={canMergeWorktree}
                    targetBranch={effectiveTargetBranch}
                    sourceBranch={sourceBranch}
                    activeThread={activeThread}
                    contributions={contributions}
                    collision={swarmCollisionsByPath[selectedFile] ?? null}
                    busyKey={busyHunkKey}
                    appliedToTargetKeys={appliedToTargetKeys}
                    onHunkAction={handleHunkAction}
                    onAskAgentAboutBlock={handleAskAgentAboutBlock}
                    onInspectThread={(tid) => inspectThread(tid)}
                    onSwitchBranchFile={(path, tid) => openFileInDiffs(path, tid)}
                  />
                ) : resolvedDiff?.mode === "unified-fallback" ? (
                  <UnifiedPatchFallback
                    diffText={resolvedDiff.rawDiff}
                    reason={resolvedDiff.fallbackReason}
                  />
                ) : resolvedDiff ? (
                  <DiffEditor
                    height="100%"
                    width="100%"
                    language={selectedLanguage}
                    original={resolvedDiff.original}
                    modified={resolvedDiff.modified}
                    theme={WORKBENCH_MONACO_THEME}
                    keepCurrentOriginalModel={true}
                    keepCurrentModifiedModel={true}
                    loading={
                      <div className="flex h-full items-center justify-center gap-2 bg-[#0B0D11] text-[12px] text-[#687082]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                        <span>Preparing diff viewer...</span>
                      </div>
                    }
                    options={{
                      readOnly: true,
                      originalEditable: false,
                      renderSideBySide: viewMode === "side-by-side",
                      fontFamily:
                        '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                      fontSize: 13,
                      lineHeight: 20,
                      fontLigatures: true,
                      minimap: { enabled: false },
                      scrollBeyondLastLine: false,
                      smoothScrolling: true,
                      automaticLayout: true,
                      renderIndicators: true,
                      enableSplitViewResizing: true,
                      ignoreTrimWhitespace: false,
                      padding: { top: 10, bottom: 14 },
                    }}
                  />
                ) : null}
              </div>
            </>
          )}
        </div>

        {/* Bottom Quick-Review Feedback Bar */}
        <form
          onSubmit={(e) => void handleReviewSubmit(e)}
          className="flex shrink-0 items-center gap-2 border-t border-white/[0.065] bg-[#0F1116] px-3 py-2"
        >
          <div className="relative flex min-w-0 flex-1 items-center rounded-md border border-white/[0.08] bg-[#0B0D11] transition-colors focus-within:border-[#3B82F6]/55">
            <input
              ref={reviewInputRef}
              type="text"
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              disabled={!activeThread || reviewSubmitting}
              placeholder={
                activeThread
                  ? selectedFile
                    ? `Request changes on ${getBasename(selectedFile)}...`
                    : "Request changes on this diff..."
                  : "Select an agent thread to request diff changes..."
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
            disabled={!activeThread || !reviewComment.trim() || reviewSubmitting}
            className="inline-flex h-8 w-9 shrink-0 items-center justify-center rounded-md bg-[#3B82F6] text-white transition-colors hover:bg-[#2563EB] disabled:cursor-not-allowed disabled:opacity-40"
            title="Send change request to active agent thread"
            aria-label="Send review feedback"
          >
            {reviewSubmitting ? (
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
