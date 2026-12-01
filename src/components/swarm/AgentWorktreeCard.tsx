import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileDiff,
  GitBranch,
  GitMerge,
  Globe,
  Loader2,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { extractBashCommandPrefix } from "../../lib/events";
import { formatRelativeTime } from "../../lib/format";
import type {
  ApprovalDecision,
  DiffStatResp,
  ModelTier,
  PendingApproval,
  Thread,
} from "../../lib/types";

export interface ThreadMergeInfo {
  sha?: string;
  targetBranch: string;
  conflicts?: string[];
  output?: string;
}

export interface AgentWorktreeCardProps {
  thread: Thread;
  targetBranch: string;
  tiers: ModelTier[];
  diffStat?: DiffStatResp;
  diffLoading: boolean;
  isSelected: boolean;
  focusMode: boolean;
  pendingApprovalEntry?: { runId: string; approvals: PendingApproval[] };
  mergeInfo?: ThreadMergeInfo;
  isMerging: boolean;
  collidingFiles?: string[];
  onEnsureApprovalsLoaded: (threadId: string) => void;
  onResolveApproval: (
    threadId: string,
    runId: string,
    decisions: ApprovalDecision[],
  ) => Promise<void>;
  onSelect: (threadId: string) => void;
  onInspect: (threadId: string) => void;
  onOpenDiffs: (path: string | undefined, threadId: string) => void;
  onOpenPreview: (threadId: string) => void;
  onOpenTerminal: (threadId: string) => void;
  onMerge: (thread: Thread) => void;
}

function summarizeApproval(ap: PendingApproval): string {
  const args = ap.args ?? {};
  const strKeys = ["command", "cmd", "script", "path", "file_path", "target", "url", "query"];
  for (const k of strKeys) {
    const val = args[k];
    if (typeof val === "string" && val.trim().length > 0) {
      return `${ap.tool}: ${val.trim()}`;
    }
  }
  const keys = Object.keys(args);
  if (keys.length === 0) return ap.tool;
  try {
    const compact = JSON.stringify(args);
    return `${ap.tool} ${compact.length > 88 ? `${compact.slice(0, 85)}…` : compact}`;
  } catch {
    return ap.tool;
  }
}

