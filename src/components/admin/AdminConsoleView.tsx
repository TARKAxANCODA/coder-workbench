import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Cpu,
  Database,
  FileCode2,
  RefreshCw,
  ShieldAlert,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { getBrandName } from "../../config/brand";
import { ApiError } from "../../lib/api";
import { isAdminRole } from "../../lib/format";
import type {
  BYOKProvider,
  Budget,
  Group,
  ModelTier,
  OrgMemoryNote,
  Tenant,
  UsageSummaryRow,
} from "../../lib/types";
import { useWorkbench } from "../../state/store";
import { BudgetsPanel } from "./BudgetsPanel";
import { GroupsPolicyPanel } from "./GroupsPolicyPanel";
import { RulesMemoryPanel } from "./RulesMemoryPanel";
import { TiersByokPanel } from "./TiersByokPanel";

export type AdminSection = "budgets" | "groups" | "tiers" | "rules" | "memory";

type UsageGroupBy = "user" | "group" | "model" | "day";

const SECTION_META: Record<
  AdminSection,
  {
    label: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  budgets: {
    label: "Budgets & Spend",
    subtitle:
      "Track monthly org spend, hard/soft caps, economy tier fallbacks, and dual-ledger usage.",
    icon: Wallet,
  },
  groups: {
    label: "Teams & Groups",
    subtitle:
      "Manage developer teams, allowed model tiers, monotonic approval ceilings, and group rules.",
    icon: Users,
  },
  tiers: {
    label: "Model Tiers & BYOK",
    subtitle:
      "Configure Economy/Standard/Premium markups, per-developer overrides, and sealed BYOK providers.",
    icon: Cpu,
  },
  rules: {
    label: "Coding Rules (AGENTS.md)",
    subtitle:
      "Maintain org-wide Markdown instructions and tenant governance feature flags.",
    icon: FileCode2,
  },
  memory: {
    label: "Org Memory",
    subtitle:
      "Curate shared coding knowledge and promote verified notes from Tainted to Clean.",
    icon: Database,
  },
};

const NAV_ORDER: AdminSection[] = ["budgets", "groups", "tiers", "rules", "memory"];

