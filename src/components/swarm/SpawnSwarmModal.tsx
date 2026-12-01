import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  GitBranch,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import type { ModelTier, Runner, SpawnAgentSpec, Swarm, Workspace } from "../../lib/types";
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
  { id: "coder", name: "Worktree Builder", default_tier_slug: "standard", default_worktree: "worktree", read_only: false },
  { id: "coordinator", name: "Swarm Coordinator", default_tier_slug: "standard", default_worktree: "shared", read_only: false },
  { id: "explorer", name: "Codebase Explorer", default_tier_slug: "economy", default_worktree: "shared", read_only: true },
  { id: "verifier", name: "QA & Diff Verifier", default_tier_slug: "economy", default_worktree: "shared", read_only: true },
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
  const defaultTierSlug = tiers[0]?.slug ?? "standard";

  // Create-swarm state
  const [launchStrategy, setLaunchStrategy] = useState<"auto" | "manual">("auto");
  const [coordinatorTierSlug, setCoordinatorTierSlug] = useState(defaultTierSlug);
  const [swarmTitle, setSwarmTitle] = useState("");
  const [swarmGoal, setSwarmGoal] = useState("");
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
      setSwarmTitle("");
      setSwarmGoal("");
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
      const res = await api.createSwarm({
        workspace_id: workspaceId,
        title: cleanTitle,
        goal: swarmGoal.trim() || undefined,
        target_branch: targetBranch.trim() || "main",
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
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-xl bg-[#0F1116] border border-white/[0.1] shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.065]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-7 w-7 rounded-md bg-[#161921] border border-white/[0.08] flex items-center justify-center shrink-0">
              {isCreateMode ? (
                <Sparkles className="h-3.5 w-3.5 text-[#3B82F6]" />
              ) : (
                <Layers className="h-3.5 w-3.5 text-[#22C55E]" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-[14.5px] font-semibold text-[#E8EAEF] truncate">
                {isCreateMode ? "Launch New Swarm" : "Spawn Agent into Swarm"}
              </h2>
              <p className="text-[11.5px] text-[#687082] truncate">
                {isCreateMode
                  ? "Provision parallel git worktrees coordinated against a shared target branch."
                  : activeSwarm
                    ? `${activeSwarm.title} · target: ${activeSwarm.target_branch}`
                    : "Add an agent slot"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="h-7 w-7 rounded-md hover:bg-white/[0.06] text-[#9AA2B1] hover:text-[#E8EAEF] inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div className="mx-5 mt-3.5 rounded-md bg-[#EF4444]/10 border border-[#EF4444]/30 px-3 py-2 flex items-start gap-2 text-[12px] text-[#FCA5A5]">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#EF4444] mt-0.5" />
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
                <div className="rounded-lg bg-[#0B0D11] border border-white/[0.07] p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[12.5px] font-medium text-[#E8EAEF]">
                      No workspaces registered yet
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[#687082]">
                      Register a workspace on an online runner before launching a swarm.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      openRunnerModal("workspace");
                    }}
                    className="shrink-0 h-8 px-3 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-[12px] font-medium text-white cursor-pointer"
                  >
                    Create Workspace
                  </button>
                </div>
              ) : (
                <>
                  {/* Title & Goal */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                        Swarm Title <span className="text-[#EF4444]">*</span>
                      </label>
                      <input
                        type="text"
                        value={swarmTitle}
                        onChange={(e) => setSwarmTitle(e.target.value)}
                        placeholder="e.g. Checkout v2 Migration"
                        autoFocus
                        required
                        className="w-full h-9 rounded-md bg-[#0B0D11] border border-white/[0.08] px-3 text-[12.5px] text-[#E8EAEF] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                        Goal / Shared Context{" "}
                        {launchStrategy === "auto" && <span className="text-[#EF4444]">*</span>}
                      </label>
                      <textarea
                        rows={launchStrategy === "auto" ? 3 : 2}
                        value={swarmGoal}
                        onChange={(e) => setSwarmGoal(e.target.value)}
                        placeholder={
                          launchStrategy === "auto"
                            ? "Describe what to build. The Swarm Coordinator will inspect the codebase and spin up Explorer, Builder, and Verifier subagents automatically."
                            : "Concise objective shared across all worktree agents"
                        }
                        required={launchStrategy === "auto"}
                        className="w-full rounded-md bg-[#0B0D11] border border-white/[0.08] px-3 py-2 text-[12.5px] text-[#E8EAEF] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60 resize-y"
                      />
                    </div>

                    <div>
                      <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                        Workspace
                      </label>
                      <select
                        value={workspaceId}
                        onChange={(e) => handleWorkspaceChange(e.target.value)}
                        className="w-full h-9 rounded-md bg-[#0B0D11] border border-white/[0.08] px-2.5 text-[12.5px] text-[#E8EAEF] focus:outline-none focus:border-[#3B82F6]/60"
                      >
                        {workspaces.map((ws) => {
                          const r = runnerById.get(ws.runner_id);
                          const statusTag = r?.status ?? ws.runner_status ?? "unknown";
                          return (
                            <option
                              key={ws.id}
                              value={ws.id}
                              className="bg-[#141720] text-[#E8EAEF]"
                            >
                              {ws.name} ({statusTag})
                            </option>
                          );
                        })}
                      </select>
                      {selectedWorkspace && (
                        <div className="mt-1 font-mono text-[10.5px] text-[#687082] truncate">
                          {selectedWorkspace.root_path}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                        Target Branch
                      </label>
                      <div className="relative">
                        <GitBranch className="h-3.5 w-3.5 text-[#687082] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={targetBranch}
                          onChange={(e) => {
                            setTargetBranch(e.target.value);
                            setBranchEditedManually(true);
                          }}
                          placeholder="main"
                          className="w-full h-9 rounded-md bg-[#0B0D11] border border-white/[0.08] pl-8 pr-3 font-mono text-[12px] text-[#E8EAEF] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Orchestration Strategy: Auto Coordinator vs Manual Roster */}
                  <div className="pt-2 border-t border-white/[0.065] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[12px] font-semibold text-[#E8EAEF]">
                          Agent Orchestration
                        </div>
                        <div className="text-[11px] text-[#687082]">
                          Let a Coordinator spin up subagents on demand, or pre-define slots manually.
                        </div>
                      </div>
                      <div className="inline-flex rounded-md border border-white/[0.08] bg-[#0B0D11] p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setLaunchStrategy("auto")}
                          className={`rounded px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                            launchStrategy === "auto"
                              ? "bg-[#3B82F6]/20 text-[#93C5FD]"
                              : "text-[#687082] hover:text-[#9AA2B1]"
                          }`}
                        >
                          Auto Coordinator
                        </button>
                        <button
                          type="button"
                          onClick={() => setLaunchStrategy("manual")}
                          className={`rounded px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                            launchStrategy === "manual"
                              ? "bg-[#1C202A] text-[#E8EAEF]"
                              : "text-[#687082] hover:text-[#9AA2B1]"
                          }`}
                        >
                          Manual Roster
                        </button>
                      </div>
                    </div>

                    {launchStrategy === "auto" ? (
                      <div className="rounded-lg border border-[#3B82F6]/25 bg-[#0B0D11] p-3.5 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#E8EAEF]">
                              <Sparkles className="h-3.5 w-3.5 text-[#60A5FA]" />
                              <span>Dynamic Coordinator Lead</span>
                            </div>
                            <p className="text-[11.5px] leading-relaxed text-[#9AA2B1]">
                              Starts a single Lead agent with{" "}
                              <span className="font-mono text-[#CBD5E1]">spawn_subagent</span>{" "}
                              tools. It fans out read-only{" "}
                              <span className="font-mono text-[#93C5FD]">Explorer</span>, isolated
                              worktree <span className="font-mono text-[#E8EAEF]">Builder</span>,
                              and <span className="font-mono text-[#86EFAC]">Verifier</span>{" "}
                              subagents live onto the Swarm canvas as needed.
                            </p>
                          </div>
                          {tiers.length > 0 && (
                            <div className="shrink-0 w-36">
                              <label className="block text-[10.5px] text-[#687082] mb-1">
                                Lead Tier
                              </label>
                              <select
                                value={coordinatorTierSlug}
                                onChange={(e) => setCoordinatorTierSlug(e.target.value)}
                                className="w-full h-8 rounded bg-[#141720] border border-white/[0.08] px-2 text-[11.5px] text-[#E8EAEF] focus:outline-none focus:border-[#3B82F6]/60"
                              >
                                {tiers.map((tier) => (
                                  <option
                                    key={tier.slug}
                                    value={tier.slug}
                                    className="bg-[#141720]"
                                  >
                                    {tier.display_name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-[11px] text-[#687082]">
                            Configure individual agent profiles and branches. Blank rows are skipped.
                          </div>
                          <button
                            type="button"
                            onClick={addAgentRow}
                            disabled={agentRows.length >= 8}
                            className="h-7 px-2.5 rounded-md bg-[#161921] hover:bg-[#1C202A] border border-white/[0.065] text-[11.5px] font-medium text-[#E8EAEF] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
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
                                className="rounded-lg bg-[#0B0D11] border border-white/[0.065] p-3 space-y-2"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-[10.5px] text-[#687082] w-4 shrink-0">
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
                                    className="w-32 shrink-0 h-8 rounded bg-[#141720] border border-white/[0.07] px-2 text-[11.5px] text-[#E8EAEF] focus:outline-none focus:border-[#3B82F6]/60"
                                  >
                                    {availableProfiles.map((p) => (
                                      <option key={p.id} value={p.id} className="bg-[#141720]">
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
                                    className="flex-1 min-w-[140px] h-8 rounded bg-[#141720] border border-white/[0.07] px-2.5 text-[12px] text-[#E8EAEF] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60"
                                  />
                                  {!isReadOnlyRole && (
                                    <input
                                      type="text"
                                      value={row.branch}
                                      onChange={(e) =>
                                        updateAgentRow(row.key, { branch: e.target.value })
                                      }
                                      placeholder={branchPlaceholder}
                                      className="w-32 shrink-0 h-8 rounded bg-[#141720] border border-white/[0.07] px-2 font-mono text-[11px] text-[#C7CCD8] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60"
                                    />
                                  )}
                                  {tiers.length > 0 && (
                                    <select
                                      value={row.tierSlug}
                                      onChange={(e) =>
                                        updateAgentRow(row.key, { tierSlug: e.target.value })
                                      }
                                      className="w-24 shrink-0 h-8 rounded bg-[#141720] border border-white/[0.07] px-2 text-[11.5px] text-[#E8EAEF] focus:outline-none focus:border-[#3B82F6]/60"
                                    >
                                      {tiers.map((tier) => (
                                        <option
                                          key={tier.slug}
                                          value={tier.slug}
                                          className="bg-[#141720]"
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
                                    className="h-8 w-8 shrink-0 rounded hover:bg-[#EF4444]/12 text-[#687082] hover:text-[#EF4444] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-30"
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
                                  className="w-full h-8 rounded bg-[#141720] border border-white/[0.06] px-2.5 text-[11.5px] text-[#C7CCD8] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60"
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
            <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3 border-t border-white/[0.065] bg-[#0B0D11]">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="h-8 px-3 rounded-md bg-[#161921] hover:bg-[#1C202A] border border-white/[0.065] text-[12px] font-medium text-[#9AA2B1] hover:text-[#E8EAEF] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || workspaces.length === 0 || !swarmTitle.trim()}
                className="h-8 px-3.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-[12px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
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
                <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                  Role Profile
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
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
                            ? "border-[#3B82F6]/50 bg-[#3B82F6]/15 text-[#E8EAEF]"
                            : "border-white/[0.07] bg-[#0B0D11] text-[#9AA2B1] hover:border-white/[0.14] hover:text-[#E8EAEF]"
                        }`}
                      >
                        <div className="text-[11.5px] font-medium truncate">{prof.name}</div>
                        <div className="font-mono text-[9.5px] text-[#687082]">
                          {prof.read_only ? "read-only" : prof.default_worktree} · {prof.default_tier_slug}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                  Agent Title <span className="text-[#EF4444]">*</span>
                </label>
                <input
                  type="text"
                  value={agentTitle}
                  onChange={(e) => setAgentTitle(e.target.value)}
                  placeholder="e.g. Webhook Integration Tests"
                  autoFocus
                  required
                  className="w-full h-9 rounded-md bg-[#0B0D11] border border-white/[0.08] px-3 text-[12.5px] text-[#E8EAEF] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                    Worktree Mode
                  </label>
                  <div className="grid grid-cols-2 gap-1 rounded-md bg-[#0B0D11] border border-white/[0.08] p-0.5 h-9">
                    <button
                      type="button"
                      onClick={() => setWorktreeMode("worktree")}
                      className={`rounded text-[11.5px] font-medium transition-colors cursor-pointer ${
                        worktreeMode === "worktree"
                          ? "bg-[#1C202A] text-[#E8EAEF]"
                          : "text-[#687082] hover:text-[#9AA2B1]"
                      }`}
                    >
                      Isolated Worktree
                    </button>
                    <button
                      type="button"
                      onClick={() => setWorktreeMode("shared")}
                      className={`rounded text-[11.5px] font-medium transition-colors cursor-pointer ${
                        worktreeMode === "shared"
                          ? "bg-[#1C202A] text-[#E8EAEF]"
                          : "text-[#687082] hover:text-[#9AA2B1]"
                      }`}
                    >
                      Shared Root
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                    Model Tier
                  </label>
                  <select
                    value={agentTierSlug}
                    onChange={(e) => setAgentTierSlug(e.target.value)}
                    className="w-full h-9 rounded-md bg-[#0B0D11] border border-white/[0.08] px-2.5 text-[12px] text-[#E8EAEF] focus:outline-none focus:border-[#3B82F6]/60"
                  >
                    {tiers.length > 0 ? (
                      tiers.map((tier) => (
                        <option
                          key={tier.slug}
                          value={tier.slug}
                          className="bg-[#141720] text-[#E8EAEF]"
                        >
                          {tier.display_name} · {tier.default_model}
                        </option>
                      ))
                    ) : (
                      <option value="standard" className="bg-[#141720]">
                        Standard
                      </option>
                    )}
                  </select>
                </div>
              </div>

              {worktreeMode === "worktree" && (
                <div>
                  <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                    Git Branch <span className="text-[#687082] font-normal">(auto-generated if blank)</span>
                  </label>
                  <div className="relative">
                    <GitBranch className="h-3.5 w-3.5 text-[#687082] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={agentBranch}
                      onChange={(e) => setAgentBranch(e.target.value)}
                      placeholder={autoBranchPreview}
                      className="w-full h-9 rounded-md bg-[#0B0D11] border border-white/[0.08] pl-8 pr-3 font-mono text-[12px] text-[#E8EAEF] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11.5px] font-medium text-[#9AA2B1] mb-1">
                  Initial Prompt <span className="text-[#687082] font-normal">(optional)</span>
                </label>
                <textarea
                  rows={3}
                  value={agentPrompt}
                  onChange={(e) => setAgentPrompt(e.target.value)}
                  placeholder="Describe the initial task for this agent. Leave blank to spawn idle."
                  className="w-full rounded-md bg-[#0B0D11] border border-white/[0.08] p-2.5 text-[12.5px] text-[#E8EAEF] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60 resize-y"
                />
              </div>
            </div>

            <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3 border-t border-white/[0.065] bg-[#0B0D11]">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="h-8 px-3 rounded-md bg-[#161921] hover:bg-[#1C202A] border border-white/[0.065] text-[12px] font-medium text-[#9AA2B1] hover:text-[#E8EAEF] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !agentTitle.trim() || !activeSwarm}
                className="h-8 px-3.5 rounded-md bg-[#22C55E] hover:bg-[#1EB455] text-[12px] font-semibold text-[#04140A] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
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