export const AgentWorktreeCard: React.FC<AgentWorktreeCardProps> = ({
  thread,
  targetBranch,
  tiers,
  diffStat,
  diffLoading,
  isSelected,
  focusMode,
  pendingApprovalEntry,
  mergeInfo,
  isMerging,
  collidingFiles,
  onEnsureApprovalsLoaded,
  onResolveApproval,
  onSelect,
  onInspect,
  onOpenDiffs,
  onOpenPreview,
  onOpenTerminal,
  onMerge,
}) => {
  const [deciding, setDeciding] = useState<"approve" | "workspace" | "deny" | null>(null);

  const isWaitingApproval = thread.state === "waiting_approval";
  const alreadyMergedActivity =
    Boolean(thread.activity?.startsWith("Merged into ")) && (diffStat?.files.length ?? 0) === 0;
  const isMerged = Boolean(mergeInfo?.sha) || alreadyMergedActivity;
  const hasConflicts = Boolean(mergeInfo?.conflicts && mergeInfo.conflicts.length > 0);

  useEffect(() => {
    if (isWaitingApproval && !pendingApprovalEntry) {
      onEnsureApprovalsLoaded(thread.id);
    }
  }, [isWaitingApproval, pendingApprovalEntry, thread.id, onEnsureApprovalsLoaded]);

  const tierInfo = useMemo(() => {
    const found = tiers.find((t) => t.slug === thread.selected_tier_slug);
    const label =
      found?.display_name ||
      (thread.selected_tier_slug
        ? thread.selected_tier_slug.charAt(0).toUpperCase() + thread.selected_tier_slug.slice(1)
        : "Standard");
    const slug = (thread.selected_tier_slug || "").toLowerCase();
    const badgeClass =
      slug === "premium"
        ? "bg-[#818CF8]/12 border-[#818CF8]/30 text-[#A5B4FC]"
        : slug === "economy"
          ? "bg-[#22C55E]/10 border-[#22C55E]/25 text-[#86EFAC]"
          : "bg-[#161921] border-white/[0.065] text-[#9AA2B1]";
    return { label, badgeClass, model: thread.selected_model || found?.default_model };
  }, [tiers, thread.selected_tier_slug, thread.selected_model]);

  const stateMeta = useMemo(() => {
    if (isMerged) {
      return {
        label: "Merged",
        textClass: "text-[#22C55E]",
        dotClass: "bg-[#22C55E]",
        isDone: true,
      };
    }
    switch (thread.state) {
      case "working":
        return {
          label: "Working",
          textClass: "text-[#22C55E]",
          dotClass: "bg-[#22C55E] animate-pulse-dot",
          isDone: false,
        };
      case "waiting_approval":
        return {
          label: "Needs Approval",
          textClass: "text-[#F59E0B]",
          dotClass: "bg-[#F59E0B] animate-pulse-dot",
          isDone: false,
        };
      case "waiting_user":
        return {
          label: "Needs Input",
          textClass: "text-[#3B82F6]",
          dotClass: "bg-[#3B82F6] animate-pulse-dot",
          isDone: false,
        };
      case "completed":
        return {
          label: "Ready to Merge",
          textClass: "text-[#22C55E]",
          dotClass: "bg-[#22C55E]",
          isDone: true,
        };
      case "failed":
        return {
          label: "Failed",
          textClass: "text-[#EF4444]",
          dotClass: "bg-[#EF4444]",
          isDone: false,
        };
      case "budget_blocked":
        return {
          label: "Budget Blocked",
          textClass: "text-[#EF4444]",
          dotClass: "bg-[#EF4444]",
          isDone: false,
        };
      default:
        return {
          label: "Idle",
          textClass: "text-[#9AA2B1]",
          dotClass: "bg-[#687082]",
          isDone: false,
        };
    }
  }, [thread.state, isMerged]);

  const fileCount = diffStat?.files.length ?? 0;
  const totalAdded = diffStat?.total_added ?? 0;
  const totalRemoved = diffStat?.total_removed ?? 0;
  const hasDiffChanges = fileCount > 0 || totalAdded > 0 || totalRemoved > 0;

  const canMerge =
    thread.worktree_mode === "worktree" &&
    Boolean(thread.git_branch) &&
    thread.git_branch !== targetBranch &&
    !isMerged &&
    thread.state !== "working" &&
    thread.state !== "waiting_approval" &&
    thread.state !== "failed" &&
    thread.state !== "budget_blocked" &&
    (thread.state === "completed" || hasDiffChanges);

  const needsAttention =
    thread.state === "waiting_approval" ||
    thread.state === "waiting_user" ||
    thread.state === "failed" ||
    thread.state === "budget_blocked" ||
    hasConflicts;

  const shouldDim = focusMode && !needsAttention && !isSelected;

  const handleDecision = async (
    decision: "approve" | "deny",
    scope: "once" | "workspace" = "once",
  ) => {
    if (!pendingApprovalEntry || pendingApprovalEntry.approvals.length === 0 || deciding) return;
    setDeciding(decision === "approve" && scope === "workspace" ? "workspace" : decision);
    try {
      const decisions: ApprovalDecision[] = pendingApprovalEntry.approvals.map((ap) => {
        const cmdPrefix =
          decision === "approve" && scope === "workspace" && ap.tool === "bash"
            ? extractBashCommandPrefix(ap.args) || undefined
            : undefined;
        return {
          call_id: ap.call_id,
          decision,
          args_hash: ap.args_hash,
          reason: decision === "deny" ? "Denied from Swarm Suite" : undefined,
          ...(decision === "approve" && scope === "workspace"
            ? { scope: "workspace" as const, tool: ap.tool, command_prefix: cmdPrefix }
            : {}),
        };
      });
      await onResolveApproval(thread.id, pendingApprovalEntry.runId, decisions);
    } finally {
      setDeciding(null);
    }
  };

  const fallbackActivity =
    thread.state === "working"
      ? "Running tool loop in isolated worktree…"
      : thread.state === "waiting_approval"
        ? "Paused awaiting operator approval"
        : thread.state === "waiting_user"
          ? "Waiting for follow-up response"
          : thread.state === "completed"
            ? "Run completed — diffs ready for review"
            : thread.state === "failed"
              ? "Last run ended with an error"
              : thread.state === "budget_blocked"
                ? "Execution halted by hard budget cap"
                : "Standing by for instructions";

  const activityText = thread.activity?.trim() || fallbackActivity;
  const topFile = diffStat?.files[0];

  const cardSurfaceClass = isWaitingApproval
    ? "bg-[#13110C] border-[#F59E0B]/40"
    : hasConflicts
      ? "bg-[#140E10] border-[#EF4444]/35"
      : "bg-[#0F1116] border-white/[0.065] hover:border-white/[0.11]";

  const selectedRingClass = isSelected
    ? "ring-1 ring-[#3B82F6]/65 border-[#3B82F6]/55"
    : "";

  return (
    <article
      className={`rounded-[10px] border p-3.5 flex flex-col gap-2.5 min-w-0 transition-colors ${cardSurfaceClass} ${selectedRingClass} ${
        shouldDim ? "focus-mode-dim" : ""
      }`}
    >
      {/* Card Header: Status + Title + Monospace Branch Chip */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <button
          type="button"
          onClick={() => onSelect(thread.id)}
          className="flex items-center gap-2 min-w-0 flex-1 text-left group cursor-pointer"
          title={`Select ${thread.title}`}
        >
          {stateMeta.isDone ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#22C55E]" />
          ) : (
            <span className={`h-2 w-2 rounded-full shrink-0 ${stateMeta.dotClass}`} />
          )}
          <h3 className="text-[13.5px] font-semibold text-[#E8EAEF] group-hover:text-white truncate">
            {thread.title}
          </h3>
        </button>

        <span
          title={
            thread.worktree_mode === "worktree" && thread.git_branch
              ? `Worktree branch: ${thread.git_branch}`
              : "Shared workspace directory"
          }
          className="shrink-0 inline-flex items-center gap-1 rounded bg-[#161921] border border-white/[0.065] px-1.5 py-0.5 font-mono text-[10.5px] text-[#9AA2B1] max-w-[124px]"
        >
          <GitBranch className="h-2.5 w-2.5 shrink-0 text-[#687082]" />
          <span className="truncate">
            {thread.worktree_mode === "worktree" && thread.git_branch
              ? thread.git_branch
              : "shared"}
          </span>
        </span>
      </div>

      {/* Meta Row: State Label + Role Pill + Tier Pill + Collision Pill + Real Diff Counter */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          <span className={`text-[11.5px] font-medium ${stateMeta.textClass}`}>
            {stateMeta.label}
          </span>
          {(() => {
            const role = (thread.agent_profile_id || "coder").toLowerCase();
            const roleMeta =
              role === "coordinator"
                ? { label: "Lead", cls: "bg-[#A855F7]/12 border-[#A855F7]/30 text-[#D8B4FE]" }
                : role === "explorer"
                  ? { label: "Explorer", cls: "bg-[#38BDF8]/12 border-[#38BDF8]/30 text-[#7DD3FC]" }
                  : role === "verifier"
                    ? { label: "Verifier", cls: "bg-[#22C55E]/12 border-[#22C55E]/30 text-[#86EFAC]" }
                    : { label: "Builder", cls: "bg-[#161921] border-white/[0.08] text-[#CBD5E1]" };
            return (
              <span
                title={thread.parent_thread_id ? `${roleMeta.label} (spawned subagent)` : `Role: ${roleMeta.label}`}
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none ${roleMeta.cls}`}
              >
                <span>{roleMeta.label}</span>
                {thread.parent_thread_id && <span className="opacity-70">· sub</span>}
              </span>
            );
          })()}
          <span
            title={tierInfo.model ? `${tierInfo.label} · ${tierInfo.model}` : tierInfo.label}
            className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-medium leading-none ${tierInfo.badgeClass}`}
          >
            {tierInfo.label}
          </span>
          {collidingFiles && collidingFiles.length > 0 && (
            <button
              type="button"
              onClick={() => onOpenDiffs(collidingFiles[0], thread.id)}
              title={`File collision with another agent: ${collidingFiles.join(", ")}`}
              className="inline-flex items-center gap-1 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/12 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-[#FCD34D] hover:bg-[#F59E0B]/20 cursor-pointer"
            >
              <AlertTriangle className="h-2.5 w-2.5" />
              <span>
                {collidingFiles.length} {collidingFiles.length === 1 ? "collision" : "collisions"}
              </span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => onOpenDiffs(undefined, thread.id)}
          title="Inspect worktree diff"
          className="shrink-0 font-mono tabular-nums text-[11.5px] flex items-center gap-1.5 hover:opacity-85 transition-opacity cursor-pointer"
        >
          {diffLoading && !diffStat ? (
            <span className="text-[#687082]">…</span>
          ) : (
            <>
              <span className={totalAdded > 0 ? "text-[#22C55E]" : "text-[#687082]"}>
                +{totalAdded}
              </span>
              <span className={totalRemoved > 0 ? "text-[#EF4444]" : "text-[#687082]"}>
                -{totalRemoved}
              </span>
            </>
          )}
        </button>
      </div>

      {/* Activity Summary Line */}
      <div className="text-[12px] text-[#C7CCD8] truncate" title={activityText}>
        {activityText}
      </div>

      {/* Inline Approval Strip when waiting_approval */}
      {isWaitingApproval ? (
        <div className="rounded-md bg-[#1A150B] border border-[#F59E0B]/35 p-2.5 flex flex-col gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#F59E0B] mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#F59E0B]">
                  Approval Prompt
                  {pendingApprovalEntry && pendingApprovalEntry.approvals.length > 1
                    ? ` (${pendingApprovalEntry.approvals.length})`
                    : ""}
                </span>
                {pendingApprovalEntry?.approvals[0]?.shared_workspace && (
                  <span className="text-[10px] font-mono text-[#F59E0B]/80">shared root</span>
                )}
              </div>
              {pendingApprovalEntry && pendingApprovalEntry.approvals.length > 0 ? (
                <div
                  className="mt-1 font-mono text-[11px] text-[#E8EAEF] bg-[#0B0D11] border border-white/[0.06] rounded px-2 py-1 truncate"
                  title={summarizeApproval(pendingApprovalEntry.approvals[0])}
                >
                  {summarizeApproval(pendingApprovalEntry.approvals[0])}
                </div>
              ) : (
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#9AA2B1]">
                  <Loader2 className="h-3 w-3 animate-spin text-[#F59E0B]" />
                  <span>Loading pending tool call…</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => void handleDecision("deny")}
              disabled={!pendingApprovalEntry?.approvals.length || deciding !== null}
              className="h-7 px-2.5 rounded bg-[#161921] hover:bg-[#1C202A] border border-white/[0.09] text-[11.5px] font-medium text-[#E8EAEF] inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45"
            >
              {deciding === "deny" && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Deny</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDecision("approve", "workspace")}
              disabled={!pendingApprovalEntry?.approvals.length || deciding !== null}
              title="Allow and remember for this workspace"
              className="h-7 px-2.5 rounded bg-[#22C55E]/15 hover:bg-[#22C55E]/25 border border-[#22C55E]/35 text-[11.5px] font-medium text-[#86EFAC] inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45"
            >
              {deciding === "workspace" && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Project</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDecision("approve", "once")}
              disabled={!pendingApprovalEntry?.approvals.length || deciding !== null}
              className="h-7 px-3 rounded bg-[#22C55E] hover:bg-[#1EB455] active:bg-[#199F4A] text-[11.5px] font-semibold text-[#04140A] inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45"
            >
              {deciding === "approve" && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>
                {pendingApprovalEntry && pendingApprovalEntry.approvals.length > 1
                  ? `Approve All (${pendingApprovalEntry.approvals.length})`
                  : "Approve"}
              </span>
            </button>
          </div>
        </div>
      ) : (
        /* Compact Dark Inset Log / File Preview Box */
        <div className="rounded-md bg-[#0B0D11] border border-white/[0.06] px-2.5 py-2 font-mono text-[11px] leading-[1.5] min-w-0">
          <div className="flex items-center gap-1.5 text-[#9AA2B1] min-w-0">
            <span className={stateMeta.isDone ? "text-[#22C55E]" : "text-[#687082]"}>
              {stateMeta.isDone ? "✓" : "▸"}
            </span>
            <span className="truncate" title={topFile ? topFile.path : activityText}>
              {topFile
                ? `${topFile.status} ${topFile.path} (+${topFile.added} -${topFile.removed})`
                : activityText}
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2 text-[10.5px] text-[#687082]">
            <span className="truncate">
              {fileCount > 0
                ? `${fileCount} ${fileCount === 1 ? "file" : "files"} changed${
                    fileCount > 1 ? ` · +${fileCount - 1} more` : ""
                  }`
                : "0 files changed"}
            </span>
            <span className="shrink-0 tabular-nums">{formatRelativeTime(thread.updated_at)}</span>
          </div>
        </div>
      )}

      {/* Post-merge SHA or 409 Conflict Notice */}
      {isMerged && mergeInfo && (
        <div className="rounded-md bg-[#22C55E]/10 border border-[#22C55E]/28 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
          <span className="text-[#22C55E] font-medium truncate">
            Merged to {mergeInfo.targetBranch}
          </span>
          {mergeInfo.sha && (
            <span className="font-mono text-[#86EFAC] shrink-0">
              {mergeInfo.sha.slice(0, 7)}
            </span>
          )}
        </div>
      )}

      {hasConflicts && mergeInfo && (
        <div className="rounded-md bg-[#EF4444]/10 border border-[#EF4444]/30 px-2.5 py-1.5 flex items-start justify-between gap-2 text-[11px]">
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#EF4444] mt-0.5" />
            <div className="min-w-0">
              <div className="font-medium text-[#FCA5A5]">
                Merge conflict ({mergeInfo.conflicts?.length})
              </div>
              <div className="font-mono text-[10.5px] text-[#EF4444]/90 truncate">
                {mergeInfo.conflicts?.join(", ")}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenDiffs(mergeInfo.conflicts?.[0], thread.id)}
            className="shrink-0 text-[11px] font-medium text-[#FCA5A5] hover:text-white underline underline-offset-2 cursor-pointer"
          >
            Diffs
          </button>
        </div>
      )}

      {/* Footer Actions Row */}
      <div className="mt-auto pt-2 border-t border-white/[0.055] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 text-[11px] text-[#9AA2B1] flex-wrap">
          <button
            type="button"
            onClick={() => onInspect(thread.id)}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:text-[#E8EAEF] transition-colors cursor-pointer"
            title="Inspect live agent stream"
          >
            <Eye className="h-3 w-3 text-[#687082] shrink-0" />
            <span>Inspect</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenDiffs(undefined, thread.id)}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:text-[#E8EAEF] transition-colors cursor-pointer"
            title="Open worktree diffs"
          >
            <FileDiff className="h-3 w-3 text-[#687082] shrink-0" />
            <span className="tabular-nums">
              {fileCount > 0 ? `Diffs (${fileCount})` : "Diffs"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenPreview(thread.id)}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:text-[#E8EAEF] transition-colors cursor-pointer"
            title="Open live preview"
          >
            <Globe className="h-3 w-3 text-[#687082] shrink-0" />
            <span>Preview</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenTerminal(thread.id)}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:text-[#E8EAEF] transition-colors cursor-pointer"
            title="Open terminal in worktree"
          >
            <Terminal className="h-3 w-3 text-[#687082] shrink-0" />
            <span>Terminal</span>
          </button>
        </div>

        {canMerge && (
          <button
            type="button"
            onClick={() => onMerge(thread)}
            disabled={isMerging}
            className={`h-7 px-2.5 rounded text-[11.5px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-55 ${
              thread.state === "completed"
                ? "bg-[#22C55E] hover:bg-[#1EB455] active:bg-[#199F4A] text-[#04140A]"
                : "bg-[#22C55E]/15 hover:bg-[#22C55E]/25 border border-[#22C55E]/35 text-[#86EFAC]"
            }`}
          >
            {isMerging ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <GitMerge className="h-3 w-3" />
            )}
            <span className="truncate max-w-[120px]">
              {isMerging ? "Merging…" : `Merge to ${targetBranch}`}
            </span>
          </button>
        )}
      </div>
    </article>
  );
};
