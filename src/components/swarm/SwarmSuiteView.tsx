import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Compass,
  Eye,
  FileDiff,
  FolderGit2,
  GitBranch,
  GitMerge,
  Kanban,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { getBrandName } from "../../config/brand";
import { ApiError } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import type {
  DiffStatResp,
  IntelligenceTier,
  SwarmFileOwnership,
  SwarmMergePolicy,
  SwarmTask,
  Thread,
  TicketScope,
} from "../../lib/types";
import { useWorkbench } from "../../state/store";
import { AgentWorktreeCard, type ThreadMergeInfo } from "./AgentWorktreeCard";
import { SpawnSwarmModal, type SpawnModalMode } from "./SpawnSwarmModal";
import { SwarmBoard } from "./SwarmBoard";
import { SwarmCommandBar } from "./SwarmCommandBar";
import { SwarmHeader } from "./SwarmHeader";
import { SwarmSkillEditor } from "./SwarmSkillEditor";
import { SwarmTicketBoard } from "./SwarmTicketBoard";
import { TaskDependencyGraph } from "./TaskDependencyGraph";
import { TelemetryStrip } from "./TelemetryStrip";

type SwarmTab = "board" | "agents" | "planning";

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

  const [activeTab, setActiveTab] = useState<SwarmTab>("board");
  const [updatingPolicy, setUpdatingPolicy] = useState(false);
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

  // Hierarchical deterministic ordering: Tech Lead -> Squad Leads -> Fn Workers / Builders / Verifiers
  const swarmThreads = useMemo<Thread[]>(() => {
    if (!activeSwarmId) return [];
    const roleRank = (role?: string) => {
      switch ((role || "").toLowerCase()) {
        case "coordinator":
        case "tech_lead":
          return 0;
        case "squad_lead":
          return 1;
        case "coder":
          return 2;
        case "fn_worker":
          return 3;
        case "explorer":
          return 4;
        case "verifier":
          return 5;
        default:
          return 6;
      }
    };
    return threads
      .filter((t) => t.swarm_id === activeSwarmId)
      .sort((a, b) => {
        const ra = roleRank(a.agent_profile_id);
        const rb = roleRank(b.agent_profile_id);
        if (ra !== rb) return ra - rb;
        const ta = Date.parse(a.created_at || "") || 0;
        const tb = Date.parse(b.created_at || "") || 0;
        if (ta !== tb) return ta - tb;
        return a.id.localeCompare(b.id);
      });
  }, [threads, activeSwarmId]);

  const threadTitleById = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of swarmThreads) m.set(t.id, t.title);
    return m;
  }, [swarmThreads]);

  const ticketsByThreadId = useMemo(() => {
    const m: Record<string, SwarmTask[]> = {};
    for (const tk of activeSwarm?.tasks ?? []) {
      if (!tk.thread_id) continue;
      if (!m[tk.thread_id]) m[tk.thread_id] = [];
      m[tk.thread_id].push(tk);
    }
    return m;
  }, [activeSwarm?.tasks]);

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

  // Update per-swarm PR merge policy ("human_only" | "lead_auto_merge")
  const handleChangeMergePolicy = useCallback(
    async (nextPolicy: SwarmMergePolicy) => {
      if (!api || !activeSwarm || updatingPolicy) return;
      setUpdatingPolicy(true);
      try {
        await api.patchSwarm(activeSwarm.id, { merge_policy: nextPolicy });
        await Promise.all([refreshSwarmDetail(activeSwarm.id), refreshSwarms()]);
        pushToast({
          kind: "success",
          title:
            nextPolicy === "lead_auto_merge"
              ? "Lead Auto-Merge enabled"
              : "Human Merge Gate enabled",
          detail:
            nextPolicy === "lead_auto_merge"
              ? "Tech Lead may auto-merge green, reviewed atomic PRs."
              : "Tech Lead reviews & edits PRs, leaving final merge to you.",
        });
      } catch (err) {
        pushToast({
          kind: "error",
          title: "Failed to update merge policy",
          detail: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setUpdatingPolicy(false);
      }
    },
    [api, activeSwarm, updatingPolicy, refreshSwarmDetail, refreshSwarms, pushToast],
  );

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

  const handleAddStructuredTicket = useCallback(
    async (ticket: {
      title: string;
      description?: string;
      scope: TicketScope;
      intelligence_tier: IntelligenceTier;
      parent_task_id?: string;
    }) => {
      if (!activeSwarm) return;
      const existing = activeSwarm.tasks ?? [];
      let nextId: string;
      if (ticket.parent_task_id) {
        const siblings = existing.filter((t) => t.parent_task_id === ticket.parent_task_id).length;
        nextId = `${ticket.parent_task_id}.${siblings + 1}`;
      } else {
        const roots = existing.filter((t) => !t.parent_task_id).length;
        nextId = `T-${roots + 1}`;
      }
      const modelHint =
        ticket.intelligence_tier === "tech_lead"
          ? "amazon-ergo"
          : ticket.intelligence_tier === "fn_worker"
            ? "qwen3.8-flash-next"
            : "deepseek-v4.1-flash";
      await handleAddTask({
        id: nextId,
        title: ticket.title,
        description: ticket.description,
        scope: ticket.scope,
        intelligence_tier: ticket.intelligence_tier,
        model_hint: modelHint,
        parent_task_id: ticket.parent_task_id,
        status: "queued",
      });
    },
    [activeSwarm, handleAddTask],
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
      <div className="flex flex-col h-full w-full bg-[var(--bg-canvas)] overflow-y-auto">
        <div className="flex-1 flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-xl rounded-xl bg-[var(--bg-pane)] border border-[var(--border-hairline)] p-6">
            <div className="flex items-start gap-3.5">
              <div className="h-9 w-9 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                <Layers className="h-4.5 w-4.5 text-[var(--state-accent-text)]" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  {getBrandName(me?.tenant.name)} · Swarm Orchestration
                </div>
                <h1 className="mt-1 text-[17px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                  No active swarms yet
                </h1>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                  Launch a swarm to run multiple coding agents in isolated git worktrees, coordinate
                  milestones in a dependency graph, approve commands inline, and merge branches into
                  your target branch.
                </p>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalMode("create-swarm")}
                    className="h-8 px-3.5 rounded-md bg-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt-hover)] active:bg-[var(--accent-cobalt-hover)] text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Launch Swarm</span>
                  </button>

                  {workspaces.length === 0 && (
                    <button
                      type="button"
                      onClick={() => openRunnerModal("workspace")}
                      className="h-8 px-3 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <FolderGit2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                      <span>Create Workspace</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Standalone worktree threads summary when standalone threads exist */}
            {standaloneThreads.length > 0 && (
              <div className="mt-5 pt-4 border-t border-[var(--border-hairline)]">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                    Standalone Threads{activeWorkspace ? ` · ${activeWorkspace.name}` : ""}
                  </span>
                  <span className="font-mono tabular-nums text-[10.5px] text-[var(--text-muted)]">
                    {standaloneThreads.length} active
                  </span>
                </div>

                <div className="divide-y divide-[var(--border-hairline)] rounded-lg bg-[var(--bg-inset)] border border-[var(--border-hairline)]">
                  {standaloneThreads.map((th) => {
                    const dotClass =
                      th.state === "working"
                        ? "bg-[var(--state-ok)] animate-pulse-dot"
                        : th.state === "waiting_approval"
                          ? "bg-[var(--state-warn)]"
                          : th.state === "completed"
                            ? "bg-[var(--state-ok)]"
                            : th.state === "failed" || th.state === "budget_blocked"
                              ? "bg-[var(--state-err)]"
                              : "bg-[var(--text-muted)]";
                    return (
                      <div
                        key={th.id}
                        className="px-3 py-2 flex items-center justify-between gap-3 min-w-0"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className={`h-2 w-2 rounded-full shrink-0 ${dotClass}`} />
                          <span className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                            {th.title}
                          </span>
                          <span className="shrink-0 inline-flex items-center gap-1 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                            <GitBranch className="h-2.5 w-2.5 text-[var(--text-muted)]" />
                            <span>
                              {th.worktree_mode === "worktree" && th.git_branch
                                ? th.git_branch
                                : "shared"}
                            </span>
                          </span>
                          <span className="hidden sm:inline text-[11px] text-[var(--text-muted)] truncate">
                            {formatRelativeTime(th.updated_at)}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--text-secondary)]">
                          <button
                            type="button"
                            onClick={() => inspectThread(th.id)}
                            className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <Eye className="h-3 w-3 text-[var(--text-muted)]" />
                            <span>Inspect</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openFileInDiffs(undefined, th.id)}
                            className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <FileDiff className="h-3 w-3 text-[var(--text-muted)]" />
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

  const activeMergePolicy: SwarmMergePolicy =
    activeSwarm?.merge_policy === "lead_auto_merge" ? "lead_auto_merge" : "human_only";
  const taskCount = activeSwarm?.tasks?.length ?? 0;

  return (
    <div className="flex flex-col h-full w-full bg-[var(--bg-canvas)] min-w-0 overflow-hidden">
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

      {/* Clean 3-Tab Sub-Navigation Strip */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-5 py-2 border-b-[1.5px] border-[var(--border-ink)] bg-[var(--bg-pane)]">
        <div role="tablist" aria-label="Swarm views" className="inline-flex items-center gap-1.5">
          {(
            [
              {
                id: "board" as SwarmTab,
                label: "Board",
                hint: "Kanban & Atomic PRs",
                icon: Kanban,
                badge: taskCount,
              },
              {
                id: "agents" as SwarmTab,
                label: "Agents",
                hint: "Live Fleet & Feed",
                icon: Bot,
                badge: swarmThreads.length,
              },
              {
                id: "planning" as SwarmTab,
                label: "Spec & Planning",
                hint: "Eval Skill & Task DAG",
                icon: Compass,
                badge: swarmCollisions.length > 0 ? swarmCollisions.length : undefined,
                warnBadge: swarmCollisions.length > 0,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer border-[1.5px] ${
                  isActive
                    ? "bg-[var(--accent-cobalt)] text-white border-[var(--border-ink)] shadow-[0_2px_0_var(--border-ink)]"
                    : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--accent-cobalt)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
                {typeof tab.badge === "number" && (
                  <span
                    className={`rounded-full px-1.5 py-0 font-mono text-[10px] leading-4 tabular-nums ${
                      isActive
                        ? "bg-white/20 text-white"
                        : "warnBadge" in tab && tab.warnBadge
                          ? "bg-[var(--state-warn-bg)] text-[var(--state-warn-text)] border border-[var(--state-warn-border)]"
                          : "bg-[var(--bg-inset)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="hidden md:flex items-center gap-2 text-[11px] font-mono text-[var(--text-muted)]">
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              activeMergePolicy === "lead_auto_merge"
                ? "border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] text-[var(--state-ok-text)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
            }`}
          >
            {activeMergePolicy === "lead_auto_merge" ? (
              <GitMerge className="h-2.5 w-2.5" />
            ) : (
              <Lock className="h-2.5 w-2.5" />
            )}
            <span>
              {activeMergePolicy === "lead_auto_merge" ? "Lead Auto-Merge" : "Human Merge Gate"}
            </span>
          </span>
          <span>target: {activeSwarm.target_branch}</span>
        </div>
      </div>

      {/* Scrollable Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 space-y-3.5">
        {/* Offline Runner or Fetch Error Banners */}
        {runnerOffline && (
          <div className="rounded-lg bg-[var(--state-warn-bg)] border border-[var(--state-warn-border)] px-3.5 py-2 flex items-center justify-between gap-3 text-[12px] text-[var(--state-warn-text)]">
            <div className="flex items-center gap-2 min-w-0">
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-[var(--state-warn)]" />
              <span className="truncate">
                Runner <span className="font-mono">{swarmRunner?.name}</span> is offline. Live diff
                stats, terminal sessions, and branch merges will resume once reconnected.
              </span>
            </div>
          </div>
        )}

        {detailError && (
          <div className="rounded-lg bg-[var(--state-err-bg)] border border-[var(--state-err-border)] px-3.5 py-2 flex items-center justify-between gap-3 text-[12px] text-[var(--state-err-text)]">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--state-err)]" />
              <span className="truncate">{detailError}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadSwarmDetail(activeSwarm.id)}
              className="shrink-0 inline-flex items-center gap-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] cursor-pointer"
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

        {/* Shared File-Collision Radar Banner (shown whenever active across Board / Planning) */}
        {swarmCollisions.length > 0 && activeTab !== "agents" && (
          <div className="rounded-xl border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--state-warn-text)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--state-warn)]" />
                <span>
                  File-Collision Radar: {swarmCollisions.length}{" "}
                  {swarmCollisions.length === 1 ? "file" : "files"} edited by multiple agents
                </span>
              </div>
              <span className="font-mono text-[10.5px] text-[var(--state-warn-text)]/80">
                Inspect or accept block-by-block before merging
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {swarmCollisions.map((col) => (
                <div
                  key={col.path}
                  className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-[var(--state-warn-border)] bg-[var(--bg-inset)] px-2 py-1 text-[11px]"
                >
                  <span className="font-mono font-medium text-[var(--state-warn-text)]">{col.path}</span>
                  <span className="text-[var(--text-muted)]">→</span>
                  {col.contributors.map((c) => (
                    <button
                      key={c.thread_id}
                      type="button"
                      onClick={() => openFileInDiffs(col.path, c.thread_id)}
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)] hover:border-[var(--accent-cobalt)] cursor-pointer"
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

        {/* TAB 1: BOARD (4-Column Kanban & Atomic PRs) */}
        {activeTab === "board" && (
          <div className="pb-2">
            <SwarmTicketBoard
              tasks={activeSwarm.tasks ?? []}
              threads={swarmThreads}
              targetBranch={activeSwarm.target_branch}
              mergePolicy={activeMergePolicy}
              updatingPolicy={updatingPolicy}
              diffStatsByThreadId={diffStatsByThreadId}
              mergedThreadIds={mergedThreadIds}
              mergingThreadIds={mergingThreadIds}
              onSelectThread={(tid) => inspectThread(tid)}
              onOpenDiffs={(path, tid) => openFileInDiffs(path, tid)}
              onMergeThread={(th) => void handleMergeThread(th)}
              onChangeMergePolicy={handleChangeMergePolicy}
              onAddTicket={handleAddStructuredTicket}
            />
          </div>
        )}

        {/* TAB 2: AGENTS (Live Fleet Hierarchy + Swarm Activity Board) */}
        {activeTab === "agents" && (
          <div className="grid grid-cols-12 gap-4 items-start pb-2">
            <div className="col-span-12 xl:col-span-8 min-w-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="studio-kicker">
                  Agent Fleet &amp; Worktrees ({swarmThreads.length})
                </span>
                <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                  Adaptive Topology · 1-click Diffs, Preview &amp; VS Code
                </span>
              </div>
              {swarmThreads.length === 0 ? (
                <div className="studio-card p-8 flex flex-col items-center justify-center text-center">
                  <p className="text-[13px] font-bold text-[var(--text-primary)]">
                    No worktree agents in this swarm yet
                  </p>
                  <p className="mt-1 text-[12px] text-[var(--text-muted)] max-w-sm">
                    Spawn one or more agents on isolated git branches to execute tasks in parallel.
                  </p>
                  <button
                    type="button"
                    onClick={() => setModalMode("spawn-agent")}
                    className="studio-btn-orange mt-3.5 h-8 px-4 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Spawn First Agent</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {swarmThreads.map((thread) => (
                    <AgentWorktreeCard
                      key={thread.id}
                      thread={thread}
                      targetBranch={activeSwarm.target_branch}
                      workspaceRootPath={swarmWorkspace?.root_path}
                      parentTitle={
                        thread.parent_thread_id
                          ? threadTitleById.get(thread.parent_thread_id)
                          : undefined
                      }
                      assignedTickets={ticketsByThreadId[thread.id]}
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

            <div className="col-span-12 xl:col-span-4 min-w-0">
              <SwarmBoard messages={swarmMessages} onPostNote={handlePostNote} />
            </div>
          </div>
        )}

        {/* TAB 3: SPEC & PLANNING (Swarm Spec + Refinable Evaluation Skill + Task DAG) */}
        {activeTab === "planning" && (
          <div className="space-y-4 pb-2">
            <div className="grid grid-cols-12 gap-4 items-start">
              {/* Left 5 cols: Spec & Acceptance Criteria */}
              <div className="col-span-12 xl:col-span-5 min-w-0">
                <section className="studio-card overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-4 py-2.5">
                    <span className="studio-kicker">01 · Swarm Spec &amp; Acceptance Criteria</span>
                    <span className="studio-pill-lilac px-2 py-0 font-mono text-[10px] leading-4">
                      target: {activeSwarm.target_branch}
                    </span>
                  </div>
                  <div className="p-4 space-y-3">
                    {activeSwarm.goal && activeSwarm.goal.trim().length > 0 ? (
                      <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-[var(--text-primary)]">
                        {activeSwarm.goal}
                      </p>
                    ) : (
                      <p className="text-[12px] text-[var(--text-muted)]">
                        No goal specification attached to this swarm.
                      </p>
                    )}

                    <div className="pt-2.5 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-[var(--text-secondary)] font-medium">
                        PR Merge Policy:
                      </span>
                      <div className="inline-flex items-center rounded-full border border-[var(--border-ink)] bg-[var(--bg-inset)] p-0.5 text-[10.5px]">
                        <button
                          type="button"
                          disabled={updatingPolicy}
                          onClick={() => {
                            if (activeMergePolicy !== "human_only") {
                              void handleChangeMergePolicy("human_only");
                            }
                          }}
                          className={`rounded-full px-2.5 py-0.5 font-semibold cursor-pointer ${
                            activeMergePolicy !== "lead_auto_merge"
                              ? "bg-[var(--accent-cobalt)] text-white"
                              : "text-[var(--text-secondary)]"
                          }`}
                        >
                          Human Merges
                        </button>
                        <button
                          type="button"
                          disabled={updatingPolicy}
                          onClick={() => {
                            if (activeMergePolicy !== "lead_auto_merge") {
                              void handleChangeMergePolicy("lead_auto_merge");
                            }
                          }}
                          className={`rounded-full px-2.5 py-0.5 font-semibold cursor-pointer ${
                            activeMergePolicy === "lead_auto_merge"
                              ? "bg-[var(--state-ok)] text-white"
                              : "text-[var(--text-secondary)]"
                          }`}
                        >
                          Lead Auto-Merge
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              </div>

              {/* Right 7 cols: Task Dependency Graph */}
              <div className="col-span-12 xl:col-span-7 min-w-0">
                <TaskDependencyGraph
                  swarm={activeSwarm}
                  threads={swarmThreads}
                  activeThreadId={activeThreadId}
                  mergedThreadIds={mergedThreadIds}
                  onSelectThread={(tid) => inspectThread(tid)}
                  onAddTask={handleAddTask}
                />
              </div>
            </div>

            {/* Full-width Live Refinable Swarm Evaluation Skill Editor */}
            <SwarmSkillEditor />
          </div>
        )}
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
