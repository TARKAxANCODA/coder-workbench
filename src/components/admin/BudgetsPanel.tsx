import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Check,
  Coins,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import {
  clamp,
  displayAmountToMicrocents,
  formatCurrency,
  formatRelativeTime,
  formatTokens,
} from "../../lib/format";
import {
  MICROCENTS_PER_USD,
  type Budget,
  type Group,
  type ModelTier,
  type Tenant,
  type UsageSummaryRow,
} from "../../lib/types";
import { useWorkbench } from "../../state/store";

export interface BudgetsPanelProps {
  tenant: Tenant | null;
  budgets: Budget[];
  groups: Group[];
  tiers: ModelTier[];
  usageRows: UsageSummaryRow[];
  usageGroupBy: "user" | "group" | "model" | "day";
  usageLoading: boolean;
  displayCurrency: "NPR" | "USD";
  onChangeUsageGroupBy: (groupBy: "user" | "group" | "model" | "day") => void;
  onBudgetsChanged: () => Promise<void>;
}

type ScopeType = "tenant" | "group" | "user";
type BudgetPeriod = "monthly" | "weekly" | "lifetime";

const GROUP_BY_OPTIONS: Array<{ value: "user" | "group" | "model" | "day"; label: string }> = [
  { value: "user", label: "User" },
  { value: "group", label: "Group" },
  { value: "model", label: "Model" },
  { value: "day", label: "Day" },
];

function microcentsToDisplayInput(
  microcents: number | undefined,
  currency: "NPR" | "USD",
  tenant: Tenant | null,
): string {
  if (!microcents || microcents <= 0) return "";
  const usd = microcents / MICROCENTS_PER_USD;
  if (currency === "NPR") {
    const fx = tenant && tenant.fx_den > 0 && tenant.fx_num > 0 ? tenant.fx_num / tenant.fx_den : 135;
    const npr = usd * fx;
    return npr >= 10 ? String(Math.round(npr)) : npr.toFixed(2);
  }
  return usd >= 10 ? usd.toFixed(2).replace(/\.00$/, "") : usd.toFixed(2);
}

