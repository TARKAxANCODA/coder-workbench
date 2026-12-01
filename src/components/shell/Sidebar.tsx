import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  FolderGit2,
  GitBranch,
  Layers,
  Loader2,
  LogOut,
  Plus,
  Settings,
  Terminal,
  Workflow,
} from "lucide-react";
import { getBrandName } from "../../config/brand";
import { extractBashCommandPrefix } from "../../lib/events";
import { formatCurrency, formatRelativeTime, isAdminRole } from "../../lib/format";
import type {
  PendingApproval,
  RunnerStatus,
  Swarm,
  TerminalStatusInfo,
  Thread,
  ThreadState,
  Workspace,
} from "../../lib/types";
import { useWorkbench } from "../../state/store";

function formatApprovalSummary(ap?: PendingApproval, fallback?: string): string {
  if (!ap) return fallback || "Waiting for tool approval";
  const args = ap.args ?? {};
  const raw =
    typeof args.command === "string"
      ? args.command
      : typeof args.cmd === "string"
        ? args.cmd
        : typeof args.path === "string"
          ? args.path
          : typeof args.file_path === "string"
            ? args.file_path
            : typeof args.url === "string"
              ? args.url
              : typeof args.pattern === "string"
                ? args.pattern
                : "";
  const detail = raw.replace(/\s+/g, " ").trim();
  return detail ? `${ap.tool}: ${detail}` : ap.tool;
}

function getRunnerStatusDotClass(status?: RunnerStatus): string {
  switch (status) {
    case "online":
      return "bg-[#22C55E]";
    case "waking":
      return "bg-[#F59E0B] animate-pulse-dot";
    case "sleeping":
      return "bg-[#687082]";
    default:
      return "bg-[#4B5263]";
  }
}

function getRunnerStatusLabel(status?: RunnerStatus): string {
  switch (status) {
    case "online":
      return "Online";
    case "waking":
      return "Waking";
    case "sleeping":
      return "Sleeping";
    default:
      return "Offline";
  }
}

const ThreadStatusIcon: React.FC<{ state: ThreadState }> = ({ state }) => {
  switch (state) {
    case "working":
      return (
        <span
          className="inline-block h-2 w-2 rounded-full bg-[#22C55E] animate-pulse-dot shrink-0"
          title="Working"
        />
      );
    case "waiting_approval":
      return (
        <span
          className="inline-block h-2 w-2 rounded-full bg-[#F59E0B] animate-pulse-dot shrink-0"
          title="Waiting for approval"
        />
      );
    case "waiting_user":
      return (
        <span
          className="inline-block h-2 w-2 rounded-full bg-[#818CF8] shrink-0"
          title="Waiting for your input"
        />
      );
    case "completed":
      return (
        <span
          className="inline-flex items-center justify-center h-3.5 w-3.5 rounded-full bg-[#22C55E]/15 text-[#22C55E] shrink-0"
          title="Completed"
        >
          <Check className="w-2.5 h-2.5 stroke-[2.75]" />
        </span>
      );
    case "failed":
    case "budget_blocked":
      return (
        <span
          className="inline-block h-2 w-2 rounded-full bg-[#EF4444] shrink-0"
          title={state === "budget_blocked" ? "Budget cap reached" : "Failed"}
        />
      );
    default:
      return (
        <span
          className="inline-block h-2 w-2 rounded-full bg-[#4B5263] shrink-0"
          title="Idle"
        />
      );
  }
};

function getTerminalBadgeStyle(state: TerminalStatusInfo["state"]): string {
  switch (state) {
    case "working":
      return "text-[#22C55E] bg-[#22C55E]/10 border-[#22C55E]/25";
    case "blocked":
      return "text-[#F59E0B] bg-[#F59E0B]/10 border-[#F59E0B]/30";
    case "error":
      return "text-[#EF4444] bg-[#EF4444]/10 border-[#EF4444]/30";
    case "done":
      return "text-[#22C55E] bg-[#22C55E]/10 border-[#22C55E]/25";
    default:
      return "text-[#9AA2B1] bg-white/[0.04] border-white/[0.08]";
  }
}

