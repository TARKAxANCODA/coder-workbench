import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowUpCircle,
  Check,
  Database,
  FileCode2,
  KeyRound,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import type { Group, OrgMemoryNote, Tenant, TenantFeatures } from "../../lib/types";
import { useWorkbench } from "../../state/store";

export interface RulesMemoryPanelProps {
  mode: "rules" | "memory";
  tenant: Tenant | null;
  groups: Group[];
  memoryNotes: OrgMemoryNote[];
  memoryCleanOnly: boolean;
  onToggleMemoryCleanOnly: (cleanOnly: boolean) => void;
  onTenantChanged: () => Promise<void>;
  onMemoryChanged: () => Promise<void>;
}

const MEMORY_SCOPES = ["off", "developer", "group", "org"] as const;
const MEMORY_KINDS = ["files", "hindsight"] as const;

export const RulesMemoryPanel: React.FC<RulesMemoryPanelProps> = ({
  mode,
  tenant,
  groups,
  memoryNotes,
  memoryCleanOnly,
  onToggleMemoryCleanOnly,
  onTenantChanged,
  onMemoryChanged,
}) => {
  const { api, me, pushToast } = useWorkbench();

  const effectiveTenant = tenant ?? me?.tenant ?? null;

  // ---- Coding Rules (AGENTS.md) state ----
  const [draftRules, setDraftRules] = useState<string>(effectiveTenant?.instructions_md ?? "");
  const [savingRules, setSavingRules] = useState(false);
  const [rulesError, setRulesError] = useState<string | null>(null);

  // Sync draft when server tenant instructions change cleanly
  const serverRules = effectiveTenant?.instructions_md ?? "";
  const serverVersion = effectiveTenant?.instructions_version ?? 1;
  useEffect(() => {
    setDraftRules(serverRules);
  }, [serverRules, serverVersion]);

  const rulesDirty = draftRules !== serverRules;

  // ---- Tenant Feature Flags state ----
  const [savingFeatureKey, setSavingFeatureKey] = useState<string | null>(null);
  const [featureError, setFeatureError] = useState<string | null>(null);

  const currentFeatures: TenantFeatures = useMemo(
    () => ({
      org_memory_enabled: Boolean(effectiveTenant?.features?.org_memory_enabled),
      org_memory_scope: effectiveTenant?.features?.org_memory_scope || "org",
      org_memory_kind: effectiveTenant?.features?.org_memory_kind || "files",
      byok_enabled: Boolean(effectiveTenant?.features?.byok_enabled),
    }),
    [effectiveTenant],
  );

  // ---- Org Memory Curation state ----
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [noteName, setNoteName] = useState("");
  const [noteScopeType, setNoteScopeType] = useState<"org" | "group" | "user">("org");
  const [noteScopeId, setNoteScopeId] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [expandedNoteIds, setExpandedNoteIds] = useState<Record<string, boolean>>({});

  const groupNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of groups) map.set(g.id, g.name);
    return map;
  }, [groups]);

  const memoryStats = useMemo(() => {
    let clean = 0;
    let tainted = 0;
    for (const n of memoryNotes) {
      if (n.tainted) tainted += 1;
      else clean += 1;
    }
    return { total: memoryNotes.length, clean, tainted };
  }, [memoryNotes]);

  const handleSaveRules = async () => {
    if (!api) return;
    setRulesError(null);
    setSavingRules(true);
    try {
      await api.patchAdminTenant({ instructions_md: draftRules });
      await onTenantChanged();
      pushToast({
        kind: "success",
        title: "Coding rules saved",
        detail: "Org-wide AGENTS.md updated for all workspaces.",
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save coding rules";
      setRulesError(msg);
      pushToast({ kind: "error", title: "Failed to save rules", detail: msg });
    } finally {
      setSavingRules(false);
    }
  };

  const handlePatchFeatures = async (patch: Partial<TenantFeatures>, keyLabel: string) => {
    if (!api) return;
    setFeatureError(null);
    setSavingFeatureKey(keyLabel);
    const nextFeatures: TenantFeatures = {
      ...currentFeatures,
      ...patch,
    };
    try {
      await api.patchAdminTenant({ features: nextFeatures });
      await onTenantChanged();
      pushToast({
        kind: "success",
        title: "Tenant feature updated",
        detail: `${keyLabel} saved.`,
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to update tenant feature";
      setFeatureError(msg);
      pushToast({ kind: "error", title: "Feature update failed", detail: msg });
    } finally {
      setSavingFeatureKey(null);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    setNoteError(null);

    const trimmedName = noteName.trim();
    const trimmedContent = noteContent.trim();
    if (!trimmedName) {
      setNoteError("Note name is required.");
      return;
    }
    if (!trimmedContent) {
      setNoteError("Note content is required.");
      return;
    }

    const resolvedScopeId =
      noteScopeType === "org"
        ? effectiveTenant?.id || undefined
        : noteScopeId.trim() || undefined;

    setSavingNote(true);
    try {
      await api.upsertAdminMemory({
        name: trimmedName,
        scope_type: noteScopeType,
        scope_id: resolvedScopeId,
        content: trimmedContent,
      });
      await onMemoryChanged();
      pushToast({
        kind: "success",
        title: "Clean org note added",
        detail: `${trimmedName} (${noteScopeType}) published to organizational memory.`,
      });
      setNoteName("");
      setNoteContent("");
      setAddFormOpen(false);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save org memory note";
      setNoteError(msg);
      pushToast({ kind: "error", title: "Failed to save note", detail: msg });
    } finally {
      setSavingNote(false);
    }
  };

  const handlePromoteNote = async (note: OrgMemoryNote) => {
    if (!api) return;
    setPromotingId(note.id);
    try {
      await api.promoteAdminMemory(note.id);
      await onMemoryChanged();
      pushToast({
        kind: "success",
        title: "Promoted to Clean",
        detail: `"${note.name}" is now verified for organization-wide agent retrieval.`,
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to promote note";
      pushToast({ kind: "error", title: "Promotion failed", detail: msg });
    } finally {
      setPromotingId(null);
    }
  };

  // =========================================================================
  // MODE 1: CODING RULES (AGENTS.md) & TENANT FEATURES
  // =========================================================================
  if (mode === "rules") {
    const lineCount = draftRules ? draftRules.split("\n").length : 0;

    return (
      <div className="space-y-5">
        {/* AGENTS.md Markdown Editor Card */}
        <div className="overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <FileCode2 className="h-4 w-4 text-[var(--text-secondary)]" />
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">
                    Organization Coding Rules (AGENTS.md)
                  </h2>
                  <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]">
                    v{serverVersion}
                  </span>
                  {rulesDirty && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--state-warn)]">
                      Unsaved
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-[var(--text-muted)]">
                  Injected as baseline instructions into every workspace and agent thread across the
                  tenant.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {rulesDirty && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftRules(serverRules);
                    setRulesError(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Revert
                </button>
              )}
              <button
                type="button"
                disabled={savingRules || !rulesDirty}
                onClick={() => void handleSaveRules()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--text-primary)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] transition-colors hover:bg-white disabled:opacity-45"
              >
                {savingRules ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Save Rules
              </button>
            </div>
          </div>

          <div className="p-4">
            <textarea
              rows={13}
              value={draftRules}
              onChange={(e) => setDraftRules(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                  e.preventDefault();
                  if (rulesDirty && !savingRules) void handleSaveRules();
                }
              }}
              placeholder="# Organization Coding Standards&#10;&#10;- Always run typechecks and unit tests before completing a task.&#10;- Never commit secrets, tokens, or plaintext credentials.&#10;- Keep diffs minimal and well-scoped to the requested task."
              className="w-full resize-y rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5 font-mono text-[12.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
            />

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
              <span>
                {lineCount} {lineCount === 1 ? "line" : "lines"} · {draftRules.length} chars
              </span>
              <span>Markdown supported · Cmd/Ctrl+S to save</span>
            </div>

            {rulesError && (
              <div className="mt-3 rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-3 py-2 text-[11.5px] text-[var(--state-err)]">
                {rulesError}
              </div>
            )}
          </div>
        </div>

        {/* Tenant Feature Flags Card */}
        <div className="overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)]">
          <div className="border-b border-[var(--border-hairline)] px-4 py-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Tenant Governance Feature Flags
            </h2>
          </div>

          <div className="divide-y divide-[var(--border-hairline)]">
            {/* Feature 1: Org-Wide Shared Coding Memory */}
            <div className="p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                    <Database className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                        Org-Wide Shared Coding Memory
                      </h3>
                      {savingFeatureKey === "Org-Wide Shared Coding Memory" && (
                        <Loader2 className="h-3 w-3 animate-spin text-[var(--text-secondary)]" />
                      )}
                    </div>
                    <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      Admin-curated clean notes shared with agents across workspaces. Tainted notes
                      require promotion before org-wide injection.
                    </p>
                  </div>
                </div>

                {/* Tactile toggle switch matching mockup 06 */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={currentFeatures.org_memory_enabled}
                  aria-label="Toggle Org-Wide Shared Coding Memory"
                  disabled={savingFeatureKey !== null}
                  onClick={() =>
                    void handlePatchFeatures(
                      { org_memory_enabled: !currentFeatures.org_memory_enabled },
                      "Org-Wide Shared Coding Memory",
                    )
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:opacity-50 ${
                    currentFeatures.org_memory_enabled
                      ? "border-[var(--state-ok-border)] bg-[var(--state-ok)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                      currentFeatures.org_memory_enabled ? "translate-x-[22px]" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {/* Scope & Kind Selectors */}
              <div className="mt-4 grid grid-cols-1 gap-3 pl-11 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                    Memory Scope
                  </label>
                  <div className="grid grid-cols-4 gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-0.5">
                    {MEMORY_SCOPES.map((sc) => {
                      const active = currentFeatures.org_memory_scope === sc;
                      return (
                        <button
                          key={sc}
                          type="button"
                          disabled={savingFeatureKey !== null}
                          onClick={() =>
                            void handlePatchFeatures(
                              { org_memory_scope: sc },
                              `Memory scope (${sc})`,
                            )
                          }
                          className={`rounded-[4px] py-1 font-mono text-[11px] transition-colors ${
                            active
                              ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                              : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                          }`}
                        >
                          {sc}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                    Memory Store Kind
                  </label>
                  <div className="grid grid-cols-2 gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-0.5">
                    {MEMORY_KINDS.map((kind) => {
                      const active = currentFeatures.org_memory_kind === kind;
                      return (
                        <button
                          key={kind}
                          type="button"
                          disabled={savingFeatureKey !== null}
                          onClick={() =>
                            void handlePatchFeatures(
                              { org_memory_kind: kind },
                              `Memory kind (${kind})`,
                            )
                          }
                          className={`rounded-[4px] py-1 font-mono text-[11px] transition-colors ${
                            active
                              ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                              : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                          }`}
                        >
                          {kind}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Feature 2: BYOK External Providers */}
            <div className="flex items-start justify-between gap-4 p-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                  <KeyRound className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[13px] font-medium text-[var(--text-primary)]">
                      BYOK External Providers
                    </h3>
                    {savingFeatureKey === "BYOK External Providers" && (
                      <Loader2 className="h-3 w-3 animate-spin text-[var(--text-secondary)]" />
                    )}
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    Permit routing agent model calls through tenant-supplied HTTPS OpenAI-compatible
                    and Anthropic provider keys sealed write-only in the vault.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={currentFeatures.byok_enabled}
                aria-label="Toggle BYOK External Providers"
                disabled={savingFeatureKey !== null}
                onClick={() =>
                  void handlePatchFeatures(
                    { byok_enabled: !currentFeatures.byok_enabled },
                    "BYOK External Providers",
                  )
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:opacity-50 ${
                  currentFeatures.byok_enabled
                    ? "border-[var(--state-ok-border)] bg-[var(--state-ok)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                    currentFeatures.byok_enabled ? "translate-x-[22px]" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>

          {featureError && (
            <div className="border-t border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-4 py-2.5 text-[11.5px] text-[var(--state-err)]">
              {featureError}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // MODE 2: ORG MEMORY CURATION
  // =========================================================================
  return (
    <div className="space-y-4">
      {/* Banner if org memory feature flag is disabled */}
      {!currentFeatures.org_memory_enabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-4 py-3">
          <div className="flex items-center gap-2.5 text-[12px] text-[var(--state-warn)]">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              Org-Wide Shared Coding Memory is currently disabled for this tenant. Notes can still
              be curated here before enabling injection.
            </span>
          </div>
          <button
            type="button"
            disabled={savingFeatureKey !== null}
            onClick={() =>
              void handlePatchFeatures(
                { org_memory_enabled: true },
                "Org-Wide Shared Coding Memory",
              )
            }
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--state-warn-text)] hover:bg-[var(--state-warn-bg)]"
          >
            {savingFeatureKey === "Org-Wide Shared Coding Memory" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="h-3 w-3" />
            )}
            Enable Org Memory
          </button>
        </div>
      )}

      {/* Toolbar: Stats + Filter Toggle + Add Clean Org Note CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Database className="h-4 w-4 text-[var(--text-secondary)]" />
          <span className="text-[13px] font-medium text-[var(--text-primary)]">
            Organizational Coding Memory
          </span>
          <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]">
            {memoryStats.total} total
          </span>
          <span className="rounded border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[var(--state-ok)]">
            {memoryStats.clean} clean
          </span>
          {memoryStats.tainted > 0 && (
            <span className="rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[var(--state-warn)]">
              {memoryStats.tainted} tainted
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {/* Filter Toggle: All Notes vs Clean Only */}
          <div
            role="group"
            aria-label="Filter memory notes"
            className="inline-flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-0.5"
          >
            <button
              type="button"
              onClick={() => onToggleMemoryCleanOnly(false)}
              className={`rounded-[4px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
                !memoryCleanOnly
                  ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              }`}
            >
              All Notes
            </button>
            <button
              type="button"
              onClick={() => onToggleMemoryCleanOnly(true)}
              className={`rounded-[4px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
                memoryCleanOnly
                  ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              }`}
            >
              Clean Only
            </button>
          </div>

          <button
            type="button"
            onClick={() => setAddFormOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--text-primary)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Clean Org Note
          </button>
        </div>
      </div>

      {/* Add Clean Org Note Form */}
      {addFormOpen && (
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-pane)] p-4">
          <div className="mb-3 flex items-center justify-between border-b border-[var(--border-hairline)] pb-2.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Add Clean Org Note
            </h3>
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--state-ok)]">
              <ShieldCheck className="h-3 w-3" />
              Admin-authored (Clean)
            </span>
          </div>

          <form onSubmit={(e) => void handleCreateNote(e)} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Note Name
                </label>
                <input
                  type="text"
                  required
                  value={noteName}
                  onChange={(e) => setNoteName(e.target.value)}
                  placeholder="api-error-conventions"
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Scope Type
                </label>
                <select
                  value={noteScopeType}
                  onChange={(e) => {
                    const next = e.target.value as "org" | "group" | "user";
                    setNoteScopeType(next);
                    if (next === "group") {
                      setNoteScopeId(groups[0]?.id ?? "");
                    } else if (next === "user") {
                      setNoteScopeId(me?.user.id ?? "");
                    } else {
                      setNoteScopeId("");
                    }
                  }}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                >
                  <option value="org">org</option>
                  <option value="group">group</option>
                  <option value="user">user</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Scope Target
                </label>
                {noteScopeType === "org" ? (
                  <input
                    type="text"
                    readOnly
                    value={effectiveTenant?.name || effectiveTenant?.id || "Organization"}
                    className="w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-muted)]"
                  />
                ) : noteScopeType === "group" && groups.length > 0 ? (
                  <select
                    value={noteScopeId}
                    onChange={(e) => setNoteScopeId(e.target.value)}
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-cobalt)]"
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={noteScopeId}
                    onChange={(e) => setNoteScopeId(e.target.value)}
                    placeholder={noteScopeType === "group" ? "group_id" : "user_id"}
                    className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
                  />
                )}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">Content</label>
              <textarea
                rows={4}
                required
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Write concise architectural facts, service boundaries, or conventions agents should reuse..."
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-2.5 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--accent-cobalt)]"
              />
            </div>

            {noteError && (
              <div className="rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-3 py-2 text-[11.5px] text-[var(--state-err)]">
                {noteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddFormOpen(false)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingNote}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--text-primary)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] hover:bg-white disabled:opacity-50"
              >
                {savingNote ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Publish Clean Note
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Memory Notes List */}
      {memoryNotes.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] px-6 py-14 text-center">
          <Database className="h-7 w-7 text-[var(--text-faint)]" />
          <p className="mt-3 text-[13.5px] font-medium text-[var(--text-primary)]">
            {memoryCleanOnly ? "No clean memory notes found" : "No organizational memory notes yet"}
          </p>
          <p className="mt-1 max-w-md text-[12px] text-[var(--text-muted)]">
            {memoryCleanOnly
              ? "Switch to All Notes to inspect tainted candidates awaiting admin review, or publish a clean org note."
              : "Publish clean coding conventions or promote agent-discovered tainted notes after reviewing them."}
          </p>
          {!addFormOpen && (
            <button
              type="button"
              onClick={() => setAddFormOpen(true)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[var(--text-primary)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] hover:bg-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Clean Org Note
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {memoryNotes.map((note) => {
            const isPromoting = promotingId === note.id;
            const isLong = note.content.length > 260 || note.content.split("\n").length > 4;
            const isExpanded = Boolean(expandedNoteIds[note.id]);
            const previewText =
              isLong && !isExpanded ? `${note.content.slice(0, 260).trimEnd()}…` : note.content;
            const scopeLabel =
              note.scope_type === "group"
                ? groupNameById.get(note.scope_id) ?? note.scope_id
                : note.scope_type === "org"
                  ? effectiveTenant?.name || "org"
                  : note.scope_id;

            return (
              <div
                key={note.id}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-4 transition-colors hover:border-[var(--border-subtle)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[13px] font-semibold text-[var(--text-primary)]">
                        {note.name}
                      </span>
                      <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-secondary)]">
                        {note.scope_type}
                      </span>
                      {scopeLabel && (
                        <span className="max-w-[180px] truncate font-mono text-[11px] text-[var(--text-muted)]">
                          {scopeLabel}
                        </span>
                      )}
                      {note.tainted ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[var(--state-warn)]">
                          <ShieldAlert className="h-3 w-3" />
                          Tainted
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[var(--state-ok)]">
                          <ShieldCheck className="h-3 w-3" />
                          Clean
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-[var(--text-muted)]">
                      {note.promoted_by && (
                        <span>
                          Promoted by <span className="text-[var(--text-secondary)]">{note.promoted_by}</span>
                        </span>
                      )}
                      {note.updated_at && (
                        <span>
                          {note.promoted_by ? "· " : ""}
                          Updated {formatRelativeTime(note.updated_at)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 1-click Promote to Clean for tainted notes */}
                  {note.tainted && (
                    <button
                      type="button"
                      disabled={isPromoting}
                      onClick={() => void handlePromoteNote(note)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--state-ok)] transition-colors hover:bg-[var(--state-ok-bg)] disabled:opacity-50"
                    >
                      {isPromoting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ArrowUpCircle className="h-3.5 w-3.5" />
                      )}
                      Promote to Clean
                    </button>
                  )}
                </div>

                {/* Content Preview */}
                <div className="mt-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-3">
                  <pre className="whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                    {previewText}
                  </pre>
                  {isLong && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedNoteIds((prev) => ({ ...prev, [note.id]: !isExpanded }))
                      }
                      className="mt-2 font-mono text-[10.5px] text-[var(--state-accent-text)] hover:underline"
                    >
                      {isExpanded ? "Show less" : "Show full note"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