export const BudgetsPanel: React.FC<BudgetsPanelProps> = ({
  tenant,
  budgets,
  groups,
  tiers,
  usageRows,
  usageGroupBy,
  usageLoading,
  displayCurrency,
  onChangeUsageGroupBy,
  onBudgetsChanged,
}) => {
  const { api, me, pushToast } = useWorkbench();

  const effectiveTenant = tenant ?? me?.tenant ?? null;
  const tenantId = effectiveTenant?.id ?? "";
  const currentUserId = me?.user.id ?? "";

  // Budget form state
  const [scopeType, setScopeType] = useState<ScopeType>("tenant");
  const [scopeId, setScopeId] = useState<string>(tenantId);
  const [period, setPeriod] = useState<BudgetPeriod>("monthly");
  const [hardLimitInput, setHardLimitInput] = useState<string>("");
  const [softLimitInput, setSoftLimitInput] = useState<string>("");
  const [fallbackTierSlug, setFallbackTierSlug] = useState<string>("economy");
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const groupNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of groups) {
      map.set(g.id, g.name);
    }
    return map;
  }, [groups]);

  const tierOptions = useMemo(() => {
    const slugs = new Set<string>(tiers.map((t) => t.slug));
    if (!slugs.has("economy")) slugs.add("economy");
    return Array.from(slugs);
  }, [tiers]);

  // KPI calculations
  const kpi = useMemo(() => {
    let totalRetailMicrocents = 0;
    let totalWholesaleMicrocents = 0;
    let totalInputTokens = 0;
    let totalCachedTokens = 0;
    let totalOutputTokens = 0;
    let totalRuns = 0;

    for (const row of usageRows) {
      totalRetailMicrocents += row.retail_microcents || 0;
      totalWholesaleMicrocents += row.wholesale_microcents || 0;
      totalInputTokens += row.input_tokens || 0;
      totalCachedTokens += row.cached_input_tokens || 0;
      totalOutputTokens += row.output_tokens || 0;
      totalRuns += row.runs || 0;
    }

    const tenantBudget =
      budgets.find((b) => b.scope_type === "tenant" && b.period === "monthly") ??
      budgets.find((b) => b.scope_type === "tenant");

    const hardLimitMicrocents = tenantBudget
      ? tenantBudget.hard_limit_microcents
      : budgets.reduce((sum, b) => sum + (b.hard_limit_microcents || 0), 0);

    const effectiveSpendMicrocents =
      usageRows.length > 0
        ? totalRetailMicrocents
        : (tenantBudget?.spent_microcents ??
          budgets.reduce((sum, b) => sum + (b.spent_microcents || 0), 0));

    const spendPct =
      hardLimitMicrocents > 0 ? Math.round((effectiveSpendMicrocents / hardLimitMicrocents) * 100) : 0;

    const softFallbackCount = budgets.filter(
      (b) => (b.soft_limit_microcents ?? 0) > 0 && Boolean(b.fallback_tier_slug),
    ).length;

    const overCapCount = budgets.filter(
      (b) => b.hard_limit_microcents > 0 && b.spent_microcents >= b.hard_limit_microcents,
    ).length;

    const cacheHitPct =
      totalInputTokens > 0 ? clamp((totalCachedTokens / totalInputTokens) * 100, 0, 100) : 0;

    const totalMarginPct =
      totalWholesaleMicrocents > 0
        ? ((totalRetailMicrocents - totalWholesaleMicrocents) / totalWholesaleMicrocents) * 100
        : 0;

    return {
      totalRetailMicrocents,
      totalWholesaleMicrocents,
      totalInputTokens,
      totalCachedTokens,
      totalOutputTokens,
      totalRuns,
      hardLimitMicrocents,
      effectiveSpendMicrocents,
      spendPct,
      softFallbackCount,
      overCapCount,
      cacheHitPct,
      totalMarginPct,
    };
  }, [usageRows, budgets]);

  const handleScopeTypeChange = (next: ScopeType) => {
    setScopeType(next);
    setEditingBudgetId(null);
    setFormError(null);
    if (next === "tenant") {
      setScopeId(tenantId);
    } else if (next === "group") {
      setScopeId(groups[0]?.id ?? "");
    } else {
      setScopeId(currentUserId);
    }
  };

  const handleEditBudget = (b: Budget) => {
    const normalizedScope: ScopeType =
      b.scope_type === "group" || b.scope_type === "user" ? b.scope_type : "tenant";
    const normalizedPeriod: BudgetPeriod =
      b.period === "weekly" || b.period === "lifetime" ? b.period : "monthly";

    setScopeType(normalizedScope);
    setScopeId(b.scope_id);
    setPeriod(normalizedPeriod);
    setHardLimitInput(
      microcentsToDisplayInput(b.hard_limit_microcents, displayCurrency, effectiveTenant),
    );
    setSoftLimitInput(
      microcentsToDisplayInput(b.soft_limit_microcents, displayCurrency, effectiveTenant),
    );
    setFallbackTierSlug(b.fallback_tier_slug || "");
    setEditingBudgetId(b.id);
    setFormError(null);
  };

  const handleResetForm = () => {
    setScopeType("tenant");
    setScopeId(tenantId);
    setPeriod("monthly");
    setHardLimitInput("");
    setSoftLimitInput("");
    setFallbackTierSlug("economy");
    setEditingBudgetId(null);
    setFormError(null);
  };

  const resolvedScopeId = scopeType === "tenant" ? scopeId.trim() || tenantId : scopeId.trim();

  const hardMicrocentsPreview = useMemo(() => {
    const num = Number(hardLimitInput);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return displayAmountToMicrocents(num, displayCurrency, effectiveTenant);
  }, [hardLimitInput, displayCurrency, effectiveTenant]);

  const softMicrocentsPreview = useMemo(() => {
    if (!softLimitInput.trim()) return 0;
    const num = Number(softLimitInput);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return displayAmountToMicrocents(num, displayCurrency, effectiveTenant);
  }, [softLimitInput, displayCurrency, effectiveTenant]);

  const handleSubmitBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    setFormError(null);

    if (!resolvedScopeId) {
      setFormError("Scope ID is required.");
      return;
    }

    const hardNum = Number(hardLimitInput);
    if (!Number.isFinite(hardNum) || hardNum <= 0) {
      setFormError(`Enter a valid hard limit in ${displayCurrency}.`);
      return;
    }

    const hardMicrocents = displayAmountToMicrocents(hardNum, displayCurrency, effectiveTenant);
    if (hardMicrocents <= 0) {
      setFormError("Hard limit must be greater than zero.");
      return;
    }

    let softMicrocents: number | undefined = undefined;
    if (softLimitInput.trim() !== "") {
      const softNum = Number(softLimitInput);
      if (!Number.isFinite(softNum) || softNum <= 0) {
        setFormError(`Enter a valid soft limit in ${displayCurrency}, or leave it empty.`);
        return;
      }
      softMicrocents = displayAmountToMicrocents(softNum, displayCurrency, effectiveTenant);
      if (softMicrocents > hardMicrocents) {
        setFormError("Soft limit cannot exceed the hard limit.");
        return;
      }
    }

    setSubmitting(true);
    try {
      await api.upsertAdminBudget({
        scope_type: scopeType,
        scope_id: resolvedScopeId,
        period,
        hard_limit_microcents: hardMicrocents,
        soft_limit_microcents: softMicrocents,
        fallback_tier_slug: fallbackTierSlug,
      });
      await onBudgetsChanged();
      pushToast({
        kind: "success",
        title: editingBudgetId ? "Budget updated" : "Budget policy saved",
        detail: `${scopeType} (${period}) capped at ${formatCurrency(hardMicrocents, effectiveTenant, displayCurrency)}.`,
      });
      setEditingBudgetId(null);
      setHardLimitInput("");
      setSoftLimitInput("");
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save budget";
      setFormError(msg);
      pushToast({ kind: "error", title: "Failed to save budget", detail: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const resolveScopeDisplay = (b: Budget): { primary: string; secondary?: string } => {
    if (b.scope_type === "tenant") {
      return {
        primary: effectiveTenant?.name || "Organization",
        secondary: b.scope_id,
      };
    }
    if (b.scope_type === "group") {
      const name = groupNameById.get(b.scope_id);
      return name ? { primary: name, secondary: b.scope_id } : { primary: b.scope_id };
    }
    if (b.scope_type === "user" && b.scope_id === currentUserId && me?.user.display_name) {
      return { primary: `${me.user.display_name} (you)`, secondary: b.scope_id };
    }
    return { primary: b.scope_id };
  };

  const resolveUsageKeyDisplay = (key: string): string => {
    if (usageGroupBy === "group") {
      return groupNameById.get(key) ?? key;
    }
    if (usageGroupBy === "user" && key === currentUserId && me?.user.display_name) {
      return `${me.user.display_name} (${key.slice(0, 8)})`;
    }
    return key;
  };

  const spendBarColor =
    kpi.spendPct >= 100
      ? "bg-[var(--state-err)]"
      : kpi.spendPct >= 80
        ? "bg-[var(--state-warn)]"
        : "bg-[var(--state-ok)]";

  const altCurrency: "NPR" | "USD" = displayCurrency === "NPR" ? "USD" : "NPR";
  const fxRate =
    effectiveTenant && effectiveTenant.fx_den > 0 && effectiveTenant.fx_num > 0
      ? effectiveTenant.fx_num / effectiveTenant.fx_den
      : 135;

  return (
    <div className="space-y-5">
      {/* Top 3 KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
        {/* Card 1: Monthly Org Spend */}
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Monthly Org Spend</span>
            <Coins className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-[20px] font-semibold tracking-tight text-[var(--text-primary)]">
              {formatCurrency(kpi.effectiveSpendMicrocents, effectiveTenant, displayCurrency)}
            </span>
            <span className="text-[12px] text-[var(--text-muted)]">
              /{" "}
              {kpi.hardLimitMicrocents > 0
                ? formatCurrency(kpi.hardLimitMicrocents, effectiveTenant, displayCurrency)
                : "No cap"}
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-hairline)]">
            <div
              className={`h-full rounded-full transition-all duration-300 ${spendBarColor}`}
              style={{ width: `${clamp(kpi.spendPct, 0, 100)}%` }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums">
            <span className="text-[var(--text-muted)]">
              Retail across {kpi.totalRuns} {kpi.totalRuns === 1 ? "run" : "runs"}
            </span>
            <span
              className={
                kpi.spendPct >= 100
                  ? "text-[var(--state-err)]"
                  : kpi.spendPct >= 80
                    ? "text-[var(--state-warn)]"
                    : "text-[var(--text-secondary)]"
              }
            >
              {kpi.hardLimitMicrocents > 0 ? `${kpi.spendPct}%` : "Uncapped"}
            </span>
          </div>
        </div>

        {/* Card 2: Active Scopes & Budgets */}
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Active Scopes & Budgets</span>
            <Layers className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-[20px] font-semibold tracking-tight text-[var(--text-primary)]">
              {budgets.length} {budgets.length === 1 ? "budget" : "budgets"}
            </span>
            <span className="text-[13px] text-[var(--text-muted)]">·</span>
            <span className="text-[16px] font-medium text-[var(--text-secondary)]">
              {groups.length} {groups.length === 1 ? "group" : "groups"}
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono tabular-nums text-[var(--text-secondary)]">
              {kpi.softFallbackCount} soft-cap fallback
            </span>
            {kpi.overCapCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-2 py-0.5 font-mono tabular-nums text-[var(--state-err)]">
                <AlertTriangle className="h-3 w-3" />
                {kpi.overCapCount} at cap
              </span>
            ) : (
              <span className="font-mono tabular-nums text-[var(--text-muted)]">
                {budgets.length - kpi.softFallbackCount} hard-stop only
              </span>
            )}
          </div>
        </div>

        {/* Card 3: Prompt Cache Efficiency */}
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">Prompt Cache Efficiency</span>
            <Sparkles className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-[20px] font-semibold tracking-tight text-[var(--text-primary)]">
              {kpi.totalInputTokens > 0
                ? `${kpi.cacheHitPct.toFixed(kpi.cacheHitPct >= 10 ? 0 : 1)}%`
                : "0%"}
            </span>
            <span className="font-sans text-[12px] text-[var(--text-secondary)]">hit rate</span>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
            <span className={kpi.totalCachedTokens > 0 ? "text-[var(--state-ok)]" : "text-[var(--text-muted)]"}>
              {formatTokens(kpi.totalCachedTokens)} cached
            </span>
            <span className="text-[var(--text-muted)]">
              {formatTokens(kpi.totalInputTokens + kpi.totalOutputTokens)} total tokens
            </span>
          </div>
        </div>
      </div>

      {/* Budgets Table + Create/Update Form */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Budgets & Caps Table */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] xl:col-span-8">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Budgets & Caps
              </h2>
              <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                {budgets.length}
              </span>
            </div>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              Display: {displayCurrency}
            </span>
          </div>

          {budgets.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
              <Coins className="h-6 w-6 text-[var(--text-faint)]" />
              <p className="mt-2.5 text-[13px] font-medium text-[var(--text-primary)]">
                No spend budgets configured
              </p>
              <p className="mt-1 max-w-xs text-[12px] text-[var(--text-muted)]">
                Set a tenant, group, or developer cap on the right to enforce hard limits and
                automatic soft-cap tier downgrades.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-inset)] text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    <th className="px-4 py-2.5">Scope</th>
                    <th className="px-3 py-2.5">Period</th>
                    <th className="px-3 py-2.5">Spend / Hard Limit</th>
                    <th className="px-3 py-2.5">Cap Policy</th>
                    <th className="px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] text-[12px]">
                  {budgets.map((b) => {
                    const scopeInfo = resolveScopeDisplay(b);
                    const pct =
                      b.hard_limit_microcents > 0
                        ? Math.round((b.spent_microcents / b.hard_limit_microcents) * 100)
                        : 0;
                    const softHit =
                      (b.soft_limit_microcents ?? 0) > 0 &&
                      b.spent_microcents >= (b.soft_limit_microcents ?? 0);
                    const barClass =
                      pct >= 100
                        ? "bg-[var(--state-err)]"
                        : pct >= 80 || softHit
                          ? "bg-[var(--state-warn)]"
                          : "bg-[var(--state-ok)]";
                    const isEditing = editingBudgetId === b.id;

                    return (
                      <tr
                        key={b.id}
                        className={`transition-colors hover:bg-[var(--bg-surface)] ${
                          isEditing ? "bg-[var(--state-accent-bg)]" : ""
                        }`}
                      >
                        <td className="px-3 py-3 align-middle">
                          <div className="flex items-center gap-2">
                            <span className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-secondary)]">
                              {b.scope_type}
                            </span>
                            <div className="min-w-0">
                              <div className="max-w-[136px] truncate font-medium text-[var(--text-primary)]">
                                {scopeInfo.primary}
                              </div>
                              {scopeInfo.secondary && (
                                <div
                                  className="max-w-[136px] truncate font-mono text-[10px] text-[var(--text-muted)]"
                                  title={scopeInfo.secondary}
                                >
                                  {scopeInfo.secondary}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-2.5 py-3 align-middle whitespace-nowrap">
                          <span className="font-mono text-[11px] capitalize text-[var(--text-secondary)]">
                            {b.period}
                          </span>
                          {b.updated_at && (
                            <div className="font-mono text-[10px] text-[var(--text-muted)]">
                              {formatRelativeTime(b.updated_at)}
                            </div>
                          )}
                        </td>
                        <td className="min-w-[156px] px-2.5 py-3 align-middle">
                          <div className="flex items-baseline justify-between gap-2 font-mono text-[11.5px] tabular-nums">
                            <span className="font-medium text-[var(--text-primary)]">
                              {formatCurrency(b.spent_microcents, effectiveTenant, displayCurrency)}
                            </span>
                            <span className="text-[var(--text-muted)]">
                              /{" "}
                              {formatCurrency(
                                b.hard_limit_microcents,
                                effectiveTenant,
                                displayCurrency,
                              )}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-hairline)]">
                            <div
                              className={`h-full rounded-full ${barClass}`}
                              style={{ width: `${clamp(pct, 0, 100)}%` }}
                            />
                          </div>
                          {b.reserved_microcents > 0 && (
                            <div className="mt-1 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                              +{formatCurrency(b.reserved_microcents, effectiveTenant, displayCurrency)}{" "}
                              reserved
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-3 align-middle whitespace-nowrap">
                          {(b.soft_limit_microcents ?? 0) > 0 && b.fallback_tier_slug ? (
                            <div className="space-y-1">
                              <span className="inline-flex items-center whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)]">
                                Auto → {b.fallback_tier_slug}
                              </span>
                              <div className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                                Soft @{" "}
                                {formatCurrency(
                                  b.soft_limit_microcents ?? 0,
                                  effectiveTenant,
                                  displayCurrency,
                                )}
                              </div>
                            </div>
                          ) : (b.soft_limit_microcents ?? 0) > 0 ? (
                            <div className="space-y-1">
                              <span className="inline-flex items-center rounded-full border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--state-warn)]">
                                Soft alert
                              </span>
                              <div className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                                @{" "}
                                {formatCurrency(
                                  b.soft_limit_microcents ?? 0,
                                  effectiveTenant,
                                  displayCurrency,
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--state-err)]">
                              Hard stop
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right align-middle">
                          <button
                            type="button"
                            onClick={() => handleEditBudget(b)}
                            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Create / Update Budget Form */}
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-4 xl:col-span-4">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
            <div className="flex items-center gap-2">
              <Plus className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                {editingBudgetId ? "Update Budget Cap" : "Create / Update Budget"}
              </h2>
            </div>
            {editingBudgetId && (
              <button
                type="button"
                onClick={handleResetForm}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>

          <form onSubmit={(e) => void handleSubmitBudget(e)} className="mt-3.5 space-y-3">
            {/* Scope Type */}
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Scope Type
              </label>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-0.5">
                {(["tenant", "group", "user"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleScopeTypeChange(st)}
                    className={`rounded-[4px] py-1 text-[11.5px] font-medium capitalize transition-colors ${
                      scopeType === st
                        ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Scope ID */}
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {scopeType === "tenant"
                    ? "Tenant ID"
                    : scopeType === "group"
                      ? "Team / Group"
                      : "Developer User ID"}
                </label>
                {scopeType === "user" && currentUserId && (
                  <button
                    type="button"
                    onClick={() => setScopeId(currentUserId)}
                    className="font-mono text-[10.5px] text-[var(--state-accent-text)] hover:underline"
                  >
                    Use my ID
                  </button>
                )}
              </div>

              {scopeType === "group" && groups.length > 0 ? (
                <select
                  value={scopeId}
                  onChange={(e) => setScopeId(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.id.slice(0, 8)})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={scopeType === "tenant" ? scopeId || tenantId : scopeId}
                  onChange={(e) => setScopeId(e.target.value)}
                  placeholder={
                    scopeType === "tenant"
                      ? tenantId || "Tenant ID"
                      : scopeType === "group"
                        ? "Group ID (no groups created yet)"
                        : "usr_..."
                  }
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                />
              )}
            </div>

            {/* Period + Fallback Tier */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">Period</label>
                <select
                  value={period}
                  onChange={(e) => setPeriod(e.target.value as BudgetPeriod)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                >
                  <option value="monthly">Monthly</option>
                  <option value="weekly">Weekly</option>
                  <option value="lifetime">Lifetime</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Soft-Cap Fallback Tier
                </label>
                <select
                  value={fallbackTierSlug}
                  onChange={(e) => setFallbackTierSlug(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                >
                  <option value="">None (Hard stop)</option>
                  {tierOptions.map((slug) => (
                    <option key={slug} value={slug}>
                      {slug}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Hard Limit & Soft Limit */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Hard Limit ({displayCurrency})
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-[11px] text-[var(--text-muted)]">
                    {displayCurrency === "NPR" ? "NPR" : "$"}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={hardLimitInput}
                    onChange={(e) => setHardLimitInput(e.target.value)}
                    placeholder={displayCurrency === "NPR" ? "50000" : "250"}
                    className={`w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] py-1.5 pr-2.5 font-mono text-[12px] tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)] ${
                      displayCurrency === "NPR" ? "pl-11" : "pl-6"
                    }`}
                  />
                </div>
                {hardMicrocentsPreview > 0 && (
                  <p className="mt-1 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                    ≈ {formatCurrency(hardMicrocentsPreview, effectiveTenant, altCurrency)}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Soft Limit ({displayCurrency}, opt.)
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-[11px] text-[var(--text-muted)]">
                    {displayCurrency === "NPR" ? "NPR" : "$"}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={softLimitInput}
                    onChange={(e) => setSoftLimitInput(e.target.value)}
                    placeholder={displayCurrency === "NPR" ? "40000" : "200"}
                    className={`w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] py-1.5 pr-2.5 font-mono text-[12px] tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)] ${
                      displayCurrency === "NPR" ? "pl-11" : "pl-6"
                    }`}
                  />
                </div>
                {softMicrocentsPreview > 0 && (
                  <p className="mt-1 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                    ≈ {formatCurrency(softMicrocentsPreview, effectiveTenant, altCurrency)}
                  </p>
                )}
              </div>
            </div>

            {formError && (
              <div className="rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-3 py-2 text-[11.5px] text-[var(--state-err)]">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[var(--text-primary)] px-3 py-2 text-[12px] font-medium text-[var(--bg-canvas)] transition-colors hover:bg-white disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              {editingBudgetId ? "Update Budget Policy" : "Save Budget Policy"}
            </button>
          </form>
        </div>
      </div>

      {/* Dual-Ledger Usage Summary */}
      <div className="overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-4 w-4 text-[var(--text-secondary)]" />
            <div>
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Dual-Ledger Usage Summary
              </h2>
              <p className="font-mono text-[10.5px] text-[var(--text-muted)]">
                Wholesale vs. Retail ledger · 1 USD = {fxRate.toFixed(fxRate % 1 === 0 ? 0 : 2)} NPR
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {usageLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-muted)]" />}
            <div
              role="group"
              aria-label="Group usage by"
              className="inline-flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-0.5"
            >
              {GROUP_BY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeUsageGroupBy(opt.value)}
                  className={`rounded-[4px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    usageGroupBy === opt.value
                      ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {usageRows.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-[13px] font-medium text-[var(--text-primary)]">No usage ledger entries yet</p>
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">
              Completed agent runs will appear here grouped by{" "}
              <span className="font-mono text-[var(--text-secondary)]">{usageGroupBy}</span> with wholesale and
              retail billing breakdown.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-inset)] text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="px-4 py-2.5 capitalize">{usageGroupBy}</th>
                  <th className="px-3 py-2.5 text-right">Runs</th>
                  <th className="px-3 py-2.5 text-right">Input Tokens</th>
                  <th className="px-3 py-2.5 text-right">Cached Tokens</th>
                  <th className="px-3 py-2.5 text-right">Output Tokens</th>
                  <th className="px-3 py-2.5 text-right">Wholesale Cost</th>
                  <th className="px-3 py-2.5 text-right">Retail Cost</th>
                  <th className="px-4 py-2.5 text-right">Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] font-mono text-[12px] tabular-nums">
                {usageRows.map((row) => {
                  const marginPct =
                    row.wholesale_microcents > 0
                      ? ((row.retail_microcents - row.wholesale_microcents) /
                          row.wholesale_microcents) *
                        100
                      : 0;
                  const rowCachePct =
                    row.input_tokens > 0
                      ? Math.round((row.cached_input_tokens / row.input_tokens) * 100)
                      : 0;

                  return (
                    <tr
                      key={row.key}
                      className="transition-colors hover:bg-[var(--bg-surface)]"
                    >
                      <td className="max-w-[220px] truncate px-4 py-2.5 font-medium text-[var(--text-primary)]">
                        <span title={row.key}>{resolveUsageKeyDisplay(row.key)}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--text-secondary)]">{row.runs}</td>
                      <td className="px-3 py-2.5 text-right text-[var(--text-secondary)]">
                        {formatTokens(row.input_tokens)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <span
                          className={
                            row.cached_input_tokens > 0 ? "text-[var(--state-ok)]" : "text-[var(--text-muted)]"
                          }
                        >
                          {formatTokens(row.cached_input_tokens)}
                        </span>
                        {row.input_tokens > 0 && (
                          <span className="ml-1.5 text-[10px] text-[var(--text-muted)]">
                            ({rowCachePct}%)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--text-secondary)]">
                        {formatTokens(row.output_tokens)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--text-secondary)]">
                        {formatCurrency(row.wholesale_microcents, effectiveTenant, displayCurrency)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium text-[var(--text-primary)]">
                        {formatCurrency(row.retail_microcents, effectiveTenant, displayCurrency)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span
                          className={
                            marginPct > 0
                              ? "text-[var(--state-ok)]"
                              : marginPct < 0
                                ? "text-[var(--state-err)]"
                                : "text-[var(--text-muted)]"
                          }
                        >
                          {marginPct > 0 ? `+${marginPct.toFixed(1)}%` : `${marginPct.toFixed(1)}%`}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[var(--border-subtle)] bg-[var(--bg-inset)] font-mono text-[12px] font-medium tabular-nums">
                  <td className="px-4 py-2.5 font-sans text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                    Total ({usageRows.length})
                  </td>
                  <td className="px-3 py-2.5 text-right text-[var(--text-primary)]">{kpi.totalRuns}</td>
                  <td className="px-3 py-2.5 text-right text-[var(--text-primary)]">
                    {formatTokens(kpi.totalInputTokens)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-[var(--state-ok)]">
                    {formatTokens(kpi.totalCachedTokens)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-[var(--text-primary)]">
                    {formatTokens(kpi.totalOutputTokens)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-[var(--text-secondary)]">
                    {formatCurrency(kpi.totalWholesaleMicrocents, effectiveTenant, displayCurrency)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-[var(--text-primary)]">
                    {formatCurrency(kpi.totalRetailMicrocents, effectiveTenant, displayCurrency)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <span
                      className={
                        kpi.totalMarginPct > 0
                          ? "text-[var(--state-ok)]"
                          : kpi.totalMarginPct < 0
                            ? "text-[var(--state-err)]"
                            : "text-[var(--text-muted)]"
                      }
                    >
                      {kpi.totalMarginPct > 0
                        ? `+${kpi.totalMarginPct.toFixed(1)}%`
                        : `${kpi.totalMarginPct.toFixed(1)}%`}
                    </span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
