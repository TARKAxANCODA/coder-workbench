import React, { useMemo, useState } from "react";
import {
  Check,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserCog,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import {
  MICROCENTS_PER_USD,
  type BYOKModelSpec,
  type BYOKProvider,
  type ModelTier,
  type Tenant,
} from "../../lib/types";
import { useWorkbench } from "../../state/store";

export interface TiersByokPanelProps {
  tenant: Tenant | null;
  tiers: ModelTier[];
  byokProviders: BYOKProvider[];
  onTiersChanged: () => Promise<void>;
  onByokChanged: () => Promise<void>;
  onTenantChanged: () => Promise<void>;
  onNavigateToRules: () => void;
}

interface ModelSpecDraft {
  key: string;
  id: string;
  inputUsdPerMtok: string;
  cachedUsdPerMtok: string;
  outputUsdPerMtok: string;
  contextWindow: string;
  maxOutputTokens: string;
}

const TIER_ORDER: Record<string, number> = {
  economy: 0,
  standard: 1,
  premium: 2,
};

function formatMarkupBps(bps: number): string {
  const pct = bps / 100;
  const sign = pct >= 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

function createEmptyModelSpec(): ModelSpecDraft {
  return {
    key: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    id: "",
    inputUsdPerMtok: "2.50",
    cachedUsdPerMtok: "0.25",
    outputUsdPerMtok: "10.00",
    contextWindow: "128000",
    maxOutputTokens: "8192",
  };
}

function validateHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Base URL is required.";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return "Base URL must use https:// (plaintext http:// is blocked).";
    }
    if (!parsed.hostname) {
      return "Base URL must include a valid host.";
    }
    return null;
  } catch {
    return "Enter a valid https:// URL (e.g. https://api.provider.example/v1).";
  }
}

