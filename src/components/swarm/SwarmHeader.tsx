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
    ? "bg-[#F59E0B]"
    : approvalCount > 0
      ? "bg-[#F59E0B] animate-pulse-dot"
      : workingCount > 0
        ? "bg-[#22C55E] animate-pulse-dot"
        : failedCount > 0
          ? "bg-[#EF4444]"
          : isCompleted
            ? "bg-[#22C55E]"
            : "bg-[#687082]";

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
    <header className="shrink-0 px-5 pt-4 pb-3 border-b border-white/[0.065] bg-[#090A0D]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* Left: Swarm identity + target branch */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <div className="relative min-w-0" ref={switcherRef}>
              {hasMultipleSwarms ? (
                <button
                  type="button"
                  onClick={() => setSwitcherOpen((v) => !v)}
                  className="group inline-flex items-center gap-1.5 max-w-full rounded-md -ml-1.5 px-1.5 py-0.5 hover:bg-white/[0.05] transition-colors text-left"
                  title="Switch active swarm"
                >
                  <h1 className="text-[18px] font-semibold tracking-[-0.015em] text-[#E8EAEF] truncate">
                    {swarm.title}
                  </h1>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[#687082] group-hover:text-[#E8EAEF] transition-transform ${
                      switcherOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
              ) : (
                <h1 className="text-[18px] font-semibold tracking-[-0.015em] text-[#E8EAEF] truncate">
                  {swarm.title}
                </h1>
              )}

              {switcherOpen && hasMultipleSwarms && (
                <div className="absolute left-0 top-full mt-1.5 z-30 w-72 rounded-lg bg-[#141720] border border-white/[0.09] py-1 shadow-xl">
                  <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-[#687082]">
                    Switch Swarm ({swarms.length})
                  </div>
                  <div className="max-h-60 overflow-y-auto">
                    {swarms.map((item) => {
                      const active = item.id === swarm.id;
                      const dot =
                        item.status === "paused"
                          ? "bg-[#F59E0B]"
                          : item.status === "completed"
                            ? "bg-[#22C55E]"
                            : "bg-[#3B82F6]";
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
                              ? "bg-[#3B82F6]/12 text-[#E8EAEF]"
                              : "text-[#9AA2B1] hover:bg-white/[0.04] hover:text-[#E8EAEF]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dot}`} />
                            <span className="truncate font-medium">{item.title}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono text-[10px] text-[#687082]">
                              {item.target_branch}
                            </span>
                            {active && <Check className="h-3.5 w-3.5 text-[#3B82F6]" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {isPaused && (
              <span className="shrink-0 inline-flex items-center rounded bg-[#F59E0B]/12 border border-[#F59E0B]/30 px-1.5 py-0.5 text-[10.5px] font-medium text-[#F59E0B]">
                Paused
              </span>
            )}
            {isCompleted && (
              <span className="shrink-0 inline-flex items-center rounded bg-[#22C55E]/12 border border-[#22C55E]/30 px-1.5 py-0.5 text-[10.5px] font-medium text-[#22C55E]">
                Completed
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[#9AA2B1]">
            <span className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass}`} />
              <span className="font-medium text-[#C7CCD8]">{statusSummary}</span>
            </span>

            <span className="inline-flex items-center gap-1 rounded bg-[#161921] border border-white/[0.065] px-2 py-0.5 font-mono text-[11px] text-[#9AA2B1]">
              <GitBranch className="h-3 w-3 text-[#687082]" />
              <span>target: {swarm.target_branch}</span>
            </span>

            {workspaceName && (
              <span className="text-[11.5px] text-[#687082] truncate max-w-[180px]">
                {workspaceName}
              </span>
            )}

            {swarm.goal && (
              <span
                className="text-[11.5px] text-[#687082] truncate max-w-md hidden sm:inline"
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
            className="h-8 px-2.5 rounded-md bg-[#161921] hover:bg-[#1C202A] active:bg-[#212633] border border-white/[0.065] text-[12px] font-medium text-[#E8EAEF] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#9AA2B1]" />
            <span>New Swarm</span>
          </button>

          <button
            type="button"
            onClick={onSpawnAgent}
            className="h-8 px-2.5 rounded-md bg-[#161921] hover:bg-[#1C202A] active:bg-[#212633] border border-white/[0.065] text-[12px] font-medium text-[#E8EAEF] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 text-[#9AA2B1]" />
            <span>Spawn Agent</span>
          </button>

          <button
            type="button"
            onClick={onTogglePause}
            disabled={isTogglingPause}
            className={`h-8 px-2.5 rounded-md border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
              isPaused
                ? "bg-[#F59E0B]/12 hover:bg-[#F59E0B]/20 border-[#F59E0B]/35 text-[#F59E0B]"
                : "bg-[#161921] hover:bg-[#1C202A] active:bg-[#212633] border-white/[0.065] text-[#E8EAEF]"
            }`}
          >
            {isTogglingPause ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isPaused ? (
              <Play className="h-3.5 w-3.5" />
            ) : (
              <Pause className="h-3.5 w-3.5 text-[#9AA2B1]" />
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
            className={`h-8 px-3 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
              readyCount > 0
                ? "bg-[#22C55E] hover:bg-[#1EB455] active:bg-[#199F4A] text-[#04140A] cursor-pointer disabled:opacity-60"
                : "bg-[#161921] border border-white/[0.065] text-[#687082] cursor-not-allowed"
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
