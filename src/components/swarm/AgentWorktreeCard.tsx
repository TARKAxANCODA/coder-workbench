import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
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
import { buildVsCodeUri, formatRelativeTime } from "../../lib/format";
import type {
  ApprovalDecision,
  DiffStatResp,
  ModelTier,
  PendingApproval,
  SwarmTask,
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
  workspaceRootPath?: string;
  parentTitle?: string;
  assignedTickets?: SwarmTask[];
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
  workspaceRootPath,
  parentTitle,
  assignedTickets,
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
        ? "bg-[var(--state-info-bg)] border-[var(--state-info-border)] text-[var(--state-info-text)]"
        : slug === "economy"
          ? "bg-[var(--state-ok-bg)] border-[var(--state-ok-border)] text-[var(--state-ok-text)]"
          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]";
    return { label, badgeClass, model: thread.selected_model || found?.default_model };
  }, [tiers, thread.selected_tier_slug, thread.selected_model]);

  const stateMeta = useMemo(() => {
    if (isMerged) {
      return {
        label: "Merged",
        textClass: "text-[var(--state-ok)]",
        dotClass: "bg-[var(--state-ok)]",
        isDone: true,
      };
    }
    switch (thread.state) {
      case "working":
        return {
          label: "Working",
          textClass: "text-[var(--state-ok)]",
          dotClass: "bg-[var(--state-ok)] animate-pulse-dot",
          isDone: false,
        };
      case "waiting_approval":
        return {
          label: "Needs Approval",
          textClass: "text-[var(--state-warn)]",
          dotClass: "bg-[var(--state-warn)] animate-pulse-dot",
          isDone: false,
        };
      case "waiting_user":
        return {
          label: "Needs Input",
          textClass: "text-[var(--state-accent-text)]",
          dotClass: "bg-[var(--accent-cobalt)] animate-pulse-dot",
          isDone: false,
        };
      case "completed":
        return {
          label: "Ready to Merge",
          textClass: "text-[var(--state-ok)]",
          dotClass: "bg-[var(--state-ok)]",
          isDone: true,
        };
      case "failed":
        return {
          label: "Failed",
          textClass: "text-[var(--state-err)]",
          dotClass: "bg-[var(--state-err)]",
          isDone: false,
        };
      case "budget_blocked":
        return {
          label: "Budget Blocked",
          textClass: "text-[var(--state-err)]",
          dotClass: "bg-[var(--state-err)]",
          isDone: false,
        };
      default:
        return {
          label: "Idle",
          textClass: "text-[var(--text-secondary)]",
          dotClass: "bg-[var(--text-muted)]",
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
  const vsCodeUri = buildVsCodeUri(thread.worktree_path || workspaceRootPath);

  const cardSurfaceClass = isWaitingApproval
    ? "bg-[var(--state-warn-bg)] border-[var(--state-warn)]"
    : hasConflicts
      ? "bg-[var(--state-err-bg)] border-[var(--state-err)]"
      : "";

  const selectedRingClass = isSelected ? "studio-card-selected" : "";

  return (
    <article
      className={`studio-card studio-card-interactive p-3.5 flex flex-col gap-2.5 min-w-0 ${cardSurfaceClass} ${selectedRingClass} ${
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
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--state-ok)]" />
          ) : (
            <span className={`h-2 w-2 rounded-full shrink-0 ${stateMeta.dotClass}`} />
          )}
          <h3 className="text-[14px] font-bold tracking-[-0.015em] text-[var(--text-primary)] group-hover:text-[var(--accent-cobalt)] truncate">
            {thread.title}
          </h3>
        </button>

        <span
          title={
            thread.worktree_mode === "worktree" && thread.git_branch
              ? `Worktree branch: ${thread.git_branch}`
              : "Shared workspace directory"
          }
          className="shrink-0 inline-flex items-center gap-1 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] max-w-[124px]"
        >
          <GitBranch className="h-2.5 w-2.5 shrink-0 text-[var(--text-muted)]" />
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
              role === "coordinator" || role === "tech_lead"
                ? { label: "Tech Lead", cls: "studio-pill-lilac" }
                : role === "squad_lead"
                  ? { label: "Squad Lead", cls: "rounded-full bg-[var(--state-accent-bg)] border-[var(--state-accent-border)] text-[var(--state-accent-text)] font-semibold" }
                  : role === "fn_worker"
                    ? { label: "Fn Worker", cls: "rounded-full bg-[var(--state-warn-bg)] border-[var(--state-warn-border)] text-[var(--state-warn-text)] font-semibold" }
                    : role === "explorer"
                      ? { label: "Explorer", cls: "rounded-full bg-[var(--state-info-bg)] border-[var(--state-info-border)] text-[var(--state-info-text)] font-semibold" }
                      : role === "verifier"
                        ? { label: "Verifier", cls: "rounded-full bg-[var(--state-ok-bg)] border-[var(--state-ok-border)] text-[var(--state-ok-text)] font-semibold" }
                        : { label: "Builder", cls: "rounded-full bg-[var(--bg-inset)] border-[var(--border-subtle)] text-[var(--text-primary)] font-semibold" };
            return (
              <span
                title={parentTitle ? `${roleMeta.label} · reports to ${parentTitle}` : `Role: ${roleMeta.label}`}
                className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] leading-none ${roleMeta.cls}`}
              >
                <span>{roleMeta.label}</span>
              </span>
            );
          })()}
          <span
            title={tierInfo.model ? `${tierInfo.label} · ${tierInfo.model}` : tierInfo.label}
            className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium leading-none ${tierInfo.badgeClass}`}
          >
            {tierInfo.model || tierInfo.label}
          </span>
          {parentTitle && (
            <span
              className="inline-flex items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-2 py-0.5 font-mono text-[9.5px] leading-none text-[var(--text-muted)] truncate max-w-[130px]"
              title={`Reports to ${parentTitle}`}
            >
              ↳ {parentTitle}
            </span>
          )}
          {assignedTickets && assignedTickets.length > 0 && (
            <div className="inline-flex items-center gap-1 flex-wrap">
              {assignedTickets.slice(0, 3).map((tk) => (
                <span
                  key={tk.id}
                  title={`${tk.id}: ${tk.title} (${tk.status})`}
                  className="inline-flex items-center rounded border border-[var(--state-accent-border)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[9.5px] font-bold leading-none text-[var(--accent-cobalt)]"
                >
                  {tk.id}
                </span>
              ))}
              {assignedTickets.length > 3 && (
                <span className="font-mono text-[9.5px] text-[var(--text-muted)]">
                  +{assignedTickets.length - 3}
                </span>
              )}
            </div>
          )}
          {collidingFiles && collidingFiles.length > 0 && (
            <button
              type="button"
              onClick={() => onOpenDiffs(collidingFiles[0], thread.id)}
              title={`File collision with another agent: ${collidingFiles.join(", ")}`}
              className="inline-flex items-center gap-1 rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-[var(--state-warn-text)] hover:bg-[var(--state-warn-bg)] cursor-pointer"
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
            <span className="text-[var(--text-muted)]">…</span>
          ) : (
            <>
              <span className={totalAdded > 0 ? "text-[var(--state-ok)]" : "text-[var(--text-muted)]"}>
                +{totalAdded}
              </span>
              <span className={totalRemoved > 0 ? "text-[var(--state-err)]" : "text-[var(--text-muted)]"}>
                -{totalRemoved}
              </span>
            </>
          )}
        </button>
      </div>

      {/* Activity Summary Line + Animated Progress Bar when Working */}
      <div className="space-y-1.5">
        <div className="text-[12px] text-[var(--text-secondary)] truncate" title={activityText}>
          {activityText}
        </div>
        {thread.state === "working" && (
          <div className="studio-progress-track">
            <div className="studio-progress-bar w-2/3" />
          </div>
        )}
      </div>

      {/* Inline Approval Strip when waiting_approval */}
      {isWaitingApproval ? (
        <div className="rounded-md bg-[var(--state-warn-bg)] border border-[var(--state-warn-border)] p-2.5 flex flex-col gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[var(--state-warn)] mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[var(--state-warn)]">
                  Approval Prompt
                  {pendingApprovalEntry && pendingApprovalEntry.approvals.length > 1
                    ? ` (${pendingApprovalEntry.approvals.length})`
                    : ""}
                </span>
                {pendingApprovalEntry?.approvals[0]?.shared_workspace && (
                  <span className="text-[10px] font-mono text-[var(--state-warn)]/80">shared root</span>
                )}
              </div>
              {pendingApprovalEntry && pendingApprovalEntry.approvals.length > 0 ? (
                <div
                  className="mt-1 font-mono text-[11px] text-[var(--text-primary)] bg-[var(--bg-inset)] border border-[var(--border-hairline)] rounded px-2 py-1 truncate"
                  title={summarizeApproval(pendingApprovalEntry.approvals[0])}
                >
                  {summarizeApproval(pendingApprovalEntry.approvals[0])}
                </div>
              ) : (
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <Loader2 className="h-3 w-3 animate-spin text-[var(--state-warn)]" />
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
              className="h-7 px-2.5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[11.5px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45"
            >
              {deciding === "deny" && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Deny</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDecision("approve", "workspace")}
              disabled={!pendingApprovalEntry?.approvals.length || deciding !== null}
              title="Allow and remember for this workspace"
              className="h-7 px-2.5 rounded bg-[var(--state-ok-bg)] hover:bg-[var(--state-ok-bg)] border border-[var(--state-ok-border)] text-[11.5px] font-medium text-[var(--state-ok-text)] inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45"
            >
              {deciding === "workspace" && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Project</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDecision("approve", "once")}
              disabled={!pendingApprovalEntry?.approvals.length || deciding !== null}
              className="h-7 px-3 rounded bg-[var(--state-ok)] hover:bg-[var(--state-ok)] active:bg-[var(--state-ok)] text-[11.5px] font-semibold text-white inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45"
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
        <div className="rounded-md bg-[var(--bg-inset)] border border-[var(--border-hairline)] px-2.5 py-2 font-mono text-[11px] leading-[1.5] min-w-0">
          <div className="flex items-center gap-1.5 text-[var(--text-secondary)] min-w-0">
            <span className={stateMeta.isDone ? "text-[var(--state-ok)]" : "text-[var(--text-muted)]"}>
              {stateMeta.isDone ? "✓" : "▸"}
            </span>
            <span className="truncate" title={topFile ? topFile.path : activityText}>
              {topFile
                ? `${topFile.status} ${topFile.path} (+${topFile.added} -${topFile.removed})`
                : activityText}
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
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
        <div className="rounded-md bg-[var(--state-ok-bg)] border border-[var(--state-ok-border)] px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
          <span className="text-[var(--state-ok)] font-medium truncate">
            Merged to {mergeInfo.targetBranch}
          </span>
          {mergeInfo.sha && (
            <span className="font-mono text-[var(--state-ok-text)] shrink-0">
              {mergeInfo.sha.slice(0, 7)}
            </span>
          )}
        </div>
      )}

      {hasConflicts && mergeInfo && (
        <div className="rounded-md bg-[var(--state-err-bg)] border border-[var(--state-err-border)] px-2.5 py-1.5 flex items-start justify-between gap-2 text-[11px]">
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--state-err)] mt-0.5" />
            <div className="min-w-0">
              <div className="font-medium text-[var(--state-err-text)]">
                Merge conflict ({mergeInfo.conflicts?.length})
              </div>
              <div className="font-mono text-[10.5px] text-[var(--state-err)]/90 truncate">
                {mergeInfo.conflicts?.join(", ")}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenDiffs(mergeInfo.conflicts?.[0], thread.id)}
            className="shrink-0 text-[11px] font-medium text-[var(--state-err-text)] hover:text-white underline underline-offset-2 cursor-pointer"
          >
            Diffs
          </button>
        </div>
      )}

      {/* Footer Actions Row */}
      <div className="mt-auto pt-2 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] flex-wrap">
          <button
            type="button"
            onClick={() => onInspect(thread.id)}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            title="Inspect live agent stream"
          >
            <Eye className="h-3 w-3 text-[var(--text-muted)] shrink-0" />
            <span>Inspect</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenDiffs(undefined, thread.id)}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            title="Open worktree diffs"
          >
            <FileDiff className="h-3 w-3 text-[var(--text-muted)] shrink-0" />
            <span className="tabular-nums">
              {fileCount > 0 ? `Diffs (${fileCount})` : "Diffs"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenPreview(thread.id)}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            title="Open live preview"
          >
            <Globe className="h-3 w-3 text-[var(--text-muted)] shrink-0" />
            <span>Preview</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenTerminal(thread.id)}
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            title="Open terminal in worktree"
          >
            <Terminal className="h-3 w-3 text-[var(--text-muted)] shrink-0" />
            <span>Terminal</span>
          </button>

          {vsCodeUri && (
            <a
              href={vsCodeUri}
              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-[var(--state-accent-text)] hover:underline transition-colors"
              title={`Open worktree in local VS Code (${thread.worktree_path || workspaceRootPath})`}
            >
              <Code2 className="h-3 w-3 shrink-0" />
              <span>VS Code</span>
            </a>
          )}
        </div>

        {canMerge && (
          <button
            type="button"
            onClick={() => onMerge(thread)}
            disabled={isMerging}
            className={`h-7 px-3 rounded-full text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-55 ${
              thread.state === "completed" ? "studio-btn-ok" : "studio-btn"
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