function microcentsToUsdPerMtok(mc: number): string {
  if (!Number.isFinite(mc) || mc <= 0) return "0";
  const usd = mc / MICROCENTS_PER_USD;
  return usd >= 1 ? usd.toFixed(2) : usd.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

export const TiersByokPanel: React.FC<TiersByokPanelProps> = ({
  tenant,
  tiers,
  byokProviders,
  onTiersChanged,
  onByokChanged,
  onTenantChanged,
  onNavigateToRules,
}) => {
  const { api, me, pushToast } = useWorkbench();

  const effectiveTenant = tenant ?? me?.tenant ?? null;
  const byokEnabled = Boolean(effectiveTenant?.features?.byok_enabled);

  const sortedTiers = useMemo(() => {
    return [...tiers].sort((a, b) => {
      const oa = TIER_ORDER[a.slug] ?? 99;
      const ob = TIER_ORDER[b.slug] ?? 99;
      if (oa !== ob) return oa - ob;
      return a.slug.localeCompare(b.slug);
    });
  }, [tiers]);

  // ---- Upsert Tier Form ----
  const [tierSlug, setTierSlug] = useState("");
  const [tierDisplayName, setTierDisplayName] = useState("");
  const [tierDefaultModel, setTierDefaultModel] = useState("");
  const [tierAllowedModels, setTierAllowedModels] = useState("");
  const [tierMarkupBps, setTierMarkupBps] = useState("2000");
  const [editingTierSlug, setEditingTierSlug] = useState<string | null>(null);
  const [savingTier, setSavingTier] = useState(false);
  const [tierError, setTierError] = useState<string | null>(null);

  // ---- Per-Developer Tier Override ----
  const [overrideUserId, setOverrideUserId] = useState("");
  const [overrideTierSlug, setOverrideTierSlug] = useState<string>(
    sortedTiers[0]?.slug ?? "premium",
  );
  const [overrideAllowed, setOverrideAllowed] = useState(true);
  const [savingOverride, setSavingOverride] = useState(false);
  const [overrideError, setOverrideError] = useState<string | null>(null);

  // ---- BYOK Feature Toggle ----
  const [togglingByokFlag, setTogglingByokFlag] = useState(false);

  // ---- BYOK Provider Form ----
  const [byokName, setByokName] = useState("");
  const [byokProtocol, setByokProtocol] = useState<"openai_chat" | "anthropic">("openai_chat");
  const [byokBaseUrl, setByokBaseUrl] = useState("");
  const [byokApiKey, setByokApiKey] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [modelSpecs, setModelSpecs] = useState<ModelSpecDraft[]>(() => [createEmptyModelSpec()]);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [savingByok, setSavingByok] = useState(false);
  const [byokError, setByokError] = useState<string | null>(null);

  const parsedMarkupBps = Number(tierMarkupBps);
  const markupPreview = Number.isFinite(parsedMarkupBps) ? formatMarkupBps(parsedMarkupBps) : "—";

  const baseUrlLiveError = useMemo(() => {
    if (!byokBaseUrl.trim()) return null;
    return validateHttpsUrl(byokBaseUrl);
  }, [byokBaseUrl]);

  const handleEditTier = (t: ModelTier) => {
    setTierSlug(t.slug);
    setTierDisplayName(t.display_name);
    setTierDefaultModel(t.default_model);
    setTierAllowedModels(t.allowed_models.join(", "));
    setTierMarkupBps(String(t.markup_bps));
    setEditingTierSlug(t.slug);
    setTierError(null);
  };

  const handleResetTierForm = () => {
    setTierSlug("");
    setTierDisplayName("");
    setTierDefaultModel("");
    setTierAllowedModels("");
    setTierMarkupBps("2000");
    setEditingTierSlug(null);
    setTierError(null);
  };

  const handleSubmitTier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    setTierError(null);

    const slug = tierSlug.trim().toLowerCase();
    const displayName = tierDisplayName.trim();
    const defaultModel = tierDefaultModel.trim();
    const bps = Number(tierMarkupBps);

    if (!slug) {
      setTierError("Tier slug is required (e.g. economy, standard, premium).");
      return;
    }
    if (!displayName) {
      setTierError("Display name is required.");
      return;
    }
    if (!defaultModel) {
      setTierError("Default model ID is required.");
      return;
    }
    if (!Number.isFinite(bps) || !Number.isInteger(bps)) {
      setTierError("Markup (bps) must be an integer (e.g. 2000 for +20.0%).");
      return;
    }

    const allowedList = tierAllowedModels
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!allowedList.includes(defaultModel)) {
      allowedList.unshift(defaultModel);
    }

    setSavingTier(true);
    try {
      await api.upsertAdminTier({
        slug,
        display_name: displayName,
        default_model: defaultModel,
        allowed_models: allowedList,
        markup_bps: bps,
      });
      await onTiersChanged();
      pushToast({
        kind: "success",
        title: editingTierSlug ? `Updated tier "${slug}"` : `Saved tier "${slug}"`,
        detail: `${displayName} · default ${defaultModel} (${formatMarkupBps(bps)} markup)`,
      });
      handleResetTierForm();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save model tier";
      setTierError(msg);
      pushToast({ kind: "error", title: "Failed to save tier", detail: msg });
    } finally {
      setSavingTier(false);
    }
  };

  const handleSubmitOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    setOverrideError(null);

    const uid = overrideUserId.trim();
    const slug = overrideTierSlug.trim();
    if (!uid) {
      setOverrideError("Developer user ID is required.");
      return;
    }
    if (!slug) {
      setOverrideError("Select a model tier.");
      return;
    }

    setSavingOverride(true);
    try {
      await api.setUserTierOverride(uid, slug, overrideAllowed);
      pushToast({
        kind: "success",
        title: "Developer tier override saved",
        detail: `${uid}: ${overrideAllowed ? "Allowed" : "Disallowed"} tier "${slug}".`,
      });
      setOverrideUserId("");
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to set tier override";
      setOverrideError(msg);
      pushToast({ kind: "error", title: "Override failed", detail: msg });
    } finally {
      setSavingOverride(false);
    }
  };

  const handleToggleByokFlag = async () => {
    if (!api || !effectiveTenant) return;
    setTogglingByokFlag(true);
    try {
      const nextEnabled = !byokEnabled;
      await api.patchAdminTenant({
        features: {
          ...effectiveTenant.features,
          byok_enabled: nextEnabled,
        },
      });
      await onTenantChanged();
      pushToast({
        kind: "success",
        title: nextEnabled ? "BYOK providers enabled" : "BYOK providers disabled",
        detail: nextEnabled
          ? "Sealed write-only external provider keys are active for this tenant."
          : "External BYOK provider routing is paused.",
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to update BYOK feature flag";
      pushToast({ kind: "error", title: "Flag update failed", detail: msg });
    } finally {
      setTogglingByokFlag(false);
    }
  };

  const handleEditProvider = (p: BYOKProvider) => {
    setByokName(p.name);
    setByokProtocol(p.protocol === "anthropic" ? "anthropic" : "openai_chat");
    setByokBaseUrl(p.base_url);
    // Secrets are write-only and never returned — always start empty for key rotation
    setByokApiKey("");
    setShowApiKey(false);
    setModelSpecs(
      p.models.length > 0
        ? p.models.map((m, idx) => ({
            key: `edit_${p.id}_${idx}`,
            id: m.id,
            inputUsdPerMtok: microcentsToUsdPerMtok(m.input_microcents_per_mtok),
            cachedUsdPerMtok: microcentsToUsdPerMtok(m.cached_microcents_per_mtok),
            outputUsdPerMtok: microcentsToUsdPerMtok(m.output_microcents_per_mtok),
            contextWindow: String(m.context_window || 128000),
            maxOutputTokens: String(m.max_output_tokens || 8192),
          }))
        : [createEmptyModelSpec()],
    );
    setEditingProviderId(p.id);
    setByokError(null);
  };

  const handleResetByokForm = () => {
    setByokName("");
    setByokProtocol("openai_chat");
    setByokBaseUrl("");
    setByokApiKey("");
    setShowApiKey(false);
    setModelSpecs([createEmptyModelSpec()]);
    setEditingProviderId(null);
    setByokError(null);
  };

  const updateModelSpecRow = (
    rowKey: string,
    field: keyof Omit<ModelSpecDraft, "key">,
    value: string,
  ) => {
    setModelSpecs((prev) =>
      prev.map((row) => (row.key === rowKey ? { ...row, [field]: value } : row)),
    );
  };

  const removeModelSpecRow = (rowKey: string) => {
    setModelSpecs((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.key !== rowKey)));
  };

  const handleSubmitByok = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    setByokError(null);

    const name = byokName.trim();
    const baseUrl = byokBaseUrl.trim();
    const apiKey = byokApiKey.trim();

    if (!name) {
      setByokError("Provider name is required.");
      return;
    }

    const urlErr = validateHttpsUrl(baseUrl);
    if (urlErr) {
      setByokError(urlErr);
      return;
    }

    if (!apiKey) {
      setByokError("Write-only API key is required to seal or rotate provider credentials.");
      return;
    }

    const specs: BYOKModelSpec[] = [];
    for (const row of modelSpecs) {
      const id = row.id.trim();
      if (!id) {
        setByokError("Every model spec row must have a Model ID.");
        return;
      }
      const inUsd = Number(row.inputUsdPerMtok);
      const cachedUsd = Number(row.cachedUsdPerMtok);
      const outUsd = Number(row.outputUsdPerMtok);
      const ctxWin = Number(row.contextWindow);
      const maxOut = Number(row.maxOutputTokens);

      if (
        !Number.isFinite(inUsd) ||
        inUsd < 0 ||
        !Number.isFinite(cachedUsd) ||
        cachedUsd < 0 ||
        !Number.isFinite(outUsd) ||
        outUsd < 0
      ) {
        setByokError(`Enter valid non-negative USD/1M rates for model "${id}".`);
        return;
      }
      if (!Number.isFinite(ctxWin) || ctxWin <= 0 || !Number.isFinite(maxOut) || maxOut <= 0) {
        setByokError(`Enter valid context window and max output tokens for "${id}".`);
        return;
      }

      specs.push({
        id,
        input_microcents_per_mtok: Math.round(inUsd * MICROCENTS_PER_USD),
        cached_microcents_per_mtok: Math.round(cachedUsd * MICROCENTS_PER_USD),
        output_microcents_per_mtok: Math.round(outUsd * MICROCENTS_PER_USD),
        context_window: Math.round(ctxWin),
        max_output_tokens: Math.round(maxOut),
      });
    }

    setSavingByok(true);
    try {
      await api.upsertAdminBYOK({
        name,
        protocol: byokProtocol,
        base_url: baseUrl,
        api_key: apiKey,
        models: specs,
      });
      // Immediately scrub API key from component memory on save
      setByokApiKey("");
      setShowApiKey(false);
      await onByokChanged();
      pushToast({
        kind: "success",
        title: editingProviderId ? "BYOK provider updated" : "BYOK provider sealed",
        detail: `${name} (${specs.length} model${specs.length === 1 ? "" : "s"}) stored write-only.`,
      });
      handleResetByokForm();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save BYOK provider";
      setByokError(msg);
      pushToast({ kind: "error", title: "BYOK save failed", detail: msg });
    } finally {
      setSavingByok(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* SECTION 1: MODEL TIERS & MARKUPS */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[var(--text-secondary)]" />
            <h2 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Model Tiers & Retail Markups
            </h2>
            <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
              {sortedTiers.length}
            </span>
          </div>
        </div>

        {/* Tier Cards Grid */}
        {sortedTiers.length === 0 ? (
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] px-5 py-8 text-center text-[12px] text-[var(--text-muted)]">
            No model tiers configured yet. Define Economy, Standard, Premium, or custom tiers below.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {sortedTiers.map((tier) => {
              const isEditing = editingTierSlug === tier.slug;
              return (
                <div
                  key={tier.id || tier.slug}
                  className={`flex flex-col justify-between rounded-lg border bg-[var(--bg-pane)] p-4 transition-colors ${
                    isEditing
                      ? "border-[var(--state-accent-border)] bg-[var(--state-accent-bg)]"
                      : "border-[var(--border-hairline)] hover:border-[var(--border-subtle)]"
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                            {tier.display_name}
                          </h3>
                          <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                            {tier.slug}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                          <span>Default:</span>
                          <span className="truncate font-mono text-[var(--text-primary)]">
                            {tier.default_model}
                          </span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className="inline-flex items-center rounded-full border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--state-ok)]">
                          {formatMarkupBps(tier.markup_bps)}
                        </span>
                        <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                          {tier.markup_bps} bps
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 border-t border-[var(--border-hairline)] pt-2.5">
                      <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                        Allowed Models ({tier.allowed_models.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {tier.allowed_models.map((m) => (
                          <span
                            key={m}
                            className={`max-w-full truncate rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${
                              m === tier.default_model
                                ? "border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] text-[var(--state-accent-text)]"
                                : "border-[var(--border-hairline)] bg-[var(--bg-inset)] text-[var(--text-secondary)]"
                            }`}
                            title={m}
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex justify-end border-t border-[var(--border-hairline)] pt-2.5">
                    <button
                      type="button"
                      onClick={() => handleEditTier(tier)}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      <Pencil className="h-3 w-3" />
                      Edit Tier
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Upsert Tier + Per-Developer Override side by side */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Upsert Tier Form */}
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-4 lg:col-span-7">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div className="flex items-center gap-2">
                <Plus className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  {editingTierSlug ? `Edit Tier (${editingTierSlug})` : "Upsert Model Tier"}
                </h3>
              </div>
              {editingTierSlug && (
                <button
                  type="button"
                  onClick={handleResetTierForm}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              )}
            </div>

            <form onSubmit={(e) => void handleSubmitTier(e)} className="mt-3.5 space-y-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">Slug</label>
                  <input
                    type="text"
                    required
                    value={tierSlug}
                    onChange={(e) => setTierSlug(e.target.value)}
                    placeholder="standard"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={tierDisplayName}
                    onChange={(e) => setTierDisplayName(e.target.value)}
                    placeholder="Standard"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">Markup (bps)</label>
                    <span className="font-mono text-[10.5px] tabular-nums text-[var(--state-ok)]">
                      {markupPreview}
                    </span>
                  </div>
                  <input
                    type="number"
                    step="1"
                    required
                    value={tierMarkupBps}
                    onChange={(e) => setTierMarkupBps(e.target.value)}
                    placeholder="2000"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                    Default Model
                  </label>
                  <input
                    type="text"
                    required
                    value={tierDefaultModel}
                    onChange={(e) => setTierDefaultModel(e.target.value)}
                    placeholder="deepseek-v4.1-flash"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                    Allowed Models (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={tierAllowedModels}
                    onChange={(e) => setTierAllowedModels(e.target.value)}
                    placeholder="model-a, model-b"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                  />
                </div>
              </div>

              {tierError && (
                <div className="rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-3 py-2 text-[11.5px] text-[var(--state-err)]">
                  {tierError}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingTier}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[var(--text-primary)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] hover:bg-white disabled:opacity-50"
                >
                  {savingTier ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  {editingTierSlug ? "Update Tier" : "Save Tier"}
                </button>
              </div>
            </form>
          </div>

          {/* Per-Developer Tier Override Compact Card */}
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-4 lg:col-span-5">
            <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] pb-3">
              <UserCog className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Per-Developer Tier Override
              </h3>
            </div>

            <form onSubmit={(e) => void handleSubmitOverride(e)} className="mt-3.5 space-y-3">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[11px] font-medium text-[var(--text-secondary)]">User ID</label>
                  {me?.user.id && (
                    <button
                      type="button"
                      onClick={() => setOverrideUserId(me.user.id)}
                      className="font-mono text-[10.5px] text-[var(--state-accent-text)] hover:underline"
                    >
                      Use my ID
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  required
                  value={overrideUserId}
                  onChange={(e) => setOverrideUserId(e.target.value)}
                  placeholder="usr_..."
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">Tier</label>
                  <select
                    value={overrideTierSlug}
                    onChange={(e) => setOverrideTierSlug(e.target.value)}
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                  >
                    {(sortedTiers.length > 0
                      ? sortedTiers.map((t) => t.slug)
                      : ["economy", "standard", "premium"]
                    ).map((slug) => (
                      <option key={slug} value={slug}>
                        {slug}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                    Override Policy
                  </label>
                  <div className="grid grid-cols-2 gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setOverrideAllowed(true)}
                      className={`rounded-[4px] py-1 font-mono text-[11px] font-medium transition-colors ${
                        overrideAllowed
                          ? "bg-[var(--state-ok-bg)] text-[var(--state-ok)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                      }`}
                    >
                      Allow
                    </button>
                    <button
                      type="button"
                      onClick={() => setOverrideAllowed(false)}
                      className={`rounded-[4px] py-1 font-mono text-[11px] font-medium transition-colors ${
                        !overrideAllowed
                          ? "bg-[var(--state-err-bg)] text-[var(--state-err)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                      }`}
                    >
                      Block
                    </button>
                  </div>
                </div>
              </div>

              {overrideError && (
                <div className="rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-3 py-2 text-[11.5px] text-[var(--state-err)]">
                  {overrideError}
                </div>
              )}

              <button
                type="submit"
                disabled={savingOverride}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
              >
                {savingOverride ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                Apply Developer Override
              </button>
            </form>
          </div>
        </div>
      </section>

      {/* SECTION 2: WRITE-ONLY BYOK PROVIDER VAULT */}
      <section className="space-y-4 border-t border-[var(--border-hairline)] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-4 w-4 text-[var(--text-secondary)]" />
            <h2 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Write-Only BYOK Provider Vault
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10.5px] ${
                byokEnabled
                  ? "border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] text-[var(--state-ok)]"
                  : "border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn)]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  byokEnabled ? "bg-[var(--state-ok)]" : "bg-[var(--state-warn)]"
                }`}
              />
              {byokEnabled ? "BYOK Enabled" : "BYOK Disabled"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={togglingByokFlag || !effectiveTenant}
              onClick={() => void handleToggleByokFlag()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
            >
              {togglingByokFlag && <Loader2 className="h-3 w-3 animate-spin" />}
              {byokEnabled ? "Disable BYOK" : "Enable BYOK"}
            </button>
            <button
              type="button"
              onClick={onNavigateToRules}
              className="inline-flex items-center gap-1 text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Feature Flags
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Sealed write-only security notice */}
        <div className="flex items-center gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-3.5 py-2.5 text-[11.5px] text-[var(--text-secondary)]">
          <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--state-ok)]" />
          <span>
            Provider API keys are <strong className="font-medium text-[var(--text-primary)]">sealed write-only</strong>{" "}
            in the encrypted vault and never returned by API reads. Re-saving a provider name rotates
            its secret atomically.
          </span>
        </div>

        {/* Registered BYOK Providers Table */}
        <div className="overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)]">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Registered Providers
            </span>
            <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
              {byokProviders.length} registered
            </span>
          </div>

          {byokProviders.length === 0 ? (
            <div className="px-6 py-9 text-center">
              <p className="text-[13px] font-medium text-[var(--text-primary)]">
                No BYOK providers sealed yet
              </p>
              <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                Add an HTTPS OpenAI-compatible or Anthropic endpoint below to route tenant tiers
                through your own API credentials.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-inset)] text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    <th className="px-4 py-2.5">Provider</th>
                    <th className="px-3 py-2.5">Protocol</th>
                    <th className="px-3 py-2.5">Base URL</th>
                    <th className="px-3 py-2.5">Models</th>
                    <th className="px-3 py-2.5">Version</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Secret</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] text-[12px]">
                  {byokProviders.map((p) => (
                    <tr key={p.id} className="transition-colors hover:bg-[var(--bg-surface)]">
                      <td className="px-4 py-3 align-middle">
                        <div className="font-medium text-[var(--text-primary)]">{p.name}</div>
                        <div className="font-mono text-[10px] text-[var(--text-muted)]">
                          {p.created_at ? formatRelativeTime(p.created_at) : p.id}
                        </div>
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                          {p.protocol}
                        </span>
                      </td>
                      <td className="max-w-[240px] truncate px-3 py-3 align-middle font-mono text-[11.5px] text-[var(--text-secondary)]">
                        <span title={p.base_url}>{p.base_url}</span>
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <div className="font-mono text-[11.5px] tabular-nums text-[var(--text-primary)]">
                          {p.models.length} {p.models.length === 1 ? "model" : "models"}
                        </div>
                        {p.models.length > 0 && (
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {p.models.slice(0, 3).map((m) => (
                              <span
                                key={m.id}
                                className="rounded bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]"
                              >
                                {m.id}
                              </span>
                            ))}
                            {p.models.length > 3 && (
                              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                +{p.models.length - 3}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 align-middle font-mono text-[11.5px] tabular-nums text-[var(--text-secondary)]">
                        v{p.version}
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10.5px] ${
                            p.status === "active"
                              ? "border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] text-[var(--state-ok)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right align-middle">
                        <div className="inline-flex items-center gap-2">
                          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[var(--text-muted)]">
                            <Lock className="h-3 w-3" />
                            sealed
                          </span>
                          <button
                            type="button"
                            onClick={() => handleEditProvider(p)}
                            className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                          >
                            Rotate
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Add / Update BYOK Provider Form */}
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-4">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
            <div className="flex items-center gap-2">
              <KeyRound className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                {editingProviderId ? "Rotate / Update BYOK Provider" : "Add / Update BYOK Provider"}
              </h3>
            </div>
            {editingProviderId && (
              <button
                type="button"
                onClick={handleResetByokForm}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>

          <form onSubmit={(e) => void handleSubmitByok(e)} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Provider Name
                </label>
                <input
                  type="text"
                  required
                  value={byokName}
                  onChange={(e) => setByokName(e.target.value)}
                  placeholder="enterprise-openai"
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Protocol
                </label>
                <select
                  value={byokProtocol}
                  onChange={(e) =>
                    setByokProtocol(
                      e.target.value === "anthropic" ? "anthropic" : "openai_chat",
                    )
                  }
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                >
                  <option value="openai_chat">openai_chat</option>
                  <option value="anthropic">anthropic</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  HTTPS Base URL
                </label>
                <input
                  type="url"
                  required
                  value={byokBaseUrl}
                  onChange={(e) => setByokBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  className={`w-full rounded-md border bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none ${
                    baseUrlLiveError
                      ? "border-[var(--state-err-border)] focus:border-[var(--state-err)]"
                      : "border-[var(--border-subtle)] focus:border-[var(--accent-cobalt)]"
                  }`}
                />
                {baseUrlLiveError && (
                  <p className="mt-1 text-[10.5px] text-[var(--state-err)]">{baseUrlLiveError}</p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Write-Only API Key
                </label>
                <div className="relative">
                  <input
                    type={showApiKey ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    value={byokApiKey}
                    onChange={(e) => setByokApiKey(e.target.value)}
                    placeholder="sk-••••••••••••••••"
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] py-1.5 pl-2.5 pr-8 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                    aria-label={showApiKey ? "Hide API key" : "Show API key"}
                  >
                    {showApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Model Spec Rows */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Model Specifications (Rates in USD / 1M tokens)
                </span>
                <button
                  type="button"
                  onClick={() => setModelSpecs((prev) => [...prev, createEmptyModelSpec()])}
                  className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  <Plus className="h-3 w-3" />
                  Add Model
                </button>
              </div>

              <div className="overflow-x-auto rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)]">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="px-2.5 py-2">Model ID</th>
                      <th className="px-2 py-2">Input ($/1M)</th>
                      <th className="px-2 py-2">Cached ($/1M)</th>
                      <th className="px-2 py-2">Output ($/1M)</th>
                      <th className="px-2 py-2">Context Window</th>
                      <th className="px-2 py-2">Max Output</th>
                      <th className="w-9 px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {modelSpecs.map((row) => (
                      <tr key={row.key}>
                        <td className="p-2">
                          <input
                            type="text"
                            required
                            value={row.id}
                            onChange={(e) => updateModelSpecRow(row.key, "id", e.target.value)}
                            placeholder="gpt-4.1-mini"
                            className="w-full min-w-[140px] rounded border border-[var(--border-subtle)] bg-[var(--bg-pane)] px-2 py-1 font-mono text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            required
                            value={row.inputUsdPerMtok}
                            onChange={(e) =>
                              updateModelSpecRow(row.key, "inputUsdPerMtok", e.target.value)
                            }
                            className="w-24 rounded border border-[var(--border-subtle)] bg-[var(--bg-pane)] px-2 py-1 font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            required
                            value={row.cachedUsdPerMtok}
                            onChange={(e) =>
                              updateModelSpecRow(row.key, "cachedUsdPerMtok", e.target.value)
                            }
                            className="w-24 rounded border border-[var(--border-subtle)] bg-[var(--bg-pane)] px-2 py-1 font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            required
                            value={row.outputUsdPerMtok}
                            onChange={(e) =>
                              updateModelSpecRow(row.key, "outputUsdPerMtok", e.target.value)
                            }
                            className="w-24 rounded border border-[var(--border-subtle)] bg-[var(--bg-pane)] px-2 py-1 font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="1"
                            step="1"
                            required
                            value={row.contextWindow}
                            onChange={(e) =>
                              updateModelSpecRow(row.key, "contextWindow", e.target.value)
                            }
                            className="w-28 rounded border border-[var(--border-subtle)] bg-[var(--bg-pane)] px-2 py-1 font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="1"
                            step="1"
                            required
                            value={row.maxOutputTokens}
                            onChange={(e) =>
                              updateModelSpecRow(row.key, "maxOutputTokens", e.target.value)
                            }
                            className="w-24 rounded border border-[var(--border-subtle)] bg-[var(--bg-pane)] px-2 py-1 font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                          />
                        </td>
                        <td className="p-2 text-right">
                          <button
                            type="button"
                            disabled={modelSpecs.length <= 1}
                            onClick={() => removeModelSpecRow(row.key)}
                            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--state-err)] disabled:opacity-30"
                            aria-label="Remove model spec row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {byokError && (
              <div className="rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-3 py-2 text-[11.5px] text-[var(--state-err)]">
                {byokError}
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-[var(--text-muted)]">
                API key field is cleared from browser state immediately after sealing.
              </span>
              <button
                type="submit"
                disabled={savingByok || Boolean(baseUrlLiveError)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--text-primary)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] hover:bg-white disabled:opacity-50"
              >
                {savingByok ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                {editingProviderId ? "Rotate & Seal Provider" : "Seal BYOK Provider"}
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
};
