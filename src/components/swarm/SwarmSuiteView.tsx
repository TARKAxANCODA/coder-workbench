import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Eye,
  FileDiff,
  FolderGit2,
  GitBranch,
  Layers,
  Plus,
  RefreshCw,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { getBrandName } from "../../config/brand";
import { ApiError } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import type { DiffStatResp, SwarmFileOwnership, SwarmTask, Thread } from "../../lib/types";
import { useWorkbench } from "../../state/store";
import { AgentWorktreeCard, type ThreadMergeInfo } from "./AgentWorktreeCard";
import { SpawnSwarmModal, type SpawnModalMode } from "./SpawnSwarmModal";
import { SwarmBoard } from "./SwarmBoard";
import { SwarmCommandBar } from "./SwarmCommandBar";
import { SwarmHeader } from "./SwarmHeader";
import { TaskDependencyGraph } from "./TaskDependencyGraph";
import { TelemetryStrip } from "./TelemetryStrip";

export interface SwarmSuiteViewProps {
  externalCreateOpen?: boolean;
  onExternalCreateHandled?: () => void;
}

export const SwarmSuiteView: React.FC<SwarmSuiteViewProps> = ({
  externalCreateOpen,
  onExternalCreateHandled,
}) => {
  const {
    api,
    me,
    runners,
    workspaces,
    swarms,
    threads,
    swarmMessagesBySwarmId,
    previewPortsByRunnerId,
    activeWorkspaceId,
    activeWorkspace,
    activeSwarm,
    setActiveSwarmId,
    activeThreadId,
    setActiveThreadId,
    setActiveView,
    focusMode,
    pendingApprovalsByThreadId,
    ensurePendingApprovalsLoaded,
    resolveApproval,
    inspectThread,
    openFileInDiffs,
    openPortInPreview,
    setTerminalOpen,
    openRunnerModal,
    refreshSwarms,
    refreshSwarmDetail,
    refreshThreads,
    pushToast,
  } = useWorkbench();

  const [modalMode, setModalMode] = useState<SpawnModalMode | null>(null);
  const [diffStatsByThreadId, setDiffStatsByThreadId] = useState<Record<string, DiffStatResp>>({});
  const [swarmCollisions, setSwarmCollisions] = useState<SwarmFileOwnership[]>([]);
  const [diffLoadingByThreadId, setDiffLoadingByThreadId] = useState<Record<string, boolean>>({});
  const [mergingThreadIds, setMergingThreadIds] = useState<Record<string, boolean>>({});
  const [mergedInfoByThreadId, setMergedInfoByThreadId] = useState<Record<string, ThreadMergeInfo>>(
    {},
  );
  const [batchMerging, setBatchMerging] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Sync external "Launch Swarm" trigger (e.g. from Sidebar or Command Palette)
  useEffect(() => {
    if (externalCreateOpen) {
      setModalMode("create-swarm");
      onExternalCreateHandled?.();
    }
  }, [externalCreateOpen, onExternalCreateHandled]);

  // Load full swarm detail whenever activeSwarm changes
  const activeSwarmId = activeSwarm?.id ?? null;
  const loadSwarmDetail = useCallback(
    async (swarmId: string) => {
      if (!api) return;
      setLoadingDetail(true);
      setDetailError(null);
      try {
        await refreshSwarmDetail(swarmId);
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Failed to fetch swarm details";
        setDetailError(msg);
      } finally {
        setLoadingDetail(false);
      }
    },
    [api, refreshSwarmDetail],
  );

  useEffect(() => {
    if (!activeSwarmId) {
      setDetailError(null);
      return;
    }
    void loadSwarmDetail(activeSwarmId);
  }, [activeSwarmId, loadSwarmDetail]);

  // Deterministic ordering for swarm threads so cards stay spatially stable across live SSE updates
  const swarmThreads = useMemo<Thread[]>(() => {
    if (!activeSwarmId) return [];
    return threads
      .filter((t) => t.swarm_id === activeSwarmId)
      .sort((a, b) => {
        const ta = Date.parse(a.created_at || "") || 0;
        const tb = Date.parse(b.created_at || "") || 0;
        if (ta !== tb) return ta - tb;
        return a.id.localeCompare(b.id);
      });
  }, [threads, activeSwarmId]);

  const swarmWorkspace = useMemo(
    () =>
      activeSwarm
        ? workspaces.find((w) => w.id === activeSwarm.workspace_id) ?? null
        : activeWorkspace,
    [activeSwarm, workspaces, activeWorkspace],
  );

  const swarmRunner = useMemo(
    () =>
      swarmWorkspace
        ? runners.find((r) => r.id === swarmWorkspace.runner_id) ?? null
        : null,
    [swarmWorkspace, runners],
  );

  const runnerOffline = Boolean(swarmRunner && swarmRunner.status === "offline");

  // Standalone workspace threads for the empty-swarm state summary
  const standaloneThreads = useMemo<Thread[]>(() => {
    const wsId = activeWorkspace?.id;
    const filtered = threads.filter((t) => !t.swarm_id && (!wsId || t.workspace_id === wsId));
    return filtered.slice(0, 8);
  }, [threads, activeWorkspace?.id]);

  // Real per-thread git diff-stat fetching (debounced on thread activity + periodic poll while working)
  const diffFetchInFlightRef = useRef<Set<string>>(new Set());

  const fetchDiffStatsForThreads = useCallback(
    async (targetThreads: Thread[]) => {
      if (!api || targetThreads.length === 0) return;
      const toFetch = targetThreads.filter((th) => !diffFetchInFlightRef.current.has(th.id));
      if (toFetch.length === 0) return;

      for (const th of toFetch) {
        diffFetchInFlightRef.current.add(th.id);
      }
      setDiffLoadingByThreadId((prev) => {
        const next = { ...prev };
        for (const th of toFetch) next[th.id] = true;
        return next;
      });

      await Promise.all(
        toFetch.map(async (th) => {
          try {
            const stat = await api.getGitDiffStat(th.workspace_id, th.id);
            setDiffStatsByThreadId((prev) => ({ ...prev, [th.id]: stat }));
          } catch {
            // Runner may be offline or branch not yet initialized — preserve last known stat
          } finally {
            diffFetchInFlightRef.current.delete(th.id);
            setDiffLoadingByThreadId((prev) => ({ ...prev, [th.id]: false }));
          }
        }),
      );
    },
    [api],
  );

  // Trigger diff-stat refresh whenever swarm thread states/timestamps update
  const threadsDiffFingerprint = useMemo(
    () =>
      swarmThreads
        .map((t) => `${t.id}:${t.state}:${t.updated_at}`)
        .join("|"),
    [swarmThreads],
  );

  useEffect(() => {
    if (!api || swarmThreads.length === 0 || runnerOffline) return;
    const timer = window.setTimeout(() => {
      void fetchDiffStatsForThreads(swarmThreads);
      if (activeSwarmId) {
        void api
          .getSwarmCollisions(activeSwarmId)
          .then((res) => setSwarmCollisions(res.collisions))
          .catch(() => {});
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [api, activeSwarmId, threadsDiffFingerprint, swarmThreads, runnerOffline, fetchDiffStatsForThreads]);

  const collidingFilesByThreadId = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const col of swarmCollisions) {
      for (const c of col.contributors) {
        if (!map[c.thread_id]) map[c.thread_id] = [];
        map[c.thread_id].push(col.path);
      }
    }
    return map;
  }, [swarmCollisions]);

  // Periodic background diff-stat refresh while any agent is active
  const hasRunningAgent = useMemo(
    () =>
      swarmThreads.some(
        (t) => t.state === "working" || t.state === "waiting_approval",
      ),
    [swarmThreads],
  );

  useEffect(() => {
    if (!api || swarmThreads.length === 0 || !hasRunningAgent || runnerOffline) return;
    const interval = window.setInterval(() => {
      void fetchDiffStatsForThreads(swarmThreads);
    }, 8000);
    return () => window.clearInterval(interval);
  }, [api, swarmThreads, hasRunningAgent, runnerOffline, fetchDiffStatsForThreads]);

  const mergedThreadIds = useMemo(() => {
    const set = new Set<string>();
    for (const [tid, info] of Object.entries(mergedInfoByThreadId)) {
      if (info.sha) set.add(tid);
    }
    return set;
  }, [mergedInfoByThreadId]);

  // Clear stale post-merge banner if an agent begins a fresh working run
  useEffect(() => {
    setMergedInfoByThreadId((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const th of swarmThreads) {
        if (th.state === "working" && next[th.id]) {
          delete next[th.id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [swarmThreads]);

  const readyToMergeThreads = useMemo(() => {
    if (!activeSwarm) return [];
    return swarmThreads.filter((th) => {
      if (th.worktree_mode !== "worktree" || !th.git_branch) return false;
      if (th.git_branch === activeSwarm.target_branch) return false;
      if (mergedThreadIds.has(th.id)) return false;
      if (
        th.state === "working" ||
        th.state === "waiting_approval" ||
        th.state === "failed" ||
        th.state === "budget_blocked"
      ) {
        return false;
      }
      const stat = diffStatsByThreadId[th.id];
      const hasChanges = Boolean(
        stat && (stat.files.length > 0 || stat.total_added > 0 || stat.total_removed > 0),
      );
      return th.state === "completed" || hasChanges;
    });
  }, [activeSwarm, swarmThreads, mergedThreadIds, diffStatsByThreadId]);

  // Sync a linked swarm task status to "merged" if present in swarm.tasks
  const markTaskMergedIfLinked = useCallback(
    async (swarmId: string, threadId: string) => {
      if (!api || !activeSwarm || activeSwarm.id !== swarmId || !activeSwarm.tasks?.length) {
        return;
      }
      const needsUpdate = activeSwarm.tasks.some(
        (t) => t.thread_id === threadId && t.status !== "merged",
      );
      if (!needsUpdate) return;
      const updatedTasks: SwarmTask[] = activeSwarm.tasks.map((t) =>
        t.thread_id === threadId ? { ...t, status: "merged" } : t,
      );
      try {
        await api.patchSwarm(swarmId, { tasks: updatedTasks });
      } catch {
        // Non-critical task status sync
      }
    },
    [api, activeSwarm],
  );

  // Merge a single agent worktree into swarm.target_branch
  const handleMergeThread = useCallback(
    async (thread: Thread, silentToast = false): Promise<"merged" | "conflict" | "error"> => {
      if (!api || !activeSwarm) return "error";
      setMergingThreadIds((prev) => ({ ...prev, [thread.id]: true }));
      try {
        const res = await api.mergeThreadWorktree(thread.workspace_id, thread.id, {
          target_branch: activeSwarm.target_branch,
          auto_commit: true,
        });

        if (res.merged) {
          setMergedInfoByThreadId((prev) => ({
            ...prev,
            [thread.id]: {
              sha: res.commit_sha || "merged",
              targetBranch: res.target_branch || activeSwarm.target_branch,
            },
          }));
          if (!silentToast) {
            pushToast({
              kind: "success",
              title: `Merged ${thread.title} → ${res.target_branch || activeSwarm.target_branch}`,
              detail: res.commit_sha ? `Commit ${res.commit_sha.slice(0, 7)}` : undefined,
            });
          }
          await markTaskMergedIfLinked(activeSwarm.id, thread.id);
          await Promise.all([
            fetchDiffStatsForThreads([thread]),
            refreshSwarmDetail(activeSwarm.id),
            refreshThreads(thread.workspace_id),
          ]);
          return "merged";
        }

        // 409 Conflict response
        setMergedInfoByThreadId((prev) => ({
          ...prev,
          [thread.id]: {
            targetBranch: res.target_branch || activeSwarm.target_branch,
            conflicts: res.conflicts && res.conflicts.length > 0 ? res.conflicts : ["Merge conflict"],
            output: res.output,
          },
        }));
        if (!silentToast) {
          pushToast({
            kind: "warning",
            title: `Merge conflict on ${thread.title}`,
            detail: res.conflicts?.length
              ? `Conflicts in ${res.conflicts.join(", ")}`
              : res.output || "Resolve conflicting files in Diffs.",
          });
        }
        return "conflict";
      } catch (err) {
        if (!silentToast) {
          pushToast({
            kind: "error",
            title: `Merge failed for ${thread.title}`,
            detail: err instanceof Error ? err.message : String(err),
          });
        }
        return "error";
      } finally {
        setMergingThreadIds((prev) => ({ ...prev, [thread.id]: false }));
      }
    },
    [
      api,
      activeSwarm,
      pushToast,
      markTaskMergedIfLinked,
      fetchDiffStatsForThreads,
      refreshSwarmDetail,
      refreshThreads,
    ],
  );

  // Sequentially merge all ready worktrees into swarm.target_branch
  const handleMergeReady = useCallback(async () => {
    if (!activeSwarm || readyToMergeThreads.length === 0 || batchMerging) return;
    setBatchMerging(true);
    let mergedCount = 0;
    let conflictCount = 0;
    let errorCount = 0;
    try {
      for (const th of readyToMergeThreads) {
        const outcome = await handleMergeThread(th, true);
        if (outcome === "merged") mergedCount++;
        else if (outcome === "conflict") conflictCount++;
        else errorCount++;
      }

      if (conflictCount === 0 && errorCount === 0) {
        pushToast({
          kind: "success",
          title: `Merged ${mergedCount} ${mergedCount === 1 ? "worktree" : "worktrees"} into ${activeSwarm.target_branch}`,
        });
      } else {
        pushToast({
          kind: conflictCount > 0 ? "warning" : "error",
          title: `Batch merge finished`,
          detail: `${mergedCount} merged · ${conflictCount} conflicts · ${errorCount} errors`,
        });
      }
    } finally {
      setBatchMerging(false);
    }
  }, [activeSwarm, readyToMergeThreads, batchMerging, handleMergeThread, pushToast]);

  // Pause / Resume Swarm
  const handleTogglePause = useCallback(async () => {
    if (!api || !activeSwarm || togglingPause) return;
    const nextStatus = activeSwarm.status === "paused" ? "active" : "paused";
    setTogglingPause(true);
    try {
      await api.patchSwarm(activeSwarm.id, { status: nextStatus });
      await Promise.all([refreshSwarmDetail(activeSwarm.id), refreshSwarms()]);
      pushToast({
        kind: "info",
        title: nextStatus === "paused" ? "Swarm paused" : "Swarm resumed",
        detail: activeSwarm.title,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to update swarm status",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTogglingPause(false);
    }
  }, [api, activeSwarm, togglingPause, refreshSwarmDetail, refreshSwarms, pushToast]);

  // Add Task to DAG via PATCH /v1/swarms/{id}
  const handleAddTask = useCallback(
    async (task: SwarmTask) => {
      if (!api || !activeSwarm) return;
      const nextTasks = [...(activeSwarm.tasks ?? []), task];
      try {
        await api.patchSwarm(activeSwarm.id, { tasks: nextTasks });
        await refreshSwarmDetail(activeSwarm.id);
        pushToast({
          kind: "success",
          title: `Added task "${task.title}"`,
        });
      } catch (err) {
        pushToast({
          kind: "error",
          title: "Failed to save task",
          detail: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    },
    [api, activeSwarm, refreshSwarmDetail, pushToast],
  );

  // Post note to Swarm Board
  const handlePostNote = useCallback(
    async (body: string) => {
      if (!api || !activeSwarm) return;
      try {
        await api.postSwarmMessage(activeSwarm.id, {
          sender: me?.user.display_name || "Operator",
          kind: "note",
          body,
        });
        await refreshSwarmDetail(activeSwarm.id);
      } catch (err) {
        pushToast({
          kind: "error",
          title: "Failed to post swarm note",
          detail: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    },
    [api, activeSwarm, me?.user.display_name, refreshSwarmDetail, pushToast],
  );

  // Broadcast or @agent direct command
  const handleBroadcast = useCallback(
    async (opts: {
      prompt: string;
      targetThreadId?: string;
      delivery: "queue" | "steer";
      tierSlug?: string;
    }) => {
      if (!api || !activeSwarm) return;
      try {
        const res = await api.broadcastSwarm(activeSwarm.id, {
          prompt: opts.prompt,
          target_thread_id: opts.targetThreadId,
          delivery: opts.delivery,
          tier_slug: opts.tierSlug,
        });
        const okCount = res.dispatched.filter((d) => !d.error).length;
        const errItems = res.dispatched.filter((d) => Boolean(d.error));
        const targetName = opts.targetThreadId
          ? swarmThreads.find((t) => t.id === opts.targetThreadId)?.title
          : null;

        if (errItems.length > 0) {
          pushToast({
            kind: okCount > 0 ? "warning" : "error",
            title:
              okCount > 0
                ? `Dispatched to ${okCount} ${okCount === 1 ? "agent" : "agents"} (${errItems.length} failed)`
                : "Instruction dispatch failed",
            detail: errItems.map((e) => `${e.title}: ${e.error}`).join(" · "),
          });
        } else {
          pushToast({
            kind: "success",
            title: targetName
              ? `Directed @${targetName}`
              : `Broadcast dispatched to ${okCount} ${okCount === 1 ? "agent" : "agents"}`,
            detail: opts.delivery === "steer" ? "Delivery: Steer" : "Delivery: Queue",
          });
        }
        await refreshSwarmDetail(activeSwarm.id);
      } catch (err) {
        pushToast({
          kind: "error",
          title: "Broadcast failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    },
    [api, activeSwarm, swarmThreads, pushToast, refreshSwarmDetail],
  );

  const handleOpenPreview = useCallback(
    (threadId: string) => {
      const th = threads.find((t) => t.id === threadId);
      const ws = th ? workspaces.find((w) => w.id === th.workspace_id) : swarmWorkspace;
      const ports = ws ? previewPortsByRunnerId[ws.runner_id] : undefined;
      if (ports && ports.length > 0) {
        openPortInPreview(ports[0], threadId);
      } else {
        setActiveThreadId(threadId);
        setActiveView("preview");
      }
    },
    [
      threads,
      workspaces,
      swarmWorkspace,
      previewPortsByRunnerId,
      openPortInPreview,
      setActiveThreadId,
      setActiveView,
    ],
  );

  const handleOpenTerminal = useCallback(
    (threadId: string) => {
      setActiveThreadId(threadId);
      setTerminalOpen(true);
    },
    [setActiveThreadId, setTerminalOpen],
  );

  const anyDiffLoading = Object.values(diffLoadingByThreadId).some(Boolean);
  const swarmMessages = activeSwarm ? (swarmMessagesBySwarmId[activeSwarm.id] ?? []) : [];

  // Clean Obsidian Empty State when no swarm exists yet
  if (!activeSwarm) {
    return (
      <div className="flex flex-col h-full w-full bg-[#090A0D] overflow-y-auto">
        <div className="flex-1 flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-xl rounded-xl bg-[#0F1116] border border-white/[0.065] p-6">
            <div className="flex items-start gap-3.5">
              <div className="h-9 w-9 rounded-lg bg-[#161921] border border-white/[0.08] flex items-center justify-center shrink-0">
                <Layers className="h-4.5 w-4.5 text-[#3B82F6]" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-mono uppercase tracking-[0.06em] text-[#687082]">
                  {getBrandName(me?.tenant.name)} · Swarm Orchestration
                </div>
                <h1 className="mt-1 text-[17px] font-semibold tracking-[-0.015em] text-[#E8EAEF]">
                  No active swarms yet
                </h1>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#9AA2B1]">
                  Launch a swarm to run multiple coding agents in isolated git worktrees, coordinate
                  milestones in a dependency graph, approve commands inline, and merge branches into
                  your target branch.
                </p>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalMode("create-swarm")}
                    className="h-8 px-3.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] active:bg-[#1D4ED8] text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Launch Swarm</span>
                  </button>

                  {workspaces.length === 0 && (
                    <button
                      type="button"
                      onClick={() => openRunnerModal("workspace")}
                      className="h-8 px-3 rounded-md bg-[#161921] hover:bg-[#1C202A] border border-white/[0.065] text-[12px] font-medium text-[#E8EAEF] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <FolderGit2 className="h-3.5 w-3.5 text-[#9AA2B1]" />
                      <span>Create Workspace</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Standalone worktree threads summary when standalone threads exist */}
            {standaloneThreads.length > 0 && (
              <div className="mt-5 pt-4 border-t border-white/[0.065]">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#9AA2B1]">
                    Standalone Threads{activeWorkspace ? ` · ${activeWorkspace.name}` : ""}
                  </span>
                  <span className="font-mono tabular-nums text-[10.5px] text-[#687082]">
                    {standaloneThreads.length} active
                  </span>
                </div>

                <div className="divide-y divide-white/[0.05] rounded-lg bg-[#0B0D11] border border-white/[0.06]">
                  {standaloneThreads.map((th) => {
                    const dotClass =
                      th.state === "working"
                        ? "bg-[#22C55E] animate-pulse-dot"
                        : th.state === "waiting_approval"
                          ? "bg-[#F59E0B]"
                          : th.state === "completed"
                            ? "bg-[#22C55E]"
                            : th.state === "failed" || th.state === "budget_blocked"
                              ? "bg-[#EF4444]"
                              : "bg-[#687082]";
                    return (
                      <div
                        key={th.id}
                        className="px-3 py-2 flex items-center justify-between gap-3 min-w-0"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className={`h-2 w-2 rounded-full shrink-0 ${dotClass}`} />
                          <span className="text-[12px] font-medium text-[#E8EAEF] truncate">
                            {th.title}
                          </span>
                          <span className="shrink-0 inline-flex items-center gap-1 rounded bg-[#161921] border border-white/[0.065] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA2B1]">
                            <GitBranch className="h-2.5 w-2.5 text-[#687082]" />
                            <span>
                              {th.worktree_mode === "worktree" && th.git_branch
                                ? th.git_branch
                                : "shared"}
                            </span>
                          </span>
                          <span className="hidden sm:inline text-[11px] text-[#687082] truncate">
                            {formatRelativeTime(th.updated_at)}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 text-[11px] text-[#9AA2B1]">
                          <button
                            type="button"
                            onClick={() => inspectThread(th.id)}
                            className="inline-flex items-center gap-1 hover:text-[#E8EAEF] cursor-pointer"
                          >
                            <Eye className="h-3 w-3 text-[#687082]" />
                            <span>Inspect</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openFileInDiffs(undefined, th.id)}
                            className="inline-flex items-center gap-1 hover:text-[#E8EAEF] cursor-pointer"
                          >
                            <FileDiff className="h-3 w-3 text-[#687082]" />
                            <span>Diffs</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        <SpawnSwarmModal
          mode={modalMode}
          activeSwarm={null}
          workspaces={workspaces}
          runners={runners}
          tiers={me?.tiers ?? []}
          defaultWorkspaceId={activeWorkspaceId}
          onClose={() => setModalMode(null)}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-[#090A0D] min-w-0 overflow-hidden">
      {/* Top Swarm Header */}
      <SwarmHeader
        swarm={activeSwarm}
        swarms={swarms}
        workspaceName={swarmWorkspace?.name}
        threads={swarmThreads}
        readyCount={readyToMergeThreads.length}
        isMergingAll={batchMerging}
        isTogglingPause={togglingPause}
        onSelectSwarm={(id) => setActiveSwarmId(id)}
        onNewSwarm={() => setModalMode("create-swarm")}
        onSpawnAgent={() => setModalMode("spawn-agent")}
        onTogglePause={() => void handleTogglePause()}
        onMergeReady={() => void handleMergeReady()}
      />

      {/* Scrollable Main Content: Telemetry Strip + 12-Col Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 space-y-3.5">
        {/* Offline Runner or Fetch Error Banners */}
        {runnerOffline && (
          <div className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-3.5 py-2 flex items-center justify-between gap-3 text-[12px] text-[#FCD34D]">
            <div className="flex items-center gap-2 min-w-0">
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
              <span className="truncate">
                Runner <span className="font-mono">{swarmRunner?.name}</span> is offline. Live diff
                stats, terminal sessions, and branch merges will resume once reconnected.
              </span>
            </div>
          </div>
        )}

        {detailError && (
          <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 px-3.5 py-2 flex items-center justify-between gap-3 text-[12px] text-[#FCA5A5]">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
              <span className="truncate">{detailError}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadSwarmDetail(activeSwarm.id)}
              className="shrink-0 inline-flex items-center gap-1 rounded bg-[#161921] hover:bg-[#1C202A] border border-white/[0.08] px-2 py-1 text-[11px] font-medium text-[#E8EAEF] cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${loadingDetail ? "animate-spin" : ""}`} />
              <span>Retry</span>
            </button>
          </div>
        )}

        {/* Slim 4-Cell Telemetry Strip */}
        <TelemetryStrip
          swarm={activeSwarm}
          threads={swarmThreads}
          diffStatsByThreadId={diffStatsByThreadId}
          diffLoading={anyDiffLoading}
          me={me}
          readyCount={readyToMergeThreads.length}
          mergedThreadIds={mergedThreadIds}
        />

        {/* Swarm File-Collision Radar Banner */}
        {swarmCollisions.length > 0 && (
          <div className="rounded-lg border border-[#F59E0B]/35 bg-[#1B150B] px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-[#FCD34D]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                <span>
                  File-Collision Radar: {swarmCollisions.length}{" "}
                  {swarmCollisions.length === 1 ? "file" : "files"} edited by multiple agents
                </span>
              </div>
              <span className="font-mono text-[10.5px] text-[#F59E0B]/80">
                Review or accept by block before merging
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {swarmCollisions.map((col) => (
                <div
                  key={col.path}
                  className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-[#F59E0B]/25 bg-[#0B0D11]/85 px-2 py-1 text-[11px]"
                >
                  <span className="font-mono font-medium text-[#FEF3C7]">{col.path}</span>
                  <span className="text-[#687082]">→</span>
                  {col.contributors.map((c) => (
                    <button
                      key={c.thread_id}
                      type="button"
                      onClick={() => openFileInDiffs(col.path, c.thread_id)}
                      className="rounded border border-white/[0.1] bg-[#161921] px-1.5 py-0.5 font-mono text-[10px] text-[#CBD5E1] hover:border-[#3B82F6]/50 hover:text-white cursor-pointer"
                      title={`Inspect ${col.path} in ${c.title} (${c.branch || "shared"})`}
                    >
                      {c.title} (+{c.added} -{c.removed})
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Responsive 12-Col Body */}
        <div className="grid grid-cols-12 gap-3.5 items-start pb-2">
          {/* Left 8 Columns: 2-Col Worktree Agent Grid */}
          <div className="col-span-12 xl:col-span-8 min-w-0">
            {swarmThreads.length === 0 ? (
              <div className="rounded-[10px] bg-[#0F1116] border border-dashed border-white/[0.1] p-8 flex flex-col items-center justify-center text-center">
                <p className="text-[13px] font-medium text-[#E8EAEF]">
                  No worktree agents in this swarm yet
                </p>
                <p className="mt-1 text-[12px] text-[#687082] max-w-sm">
                  Spawn one or more agents on isolated git branches to execute tasks in parallel.
                </p>
                <button
                  type="button"
                  onClick={() => setModalMode("spawn-agent")}
                  className="mt-3.5 h-8 px-3 rounded-md bg-[#161921] hover:bg-[#1C202A] border border-white/[0.08] text-[12px] font-medium text-[#E8EAEF] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Spawn First Agent</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {swarmThreads.map((thread) => (
                  <AgentWorktreeCard
                    key={thread.id}
                    thread={thread}
                    targetBranch={activeSwarm.target_branch}
                    tiers={me?.tiers ?? []}
                    diffStat={diffStatsByThreadId[thread.id]}
                    collidingFiles={collidingFilesByThreadId[thread.id]}
                    diffLoading={Boolean(diffLoadingByThreadId[thread.id])}
                    isSelected={activeThreadId === thread.id}
                    focusMode={focusMode}
                    pendingApprovalEntry={pendingApprovalsByThreadId[thread.id]}
                    mergeInfo={mergedInfoByThreadId[thread.id]}
                    isMerging={Boolean(mergingThreadIds[thread.id])}
                    onEnsureApprovalsLoaded={(tid) => void ensurePendingApprovalsLoaded(tid)}
                    onResolveApproval={resolveApproval}
                    onSelect={(tid) => setActiveThreadId(tid)}
                    onInspect={(tid) => inspectThread(tid)}
                    onOpenDiffs={(path, tid) => openFileInDiffs(path, tid)}
                    onOpenPreview={handleOpenPreview}
                    onOpenTerminal={handleOpenTerminal}
                    onMerge={(th) => void handleMergeThread(th)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Right 4 Columns: Stacked Task Dependency Graph + Swarm Board */}
          <div className="col-span-12 xl:col-span-4 flex flex-col gap-3 min-w-0">
            <TaskDependencyGraph
              swarm={activeSwarm}
              threads={swarmThreads}
              activeThreadId={activeThreadId}
              mergedThreadIds={mergedThreadIds}
              onSelectThread={(tid) => inspectThread(tid)}
              onAddTask={handleAddTask}
            />

            <SwarmBoard messages={swarmMessages} onPostNote={handlePostNote} />
          </div>
        </div>
      </div>

      {/* Sticky Bottom Broadcast / @agent Command Bar */}
      <SwarmCommandBar
        threads={swarmThreads}
        tiers={me?.tiers ?? []}
        disabled={activeSwarm.status === "paused"}
        onBroadcast={handleBroadcast}
      />

      {/* Launch Swarm / Spawn Agent Modal */}
      <SpawnSwarmModal
        mode={modalMode}
        activeSwarm={activeSwarm}
        workspaces={workspaces}
        runners={runners}
        tiers={me?.tiers ?? []}
        defaultWorkspaceId={activeSwarm.workspace_id || activeWorkspaceId}
        onClose={() => setModalMode(null)}
      />
    </div>
  );
};
