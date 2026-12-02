import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  GitBranch,
  GitMerge,
  Layers,
  Loader2,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { getPreferredDefaultTier } from "../../lib/format";
import type {
  ModelTier,
  Runner,
  SpawnAgentSpec,
  Swarm,
  SwarmMergePolicy,
  Workspace,
} from "../../lib/types";
import { useWorkbench } from "../../state/store";

export type SpawnModalMode = "create-swarm" | "spawn-agent";

export interface SpawnSwarmModalProps {
  mode: SpawnModalMode | null;
  activeSwarm: Swarm | null;
  workspaces: Workspace[];
  runners: Runner[];
  tiers: ModelTier[];
  defaultWorkspaceId: string | null;
  onClose: () => void;
}

interface AgentDraftRow {
  key: string;
  title: string;
  profileId: string;
  branch: string;
  tierSlug: string;
  prompt: string;
}

const FALLBACK_PROFILES = [
  { id: "coordinator", name: "Tech Lead", default_tier_slug: "standard", default_model: "amazon-ergo", default_worktree: "shared", read_only: false },
  { id: "squad_lead", name: "Squad Lead", default_tier_slug: "economy", default_model: "deepseek-v4.1-flash", default_worktree: "worktree", read_only: false },
  { id: "fn_worker", name: "Function Worker", default_tier_slug: "economy", default_model: "qwen3.8-flash-next", default_worktree: "worktree", read_only: false },
  { id: "coder", name: "Worktree Builder", default_tier_slug: "standard", default_model: "amazon-ergo", default_worktree: "worktree", read_only: false },
  { id: "explorer", name: "Codebase Explorer", default_tier_slug: "economy", default_model: "glm-5.3-flash", default_worktree: "shared", read_only: true },
  { id: "verifier", name: "QA & Diff Verifier", default_tier_slug: "economy", default_model: "glm-5.3-flash", default_worktree: "shared", read_only: true },
] as const;

function slugifyBranch(title: string): string {
  const slug = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return slug ? `feat/${slug}` : "";
}

