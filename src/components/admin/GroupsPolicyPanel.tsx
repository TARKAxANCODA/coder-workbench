import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  FileCode2,
  Loader2,
  Plus,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import type { ApprovalAllowRule, Group, ModelTier } from "../../lib/types";
import { useWorkbench } from "../../state/store";

export interface GroupsPolicyPanelProps {
  groups: Group[];
  tiers: ModelTier[];
  onGroupsChanged: () => Promise<void>;
}

type PolicyDecision = "allow" | "ask" | "deny";

const POLICY_TOOLS: Array<{
  key: string;
  label: string;
  description: string;
  defaultDecision: PolicyDecision;
}> = [
  { key: "read", label: "read", description: "Read files in workspace", defaultDecision: "allow" },
  { key: "grep", label: "grep", description: "Search workspace contents", defaultDecision: "allow" },
  { key: "glob", label: "glob", description: "List & match file paths", defaultDecision: "allow" },
  { key: "write", label: "write", description: "Create or overwrite files", defaultDecision: "allow" },
  { key: "edit", label: "edit", description: "Apply targeted file edits", defaultDecision: "allow" },
  {
    key: "bash",
    label: "bash",
    description: "Shell execution (tracks wrote[] taint)",
    defaultDecision: "ask",
  },
  {
    key: "git_push",
    label: "git_push",
    description: "Push branches to remote origin",
    defaultDecision: "ask",
  },
];

function createDefaultPolicy(): Record<string, PolicyDecision> {
  const rec: Record<string, PolicyDecision> = {};
  for (const tool of POLICY_TOOLS) {
    rec[tool.key] = tool.defaultDecision;
  }
  return rec;
}

function normalizeDecision(val?: string): PolicyDecision {
  if (val === "allow" || val === "ask" || val === "deny") return val;
  return "ask";
}

function decisionPillClass(decision: PolicyDecision): string {
  if (decision === "allow") {
    return "border-[#22C55E]/30 bg-[#22C55E]/[0.11] text-[#22C55E]";
  }
  if (decision === "deny") {
    return "border-[#EF4444]/35 bg-[#EF4444]/[0.11] text-[#EF4444]";
  }
  return "border-[#F59E0B]/35 bg-[#F59E0B]/[0.11] text-[#F59E0B]";
}

function decisionLabel(decision: PolicyDecision): string {
  if (decision === "allow") return "Allow";
  if (decision === "deny") return "Deny";
  return "Ask";
}