function describeError(err: unknown): string {
  if (err instanceof ApiError) return `${err.status}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}

export const AdminConsoleView: React.FC = () => {
  const { api, me, setActiveView, refreshMe } = useWorkbench();

  const canAccessAdmin = isAdminRole(me?.user.role);

  const [activeSection, setActiveSection] = useState<AdminSection>("budgets");
  const [displayCurrency, setDisplayCurrency] = useState<"NPR" | "USD">(() =>
    me?.tenant.billing_currency === "NPR" ? "NPR" : "USD",
  );
  const currencyOverriddenRef = useRef(false);

  // Sync default display currency when tenant identity first hydrates
  useEffect(() => {
    if (!currencyOverriddenRef.current && me?.tenant.billing_currency) {
      setDisplayCurrency(me.tenant.billing_currency === "NPR" ? "NPR" : "USD");
    }
  }, [me?.tenant.billing_currency]);

  // Live admin data
  const [tenant, setTenant] = useState<Tenant | null>(me?.tenant ?? null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [tiers, setTiers] = useState<ModelTier[]>(me?.tiers ?? []);
  const [budgets, setBudgets] = useState<Budget[]>(me?.budgets ?? []);
  const [byokProviders, setByokProviders] = useState<BYOKProvider[]>([]);
  const [memoryNotes, setMemoryNotes] = useState<OrgMemoryNote[]>([]);
  const [memoryCleanOnly, setMemoryCleanOnly] = useState(false);

  const [usageGroupBy, setUsageGroupBy] = useState<UsageGroupBy>("user");
  const [usageRows, setUsageRows] = useState<UsageSummaryRow[]>([]);
  const [usageLoading, setUsageLoading] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const usageGroupByRef = useRef<UsageGroupBy>(usageGroupBy);
  usageGroupByRef.current = usageGroupBy;
  const memoryCleanOnlyRef = useRef<boolean>(memoryCleanOnly);
  memoryCleanOnlyRef.current = memoryCleanOnly;

  const loadAllAdminData = useCallback(
    async (isManualRefresh = false) => {
      if (!api || !canAccessAdmin) {
        setLoading(false);
        return;
      }
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorBanner(null);

      const results = await Promise.allSettled([
        api.getAdminTenant(),
        api.listAdminGroups(),
        api.listAdminTiers(),
        api.listAdminBudgets(),
        api.listAdminBYOK(),
        api.listAdminMemory(memoryCleanOnlyRef.current),
        api.getAdminUsageSummary(usageGroupByRef.current),
      ]);

      const failures: string[] = [];

      const [
        tenantRes,
        groupsRes,
        tiersRes,
        budgetsRes,
        byokRes,
        memoryRes,
        usageRes,
      ] = results;

      if (tenantRes.status === "fulfilled") {
        setTenant(tenantRes.value);
      } else {
        failures.push(`Tenant (${describeError(tenantRes.reason)})`);
      }

      if (groupsRes.status === "fulfilled") {
        setGroups(groupsRes.value);
      } else {
        failures.push(`Groups (${describeError(groupsRes.reason)})`);
      }

      if (tiersRes.status === "fulfilled") {
        setTiers(tiersRes.value);
      } else {
        failures.push(`Tiers (${describeError(tiersRes.reason)})`);
      }

      if (budgetsRes.status === "fulfilled") {
        setBudgets(budgetsRes.value);
      } else {
        failures.push(`Budgets (${describeError(budgetsRes.reason)})`);
      }

      if (byokRes.status === "fulfilled") {
        setByokProviders(byokRes.value);
      } else {
        failures.push(`BYOK (${describeError(byokRes.reason)})`);
      }

      if (memoryRes.status === "fulfilled") {
        setMemoryNotes(memoryRes.value);
      } else {
        failures.push(`Memory (${describeError(memoryRes.reason)})`);
      }

      if (usageRes.status === "fulfilled") {
        setUsageRows(usageRes.value.rows);
      } else {
        failures.push(`Usage (${describeError(usageRes.reason)})`);
      }

      if (failures.length > 0) {
        setErrorBanner(`Partial admin load notice: ${failures.join(" · ")}`);
      }

      setLoading(false);
      setRefreshing(false);
    },
    [api, canAccessAdmin],
  );

  useEffect(() => {
    void loadAllAdminData(false);
  }, [loadAllAdminData]);

  // Individual targeted refreshers for snappy mutations
  const refreshBudgets = useCallback(async () => {
    if (!api) return;
    const [freshBudgets] = await Promise.all([
      api.listAdminBudgets(),
      refreshMe().catch(() => {}),
    ]);
    setBudgets(freshBudgets);
  }, [api, refreshMe]);

  const refreshGroups = useCallback(async () => {
    if (!api) return;
    const fresh = await api.listAdminGroups();
    setGroups(fresh);
  }, [api]);

  const refreshTiers = useCallback(async () => {
    if (!api) return;
    const [freshTiers] = await Promise.all([
      api.listAdminTiers(),
      refreshMe().catch(() => {}),
    ]);
    setTiers(freshTiers);
  }, [api, refreshMe]);

  const refreshByok = useCallback(async () => {
    if (!api) return;
    const fresh = await api.listAdminBYOK();
    setByokProviders(fresh);
  }, [api]);

  const refreshTenant = useCallback(async () => {
    if (!api) return;
    const [freshTenant] = await Promise.all([
      api.getAdminTenant(),
      refreshMe().catch(() => {}),
    ]);
    setTenant(freshTenant);
  }, [api, refreshMe]);

  const refreshMemory = useCallback(
    async (cleanOnlyOverride?: boolean) => {
      if (!api) return;
      const targetCleanOnly = cleanOnlyOverride ?? memoryCleanOnlyRef.current;
      const fresh = await api.listAdminMemory(targetCleanOnly);
      setMemoryNotes(fresh);
    },
    [api],
  );

  const handleChangeUsageGroupBy = useCallback(
    async (nextGroupBy: UsageGroupBy) => {
      setUsageGroupBy(nextGroupBy);
      if (!api) return;
      setUsageLoading(true);
      try {
        const res = await api.getAdminUsageSummary(nextGroupBy);
        setUsageRows(res.rows);
      } catch (err) {
        setErrorBanner(`Usage summary error: ${describeError(err)}`);
      } finally {
        setUsageLoading(false);
      }
    },
    [api],
  );

  const handleToggleMemoryCleanOnly = useCallback(
    (nextCleanOnly: boolean) => {
      setMemoryCleanOnly(nextCleanOnly);
      memoryCleanOnlyRef.current = nextCleanOnly;
      void refreshMemory(nextCleanOnly).catch((err) => {
        setErrorBanner(`Org memory filter error: ${describeError(err)}`);
      });
    },
    [refreshMemory],
  );

  const taintedMemoryCount = useMemo(
    () => memoryNotes.filter((n) => n.tainted).length,
    [memoryNotes],
  );

  const effectiveTenant = tenant ?? me?.tenant ?? null;
  const tenantDisplayName = effectiveTenant?.name || getBrandName(me?.tenant.name);
  const roleLabel = me?.user.role === "group_admin" ? "Group Admin" : "Tenant Admin";

  // Role Guard for non-admin roles (developer, viewer, unauthenticated)
  if (!canAccessAdmin) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#090A0D] p-6">
        <div className="w-full max-w-md rounded-lg border border-white/[0.065] bg-[#0F1116] p-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/[0.1] text-[#F59E0B]">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-[16px] font-semibold tracking-tight text-[#E8EAEF]">
            Admin access required
          </h1>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#9AA2B1]">
            Governance controls for budgets, teams, model tiers, BYOK providers, and org memory
            require a <span className="font-mono text-[#E8EAEF]">tenant_admin</span> or{" "}
            <span className="font-mono text-[#E8EAEF]">group_admin</span> role.
          </p>
          {me?.user && (
            <div className="mt-4 flex items-center justify-between rounded-md border border-white/[0.065] bg-[#0B0D11] px-3 py-2 text-[11.5px]">
              <span className="truncate text-[#9AA2B1]">{me.user.email || me.user.display_name}</span>
              <span className="rounded border border-white/[0.08] bg-[#161921] px-2 py-0.5 font-mono text-[10.5px] text-[#9AA2B1]">
                {me.user.role}
              </span>
            </div>
          )}
          <div className="mt-5 flex items-center justify-end">
            <button
              type="button"
              onClick={() => setActiveView("swarm")}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#E8EAEF] px-3.5 py-2 text-[12px] font-medium text-[#090A0D] transition-colors hover:bg-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Return to Swarm
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeMeta = SECTION_META[activeSection];
  const fxRate =
    effectiveTenant && effectiveTenant.fx_den > 0 && effectiveTenant.fx_num > 0
      ? effectiveTenant.fx_num / effectiveTenant.fx_den
      : 135;

  return (
    <div className="flex h-full w-full min-w-0 overflow-hidden bg-[#090A0D] text-[#E8EAEF]">
      {/* Left Sub-Navigation Rail */}
      <aside className="flex w-56 shrink-0 flex-col border-r border-white/[0.065] bg-[#0F1116]">
        {/* Role & Tenant Badge */}
        <div className="border-b border-white/[0.065] p-3.5">
          <div
            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/[0.09] bg-[#161921] px-2.5 py-1 text-[11px] font-medium text-[#E8EAEF]"
            title={`${roleLabel} · ${tenantDisplayName}`}
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#22C55E]" />
            <span className="truncate">
              {roleLabel} · {tenantDisplayName}
            </span>
          </div>
          {effectiveTenant?.slug && (
            <div className="mt-2 flex items-center justify-between px-1 font-mono text-[10px] text-[#687082]">
              <span className="truncate">{effectiveTenant.slug}</span>
              <span className="shrink-0 tabular-nums">
                {effectiveTenant.billing_currency || "USD"}
              </span>
            </div>
          )}
        </div>

        {/* 5 Section Links */}
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2" aria-label="Admin sections">
          {NAV_ORDER.map((sectionId) => {
            const item = SECTION_META[sectionId];
            const Icon = item.icon;
            const active = activeSection === sectionId;

            let badge: React.ReactNode = null;
            if (!loading) {
              if (sectionId === "budgets") {
                badge = (
                  <span className="font-mono text-[10px] tabular-nums text-[#687082]">
                    {budgets.length}
                  </span>
                );
              } else if (sectionId === "groups") {
                badge = (
                  <span className="font-mono text-[10px] tabular-nums text-[#687082]">
                    {groups.length}
                  </span>
                );
              } else if (sectionId === "tiers") {
                badge = (
                  <span className="font-mono text-[10px] tabular-nums text-[#687082]">
                    {tiers.length}
                  </span>
                );
              } else if (sectionId === "rules") {
                badge = (
                  <span className="font-mono text-[10px] tabular-nums text-[#687082]">
                    v{effectiveTenant?.instructions_version ?? 1}
                  </span>
                );
              } else if (sectionId === "memory") {
                badge =
                  taintedMemoryCount > 0 ? (
                    <span className="rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/[0.14] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#F59E0B]">
                      {taintedMemoryCount}
                    </span>
                  ) : (
                    <span className="font-mono text-[10px] tabular-nums text-[#687082]">
                      {memoryNotes.length}
                    </span>
                  );
              }
            }

            return (
              <button
                key={sectionId}
                type="button"
                onClick={() => setActiveSection(sectionId)}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[12.5px] transition-colors ${
                  active
                    ? "border border-white/[0.08] bg-[#161921] font-medium text-[#E8EAEF]"
                    : "border border-transparent text-[#9AA2B1] hover:bg-[#161921]/50 hover:text-[#E8EAEF]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active ? "text-[#E8EAEF]" : "text-[#687082]"
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {badge}
              </button>
            );
          })}
        </nav>

        {/* Bottom Governance Posture Footer */}
        <div className="space-y-1.5 border-t border-white/[0.065] bg-[#0B0D11]/60 p-3 text-[10.5px]">
          <div className="flex items-center justify-between font-mono tabular-nums text-[#687082]">
            <span>FX Parity</span>
            <span className="text-[#9AA2B1]">
              1 USD = {fxRate.toFixed(fxRate % 1 === 0 ? 0 : 2)} NPR
            </span>
          </div>
          <div className="flex items-center justify-between text-[#687082]">
            <span>Org Memory</span>
            <span
              className={`font-mono ${
                effectiveTenant?.features?.org_memory_enabled
                  ? "text-[#22C55E]"
                  : "text-[#687082]"
              }`}
            >
              {effectiveTenant?.features?.org_memory_enabled ? "ON" : "OFF"}
            </span>
          </div>
          <div className="flex items-center justify-between text-[#687082]">
            <span>BYOK Vault</span>
            <span
              className={`font-mono ${
                effectiveTenant?.features?.byok_enabled ? "text-[#22C55E]" : "text-[#687082]"
              }`}
            >
              {effectiveTenant?.features?.byok_enabled ? "ON" : "OFF"}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Admin Stage */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Header Bar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.065] bg-[#090A0D] px-6 py-3.5">
          <div className="min-w-0">
            <h1 className="truncate text-[16px] font-semibold tracking-[-0.015em] text-[#E8EAEF]">
              Budgets, Model Tiers &amp; Team Governance
            </h1>
            <p className="mt-0.5 truncate text-[12px] text-[#9AA2B1]">
              <span className="font-medium text-[#E8EAEF]">{activeMeta.label}</span>
              {" — "}
              {activeMeta.subtitle}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {/* Segmented NPR | USD Currency Toggle */}
            <div
              role="group"
              aria-label="Display currency"
              className="inline-flex items-center rounded-md border border-white/[0.08] bg-[#161921] p-0.5"
            >
              {(["NPR", "USD"] as const).map((curr) => {
                const selected = displayCurrency === curr;
                return (
                  <button
                    key={curr}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      currencyOverriddenRef.current = true;
                      setDisplayCurrency(curr);
                    }}
                    className={`rounded-[4px] px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                      selected
                        ? "bg-[#212633] text-[#E8EAEF]"
                        : "text-[#687082] hover:text-[#9AA2B1]"
                    }`}
                  >
                    {curr}
                  </button>
                );
              })}
            </div>

            {/* Refresh Button */}
            <button
              type="button"
              disabled={refreshing || loading}
              onClick={() => void loadAllAdminData(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161921] px-2.5 py-1.5 text-[12px] font-medium text-[#E8EAEF] transition-colors hover:bg-[#1C202A] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </header>

        {/* Scrollable Content Stage */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto max-w-[1280px] space-y-5">
            {/* Error Banner */}
            {errorBanner && (
              <div className="flex items-start justify-between gap-3 rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/[0.08] px-4 py-3 text-[12px] text-[#FCA5A5]">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                  <span>{errorBanner}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadAllAdminData(true)}
                    className="rounded border border-[#EF4444]/35 bg-[#EF4444]/[0.12] px-2 py-0.5 text-[11px] text-[#FCA5A5] hover:bg-[#EF4444]/[0.2]"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => setErrorBanner(null)}
                    className="rounded p-0.5 text-[#FCA5A5] hover:bg-[#EF4444]/20"
                    aria-label="Dismiss error"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Loading Skeleton */}
            {loading ? (
              <div className="space-y-5 animate-pulse">
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-28 rounded-lg border border-white/[0.065] bg-[#0F1116] p-4"
                    >
                      <div className="h-3 w-28 rounded bg-white/[0.06]" />
                      <div className="mt-3 h-6 w-40 rounded bg-white/[0.08]" />
                      <div className="mt-4 h-2 w-full rounded-full bg-white/[0.05]" />
                    </div>
                  ))}
                </div>
                <div className="h-64 rounded-lg border border-white/[0.065] bg-[#0F1116] p-4">
                  <div className="h-3 w-36 rounded bg-white/[0.06]" />
                  <div className="mt-4 space-y-2.5">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="h-9 rounded bg-white/[0.04]" />
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <>
                {activeSection === "budgets" && (
                  <BudgetsPanel
                    tenant={effectiveTenant}
                    budgets={budgets}
                    groups={groups}
                    tiers={tiers}
                    usageRows={usageRows}
                    usageGroupBy={usageGroupBy}
                    usageLoading={usageLoading}
                    displayCurrency={displayCurrency}
                    onChangeUsageGroupBy={(gb) => void handleChangeUsageGroupBy(gb)}
                    onBudgetsChanged={refreshBudgets}
                  />
                )}

                {activeSection === "groups" && (
                  <GroupsPolicyPanel
                    groups={groups}
                    tiers={tiers}
                    onGroupsChanged={refreshGroups}
                  />
                )}

                {activeSection === "tiers" && (
                  <TiersByokPanel
                    tenant={effectiveTenant}
                    tiers={tiers}
                    byokProviders={byokProviders}
                    onTiersChanged={refreshTiers}
                    onByokChanged={refreshByok}
                    onTenantChanged={refreshTenant}
                    onNavigateToRules={() => setActiveSection("rules")}
                  />
                )}

                {activeSection === "rules" && (
                  <RulesMemoryPanel
                    mode="rules"
                    tenant={effectiveTenant}
                    groups={groups}
                    memoryNotes={memoryNotes}
                    memoryCleanOnly={memoryCleanOnly}
                    onToggleMemoryCleanOnly={handleToggleMemoryCleanOnly}
                    onTenantChanged={refreshTenant}
                    onMemoryChanged={() => refreshMemory()}
                  />
                )}

                {activeSection === "memory" && (
                  <RulesMemoryPanel
                    mode="memory"
                    tenant={effectiveTenant}
                    groups={groups}
                    memoryNotes={memoryNotes}
                    memoryCleanOnly={memoryCleanOnly}
                    onToggleMemoryCleanOnly={handleToggleMemoryCleanOnly}
                    onTenantChanged={refreshTenant}
                    onMemoryChanged={() => refreshMemory()}
                  />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