export const Sidebar: React.FC<{ onLaunchSwarm?: () => void }> = ({ onLaunchSwarm }) => {
  const {
    me,
    runners,
    workspaces,
    swarms,
    threads,
    previewPortsByRunnerId,
    previewsByWorkspaceId,
    terminalStatusByPtyId,
    sseConnected,
    activeView,
    setActiveView,
    activeWorkspace,
    setActiveWorkspaceId,
    activeSwarmId,
    setActiveSwarmId,
    activeThread,
    activeThreadId,
    inspectThread,
    openPortInPreview,
    focusMode,
    setCommandPaletteOpen,
    openRunnerModal,
    pendingApprovalsByThreadId,
    ensurePendingApprovalsLoaded,
    resolveApproval,
    disconnect,
  } = useWorkbench();

  const [spaceMenuOpen, setSpaceMenuOpen] = useState(false);
  const [submittingApprovalId, setSubmittingApprovalId] = useState<string | null>(null);
  const spaceMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!spaceMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (spaceMenuRef.current && !spaceMenuRef.current.contains(e.target as Node)) {
        setSpaceMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSpaceMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [spaceMenuOpen]);

  const admin = isAdminRole(me?.user.role);
  const brandTitle = getBrandName(me?.tenant.name);

  // Runner lookup map for live status
  const runnerById = useMemo(() => {
    const map = new Map<string, RunnerStatus>();
    for (const r of runners) {
      map.set(r.id, r.status);
    }
    return map;
  }, [runners]);

  const resolveWorkspaceRunnerStatus = (ws: Workspace | null): RunnerStatus => {
    if (!ws) return "offline";
    return runnerById.get(ws.runner_id) ?? ws.runner_status ?? "offline";
  };

  // Budget progress calculation
  const effectiveBudget = useMemo(() => {
    if (!me?.budgets || me.budgets.length === 0) return null;
    return (
      me.budgets.find((b) => b.scope_type === "user" && b.scope_id === me.user.id) ??
      me.budgets.find((b) => b.scope_type === "user") ??
      me.budgets[0]
    );
  }, [me]);

  const activeTierLabel = useMemo(() => {
    const slug = activeThread?.selected_tier_slug;
    const matched =
      (slug ? me?.tiers.find((t) => t.slug === slug) : undefined) ?? me?.tiers[0];
    return matched?.display_name || "Standard Tier";
  }, [me, activeThread]);

  const budgetMetrics = useMemo(() => {
    if (!effectiveBudget) return null;
    const spent = effectiveBudget.spent_microcents;
    const hard = effectiveBudget.hard_limit_microcents;
    const soft = effectiveBudget.soft_limit_microcents;
    const pct = hard > 0 ? Math.min(100, Math.max(0, (spent / hard) * 100)) : 0;
    let barColor = "bg-[#22C55E]";
    let textAccent = "text-[#9AA2B1]";
    if (hard > 0 && (spent >= hard || pct >= 90)) {
      barColor = "bg-[#EF4444]";
      textAccent = "text-[#FCA5A5]";
    } else if ((soft && soft > 0 && spent >= soft) || pct >= 75) {
      barColor = "bg-[#F59E0B]";
      textAccent = "text-[#FCD34D]";
    }
    return {
      spentText: formatCurrency(spent, me?.tenant),
      hardText: hard > 0 ? formatCurrency(hard, me?.tenant) : "∞",
      pct,
      barColor,
      textAccent,
      period: effectiveBudget.period,
      reserved: effectiveBudget.reserved_microcents,
    };
  }, [effectiveBudget, me]);

  // Swarms strictly scoped to active workspace
  const visibleSwarms = useMemo(() => {
    if (!activeWorkspace) return swarms;
    return swarms.filter((s) => s.workspace_id === activeWorkspace.id);
  }, [swarms, activeWorkspace]);

  // Threads in active workspace (or all if no workspace active)
  const visibleThreads = useMemo(() => {
    if (!activeWorkspace) return threads;
    return threads.filter((t) => t.workspace_id === activeWorkspace.id);
  }, [threads, activeWorkspace]);

  // Helper to resolve live OSC 7501 status for a thread
  const terminalStatuses = useMemo(
    () => Object.values(terminalStatusByPtyId),
    [terminalStatusByPtyId],
  );

  const getThreadTerminalStatus = (
    thread: Thread,
    runnerId?: string,
  ): TerminalStatusInfo | null => {
    if (terminalStatuses.length === 0) return null;
    const exact = terminalStatuses.find(
      (s) => s.ptyId === thread.id || s.ptyId.includes(thread.id),
    );
    if (exact) return exact;
    if (thread.id === activeThreadId && runnerId) {
      const onRunner = terminalStatuses
        .filter((s) => s.runnerId === runnerId)
        .sort((a, b) => Date.parse(b.updatedAt || "") - Date.parse(a.updatedAt || ""));
      if (onRunner[0]) return onRunner[0];
    }
    return null;
  };

  // Helper to resolve live swarm status
  const getSwarmMeta = (swarm: Swarm) => {
    const swarmThreads = threads.filter((t) => t.swarm_id === swarm.id);
    const agentCount = swarmThreads.length > 0 ? swarmThreads.length : (swarm.tasks?.length ?? 0);
    const hasApproval = swarmThreads.some((t) => t.state === "waiting_approval");
    const hasWorking = swarmThreads.some((t) => t.state === "working");
    const hasFailed = swarmThreads.some(
      (t) => t.state === "failed" || t.state === "budget_blocked",
    );

    let dotClass = "bg-[#687082]";
    let statusLabel: string = swarm.status;
    if (hasApproval) {
      dotClass = "bg-[#F59E0B] animate-pulse-dot";
      statusLabel = "approval";
    } else if (hasWorking) {
      dotClass = "bg-[#22C55E] animate-pulse-dot";
      statusLabel = "running";
    } else if (hasFailed) {
      dotClass = "bg-[#EF4444]";
      statusLabel = "attention";
    } else if (swarm.status === "active") {
      dotClass = "bg-[#22C55E]";
      statusLabel = "active";
    } else if (swarm.status === "completed") {
      dotClass = "bg-[#22C55E]/70";
      statusLabel = "completed";
    }
    return { agentCount, dotClass, statusLabel };
  };

  // Pinned Live Approval Alert items
  const liveApprovalEntries = useMemo(() => {
    const list: Array<{
      threadId: string;
      thread: Thread | undefined;
      runId: string;
      approval?: PendingApproval;
      count: number;
    }> = [];
    const seen = new Set<string>();

    for (const [threadId, entry] of Object.entries(pendingApprovalsByThreadId)) {
      if (entry.approvals.length > 0) {
        seen.add(threadId);
        list.push({
          threadId,
          thread: threads.find((t) => t.id === threadId),
          runId: entry.runId || entry.approvals[0]?.run_id || "",
          approval: entry.approvals[0],
          count: entry.approvals.length,
        });
      }
    }

    for (const t of threads) {
      if (t.state === "waiting_approval" && !seen.has(t.id)) {
        seen.add(t.id);
        list.push({
          threadId: t.id,
          thread: t,
          runId: "",
          approval: undefined,
          count: Math.max(1, t.pending_approval_count || 1),
        });
      }
    }

    return list;
  }, [pendingApprovalsByThreadId, threads]);

  const activeApproval = liveApprovalEntries[0] ?? null;

  useEffect(() => {
    if (activeApproval && !activeApproval.approval) {
      void ensurePendingApprovalsLoaded(activeApproval.threadId);
    }
  }, [activeApproval, ensurePendingApprovalsLoaded]);

  const handleApprovalAction = async (
    decision: "approve" | "deny",
    scope: "once" | "workspace" = "once",
  ) => {
    if (!activeApproval?.approval || !activeApproval.runId) return;
    const ap = activeApproval.approval;
    const actionKey = decision === "approve" && scope === "workspace" ? "workspace" : decision;
    setSubmittingApprovalId(`${ap.call_id}:${actionKey}`);
    try {
      const cmdPrefix =
        decision === "approve" && scope === "workspace" && ap.tool === "bash"
          ? extractBashCommandPrefix(ap.args) || undefined
          : undefined;
      await resolveApproval(activeApproval.threadId, activeApproval.runId, [
        {
          call_id: ap.call_id,
          decision,
          args_hash: ap.args_hash,
          ...(decision === "approve" && scope === "workspace"
            ? { scope: "workspace" as const, tool: ap.tool, command_prefix: cmdPrefix }
            : {}),
        },
      ]);
    } catch {
      // Toast already emitted by store
    } finally {
      setSubmittingApprovalId(null);
    }
  };

  const activeWsPorts = activeWorkspace
    ? (previewPortsByRunnerId[activeWorkspace.runner_id] ?? [])
    : [];

  return (
    <div className="h-full w-full flex flex-col bg-[#0F1116] border-r border-white/[0.065] select-none overflow-hidden">
      {/* Header: Geometric Mark + Brand + SSE Live Dot + Cmd+K */}
      <div className="h-11 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-white/[0.065]">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-6 w-6 rounded-md bg-[#161921] border border-white/[0.09] flex items-center justify-center shrink-0">
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="text-[#E8EAEF]"
            >
              <path
                d="M12 3.5L19.5 7.75V16.25L12 20.5L4.5 16.25V7.75L12 3.5Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path
                d="M12 12V20.5M12 12L19.5 7.75M12 12L4.5 7.75"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span
            className="min-w-0 truncate text-[13px] font-semibold tracking-[-0.015em] text-[#E8EAEF]"
            title={brandTitle}
          >
            {brandTitle}
          </span>
          <span
            className={`h-1.5 w-1.5 rounded-full shrink-0 ${
              sseConnected ? "bg-[#22C55E]" : "bg-[#F59E0B] animate-pulse-dot"
            }`}
            title={sseConnected ? "Live event stream connected" : "Reconnecting live event stream"}
          />
        </div>

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title="Open Command Palette (⌘K)"
          className="kbd hover:bg-white/[0.09] hover:text-[#E8EAEF] transition-colors cursor-pointer shrink-0"
        >
          ⌘K
        </button>
      </div>

      {/* Primary Nav Icon Bar */}
      <div
        className={`shrink-0 grid border-b border-white/[0.065] bg-[#0B0D11]/55 px-1.5 pt-1.5 ${
          admin ? "grid-cols-4" : "grid-cols-3"
        } gap-0.5`}
      >
        <button
          type="button"
          onClick={() => setActiveView("swarm")}
          className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-t-md border-b-2 transition-colors ${
            activeView === "swarm"
              ? "border-[#3B82F6] bg-[#161921]/80 text-[#E8EAEF]"
              : "border-transparent text-[#687082] hover:text-[#9AA2B1] hover:bg-white/[0.03]"
          }`}
        >
          <Workflow className="w-3.5 h-3.5" />
          <span className="text-[10px] font-medium leading-none">Swarm</span>
        </button>

        <button
          type="button"
          onClick={() => openRunnerModal("workspace")}
          title="Manage Spaces & Runners"
          className="flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-t-md border-b-2 border-transparent text-[#687082] hover:text-[#9AA2B1] hover:bg-white/[0.03] transition-colors"
        >
          <Layers className="w-3.5 h-3.5" />
          <span className="text-[10px] font-medium leading-none">Spaces</span>
        </button>

        {admin && (
          <button
            type="button"
            onClick={() => setActiveView("admin")}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-t-md border-b-2 transition-colors ${
              activeView === "admin"
                ? "border-[#3B82F6] bg-[#161921]/80 text-[#E8EAEF]"
                : "border-transparent text-[#687082] hover:text-[#9AA2B1] hover:bg-white/[0.03]"
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="text-[10px] font-medium leading-none">Admin</span>
          </button>
        )}

        <button
          type="button"
          onClick={disconnect}
          title={
            me
              ? `${me.user.display_name} (${me.user.email} · ${me.user.role}) — Click to disconnect`
              : "Disconnect"
          }
          className="flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-t-md border-b-2 border-transparent text-[#687082] hover:text-[#FCA5A5] hover:bg-[#EF4444]/[0.06] transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="text-[10px] font-medium leading-none">Sign out</span>
        </button>
      </div>

      {/* Personal Budget Progress Pill */}
      <div className="shrink-0 px-2.5 pt-2.5 pb-2 border-b border-white/[0.065]">
        <button
          type="button"
          onClick={() => {
            if (admin) setActiveView("admin");
          }}
          title={
            budgetMetrics
              ? `${activeTierLabel} · ${budgetMetrics.spentText} / ${budgetMetrics.hardText} (${budgetMetrics.period})${
                  budgetMetrics.reserved > 0
                    ? ` · ${formatCurrency(budgetMetrics.reserved, me?.tenant)} reserved`
                    : ""
                }`
              : `${activeTierLabel} · No active budget cap`
          }
          className={`w-full rounded-lg bg-[#161921] border border-white/[0.065] px-2.5 py-2 text-left transition-colors ${
            admin ? "hover:border-white/[0.12] cursor-pointer" : "cursor-default"
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-[#E8EAEF] truncate">{activeTierLabel}</span>
            {budgetMetrics ? (
              <span
                className={`font-mono tabular-nums text-[10.5px] shrink-0 ${budgetMetrics.textAccent}`}
              >
                {budgetMetrics.spentText}
                <span className="text-[#4B5263] mx-0.5">/</span>
                {budgetMetrics.hardText}
              </span>
            ) : (
              <span className="font-mono text-[10.5px] text-[#687082] shrink-0">Active</span>
            )}
          </div>
          {budgetMetrics && (
            <div className="mt-1.5 h-[3px] w-full rounded-full bg-white/[0.07] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${budgetMetrics.barColor}`}
                style={{ width: `${Math.max(budgetMetrics.pct, 2)}%` }}
              />
            </div>
          )}
        </button>
      </div>

      {/* Space Switcher */}
      <div className="shrink-0 px-2.5 py-2 border-b border-white/[0.065]" ref={spaceMenuRef}>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#687082]">
            Space
          </span>
          <button
            type="button"
            onClick={() => openRunnerModal("workspace")}
            title="Add Space / Runner"
            className="inline-flex items-center gap-0.5 text-[10px] text-[#687082] hover:text-[#E8EAEF] transition-colors"
          >
            <Plus className="w-3 h-3" />
            <span>Add</span>
          </button>
        </div>

        {workspaces.length === 0 ? (
          <button
            type="button"
            onClick={() => openRunnerModal("workspace")}
            className="w-full rounded-md border border-dashed border-white/[0.12] bg-[#0B0D11] hover:bg-[#161921] px-2.5 py-2 text-[11.5px] text-[#9AA2B1] hover:text-[#E8EAEF] flex items-center justify-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Space / Runner</span>
          </button>
        ) : (
          <div className="relative">
            <button
              type="button"
              onClick={() => setSpaceMenuOpen((v) => !v)}
              className="w-full rounded-md bg-[#0B0D11] hover:bg-[#161921] border border-white/[0.075] px-2.5 py-1.5 flex items-center justify-between gap-2 text-left transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${getRunnerStatusDotClass(
                    resolveWorkspaceRunnerStatus(activeWorkspace),
                  )}`}
                  title={`Runner ${getRunnerStatusLabel(resolveWorkspaceRunnerStatus(activeWorkspace))}`}
                />
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#E8EAEF] truncate leading-tight">
                    {activeWorkspace?.name ?? "Select Space"}
                  </div>
                  {activeWorkspace && (
                    <div className="text-[10px] font-mono text-[#687082] truncate leading-tight mt-0.5">
                      {activeWorkspace.default_branch} ·{" "}
                      {getRunnerStatusLabel(resolveWorkspaceRunnerStatus(activeWorkspace))}
                    </div>
                  )}
                </div>
              </div>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#687082] shrink-0 transition-transform ${
                  spaceMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {spaceMenuOpen && (
              <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-lg bg-[#141720] border border-white/[0.1] shadow-[0_14px_32px_rgba(0,0,0,0.6)] py-1 overflow-hidden">
                <div className="max-h-52 overflow-y-auto">
                  {workspaces.map((ws) => {
                    const status = resolveWorkspaceRunnerStatus(ws);
                    const isSelected = ws.id === activeWorkspace?.id;
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        onClick={() => {
                          setActiveWorkspaceId(ws.id);
                          setSpaceMenuOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 flex items-center gap-2 text-left transition-colors ${
                          isSelected
                            ? "bg-[#3B82F6]/12 text-[#E8EAEF]"
                            : "text-[#9AA2B1] hover:bg-white/[0.04] hover:text-[#E8EAEF]"
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${getRunnerStatusDotClass(status)}`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[12px] font-medium truncate">{ws.name}</div>
                          <div className="text-[10px] font-mono text-[#687082] truncate">
                            {ws.root_path}
                          </div>
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
                <div className="border-t border-white/[0.065] mt-1 pt-1 px-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSpaceMenuOpen(false);
                      openRunnerModal("workspace");
                    }}
                    className="w-full rounded px-2 py-1.5 text-[11.5px] text-[#9AA2B1] hover:text-[#E8EAEF] hover:bg-white/[0.05] flex items-center gap-1.5 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#3B82F6]" />
                    <span>Add Space / Runner</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Middle Rail: Swarms + Worktree Agents */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2.5 space-y-4">
        {/* Compact Swarms Section */}
        <section>
          <div className="flex items-center justify-between mb-1.5 px-0.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#687082]">
                Swarm Runs
              </span>
              {visibleSwarms.length > 0 && (
                <span className="font-mono tabular-nums text-[10px] text-[#4B5263]">
                  {visibleSwarms.length}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onLaunchSwarm?.()}
              disabled={!onLaunchSwarm}
              title="Launch Swarm"
              className="p-0.5 rounded text-[#687082] hover:text-[#E8EAEF] hover:bg-white/[0.05] disabled:opacity-35 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {visibleSwarms.length === 0 ? (
            <div className="rounded-md bg-[#0B0D11]/70 border border-white/[0.05] px-2.5 py-2 text-[11px] text-[#687082] flex items-center justify-between gap-2">
              <span className="truncate">No swarms yet</span>
              {onLaunchSwarm && (
                <button
                  type="button"
                  onClick={onLaunchSwarm}
                  className="text-[11px] text-[#3B82F6] hover:text-[#60A5FA] font-medium shrink-0"
                >
                  Launch
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              {visibleSwarms.map((swarm) => {
                const { agentCount, dotClass, statusLabel } = getSwarmMeta(swarm);
                const isActive = activeView === "swarm" && activeSwarmId === swarm.id;
                return (
                  <button
                    key={swarm.id}
                    type="button"
                    onClick={() => {
                      setActiveWorkspaceId(swarm.workspace_id);
                      setActiveSwarmId(swarm.id);
                      setActiveView("swarm");
                    }}
                    className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      isActive
                        ? "bg-[#161921] border-[#3B82F6]/45 text-[#E8EAEF]"
                        : "bg-[#0B0D11]/45 border-white/[0.05] text-[#9AA2B1] hover:bg-[#161921]/70 hover:text-[#E8EAEF]"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`h-2 w-2 rounded-full shrink-0 ${dotClass}`} />
                      <span className="min-w-0 flex-1 truncate text-[12px] font-medium">
                        {swarm.title}
                      </span>
                    </div>
                    <div className="mt-1 pl-4 flex items-center gap-1.5 text-[10.5px] text-[#687082] font-mono tabular-nums">
                      <span>
                        {agentCount} {agentCount === 1 ? "agent" : "agents"}
                      </span>
                      <span>·</span>
                      <span className="truncate">{statusLabel}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Dense Scannable Worktree Threads List */}
        <section>
          <div className="flex items-center justify-between mb-1.5 px-0.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#687082]">
                Worktree Agents
              </span>
              {visibleThreads.length > 0 && (
                <span className="font-mono tabular-nums text-[10px] text-[#4B5263]">
                  {visibleThreads.length}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => openRunnerModal("thread")}
              title="New Worktree Agent"
              className="inline-flex items-center gap-0.5 text-[10px] text-[#687082] hover:text-[#E8EAEF] px-1 py-0.5 rounded hover:bg-white/[0.05] transition-colors"
            >
              <Plus className="w-3 h-3" />
              <span>New Thread</span>
            </button>
          </div>

          {visibleThreads.length === 0 ? (
            <div className="rounded-md bg-[#0B0D11]/70 border border-white/[0.05] px-2.5 py-2.5 text-[11px] text-[#687082] space-y-1.5">
              <div className="flex items-center gap-1.5 text-[#9AA2B1]">
                <FolderGit2 className="w-3.5 h-3.5 text-[#687082]" />
                <span>No active worktree threads</span>
              </div>
              <button
                type="button"
                onClick={() => openRunnerModal("thread")}
                className="text-[11px] text-[#3B82F6] hover:text-[#60A5FA] font-medium"
              >
                + Spawn worktree agent
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              {visibleThreads.map((thread) => {
                const isSelected = thread.id === activeThreadId;
                const dimmed = focusMode && !isSelected;
                const branchLabel =
                  thread.git_branch ||
                  (thread.worktree_mode === "shared" ? "shared" : "worktree");
                const threadWs = workspaces.find((w) => w.id === thread.workspace_id);
                const runnerId = threadWs?.runner_id ?? activeWorkspace?.runner_id;
                const termStatus = getThreadTerminalStatus(thread, runnerId);
                const rawPorts = runnerId
                  ? (previewPortsByRunnerId[runnerId] ?? activeWsPorts)
                  : activeWsPorts;
                const ownPort =
                  typeof window !== "undefined" && window.location.port
                    ? Number(window.location.port)
                    : -1;
                const wsPreviews = previewsByWorkspaceId[thread.workspace_id] ?? [];
                const hasOwnershipInfo = wsPreviews.some(
                  (p) => Boolean(p.thread_id) || Boolean(p.branch) || Boolean(p.cwd),
                );
                const threadPreviews = hasOwnershipInfo
                  ? wsPreviews.filter(
                      (p) =>
                        p.port !== ownPort &&
                        p.port < 30000 &&
                        (p.thread_id === thread.id ||
                          (thread.worktree_mode === "shared" &&
                            !p.thread_id &&
                            Boolean(p.branch))),
                    )
                  : thread.worktree_mode === "shared"
                    ? rawPorts
                        .filter((p) => p !== ownPort && p < 30000)
                        .map((port) => ({ port, managed: false, branch: undefined }))
                    : [];

                return (
                  <div
                    key={thread.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => inspectThread(thread.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        inspectThread(thread.id);
                      }
                    }}
                    className={`w-full rounded-lg border px-2.5 py-2 text-left cursor-pointer transition-colors ${
                      isSelected
                        ? "bg-[#161921] border-[#3B82F6]/40 text-[#E8EAEF]"
                        : "bg-transparent border-transparent hover:bg-[#161921]/65 hover:border-white/[0.05] text-[#9AA2B1]"
                    } ${dimmed ? "focus-mode-dim" : ""}`}
                  >
                    {/* Top row: status dot + 1-line truncated title + relative time */}
                    <div className="flex items-center gap-2 min-w-0">
                      <ThreadStatusIcon state={thread.state} />
                      <span
                        className={`min-w-0 flex-1 truncate text-[12px] font-medium ${
                          isSelected ? "text-[#E8EAEF]" : "text-[#D4D8E1]"
                        }`}
                        title={thread.title}
                      >
                        {thread.title}
                      </span>
                      {thread.state === "waiting_approval" ? (
                        <span className="shrink-0 font-mono tabular-nums text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30">
                          {Math.max(1, thread.pending_approval_count || 1)}
                        </span>
                      ) : (
                        <span className="shrink-0 font-mono tabular-nums text-[10px] text-[#4B5263]">
                          {formatRelativeTime(thread.updated_at)}
                        </span>
                      )}
                    </div>

                    {/* Metadata chips: git branch + OSC 7501 terminal badge + clickable port pills */}
                    <div className="mt-1.5 pl-4 flex items-center gap-1 flex-wrap">
                      <span
                        className="inline-flex items-center gap-1 max-w-[126px] rounded bg-[#0B0D11] border border-white/[0.065] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA2B1]"
                        title={`Branch: ${branchLabel}`}
                      >
                        <GitBranch className="w-2.5 h-2.5 text-[#687082] shrink-0" />
                        <span className="truncate">{branchLabel}</span>
                      </span>

                      {termStatus && (
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] ${getTerminalBadgeStyle(
                            termStatus.state,
                          )}`}
                          title={`Terminal (${termStatus.ptyId}): ${termStatus.detail || termStatus.state}`}
                        >
                          <Terminal className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate max-w-[60px]">{termStatus.state}</span>
                        </span>
                      )}

                      {threadPreviews.slice(0, 2).map((preview) => (
                        <button
                          key={preview.port}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openPortInPreview(preview.port, thread.id);
                          }}
                          title={`Open localhost:${preview.port}${preview.branch ? ` (${preview.branch})` : ""} in Live Preview`}
                          className="inline-flex items-center gap-1 rounded bg-[#3B82F6]/10 hover:bg-[#3B82F6]/20 border border-[#3B82F6]/25 px-1.5 py-0.5 font-mono tabular-nums text-[10px] text-[#60A5FA] transition-colors"
                        >
                          {preview.managed && (
                            <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                          )}
                          <span>:{preview.port}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Pinned Live Approval Alert Footer Card */}
      {activeApproval && (
        <div className="shrink-0 p-2.5 border-t border-white/[0.065] bg-[#0B0D11]/80">
          <div
            role="button"
            tabIndex={0}
            onClick={() => inspectThread(activeApproval.threadId)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                inspectThread(activeApproval.threadId);
              }
            }}
            className="rounded-lg bg-[#1A140B] border border-[#F59E0B]/35 hover:border-[#F59E0B]/55 p-2.5 cursor-pointer transition-colors"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                <span className="text-[11px] font-semibold text-[#F59E0B] truncate">
                  Live Approval Alert
                </span>
              </div>
              {liveApprovalEntries.length > 1 && (
                <span className="font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded bg-[#F59E0B]/15 text-[#FCD34D] shrink-0">
                  +{liveApprovalEntries.length - 1} more
                </span>
              )}
            </div>

            <div className="mt-1.5 min-w-0">
              <div className="text-[12px] font-medium text-[#E8EAEF] truncate">
                {activeApproval.thread?.title || "Agent Run"}
              </div>
              <div
                className="mt-0.5 font-mono text-[10.5px] text-[#D6C7B2] truncate"
                title={formatApprovalSummary(
                  activeApproval.approval,
                  activeApproval.thread?.activity,
                )}
              >
                {formatApprovalSummary(
                  activeApproval.approval,
                  activeApproval.thread?.activity,
                )}
              </div>
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={
                  !activeApproval.approval ||
                  !activeApproval.runId ||
                  submittingApprovalId !== null
                }
                onClick={(e) => {
                  e.stopPropagation();
                  void handleApprovalAction("approve", "once");
                }}
                title="Allow this tool call once"
                className="rounded-md bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-45 disabled:cursor-not-allowed text-[#05140A] font-semibold text-[11px] py-1.5 px-1.5 flex items-center justify-center gap-1 transition-colors"
              >
                {submittingApprovalId === `${activeApproval.approval?.call_id}:approve` ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Check className="w-3 h-3 stroke-[2.5]" />
                )}
                <span>Allow</span>
              </button>

              <button
                type="button"
                disabled={
                  !activeApproval.approval ||
                  !activeApproval.runId ||
                  submittingApprovalId !== null
                }
                onClick={(e) => {
                  e.stopPropagation();
                  void handleApprovalAction("approve", "workspace");
                }}
                title="Allow and remember for this project"
                className="rounded-md bg-[#22C55E]/15 hover:bg-[#22C55E]/25 border border-[#22C55E]/35 disabled:opacity-45 disabled:cursor-not-allowed text-[#86EFAC] font-medium text-[11px] py-1.5 px-1.5 flex items-center justify-center gap-1 transition-colors"
              >
                {submittingApprovalId === `${activeApproval.approval?.call_id}:workspace` ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : null}
                <span>Project</span>
              </button>

              <button
                type="button"
                disabled={
                  !activeApproval.approval ||
                  !activeApproval.runId ||
                  submittingApprovalId !== null
                }
                onClick={(e) => {
                  e.stopPropagation();
                  void handleApprovalAction("deny");
                }}
                className="rounded-md bg-[#161921] hover:bg-[#EF4444]/15 hover:text-[#FCA5A5] hover:border-[#EF4444]/35 border border-white/[0.1] disabled:opacity-45 disabled:cursor-not-allowed text-[#9AA2B1] font-medium text-[11px] py-1.5 px-1.5 flex items-center justify-center gap-1 transition-colors"
              >
                {submittingApprovalId === `${activeApproval.approval?.call_id}:deny` ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : null}
                <span>Deny</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
