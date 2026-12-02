import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  GitBranch,
  GitMerge,
  Loader2,
  Pause,
  Play,
  Plus,
  Sparkles,
} from "lucide-react";
import type { Swarm, Thread } from "../../lib/types";

export interface SwarmHeaderProps {
  swarm: Swarm;
  swarms: Swarm[];
  workspaceName?: string;
  threads: Thread[];
  readyCount: number;
  isMergingAll: boolean;
  isTogglingPause: boolean;
  onSelectSwarm: (swarmId: string) => void;
  onNewSwarm: () => void;
  onSpawnAgent: () => void;
  onTogglePause: () => void;
  onMergeReady: () => void;
}

export const SwarmHeader: React.FC<SwarmHeaderProps> = ({
  swarm,
  swarms,
  workspaceName,
  threads,
  readyCount,
  isMergingAll,
  isTogglingPause,
  onSelectSwarm,
  onNewSwarm,
  onSpawnAgent,
  onTogglePause,
  onMergeReady,
}) => {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!switcherOpen) return;
    const onDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSwitcherOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [switcherOpen]);

  const workingCount = threads.filter((t) => t.state === "working").length;
  const approvalCount = threads.filter((t) => t.state === "waiting_approval").length;
  const failedCount = threads.filter(
    (t) => t.state === "failed" || t.state === "budget_blocked",
  ).length;
  const totalCount = threads.length;

  const isPaused = swarm.status === "paused";
  const isCompleted = swarm.status === "completed";

  const statusDotClass = isPaused
    ? "bg-[var(--state-warn)]"
    : approvalCount > 0
      ? "bg-[var(--state-warn)] animate-pulse-dot"
      : workingCount > 0
        ? "bg-[var(--state-ok)] animate-pulse-dot"
        : failedCount > 0
          ? "bg-[var(--state-err)]"
          : isCompleted
            ? "bg-[var(--state-ok)]"
            : "bg-[var(--text-muted)]";

  const statusSummary = isPaused
    ? `Paused · ${totalCount} ${totalCount === 1 ? "Agent" : "Agents"}`
    : isCompleted
      ? `Completed · ${totalCount} ${totalCount === 1 ? "Agent" : "Agents"}`
      : approvalCount > 0
        ? `${totalCount} ${totalCount === 1 ? "Agent" : "Agents"} · ${approvalCount} Needs Approval`
        : workingCount > 0
          ? `${workingCount} of ${totalCount} Active`
          : `${totalCount} ${totalCount === 1 ? "Agent" : "Agents"} Ready`;

  const hasMultipleSwarms = swarms.length > 1;

  return (
    <header className="shrink-0 px-5 pt-4 pb-3 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* Left: Swarm identity + target branch */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <div className="relative min-w-0" ref={switcherRef}>
              {hasMultipleSwarms ? (
                <button
                  type="button"
                  onClick={() => setSwitcherOpen((v) => !v)}
                  className="group inline-flex items-center gap-1.5 max-w-full rounded-md -ml-1.5 px-1.5 py-0.5 hover:bg-[var(--hover-wash)] transition-colors text-left"
                  title="Switch active swarm"
                >
                  <h1 className="text-[18px] font-semibold tracking-[-0.015em] text-[var(--text-primary)] truncate">
                    {swarm.title}
                  </h1>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] transition-transform ${
                      switcherOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
              ) : (
                <h1 className="text-[18px] font-semibold tracking-[-0.015em] text-[var(--text-primary)] truncate">
                  {swarm.title}
                </h1>
              )}

              {switcherOpen && hasMultipleSwarms && (
                <div className="absolute left-0 top-full mt-1.5 z-30 w-72 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] py-1 shadow-xl">
                  <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Switch Swarm ({swarms.length})
                  </div>
                  <div className="max-h-60 overflow-y-auto">
                    {swarms.map((item) => {
                      const active = item.id === swarm.id;
                      const dot =
                        item.status === "paused"
                          ? "bg-[var(--state-warn)]"
                          : item.status === "completed"
                            ? "bg-[var(--state-ok)]"
                            : "bg-[var(--accent-cobalt)]";
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onSelectSwarm(item.id);
                            setSwitcherOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                            active
                              ? "bg-[var(--state-accent-bg)] text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dot}`} />
                            <span className="truncate font-medium">{item.title}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              {item.target_branch}
                            </span>
                            {active && <Check className="h-3.5 w-3.5 text-[var(--state-accent-text)]" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {isPaused && (
              <span className="shrink-0 inline-flex items-center rounded bg-[var(--state-warn-bg)] border border-[var(--state-warn-border)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--state-warn)]">
                Paused
              </span>
            )}
            {isCompleted && (
              <span className="shrink-0 inline-flex items-center rounded bg-[var(--state-ok-bg)] border border-[var(--state-ok-border)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--state-ok)]">
                Completed
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass}`} />
              <span className="font-medium text-[var(--text-primary)]">{statusSummary}</span>
            </span>

            <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
              <GitBranch className="h-3 w-3 text-[var(--text-muted)]" />
              <span>target: {swarm.target_branch}</span>
            </span>

            {workspaceName && (
              <span className="text-[11.5px] text-[var(--text-muted)] truncate max-w-[180px]">
                {workspaceName}
              </span>
            )}

            {swarm.goal && (
              <span
                className="text-[11.5px] text-[var(--text-muted)] truncate max-w-md hidden sm:inline"
                title={swarm.goal}
              >
                · {swarm.goal}
              </span>
            )}
          </div>
        </div>

        {/* Right: Swarm lifecycle & merge actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onNewSwarm}
            className="studio-btn-orange h-8 px-3.5 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>New Swarm</span>
          </button>

          <button
            type="button"
            onClick={onSpawnAgent}
            className="studio-btn h-8 px-3 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>Spawn Agent</span>
          </button>

          <button
            type="button"
            onClick={onTogglePause}
            disabled={isTogglingPause}
            className={`h-8 px-3 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
              isPaused ? "studio-btn-warn" : "studio-btn"
            }`}
          >
            {isTogglingPause ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isPaused ? (
              <Play className="h-3.5 w-3.5" />
            ) : (
              <Pause className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            )}
            <span>{isPaused ? "Resume Swarm" : "Pause Swarm"}</span>
          </button>

          <button
            type="button"
            onClick={onMergeReady}
            disabled={readyCount === 0 || isMergingAll}
            title={
              readyCount > 0
                ? `Merge ${readyCount} ready worktree ${readyCount === 1 ? "branch" : "branches"} into ${swarm.target_branch}`
                : "No ready worktree branches to merge yet"
            }
            className={`h-8 px-3.5 rounded-full text-[12px] inline-flex items-center gap-1.5 ${
              readyCount > 0
                ? "studio-btn-ok cursor-pointer disabled:opacity-60"
                : "studio-btn cursor-not-allowed"
            }`}
          >
            {isMergingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <GitMerge className="h-3.5 w-3.5" />
            )}
            <span className="tabular-nums">
              {isMergingAll ? "Merging…" : `Merge Ready (${readyCount})`}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
};