function createDraftRow(defaultTierSlug: string, index: number): AgentDraftRow {
  return {
    key: `slot_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
    title: "",
    profileId: "coder",
    branch: "",
    tierSlug: defaultTierSlug,
    prompt: "",
  };
}

export const SpawnSwarmModal: React.FC<SpawnSwarmModalProps> = ({
  mode,
  activeSwarm,
  workspaces,
  runners,
  tiers,
  defaultWorkspaceId,
  onClose,
}) => {
  const {
    api,
    agentProfiles,
    refreshSwarms,
    refreshThreads,
    refreshSwarmDetail,
    setActiveWorkspaceId,
    setActiveSwarmId,
    setActiveThreadId,
    openRunnerModal,
    pushToast,
  } = useWorkbench();

  const availableProfiles = agentProfiles.length > 0 ? agentProfiles : FALLBACK_PROFILES;
  const defaultTierSlug = getPreferredDefaultTier(tiers)?.slug ?? "standard";

  // Create-swarm state
  const [launchStrategy, setLaunchStrategy] = useState<"auto" | "manual">("auto");
  const [coordinatorTierSlug, setCoordinatorTierSlug] = useState(defaultTierSlug);
  const [mergePolicy, setMergePolicy] = useState<SwarmMergePolicy>("human_only");
  const [swarmTitle, setSwarmTitle] = useState("");
  const [swarmGoal, setSwarmGoal] = useState("");
  const [acceptanceCriteria, setAcceptanceCriteria] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [targetBranch, setTargetBranch] = useState("main");
  const [branchEditedManually, setBranchEditedManually] = useState(false);
  const [agentRows, setAgentRows] = useState<AgentDraftRow[]>([]);

  // Spawn-agent state
  const [agentTitle, setAgentTitle] = useState("");
  const [agentProfileId, setAgentProfileId] = useState("coder");
  const [agentBranch, setAgentBranch] = useState("");
  const [worktreeMode, setWorktreeMode] = useState<"worktree" | "shared">("worktree");
  const [agentTierSlug, setAgentTierSlug] = useState(defaultTierSlug);
  const [agentPrompt, setAgentPrompt] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Reset form cleanly whenever modal opens or mode changes
  useEffect(() => {
    if (!mode) return;
    setErrorMsg(null);
    setSubmitting(false);

    if (mode === "create-swarm") {
      const initialWsId =
        (defaultWorkspaceId && workspaces.some((w) => w.id === defaultWorkspaceId)
          ? defaultWorkspaceId
          : workspaces[0]?.id) ?? "";
      const ws = workspaces.find((w) => w.id === initialWsId);
      setLaunchStrategy("auto");
      setCoordinatorTierSlug(defaultTierSlug);
      setMergePolicy("human_only");
      setSwarmTitle("");
      setSwarmGoal("");
      setAcceptanceCriteria("");
      setWorkspaceId(initialWsId);
      setTargetBranch(ws?.default_branch || "main");
      setBranchEditedManually(false);
      setAgentRows([
        createDraftRow(defaultTierSlug, 1),
        createDraftRow(defaultTierSlug, 2),
      ]);
    } else {
      setAgentTitle("");
      setAgentProfileId("coder");
      setAgentBranch("");
      setWorktreeMode("worktree");
      setAgentTierSlug(defaultTierSlug);
      setAgentPrompt("");
    }
  }, [mode, defaultWorkspaceId, workspaces, defaultTierSlug]);

  // Escape key closes modal
  useEffect(() => {
    if (!mode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, submitting, onClose]);

  const runnerById = useMemo(
    () => new Map(runners.map((r) => [r.id, r])),
    [runners],
  );

  const selectedWorkspace = useMemo(
    () => workspaces.find((w) => w.id === workspaceId) ?? null,
    [workspaces, workspaceId],
  );

  const handleWorkspaceChange = (nextWsId: string) => {
    setWorkspaceId(nextWsId);
    if (!branchEditedManually) {
      const ws = workspaces.find((w) => w.id === nextWsId);
      setTargetBranch(ws?.default_branch || "main");
    }
  };

  const updateAgentRow = (key: string, patch: Partial<AgentDraftRow>) => {
    setAgentRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const removeAgentRow = (key: string) => {
    setAgentRows((prev) => prev.filter((r) => r.key !== key));
  };

  const addAgentRow = () => {
    setAgentRows((prev) => [...prev, createDraftRow(defaultTierSlug, prev.length + 1)]);
  };

  const handleCreateSwarm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api || submitting) return;
    const cleanTitle = swarmTitle.trim();
    if (!cleanTitle) {
      setErrorMsg("Swarm title is required.");
      return;
    }
    if (!workspaceId) {
      setErrorMsg("Select or create a workspace first.");
      return;
    }
    if (launchStrategy === "auto" && !swarmGoal.trim()) {
      setErrorMsg("Describe the swarm goal so the Coordinator can plan and spawn subagents.");
      return;
    }

    const agents: SpawnAgentSpec[] =
      launchStrategy === "manual"
        ? agentRows
            .filter((row) => row.title.trim().length > 0)
            .map((row) => {
              const prof = availableProfiles.find((p) => p.id === row.profileId);
              const cleanAgentTitle = row.title.trim();
              const wtMode: "worktree" | "shared" =
                prof?.read_only || prof?.default_worktree === "shared" ? "shared" : "worktree";
              const branch =
                wtMode === "worktree"
                  ? row.branch.trim() || slugifyBranch(cleanAgentTitle) || undefined
                  : undefined;
              return {
                title: cleanAgentTitle,
                agent_profile_id: row.profileId || "coder",
                worktree_mode: wtMode,
                branch,
                tier_slug: row.tierSlug || undefined,
                prompt: row.prompt.trim() || undefined,
              };
            })
        : [];

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const combinedGoal = acceptanceCriteria.trim()
        ? `${swarmGoal.trim()}\n\nAcceptance Criteria & Verification:\n${acceptanceCriteria.trim()}`
        : swarmGoal.trim();

      const res = await api.createSwarm({
        workspace_id: workspaceId,
        title: cleanTitle,
        goal: combinedGoal || undefined,
        target_branch: targetBranch.trim() || "main",
        merge_policy: mergePolicy,
        auto_coordinate: launchStrategy === "auto",
        coordinator_tier_slug: launchStrategy === "auto" ? coordinatorTierSlug : undefined,
        agents: agents.length > 0 ? agents : undefined,
      });

      setActiveWorkspaceId(workspaceId);
      setActiveSwarmId(res.swarm.id);
      if (res.threads.length > 0) {
        setActiveThreadId(res.threads[0].id);
      }

      await Promise.all([
        refreshSwarms(),
        refreshThreads(workspaceId),
        refreshSwarmDetail(res.swarm.id),
      ]);

      pushToast({
        kind: "success",
        title: `Launched swarm "${res.swarm.title}"`,
        detail:
          res.threads.length > 0
            ? `${res.threads.length} parallel ${
                res.threads.length === 1 ? "agent" : "agents"
              } provisioned on ${res.swarm.target_branch}.`
            : `Target branch: ${res.swarm.target_branch}`,
      });
      onClose();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to launch swarm";
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSpawnAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api || !activeSwarm || submitting) return;
    const cleanTitle = agentTitle.trim();
    if (!cleanTitle) {
      setErrorMsg("Agent title is required.");
      return;
    }

    const computedBranch =
      worktreeMode === "worktree"
        ? agentBranch.trim() || slugifyBranch(cleanTitle) || undefined
        : undefined;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await api.spawnSwarmAgent(activeSwarm.id, {
        title: cleanTitle,
        agent_profile_id: agentProfileId || "coder",
        worktree_mode: worktreeMode,
        branch: computedBranch,
        tier_slug: agentTierSlug || undefined,
        prompt: agentPrompt.trim() || undefined,
      });

      setActiveThreadId(res.thread.id);
      await Promise.all([
        refreshSwarmDetail(activeSwarm.id),
        refreshThreads(activeSwarm.workspace_id),
      ]);

      pushToast({
        kind: "success",
        title: `Spawned "${res.thread.title}"`,
        detail:
          res.thread.git_branch
            ? `Isolated worktree on ${res.thread.git_branch}`
            : "Shared workspace agent ready",
      });
      onClose();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to spawn agent";
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!mode) return null;

  const isCreateMode = mode === "create-swarm";
  const autoBranchPreview = slugifyBranch(agentTitle) || "feat/agent-worktree";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isCreateMode ? "Launch New Swarm" : "Spawn Agent into Swarm"}
        className="studio-window w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden"
      >
        {/* Window Dots Strip */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-2 border-b-[1.5px] border-[var(--border-ink)] bg-[var(--bg-pane)]">
          <div className="window-dots" aria-hidden="true">
            <span className="window-dot window-dot-coral" />
            <span className="window-dot window-dot-butter" />
            <span className="window-dot window-dot-lilac" />
          </div>
          <span className="studio-kicker">
            {isCreateMode ? "01 · SWARM SPEC BRIEF" : "01 · WORKTREE AGENT SLOT"}
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="h-6 w-6 rounded-md hover:bg-[var(--hover-wash)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Modal Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-[var(--accent-cobalt)] border-[1.5px] border-[var(--border-ink)] flex items-center justify-center shrink-0">
              {isCreateMode ? (
                <Sparkles className="h-4 w-4 text-white" />
              ) : (
                <Layers className="h-4 w-4 text-white" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-[15.5px] font-extrabold tracking-[-0.02em] text-[var(--text-primary)] truncate">
                {isCreateMode ? "Launch New Swarm" : "Spawn Agent into Swarm"}
              </h2>
              <p className="text-[11.5px] text-[var(--text-secondary)] truncate">
                {isCreateMode
                  ? "Define the spec & tests — Tech Lead evaluates complexity and right-sizes the swarm."
                  : activeSwarm
                    ? `${activeSwarm.title} · target: ${activeSwarm.target_branch}`
                    : "Add an agent slot"}
              </p>
            </div>
          </div>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div className="mx-5 mt-3.5 rounded-md bg-[var(--state-err-bg)] border border-[var(--state-err-border)] px-3 py-2 flex items-start gap-2 text-[12px] text-[var(--state-err-text)]">
            <AlertCircle className="h-4 w-4 shrink-0 text-[var(--state-err)] mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Modal Body */}
        {isCreateMode ? (
          <form
            onSubmit={(e) => void handleCreateSwarm(e)}
            className="flex flex-col flex-1 min-h-0"
          >
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {workspaces.length === 0 ? (
                <div className="rounded-lg bg-[var(--bg-inset)] border border-[var(--border-hairline)] p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                      No workspaces registered yet
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      Register a workspace on an online runner before launching a swarm.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      openRunnerModal("workspace");
                    }}
                    className="shrink-0 h-8 px-3 rounded-md bg-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt-hover)] text-[12px] font-medium text-white cursor-pointer"
                  >
                    Create Workspace
                  </button>
                </div>
              ) : (
                <>
                  {/* Title & Goal */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                        Swarm Title <span className="text-[var(--state-err)]">*</span>
                      </label>
                      <input
                        type="text"
                        value={swarmTitle}
                        onChange={(e) => setSwarmTitle(e.target.value)}
                        placeholder="e.g. Checkout v2 Migration"
                        autoFocus
                        required
                        className="w-full h-9 rounded-md bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block studio-kicker mb-1.5">
                        01 · Goal &amp; Spec{" "}
                        {launchStrategy === "auto" && <span className="text-[var(--state-err)]">*</span>}
                      </label>
                      <textarea
                        rows={launchStrategy === "auto" ? 3 : 2}
                        value={swarmGoal}
                        onChange={(e) => setSwarmGoal(e.target.value)}
                        placeholder={
                          launchStrategy === "auto"
                            ? "Describe what to build. The Tech Lead evaluates complexity via swarm-topology-planner and right-sizes the fleet (direct solve, sequential Qwen 3.8, Flash squads, or peer Frontier sub-leads)."
                            : "Concise objective shared across all worktree agents"
                        }
                        required={launchStrategy === "auto"}
                        className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--accent-cobalt)] resize-y"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block studio-kicker mb-1.5">
                        02 · Acceptance Criteria &amp; Tests{" "}
                        <span className="font-sans font-normal normal-case tracking-normal text-[var(--text-muted)]">
                          (optional — verified before merge)
                        </span>
                      </label>
                      <textarea
                        rows={2}
                        value={acceptanceCriteria}
                        onChange={(e) => setAcceptanceCriteria(e.target.value)}
                        placeholder="e.g. npm test passes, typecheck clean, preview loads with 0 console errors"
                        className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--accent-cobalt)] resize-y"
                      />
                    </div>

                    <div>
                      <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                        Workspace
                      </label>
                      <select
                        value={workspaceId}
                        onChange={(e) => handleWorkspaceChange(e.target.value)}
                        className="w-full h-9 rounded-md bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-2.5 text-[12.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)]"
                      >
                        {workspaces.map((ws) => {
                          const r = runnerById.get(ws.runner_id);
                          const statusTag = r?.status ?? ws.runner_status ?? "unknown";
                          return (
                            <option
                              key={ws.id}
                              value={ws.id}
                              className="bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                            >
                              {ws.name} ({statusTag})
                            </option>
                          );
                        })}
                      </select>
                      {selectedWorkspace && (
                        <div className="mt-1 font-mono text-[10.5px] text-[var(--text-muted)] truncate">
                          {selectedWorkspace.root_path}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                        Target Branch
                      </label>
                      <div className="relative">
                        <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={targetBranch}
                          onChange={(e) => {
                            setTargetBranch(e.target.value);
                            setBranchEditedManually(true);
                          }}
                          placeholder="main"
                          className="w-full h-9 rounded-md bg-[var(--bg-inset)] border border-[var(--border-subtle)] pl-8 pr-3 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Orchestration Strategy: Auto Coordinator vs Manual Roster */}
                  <div className="pt-2 border-t border-[var(--border-hairline)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                          Agent Orchestration
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Let a Coordinator spin up subagents on demand, or pre-define slots manually.
                        </div>
                      </div>
                      <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setLaunchStrategy("auto")}
                          className={`rounded px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                            launchStrategy === "auto"
                              ? "bg-[var(--state-accent-bg)] text-[var(--state-accent-text)]"
                              : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                          }`}
                        >
                          Auto Coordinator
                        </button>
                        <button
                          type="button"
                          onClick={() => setLaunchStrategy("manual")}
                          className={`rounded px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                            launchStrategy === "manual"
                              ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                              : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                          }`}
                        >
                          Manual Roster
                        </button>
                      </div>
                    </div>

                    {launchStrategy === "auto" ? (
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 flex-1 min-w-[240px]">
                            <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--text-primary)]">
                              <Sparkles className="h-3.5 w-3.5 text-[var(--accent-cobalt)]" />
                              <span>Adaptive Topology Planning</span>
                              <span className="studio-pill-lilac px-1.5 py-0 font-mono text-[9px] leading-4">
                                swarm-topology-planner
                              </span>
                            </div>
                            <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                              Not a rigid hierarchy: the Tech Lead evaluates complexity using your
                              refinable evaluation skill, right-sizes the fleet to the task, keeps
                              every branch an atomic PR (&lt;300 LOC), and reviews/edits diffs.
                            </p>
                          </div>
                          {tiers.length > 0 && (
                            <div className="shrink-0 w-44">
                              <label className="block studio-kicker mb-1">
                                Tech Lead Tier
                              </label>
                              <select
                                value={coordinatorTierSlug}
                                onChange={(e) => setCoordinatorTierSlug(e.target.value)}
                                className="w-full h-8 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-cobalt)] cursor-pointer"
                              >
                                {tiers.map((tier) => (
                                  <option
                                    key={tier.slug}
                                    value={tier.slug}
                                    className="bg-[var(--bg-elevated)]"
                                  >
                                    {tier.display_name} · {tier.default_model}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="studio-card p-2.5 space-y-0.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="studio-kicker">Scale A · Direct</span>
                              <span className="font-mono text-[9.5px] text-[var(--text-muted)]">
                                0 agents
                              </span>
                            </div>
                            <p className="text-[10.5px] leading-snug text-[var(--text-secondary)]">
                              Small 1–3 file change: Tech Lead executes cleanly without ceremony.
                            </p>
                          </div>

                          <div className="studio-card p-2.5 space-y-0.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="studio-kicker">Scale B · Sequential Fn</span>
                              <span className="rounded-full border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0 font-mono text-[9px] font-semibold leading-4 text-[var(--state-warn-text)]">
                                qwen3.8
                              </span>
                            </div>
                            <p className="text-[10.5px] leading-snug text-[var(--text-secondary)]">
                              Well-spec&apos;d helpers: 1 Function Worker fed sequential tickets.
                            </p>
                          </div>

                          <div className="studio-card p-2.5 space-y-0.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="studio-kicker">Scale C · Flash Squads</span>
                              <span className="rounded-full border border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] px-1.5 py-0 font-mono text-[9px] font-semibold leading-4 text-[var(--state-accent-text)]">
                                Flash
                              </span>
                            </div>
                            <p className="text-[10.5px] leading-snug text-[var(--text-secondary)]">
                              Parallel tracks: isolated Flash worktrees producing atomic PRs.
                            </p>
                          </div>

                          <div className="studio-card p-2.5 space-y-0.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="studio-kicker">Scale D · Peer Sub-Leads</span>
                              <span className="studio-pill-lilac px-1.5 py-0 font-mono text-[9px] leading-4">
                                Frontier
                              </span>
                            </div>
                            <p className="text-[10.5px] leading-snug text-[var(--text-secondary)]">
                              Complex epics: peer Ergo / Kimi sub-leads decompose subsystems.
                            </p>
                          </div>
                        </div>

                        {/* Atomic PR Merge Gate Selector */}
                        <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[11.5px] font-bold text-[var(--text-primary)]">
                              Atomic PR Merge Gate
                            </div>
                            <div className="text-[10.5px] text-[var(--text-muted)]">
                              {mergePolicy === "human_only"
                                ? "Lead reviews, edits, and verifies PRs; you merge in 1 click."
                                : "Lead may auto-merge green, reviewed atomic PRs into target branch."}
                            </div>
                          </div>
                          <div className="inline-flex rounded-full border-[1.5px] border-[var(--border-ink)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                            <button
                              type="button"
                              onClick={() => setMergePolicy("human_only")}
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold cursor-pointer transition-colors ${
                                mergePolicy === "human_only"
                                  ? "bg-[var(--accent-cobalt)] text-white"
                                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              <Lock className="h-2.5 w-2.5" />
                              <span>Human Merges</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setMergePolicy("lead_auto_merge")}
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold cursor-pointer transition-colors ${
                                mergePolicy === "lead_auto_merge"
                                  ? "bg-[var(--state-ok)] text-white"
                                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              <GitMerge className="h-2.5 w-2.5" />
                              <span>Lead Auto-Merge</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-[11px] text-[var(--text-muted)]">
                            Configure individual agent profiles and branches. Blank rows are skipped.
                          </div>
                          <button
                            type="button"
                            onClick={addAgentRow}
                            disabled={agentRows.length >= 8}
                            className="h-7 px-2.5 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-hairline)] text-[11.5px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                          >
                            <Plus className="h-3 w-3" />
                            <span>Add Slot</span>
                          </button>
                        </div>

                        <div className="space-y-2.5">
                          {agentRows.map((row, idx) => {
                            const branchPlaceholder =
                              slugifyBranch(row.title) || `feat/agent-${idx + 1}`;
                            const rowProf = availableProfiles.find((p) => p.id === row.profileId);
                            const isReadOnlyRole = Boolean(rowProf?.read_only);
                            return (
                              <div
                                key={row.key}
                                className="rounded-lg bg-[var(--bg-inset)] border border-[var(--border-hairline)] p-3 space-y-2"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-[10.5px] text-[var(--text-muted)] w-4 shrink-0">
                                    #{idx + 1}
                                  </span>
                                  <select
                                    value={row.profileId}
                                    onChange={(e) => {
                                      const nextId = e.target.value;
                                      const nextProf = availableProfiles.find((p) => p.id === nextId);
                                      updateAgentRow(row.key, {
                                        profileId: nextId,
                                        tierSlug:
                                          nextProf?.default_tier_slug &&
                                          tiers.some((t) => t.slug === nextProf.default_tier_slug)
                                            ? nextProf.default_tier_slug
                                            : row.tierSlug,
                                      });
                                    }}
                                    aria-label="Agent role profile"
                                    className="w-32 shrink-0 h-8 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] px-2 text-[11.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)]"
                                  >
                                    {availableProfiles.map((p) => (
                                      <option key={p.id} value={p.id} className="bg-[var(--bg-elevated)]">
                                        {p.name}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="text"
                                    value={row.title}
                                    onChange={(e) =>
                                      updateAgentRow(row.key, { title: e.target.value })
                                    }
                                    placeholder={
                                      idx === 0
                                        ? "Agent title (e.g. Auth Refactor)"
                                        : idx === 1
                                          ? "Agent title (e.g. API Integration Tests)"
                                          : "Agent title"
                                    }
                                    className="flex-1 min-w-[140px] h-8 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] px-2.5 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                                  />
                                  {!isReadOnlyRole && (
                                    <input
                                      type="text"
                                      value={row.branch}
                                      onChange={(e) =>
                                        updateAgentRow(row.key, { branch: e.target.value })
                                      }
                                      placeholder={branchPlaceholder}
                                      className="w-32 shrink-0 h-8 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] px-2 font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                                    />
                                  )}
                                  {tiers.length > 0 && (
                                    <select
                                      value={row.tierSlug}
                                      onChange={(e) =>
                                        updateAgentRow(row.key, { tierSlug: e.target.value })
                                      }
                                      className="w-24 shrink-0 h-8 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] px-2 text-[11.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)]"
                                    >
                                      {tiers.map((tier) => (
                                        <option
                                          key={tier.slug}
                                          value={tier.slug}
                                          className="bg-[var(--bg-elevated)]"
                                        >
                                          {tier.display_name}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => removeAgentRow(row.key)}
                                    disabled={agentRows.length <= 1}
                                    title="Remove agent slot"
                                    className="h-8 w-8 shrink-0 rounded hover:bg-[var(--state-err-bg)] text-[var(--text-muted)] hover:text-[var(--state-err)] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-30"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>

                                <input
                                  type="text"
                                  value={row.prompt}
                                  onChange={(e) =>
                                    updateAgentRow(row.key, { prompt: e.target.value })
                                  }
                                  placeholder="Optional initial prompt (dispatched automatically on launch)"
                                  className="w-full h-8 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] px-2.5 text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                                />
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Footer */}
            <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-inset)]">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="studio-btn h-8 px-3.5 rounded-full text-[12px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || workspaces.length === 0 || !swarmTitle.trim()}
                className="studio-btn-orange h-8 px-4 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Launch Swarm</span>
              </button>
            </div>
          </form>
        ) : (
          <form
            onSubmit={(e) => void handleSpawnAgent(e)}
            className="flex flex-col flex-1 min-h-0"
          >
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
              <div>
                <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                  Role Profile
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {availableProfiles.map((prof) => {
                    const active = agentProfileId === prof.id;
                    return (
                      <button
                        key={prof.id}
                        type="button"
                        onClick={() => {
                          setAgentProfileId(prof.id);
                          setWorktreeMode(prof.read_only || prof.default_worktree === "shared" ? "shared" : "worktree");
                          if (tiers.some((t) => t.slug === prof.default_tier_slug)) {
                            setAgentTierSlug(prof.default_tier_slug);
                          }
                        }}
                        className={`rounded-md border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                          active
                            ? "border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] text-[var(--text-primary)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <div className="text-[11.5px] font-medium truncate">{prof.name}</div>
                        <div className="font-mono text-[9.5px] text-[var(--text-muted)]">
                          {prof.read_only ? "read-only" : prof.default_worktree} · {prof.default_tier_slug}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                  Agent Title <span className="text-[var(--state-err)]">*</span>
                </label>
                <input
                  type="text"
                  value={agentTitle}
                  onChange={(e) => setAgentTitle(e.target.value)}
                  placeholder="e.g. Webhook Integration Tests"
                  autoFocus
                  required
                  className="w-full h-9 rounded-md bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                    Worktree Mode
                  </label>
                  <div className="grid grid-cols-2 gap-1 rounded-md bg-[var(--bg-inset)] border border-[var(--border-subtle)] p-0.5 h-9">
                    <button
                      type="button"
                      onClick={() => setWorktreeMode("worktree")}
                      className={`rounded text-[11.5px] font-medium transition-colors cursor-pointer ${
                        worktreeMode === "worktree"
                          ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                      }`}
                    >
                      Isolated Worktree
                    </button>
                    <button
                      type="button"
                      onClick={() => setWorktreeMode("shared")}
                      className={`rounded text-[11.5px] font-medium transition-colors cursor-pointer ${
                        worktreeMode === "shared"
                          ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                      }`}
                    >
                      Shared Root
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                    Model Tier
                  </label>
                  <select
                    value={agentTierSlug}
                    onChange={(e) => setAgentTierSlug(e.target.value)}
                    className="w-full h-9 rounded-md bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-2.5 text-[12px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)]"
                  >
                    {tiers.length > 0 ? (
                      tiers.map((tier) => (
                        <option
                          key={tier.slug}
                          value={tier.slug}
                          className="bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                        >
                          {tier.display_name} · {tier.default_model}
                        </option>
                      ))
                    ) : (
                      <option value="standard" className="bg-[var(--bg-elevated)]">
                        Standard
                      </option>
                    )}
                  </select>
                </div>
              </div>

              {worktreeMode === "worktree" && (
                <div>
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                    Git Branch <span className="text-[var(--text-muted)] font-normal">(auto-generated if blank)</span>
                  </label>
                  <div className="relative">
                    <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={agentBranch}
                      onChange={(e) => setAgentBranch(e.target.value)}
                      placeholder={autoBranchPreview}
                      className="w-full h-9 rounded-md bg-[var(--bg-inset)] border border-[var(--border-subtle)] pl-8 pr-3 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                  Initial Prompt <span className="text-[var(--text-muted)] font-normal">(optional)</span>
                </label>
                <textarea
                  rows={3}
                  value={agentPrompt}
                  onChange={(e) => setAgentPrompt(e.target.value)}
                  placeholder="Describe the initial task for this agent. Leave blank to spawn idle."
                  className="w-full rounded-md bg-[var(--bg-inset)] border border-[var(--border-subtle)] p-2.5 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)] resize-y"
                />
              </div>
            </div>

            <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-inset)]">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="studio-btn h-8 px-3.5 rounded-full text-[12px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !agentTitle.trim() || !activeSwarm}
                className="studio-btn-orange h-8 px-4 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Spawn Agent</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
