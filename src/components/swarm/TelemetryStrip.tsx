import React, { useEffect, useMemo, useState } from "react";
import { formatCurrency } from "../../lib/format";
import type { Budget, DiffStatResp, MeResponse, Swarm, Thread } from "../../lib/types";

export interface TelemetryStripProps {
  swarm: Swarm;
  threads: Thread[];
  diffStatsByThreadId: Record<string, DiffStatResp>;
  diffLoading: boolean;
  me: MeResponse | null;
  readyCount: number;
  mergedThreadIds: Set<string>;
}

function formatElapsed(startIso?: string, endIso?: string): string {
  if (!startIso) return "00m 00s";
  const start = Date.parse(startIso);
  if (Number.isNaN(start)) return "00m 00s";
  const end = endIso ? Date.parse(endIso) : Date.now();
  const totalSec = Math.max(0, Math.floor(((Number.isNaN(end) ? Date.now() : end) - start) / 1000));

  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (days > 0) return `${days}d ${String(hours).padStart(2, "0")}h`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m`;
  return `${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
}

function selectPrimaryBudget(budgets?: Budget[]): Budget | null {
  if (!budgets || budgets.length === 0) return null;
  const byScope = (scope: string) => budgets.find((b) => b.scope_type === scope);
  return byScope("user") ?? byScope("group") ?? byScope("tenant") ?? budgets[0] ?? null;
}

export const TelemetryStrip: React.FC<TelemetryStripProps> = ({
  swarm,
  threads,
  diffStatsByThreadId,
  diffLoading,
  me,
  readyCount,
  mergedThreadIds,
}) => {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (swarm.status !== "active") return;
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [swarm.status]);

  const agentCounts = useMemo(() => {
    let working = 0;
    let approval = 0;
    let failed = 0;
    for (const th of threads) {
      if (th.state === "working") working++;
      else if (th.state === "waiting_approval") approval++;
      else if (th.state === "failed" || th.state === "budget_blocked") failed++;
    }
    return { working, approval, failed, total: threads.length };
  }, [threads]);

  const combinedDiff = useMemo(() => {
    let added = 0;
    let removed = 0;
    let files = 0;
    for (const th of threads) {
      const stat = diffStatsByThreadId[th.id];
      if (!stat) continue;
      added += stat.total_added;
      removed += stat.total_removed;
      files += stat.files.length;
    }
    return { added, removed, files };
  }, [threads, diffStatsByThreadId]);

  const primaryBudget = useMemo(() => selectPrimaryBudget(me?.budgets), [me?.budgets]);

  const dominantTier = useMemo(() => {
    const tiers = me?.tiers ?? [];
    if (threads.length > 0) {
      const counts = new Map<string, number>();
      for (const th of threads) {
        if (!th.selected_tier_slug) continue;
        counts.set(th.selected_tier_slug, (counts.get(th.selected_tier_slug) ?? 0) + 1);
      }
      let topSlug = "";
      let topCount = 0;
      for (const [slug, c] of counts) {
        if (c > topCount) {
          topSlug = slug;
          topCount = c;
        }
      }
      const matched = tiers.find((t) => t.slug === topSlug);
      if (matched) return matched;
    }
    return tiers[0] ?? null;
  }, [me?.tiers, threads]);

  const budgetMetrics = useMemo(() => {
    if (!primaryBudget) return null;
    const spent = primaryBudget.spent_microcents;
    const hard = primaryBudget.hard_limit_microcents;
    const soft = primaryBudget.soft_limit_microcents;
    const pct = hard > 0 ? Math.min(100, (spent / hard) * 100) : 0;
    const barColor =
      pct >= 95
        ? "bg-[#EF4444]"
        : (soft && spent >= soft) || pct >= 75
          ? "bg-[#F59E0B]"
          : "bg-[#22C55E]";
    return {
      spentLabel: formatCurrency(spent, me?.tenant),
      limitLabel: hard > 0 ? formatCurrency(hard, me?.tenant) : "No cap",
      pct,
      barColor,
      scope: primaryBudget.scope_type,
      period: primaryBudget.period,
    };
  }, [primaryBudget, me?.tenant]);

  const milestones = useMemo(() => {
    const tasks = swarm.tasks ?? [];
    if (tasks.length > 0) {
      const done = tasks.filter((t) => t.status === "merged" || t.status === "ready").length;
      return { done, total: tasks.length };
    }
    const doneThreads = threads.filter(
      (t) => t.state === "completed" || mergedThreadIds.has(t.id),
    ).length;
    return { done: doneThreads, total: threads.length };
  }, [swarm.tasks, threads, mergedThreadIds]);

  const elapsed = formatElapsed(
    swarm.created_at,
    swarm.status === "completed" ? swarm.updated_at : undefined,
  );

  const breakdownParts: string[] = [
    `${agentCounts.working} working`,
    `${agentCounts.approval} needs approval`,
    `${readyCount} ready`,
  ];
  if (agentCounts.failed > 0) {
    breakdownParts.push(`${agentCounts.failed} failed`);
  }

  return (
    <section
      aria-label="Swarm telemetry"
      className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
    >
      {/* 1. Active Agents */}
      <div className="rounded-lg bg-[#0F1116] border border-white/[0.065] px-3.5 py-2.5 min-w-0">
        <div className="text-[11px] font-medium text-[#9AA2B1]">Active Agents</div>
        <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
          <span className="text-[19px] font-semibold tracking-tight text-[#E8EAEF] leading-none">
            {agentCounts.working}
          </span>
          <span className="text-[13px] text-[#687082] leading-none">
            / {agentCounts.total} {agentCounts.total === 1 ? "slot" : "slots"}
          </span>
        </div>
        <div
          className="mt-1.5 text-[11px] text-[#687082] truncate"
          title={breakdownParts.join(" · ")}
        >
          {breakdownParts.join(", ")}
        </div>
      </div>

      {/* 2. Combined Diff */}
      <div className="rounded-lg bg-[#0F1116] border border-white/[0.065] px-3.5 py-2.5 min-w-0">
        <div className="text-[11px] font-medium text-[#9AA2B1]">Combined Diff</div>
        <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums text-[19px] font-semibold tracking-tight leading-none">
          <span className="text-[#22C55E]">+{combinedDiff.added.toLocaleString("en-US")}</span>
          <span className="text-[#EF4444]">-{combinedDiff.removed.toLocaleString("en-US")}</span>
        </div>
        <div className="mt-1.5 text-[11px] text-[#687082] truncate">
          {diffLoading && combinedDiff.files === 0
            ? "Reading worktree diffs…"
            : combinedDiff.files > 0
              ? `across ${combinedDiff.files} ${combinedDiff.files === 1 ? "file" : "files"}`
              : "clean worktrees"}
        </div>
      </div>

      {/* 3. Swarm Spend / Budget */}
      <div className="rounded-lg bg-[#0F1116] border border-white/[0.065] px-3.5 py-2.5 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#9AA2B1] truncate">
            {budgetMetrics ? "Spend / Budget" : "Active Tier"}
          </span>
          {budgetMetrics && (
            <span className="font-mono tabular-nums text-[10px] text-[#687082] shrink-0">
              {Math.round(budgetMetrics.pct)}%
            </span>
          )}
        </div>

        {budgetMetrics ? (
          <>
            <div className="mt-1 flex items-baseline gap-1 font-mono tabular-nums min-w-0">
              <span className="text-[16px] font-semibold tracking-tight text-[#E8EAEF] leading-none whitespace-nowrap">
                {budgetMetrics.spentLabel}
              </span>
              <span className="text-[11px] text-[#687082] leading-none truncate">
                / {budgetMetrics.limitLabel}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="h-1 flex-1 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${budgetMetrics.barColor}`}
                  style={{ width: `${Math.max(budgetMetrics.pct > 0 ? 3 : 0, budgetMetrics.pct)}%` }}
                />
              </div>
              <span
                className="font-mono text-[10.5px] text-[#687082] truncate max-w-[110px]"
                title={dominantTier?.default_model ?? budgetMetrics.period}
              >
                {dominantTier?.display_name ?? budgetMetrics.scope}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="mt-1 text-[18px] font-semibold tracking-tight text-[#E8EAEF] leading-none truncate">
              {dominantTier?.display_name ?? "Standard"}
            </div>
            <div
              className="mt-1.5 font-mono text-[11px] text-[#687082] truncate"
              title={dominantTier?.default_model}
            >
              {dominantTier?.default_model ?? "Default model policy"}
            </div>
          </>
        )}
      </div>

      {/* 4. Milestones / Elapsed */}
      <div className="rounded-lg bg-[#0F1116] border border-white/[0.065] px-3.5 py-2.5 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#9AA2B1]">Milestones</span>
          <span className="font-mono tabular-nums text-[10.5px] text-[#687082]">
            {swarm.status === "paused" ? "paused" : swarm.status === "completed" ? "total" : "elapsed"}
          </span>
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-2 font-mono tabular-nums">
          <span className="text-[19px] font-semibold tracking-tight text-[#E8EAEF] leading-none">
            {elapsed}
          </span>
          <span className="text-[12px] text-[#9AA2B1] leading-none">
            {milestones.done}/{milestones.total}
          </span>
        </div>
        <div className="mt-1.5 text-[11px] text-[#687082] truncate">
          {milestones.total > 0
            ? `${milestones.done} of ${milestones.total} ${
                milestones.total === 1 ? "milestone" : "milestones"
              } complete`
            : "No milestones tracked yet"}
        </div>
      </div>
    </section>
  );
};
