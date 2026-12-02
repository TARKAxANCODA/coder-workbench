import React, { useEffect, useMemo, useState } from "react";
import { formatCurrency, getPreferredDefaultTier } from "../../lib/format";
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
    return getPreferredDefaultTier(tiers);
  }, [me?.tiers, threads]);

  const budgetMetrics = useMemo(() => {
    if (!primaryBudget) return null;
    const spent = primaryBudget.spent_microcents;
    const hard = primaryBudget.hard_limit_microcents;
    const soft = primaryBudget.soft_limit_microcents;
    const pct = hard > 0 ? Math.min(100, (spent / hard) * 100) : 0;
    const barColor =
      pct >= 95
        ? "bg-[var(--state-err)]"
        : (soft && spent >= soft) || pct >= 75
          ? "bg-[var(--state-warn)]"
          : "bg-[var(--state-ok)]";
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
      className="grid grid-cols-2 lg:grid-cols-4 gap-3"
    >
      {/* 1. Active Agents */}
      <div className="studio-card px-3.5 py-3 min-w-0">
        <div className="studio-kicker">01 · Active Agents</div>
        <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
          <span className="text-[21px] font-extrabold tracking-tight text-[var(--text-primary)] leading-none">
            {agentCounts.working}
          </span>
          <span className="text-[13px] text-[var(--text-muted)] leading-none">
            / {agentCounts.total} {agentCounts.total === 1 ? "slot" : "slots"}
          </span>
        </div>
        <div
          className="mt-1.5 text-[11px] text-[var(--text-secondary)] truncate"
          title={breakdownParts.join(" · ")}
        >
          {breakdownParts.join(", ")}
        </div>
      </div>

      {/* 2. Combined Diff */}
      <div className="studio-card px-3.5 py-3 min-w-0">
        <div className="studio-kicker">02 · Combined Diff</div>
        <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums text-[21px] font-extrabold tracking-tight leading-none">
          <span className="text-[var(--state-ok)]">+{combinedDiff.added.toLocaleString("en-US")}</span>
          <span className="text-[var(--state-err)]">-{combinedDiff.removed.toLocaleString("en-US")}</span>
        </div>
        <div className="mt-1.5 text-[11px] text-[var(--text-secondary)] truncate">
          {diffLoading && combinedDiff.files === 0
            ? "Reading worktree diffs…"
            : combinedDiff.files > 0
              ? `across ${combinedDiff.files} ${combinedDiff.files === 1 ? "file" : "files"}`
              : "clean worktrees"}
        </div>
      </div>

      {/* 3. Swarm Spend / Budget */}
      <div className="studio-card px-3.5 py-3 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="studio-kicker truncate">
            {budgetMetrics ? "03 · Budget & Tier" : "03 · Active Tier"}
          </span>
          {budgetMetrics && (
            <span className="font-mono tabular-nums text-[10px] font-semibold text-[var(--text-muted)] shrink-0">
              {Math.round(budgetMetrics.pct)}%
            </span>
          )}
        </div>

        {budgetMetrics ? (
          <>
            <div className="mt-1.5 flex items-baseline gap-1 font-mono tabular-nums min-w-0">
              <span className="text-[18px] font-extrabold tracking-tight text-[var(--text-primary)] leading-none whitespace-nowrap">
                {budgetMetrics.spentLabel}
              </span>
              <span className="text-[11px] text-[var(--text-muted)] leading-none truncate">
                / {budgetMetrics.limitLabel}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <div className="h-1.5 flex-1 rounded-full bg-[var(--bg-inset)] border border-[var(--border-hairline)] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${budgetMetrics.barColor}`}
                  style={{ width: `${Math.max(budgetMetrics.pct > 0 ? 4 : 0, budgetMetrics.pct)}%` }}
                />
              </div>
              <span
                className="studio-pill-lilac px-1.5 py-0 font-mono text-[9.5px] leading-4 truncate max-w-[110px]"
                title={dominantTier?.default_model ?? budgetMetrics.period}
              >
                {dominantTier?.display_name ?? budgetMetrics.scope}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="mt-1.5 text-[18px] font-extrabold tracking-tight text-[var(--text-primary)] leading-none truncate">
              {dominantTier?.display_name ?? "Standard"}
            </div>
            <div
              className="mt-1.5 font-mono text-[11px] text-[var(--text-secondary)] truncate"
              title={dominantTier?.default_model}
            >
              {dominantTier?.default_model ?? "Default model policy"}
            </div>
          </>
        )}
      </div>

      {/* 4. Milestones / Elapsed */}
      <div className="studio-card px-3.5 py-3 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="studio-kicker">04 · Milestones</span>
          <span className="font-mono tabular-nums text-[10px] font-semibold text-[var(--text-muted)]">
            {swarm.status === "paused" ? "paused" : swarm.status === "completed" ? "total" : "elapsed"}
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between gap-2 font-mono tabular-nums">
          <span className="text-[21px] font-extrabold tracking-tight text-[var(--text-primary)] leading-none">
            {elapsed}
          </span>
          <span className="studio-pill-lilac px-2 py-0 text-[11px] leading-5">
            {milestones.done}/{milestones.total}
          </span>
        </div>
        <div className="mt-1.5 text-[11px] text-[var(--text-secondary)] truncate">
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