export const GroupsPolicyPanel: React.FC<GroupsPolicyPanelProps> = ({
  groups,
  tiers,
  onGroupsChanged,
}) => {
  const { api, me, workspaces, pushToast } = useWorkbench();

  // Personal persisted approval allow rules (Allow for Project / Always Allow)
  const [allowRules, setAllowRules] = useState<ApprovalAllowRule[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);

  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    setLoadingRules(true);
    void api
      .listApprovalRules()
      .then((rules) => {
        if (!cancelled) setAllowRules(rules);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingRules(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const workspaceNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of workspaces) map.set(w.id, w.name);
    return map;
  }, [workspaces]);

  const handleRevokeRule = async (rule: ApprovalAllowRule) => {
    if (!api || deletingRuleId) return;
    setDeletingRuleId(rule.id);
    try {
      await api.deleteApprovalRule(rule.id);
      setAllowRules((prev) => prev.filter((r) => r.id !== rule.id));
      pushToast({
        kind: "info",
        title: "Approval rule revoked",
        detail: rule.command_prefix ? `${rule.tool}: ${rule.command_prefix}` : rule.tool,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to revoke rule",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDeletingRuleId(null);
    }
  };

  const availableTiers = useMemo(() => {
    if (tiers.length > 0) return tiers.map((t) => ({ slug: t.slug, name: t.display_name }));
    return [
      { slug: "economy", name: "Economy" },
      { slug: "standard", name: "Standard" },
      { slug: "premium", name: "Premium" },
    ];
  }, [tiers]);

  // Interactive tool inspection per group card
  const [selectedToolByGroup, setSelectedToolByGroup] = useState<Record<string, string>>({});

  // Inline add-member state per group
  const [memberInputs, setMemberInputs] = useState<Record<string, string>>({});
  const [addingMemberGroupId, setAddingMemberGroupId] = useState<string | null>(null);
  const [memberStatusByGroup, setMemberStatusByGroup] = useState<
    Record<string, { kind: "ok" | "err"; message: string }>
  >({});

  // Create Group drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [allowedTiers, setAllowedTiers] = useState<string[]>(["economy", "standard"]);
  const [defaultTierSlug, setDefaultTierSlug] = useState<string>("standard");
  const [approvalPolicy, setApprovalPolicy] = useState<Record<string, PolicyDecision>>(() =>
    createDefaultPolicy(),
  );
  const [instructionsMd, setInstructionsMd] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const openCreateDrawer = () => {
    setCreateError(null);
    const validSlugs = new Set(availableTiers.map((t) => t.slug));
    const filtered = allowedTiers.filter((s) => validSlugs.has(s));
    if (filtered.length === 0 && availableTiers.length > 0) {
      const defaults = availableTiers.map((t) => t.slug);
      setAllowedTiers(defaults);
      setDefaultTierSlug(defaults[0]);
    } else if (filtered.length > 0 && !filtered.includes(defaultTierSlug)) {
      setDefaultTierSlug(filtered[0]);
    }
    setDrawerOpen(true);
  };

  const handleToggleAllowedTier = (slug: string) => {
    setAllowedTiers((prev) => {
      const exists = prev.includes(slug);
      let next: string[];
      if (exists) {
        if (prev.length === 1) return prev; // keep at least one tier
        next = prev.filter((s) => s !== slug);
      } else {
        next = [...prev, slug];
      }
      if (!next.includes(defaultTierSlug)) {
        setDefaultTierSlug(next[0] ?? slug);
      }
      return next;
    });
  };

  const applyPolicyPreset = (preset: "balanced" | "strict" | "readonly") => {
    if (preset === "balanced") {
      setApprovalPolicy({
        read: "allow",
        grep: "allow",
        glob: "allow",
        write: "allow",
        edit: "allow",
        bash: "ask",
        git_push: "ask",
      });
    } else if (preset === "strict") {
      setApprovalPolicy({
        read: "allow",
        grep: "allow",
        glob: "allow",
        write: "ask",
        edit: "ask",
        bash: "ask",
        git_push: "deny",
      });
    } else {
      setApprovalPolicy({
        read: "allow",
        grep: "allow",
        glob: "allow",
        write: "deny",
        edit: "deny",
        bash: "deny",
        git_push: "deny",
      });
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    setCreateError(null);

    const trimmedName = groupName.trim();
    if (!trimmedName) {
      setCreateError("Group name is required.");
      return;
    }
    if (allowedTiers.length === 0) {
      setCreateError("Select at least one allowed model tier.");
      return;
    }

    const ensuredDefault = allowedTiers.includes(defaultTierSlug)
      ? defaultTierSlug
      : allowedTiers[0];

    setCreating(true);
    try {
      await api.createAdminGroup({
        name: trimmedName,
        default_tier_slug: ensuredDefault,
        allowed_tiers: allowedTiers,
        approval_policy: approvalPolicy,
        instructions_md: instructionsMd.trim() || undefined,
      });
      await onGroupsChanged();
      pushToast({
        kind: "success",
        title: "Team group created",
        detail: `${trimmedName} configured with ${allowedTiers.length} allowed tier(s).`,
      });
      setGroupName("");
      setInstructionsMd("");
      setApprovalPolicy(createDefaultPolicy());
      setDrawerOpen(false);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to create group";
      setCreateError(msg);
      pushToast({ kind: "error", title: "Failed to create group", detail: msg });
    } finally {
      setCreating(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent, group: Group) => {
    e.preventDefault();
    if (!api) return;
    const userId = (memberInputs[group.id] ?? "").trim();
    if (!userId) {
      setMemberStatusByGroup((prev) => ({
        ...prev,
        [group.id]: { kind: "err", message: "Enter a user ID." },
      }));
      return;
    }

    setAddingMemberGroupId(group.id);
    setMemberStatusByGroup((prev) => {
      const next = { ...prev };
      delete next[group.id];
      return next;
    });

    try {
      await api.addAdminGroupMember(group.id, userId);
      setMemberInputs((prev) => ({ ...prev, [group.id]: "" }));
      setMemberStatusByGroup((prev) => ({
        ...prev,
        [group.id]: { kind: "ok", message: `Added ${userId}` },
      }));
      pushToast({
        kind: "success",
        title: "Group member added",
        detail: `${userId} added to ${group.name}.`,
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to add member";
      setMemberStatusByGroup((prev) => ({
        ...prev,
        [group.id]: { kind: "err", message: msg },
      }));
      pushToast({ kind: "error", title: "Failed to add member", detail: msg });
    } finally {
      setAddingMemberGroupId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.065] bg-[#0F1116] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Users className="h-4 w-4 text-[#9AA2B1]" />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-medium text-[#E8EAEF]">
                Teams & Approval Ceilings
              </span>
              <span className="rounded bg-[#161921] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#687082]">
                {groups.length}
              </span>
            </div>
            <p className="text-[11.5px] text-[#687082]">
              Policies are monotonic — groups restrict tool execution ceilings and allowed model
              tiers for all assigned developers.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openCreateDrawer}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#E8EAEF] px-3 py-1.5 text-[12px] font-medium text-[#090A0D] transition-colors hover:bg-white"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Group Policy
        </button>
      </div>

      {/* Group Cards */}
      {groups.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-white/[0.065] bg-[#0F1116] px-6 py-14 text-center">
          <Shield className="h-7 w-7 text-[#4B5263]" />
          <p className="mt-3 text-[14px] font-medium text-[#E8EAEF]">No teams or groups yet</p>
          <p className="mt-1 max-w-md text-[12px] text-[#687082]">
            Create a group to restrict model tiers, enforce monotonic tool approval ceilings (
            <span className="font-mono text-[#9AA2B1]">read</span>,{" "}
            <span className="font-mono text-[#9AA2B1]">write</span>,{" "}
            <span className="font-mono text-[#9AA2B1]">bash</span>,{" "}
            <span className="font-mono text-[#9AA2B1]">git_push</span>), and attach team{" "}
            <span className="font-mono text-[#9AA2B1]">AGENTS.md</span> rules.
          </p>
          <button
            type="button"
            onClick={openCreateDrawer}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[#E8EAEF] px-3.5 py-1.5 text-[12px] font-medium text-[#090A0D] hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Create First Group
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => {
            const inspectedToolKey = selectedToolByGroup[group.id] ?? null;
            const inspectedTool = POLICY_TOOLS.find((t) => t.key === inspectedToolKey) ?? null;
            const memberFeedback = memberStatusByGroup[group.id];
            const isAddingMember = addingMemberGroupId === group.id;

            return (
              <div
                key={group.id}
                className="overflow-hidden rounded-lg border border-white/[0.065] bg-[#0F1116]"
              >
                {/* Group Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.065] bg-[#111319] px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <h3 className="truncate text-[14px] font-semibold text-[#E8EAEF]">
                      {group.name}
                    </h3>
                    <span className="rounded border border-white/[0.065] bg-[#0B0D11] px-1.5 py-0.5 font-mono text-[10.5px] text-[#687082]">
                      {group.id}
                    </span>
                    {group.created_at && (
                      <span className="hidden font-mono text-[10.5px] text-[#687082] sm:inline">
                        · {formatRelativeTime(group.created_at)}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-[#3B82F6]/35 bg-[#3B82F6]/[0.12] px-2.5 py-0.5 font-mono text-[10.5px] text-[#93C5FD]">
                      default: {group.default_tier_slug}
                    </span>
                    {group.allowed_tiers.map((slug) => (
                      <span
                        key={slug}
                        className="rounded-full border border-white/[0.08] bg-[#161921] px-2 py-0.5 font-mono text-[10.5px] text-[#9AA2B1]"
                      >
                        {slug}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Group Body: Policy Ceilings + Rules & Members */}
                <div className="grid grid-cols-1 divide-y divide-white/[0.065] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
                  {/* Left: Monotonic Approval Policy Ceilings */}
                  <div className="p-4 lg:col-span-6">
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#9AA2B1]">
                        Approval Policy Ceilings
                      </span>
                      <span className="font-mono text-[10px] text-[#687082]">
                        Click tool to inspect
                      </span>
                    </div>

                    <div className="space-y-1">
                      {POLICY_TOOLS.map((tool) => {
                        const raw = group.approval_policy?.[tool.key];
                        const decision = normalizeDecision(raw ?? tool.defaultDecision);
                        const isSelected = inspectedToolKey === tool.key;

                        return (
                          <button
                            key={tool.key}
                            type="button"
                            onClick={() =>
                              setSelectedToolByGroup((prev) => ({
                                ...prev,
                                [group.id]: isSelected ? "" : tool.key,
                              }))
                            }
                            className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                              isSelected
                                ? "border-[#3B82F6]/40 bg-[#3B82F6]/[0.08]"
                                : "border-transparent bg-[#0B0D11]/70 hover:border-white/[0.065] hover:bg-[#161921]/70"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="font-mono text-[12px] font-medium text-[#E8EAEF]">
                                {tool.label}
                              </span>
                              <span className="hidden truncate text-[11px] text-[#687082] sm:inline">
                                {tool.description}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <ArrowRight className="h-3 w-3 text-[#4B5263]" />
                              <span
                                className={`inline-flex min-w-[54px] items-center justify-center rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-medium ${decisionPillClass(
                                  decision,
                                )}`}
                              >
                                {decisionLabel(decision)}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {inspectedTool && (
                      <div className="mt-2.5 rounded-md border border-white/[0.065] bg-[#0B0D11] px-3 py-2 text-[11px] text-[#9AA2B1]">
                        <span className="font-mono font-medium text-[#E8EAEF]">
                          {inspectedTool.label}
                        </span>
                        :{" "}
                        {group.approval_policy?.[inspectedTool.key]
                          ? `Explicitly set to "${group.approval_policy[inspectedTool.key]}" on this group.`
                          : `Using baseline default "${inspectedTool.defaultDecision}".`}{" "}
                        Developers in <span className="text-[#E8EAEF]">{group.name}</span> cannot
                        escalate past this ceiling.
                      </div>
                    )}
                  </div>

                  {/* Right: Team Rules + Add Member Inline Form */}
                  <div className="flex flex-col justify-between gap-4 p-4 lg:col-span-6">
                    {/* Team Coding Rules preview */}
                    <div>
                      <div className="mb-2 flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#9AA2B1]">
                          <FileCode2 className="h-3.5 w-3.5 text-[#687082]" />
                          Team Coding Rules (AGENTS.md)
                        </span>
                        <span className="rounded bg-[#161921] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#687082]">
                          v{group.instructions_version || 1}
                        </span>
                      </div>
                      {group.instructions_md?.trim() ? (
                        <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-md border border-white/[0.065] bg-[#0B0D11] p-2.5 font-mono text-[11.5px] leading-relaxed text-[#9AA2B1]">
                          {group.instructions_md}
                        </pre>
                      ) : (
                        <div className="rounded-md border border-dashed border-white/[0.065] bg-[#0B0D11]/50 px-3 py-4 text-[11.5px] text-[#687082]">
                          No team-specific coding rules attached. Inherits org-wide AGENTS.md.
                        </div>
                      )}
                    </div>

                    {/* Add Group Member Inline Form */}
                    <div className="border-t border-white/[0.065] pt-3.5">
                      <div className="mb-1.5 flex items-center justify-between">
                        <label
                          htmlFor={`member-input-${group.id}`}
                          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9AA2B1]"
                        >
                          <UserPlus className="h-3.5 w-3.5 text-[#687082]" />
                          Add Group Member
                        </label>
                        {me?.user.id && (
                          <button
                            type="button"
                            onClick={() =>
                              setMemberInputs((prev) => ({ ...prev, [group.id]: me.user.id }))
                            }
                            className="font-mono text-[10.5px] text-[#3B82F6] hover:underline"
                          >
                            Use my ID
                          </button>
                        )}
                      </div>

                      <form
                        onSubmit={(e) => void handleAddMember(e, group)}
                        className="flex items-center gap-2"
                      >
                        <input
                          id={`member-input-${group.id}`}
                          type="text"
                          value={memberInputs[group.id] ?? ""}
                          onChange={(e) =>
                            setMemberInputs((prev) => ({
                              ...prev,
                              [group.id]: e.target.value,
                            }))
                          }
                          placeholder="user_id (e.g. usr_...)"
                          className="min-w-0 flex-1 rounded-md border border-white/[0.08] bg-[#0B0D11] px-2.5 py-1.5 font-mono text-[12px] text-[#E8EAEF] placeholder:text-[#4B5263] outline-none focus:border-[#3B82F6]"
                        />
                        <button
                          type="submit"
                          disabled={isAddingMember}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#161921] px-3 py-1.5 text-[12px] font-medium text-[#E8EAEF] transition-colors hover:bg-[#1C202A] disabled:opacity-50"
                        >
                          {isAddingMember ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <UserPlus className="h-3.5 w-3.5" />
                          )}
                          Add Member
                        </button>
                      </form>

                      {memberFeedback && (
                        <p
                          className={`mt-1.5 font-mono text-[11px] ${
                            memberFeedback.kind === "ok" ? "text-[#22C55E]" : "text-[#EF4444]"
                          }`}
                        >
                          {memberFeedback.message}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Personal Scoped Approval Allow Rules (Project & Always) */}
      <section className="rounded-lg border border-white/[0.065] bg-[#0F1116] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold text-[#E8EAEF]">
              Saved Approval Allow Rules
            </h3>
            <p className="mt-0.5 text-[11.5px] text-[#687082]">
              Rules created via <span className="font-mono text-[#9AA2B1]">Allow for Project</span>{" "}
              or <span className="font-mono text-[#9AA2B1]">Always Allow</span>. Safe read-only and
              test/build commands auto-allow by default; group{" "}
              <span className="font-mono text-[#EF4444]">Deny</span> policies always take precedence.
            </p>
          </div>
          <span className="rounded bg-[#161921] px-2 py-0.5 font-mono text-[10.5px] tabular-nums text-[#9AA2B1]">
            {allowRules.length} saved
          </span>
        </div>

        {loadingRules ? (
          <div className="mt-3 flex items-center gap-2 text-[11.5px] text-[#687082]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Loading saved approval rules…
          </div>
        ) : allowRules.length === 0 ? (
          <div className="mt-3 rounded-md border border-dashed border-white/[0.065] bg-[#0B0D11]/55 px-3 py-3 text-[11.5px] text-[#687082]">
            No custom allow rules saved yet. Click{" "}
            <span className="font-mono text-[#86EFAC]">Allow for Project</span> or{" "}
            <span className="font-mono text-[#93C5FD]">Always Allow</span> on any approval hold card
            to persist a rule here.
          </div>
        ) : (
          <div className="mt-3 divide-y divide-white/[0.05] overflow-hidden rounded-md border border-white/[0.065] bg-[#0B0D11]">
            {allowRules.map((rule) => {
              const scopeLabel =
                rule.scope_type === "workspace"
                  ? `Project · ${workspaceNameById.get(rule.scope_id || "") || rule.scope_id || "workspace"}`
                  : "Always (all projects)";
              return (
                <div
                  key={rule.id}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-[11.5px]"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="rounded bg-[#161921] border border-white/[0.08] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#E8EAEF]">
                      {rule.tool}
                      {rule.command_prefix ? `: ${rule.command_prefix}` : ""}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                        rule.scope_type === "workspace"
                          ? "border-[#22C55E]/30 bg-[#22C55E]/10 text-[#86EFAC]"
                          : "border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#93C5FD]"
                      }`}
                    >
                      {scopeLabel}
                    </span>
                    <span className="font-mono text-[10px] text-[#4B5263]">
                      {formatRelativeTime(rule.created_at)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRevokeRule(rule)}
                    disabled={deletingRuleId !== null}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-white/[0.08] bg-[#161921] px-2 text-[11px] text-[#9AA2B1] transition-colors hover:border-[#EF4444]/35 hover:bg-[#EF4444]/10 hover:text-[#FCA5A5] disabled:opacity-45"
                  >
                    {deletingRuleId === rule.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                    Revoke
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Create New Group Slide-over Drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/65"
          role="dialog"
          aria-modal="true"
          aria-label="Create New Group"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <div className="flex h-full w-full max-w-xl flex-col border-l border-white/[0.08] bg-[#0F1116]">
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-white/[0.065] px-5 py-3.5">
              <div>
                <h2 className="text-[14px] font-semibold text-[#E8EAEF]">Create New Group</h2>
                <p className="text-[11.5px] text-[#687082]">
                  Define model tier permissions, monotonic tool ceilings, and team rules.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded p-1 text-[#9AA2B1] hover:bg-[#161921] hover:text-[#E8EAEF]"
                aria-label="Close drawer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <form
              id="create-group-form"
              onSubmit={(e) => void handleCreateGroup(e)}
              className="flex-1 space-y-5 overflow-y-auto px-5 py-4"
            >
              {/* Group Name */}
              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-[#9AA2B1]">
                  Group Name
                </label>
                <input
                  type="text"
                  required
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g. Core Infrastructure"
                  className="w-full rounded-md border border-white/[0.08] bg-[#0B0D11] px-3 py-2 text-[12.5px] text-[#E8EAEF] placeholder:text-[#4B5263] outline-none focus:border-[#3B82F6]"
                />
              </div>

              {/* Allowed Tiers Checkboxes */}
              <div>
                <label className="mb-1.5 block text-[11.5px] font-medium text-[#9AA2B1]">
                  Allowed Model Tiers
                </label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {availableTiers.map((tier) => {
                    const checked = allowedTiers.includes(tier.slug);
                    return (
                      <label
                        key={tier.slug}
                        className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-[12px] transition-colors ${
                          checked
                            ? "border-[#3B82F6]/45 bg-[#3B82F6]/[0.1] text-[#E8EAEF]"
                            : "border-white/[0.065] bg-[#0B0D11] text-[#9AA2B1] hover:border-white/[0.12]"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleAllowedTier(tier.slug)}
                          className="accent-[#3B82F6]"
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{tier.name}</div>
                          <div className="truncate font-mono text-[10px] text-[#687082]">
                            {tier.slug}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Default Tier */}
              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-[#9AA2B1]">
                  Default Model Tier
                </label>
                <select
                  value={defaultTierSlug}
                  onChange={(e) => setDefaultTierSlug(e.target.value)}
                  className="w-full rounded-md border border-white/[0.08] bg-[#0B0D11] px-3 py-2 font-mono text-[12px] text-[#E8EAEF] outline-none focus:border-[#3B82F6]"
                >
                  {allowedTiers.map((slug) => (
                    <option key={slug} value={slug}>
                      {slug}
                    </option>
                  ))}
                </select>
              </div>

              {/* Monotonic Approval Policy Ceilings Matrix */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label className="text-[11.5px] font-medium text-[#9AA2B1]">
                    Monotonic Approval Policy Ceilings
                  </label>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: "balanced", label: "Balanced" },
                        { id: "strict", label: "Strict" },
                        { id: "readonly", label: "Read-Only" },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPolicyPreset(p.id)}
                        className="rounded border border-white/[0.065] bg-[#161921] px-2 py-0.5 text-[10.5px] text-[#9AA2B1] hover:border-white/[0.14] hover:text-[#E8EAEF]"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="divide-y divide-white/[0.05] overflow-hidden rounded-md border border-white/[0.065] bg-[#0B0D11]">
                  {POLICY_TOOLS.map((tool) => {
                    const current = approvalPolicy[tool.key] ?? tool.defaultDecision;
                    return (
                      <div
                        key={tool.key}
                        className="flex items-center justify-between gap-3 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[12px] font-medium text-[#E8EAEF]">
                            {tool.label}
                          </div>
                          <div className="truncate text-[10.5px] text-[#687082]">
                            {tool.description}
                          </div>
                        </div>
                        <div className="inline-flex shrink-0 rounded-md border border-white/[0.065] bg-[#0F1116] p-0.5">
                          {(["allow", "ask", "deny"] as const).map((dec) => {
                            const active = current === dec;
                            const activeClass =
                              dec === "allow"
                                ? "bg-[#22C55E]/[0.18] text-[#22C55E]"
                                : dec === "ask"
                                  ? "bg-[#F59E0B]/[0.18] text-[#F59E0B]"
                                  : "bg-[#EF4444]/[0.18] text-[#EF4444]";
                            return (
                              <button
                                key={dec}
                                type="button"
                                onClick={() =>
                                  setApprovalPolicy((prev) => ({ ...prev, [tool.key]: dec }))
                                }
                                className={`rounded-[4px] px-2.5 py-1 font-mono text-[10.5px] font-medium transition-colors ${
                                  active ? activeClass : "text-[#687082] hover:text-[#9AA2B1]"
                                }`}
                              >
                                {decisionLabel(dec)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Team Coding Rules */}
              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-[#9AA2B1]">
                  Team Coding Rules (AGENTS.md)
                </label>
                <textarea
                  rows={5}
                  value={instructionsMd}
                  onChange={(e) => setInstructionsMd(e.target.value)}
                  placeholder="# Team instructions&#10;- Require unit tests for every modified handler&#10;- Never commit credentials or .env files"
                  className="w-full rounded-md border border-white/[0.08] bg-[#0B0D11] p-2.5 font-mono text-[12px] leading-relaxed text-[#E8EAEF] placeholder:text-[#4B5263] outline-none focus:border-[#3B82F6]"
                />
              </div>

              {createError && (
                <div className="rounded-md border border-[#EF4444]/30 bg-[#EF4444]/[0.09] px-3 py-2 text-[11.5px] text-[#EF4444]">
                  {createError}
                </div>
              )}
            </form>

            {/* Drawer Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-white/[0.065] px-5 py-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-md border border-white/[0.08] bg-[#161921] px-3 py-1.5 text-[12px] text-[#9AA2B1] hover:text-[#E8EAEF]"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="create-group-form"
                disabled={creating}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#E8EAEF] px-3.5 py-1.5 text-[12px] font-medium text-[#090A0D] hover:bg-white disabled:opacity-50"
              >
                {creating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Create Group
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
