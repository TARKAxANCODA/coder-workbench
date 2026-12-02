import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Eye,
  FileCode2,
  FileDiff,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Layers,
  Loader2,
  Lock,
  MessageSquareText,
  Plus,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import type {
  DiffStatResp,
  IntelligenceTier,
  SwarmMergePolicy,
  SwarmTask,
  Thread,
  TicketScope,
} from "../../lib/types";

export interface SwarmTicketBoardProps {
  tasks: SwarmTask[];
  threads: Thread[];
  targetBranch: string;
  mergePolicy: SwarmMergePolicy;
  updatingPolicy?: boolean;
  diffStatsByThreadId: Record<string, DiffStatResp>;
  mergedThreadIds: Set<string>;
  mergingThreadIds: Record<string, boolean>;
  onSelectThread: (threadId: string) => void;
  onOpenDiffs: (path: string | undefined, threadId: string) => void;
  onMergeThread: (thread: Thread) => void;
  onChangeMergePolicy: (policy: SwarmMergePolicy) => Promise<void>;
  onAddTicket: (ticket: {
    title: string;
    description?: string;
    scope: TicketScope;
    intelligence_tier: IntelligenceTier;
    parent_task_id?: string;
  }) => Promise<void>;
}

type KanbanColumnKey = "queued" | "in_progress" | "in_review" | "ready_merged";

function getIntelBadge(tier?: string, modelHint?: string): {
  label: string;
  model: string;
  cls: string;
} {
  const t = (tier || "").toLowerCase();
  if (t === "tech_lead" || t === "frontier") {
    return {
      label: "Lead",
      model: modelHint || "amazon-ergo",
      cls: "studio-pill-lilac",
    };
  }
  if (t === "fn_worker" || t === "micro") {
    return {
      label: "Fn",
      model: modelHint || "qwen3.8-flash-next",
      cls: "rounded-full border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn-text)] font-semibold",
    };
  }
  return {
    label: "Squad",
    model: modelHint || "deepseek-v4.1-flash",
    cls: "rounded-full border border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] text-[var(--state-accent-text)] font-semibold",
  };
}

function getScopeLabel(scope?: string): string {
  switch ((scope || "").toLowerCase()) {
    case "architecture":
      return "Arch";
    case "function":
      return "Fn";
    case "verify":
      return "Verify";
    default:
      return "Feature";
  }
}

function getPRSizeBadge(added: number, removed: number): {
  label: string;
  cls: string;
} {
  const total = added + removed;
  if (total > 500) {
    return {
      label: "Split PR",
      cls: "border-[var(--state-err-border)] bg-[var(--state-err-bg)] text-[var(--state-err-text)]",
    };
  }
  if (total >= 300) {
    return {
      label: "Med PR",
      cls: "border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn-text)]",
    };
  }
  return {
    label: "Atomic PR",
    cls: "border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] text-[var(--state-ok-text)]",
  };
}

function classifyColumn(ticket: SwarmTask, isMergedThread: boolean): KanbanColumnKey {
  if (isMergedThread || ticket.status === "merged" || ticket.status === "ready") {
    return "ready_merged";
  }
  if (ticket.status === "in_review" || ticket.pr_status === "changes_requested") {
    return "in_review";
  }
  if (
    ticket.status === "running" ||
    ticket.status === "waiting_approval" ||
    ticket.status === "failed"
  ) {
    return "in_progress";
  }
  return "queued";
}

const COLUMNS: Array<{
  key: KanbanColumnKey;
  title: string;
  dotClass: string;
  emptyHint: string;
}> = [
  {
    key: "queued",
    title: "Queued",
    dotClass: "bg-[var(--text-muted)]",
    emptyHint: "Backlog & planned tickets",
  },
  {
    key: "in_progress",
    title: "In Progress",
    dotClass: "bg-[var(--accent-cobalt)]",
    emptyHint: "Active branches & workers",
  },
  {
    key: "in_review",
    title: "In Review (PR)",
    dotClass: "bg-[var(--accent-orange)]",
    emptyHint: "Awaiting Tech Lead diff review",
  },
  {
    key: "ready_merged",
    title: "Ready / Merged",
    dotClass: "bg-[var(--state-ok)]",
    emptyHint: "Approved & merged atomic PRs",
  },
];

export const SwarmTicketBoard: React.FC<SwarmTicketBoardProps> = ({
  tasks,
  threads,
  targetBranch,
  mergePolicy,
  updatingPolicy = false,
  diffStatsByThreadId,
  mergedThreadIds,
  mergingThreadIds,
  onSelectThread,
  onOpenDiffs,
  onMergeThread,
  onChangeMergePolicy,
  onAddTicket,
}) => {
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [scope, setScope] = useState<TicketScope>("feature");
  const [intelTier, setIntelTier] = useState<IntelligenceTier>("squad_lead");
  const [parentTaskId, setParentTaskId] = useState("");

  const threadById = useMemo(() => {
    const m = new Map<string, Thread>();
    for (const th of threads) m.set(th.id, th);
    return m;
  }, [threads]);

  // Group into top-level Kanban cards + nested single-function checklists.
  const { roots, childrenByParent, columns, counts } = useMemo(() => {
    const idSet = new Set(tasks.map((t) => t.id));
    const rootList: SwarmTask[] = [];
    const childMap = new Map<string, SwarmTask[]>();
    const c = { tech_lead: 0, squad_lead: 0, fn_worker: 0, ready: 0, merged: 0 };

    for (const t of tasks) {
      const it = (t.intelligence_tier || "").toLowerCase();
      if (it === "tech_lead") c.tech_lead++;
      else if (it === "fn_worker") c.fn_worker++;
      else c.squad_lead++;
      if (t.status === "merged") c.merged++;
      if (t.status === "ready" || t.status === "merged") c.ready++;

      if (t.parent_task_id && idSet.has(t.parent_task_id)) {
        const list = childMap.get(t.parent_task_id) ?? [];
        list.push(t);
        childMap.set(t.parent_task_id, list);
      } else {
        rootList.push(t);
      }
    }

    const cols: Record<KanbanColumnKey, SwarmTask[]> = {
      queued: [],
      in_progress: [],
      in_review: [],
      ready_merged: [],
    };
    for (const root of rootList) {
      const isMergedTh = Boolean(root.thread_id && mergedThreadIds.has(root.thread_id));
      cols[classifyColumn(root, isMergedTh)].push(root);
    }

    return { roots: rootList, childrenByParent: childMap, columns: cols, counts: c };
  }, [tasks, mergedThreadIds]);

  const handleScopeChange = (nextScope: TicketScope) => {
    setScope(nextScope);
    if (nextScope === "architecture") setIntelTier("tech_lead");
    else if (nextScope === "function") setIntelTier("fn_worker");
    else setIntelTier("squad_lead");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = title.trim();
    if (!clean || saving) return;
    setSaving(true);
    try {
      await onAddTicket({
        title: clean,
        description: description.trim() || undefined,
        scope,
        intelligence_tier: intelTier,
        parent_task_id: parentTaskId || undefined,
      });
      setTitle("");
      setDescription("");
      setParentTaskId("");
      setAdding(false);
    } finally {
      setSaving(false);
    }
  };

  const renderKanbanCard = (ticket: SwarmTask) => {
    const intel = getIntelBadge(ticket.intelligence_tier, ticket.model_hint);
    const assigned = ticket.thread_id ? threadById.get(ticket.thread_id) : undefined;
    const children = childrenByParent.get(ticket.id) ?? [];
    const branch = ticket.branch || (assigned?.worktree_mode === "worktree" ? assigned.git_branch : undefined);
    const liveStat = assigned ? diffStatsByThreadId[assigned.id] : undefined;
    const added = liveStat ? liveStat.total_added : (ticket.added_lines ?? 0);
    const removed = liveStat ? liveStat.total_removed : (ticket.removed_lines ?? 0);
    const totalLoc = added + removed;
    const prSize = getPRSizeBadge(added, removed);

    const isMerged =
      ticket.status === "merged" ||
      ticket.pr_status === "merged" ||
      Boolean(assigned && mergedThreadIds.has(assigned.id));
    const isMerging = Boolean(assigned && mergingThreadIds[assigned.id]);
    const canOneClickMerge = Boolean(
      assigned &&
        assigned.worktree_mode === "worktree" &&
        assigned.git_branch &&
        assigned.git_branch !== targetBranch &&
        !isMerged &&
        (ticket.status === "ready" || ticket.pr_status === "approved" || assigned.state === "completed"),
    );

    const doneChildren = children.filter(
      (ch) => ch.status === "ready" || ch.status === "merged",
    ).length;

    return (
      <article
        key={ticket.id}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 space-y-2 shadow-[0_2px_0_var(--border-hairline)] hover:border-[var(--accent-cobalt)] transition-colors min-w-0"
      >
        {/* Row 1: ID + Scope + Intelligence Pill (cleanly wraps on tight columns) */}
        <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
          <div className="flex items-center gap-1 min-w-0">
            <span className="shrink-0 font-mono text-[10.5px] font-bold text-[var(--accent-cobalt)]">
              {ticket.id}
            </span>
            <span className="shrink-0 rounded border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-1 py-0 font-mono text-[8.5px] uppercase leading-4 text-[var(--text-secondary)]">
              {getScopeLabel(ticket.scope)}
            </span>
          </div>

          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 font-mono text-[9px] leading-none max-w-full min-w-0 ${intel.cls}`}
            title={`${intel.label} · ${intel.model}`}
          >
            <Cpu className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{intel.model}</span>
          </span>
        </div>

        {/* Row 2: Title + Optional Description */}
        <div>
          <h4 className="text-[12.5px] font-bold leading-snug text-[var(--text-primary)] line-clamp-2">
            {ticket.title}
          </h4>
          {ticket.description && (
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)] line-clamp-2">
              {ticket.description}
            </p>
          )}
        </div>

        {/* Row 3: Atomic PR Bar (Branch + LOC Guardrail + PR Status) */}
        {(branch || totalLoc > 0 || ticket.pr_status) && (
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] px-2 py-1.5 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              {branch ? (
                <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-primary)] truncate max-w-[160px]">
                  <GitBranch className="h-2.5 w-2.5 shrink-0 text-[var(--accent-cobalt)]" />
                  <span className="truncate">{branch}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-muted)]">
                  <GitPullRequest className="h-2.5 w-2.5" />
                  <span>Atomic PR</span>
                </span>
              )}

              {isMerged ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-navy-bg)] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white">
                  <CheckCircle2 className="h-2.5 w-2.5" />
                  <span>Merged</span>
                </span>
              ) : ticket.pr_status === "approved" || ticket.status === "ready" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[var(--state-ok-text)]">
                  <CheckCircle2 className="h-2.5 w-2.5" />
                  <span>Approved</span>
                </span>
              ) : ticket.pr_status === "changes_requested" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[var(--state-warn-text)]">
                  <AlertTriangle className="h-2.5 w-2.5" />
                  <span>Revisions</span>
                </span>
              ) : null}
            </div>

            {totalLoc > 0 && (
              <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono">
                <span>
                  <span className="text-[var(--state-ok-text)]">+{added}</span>{" "}
                  <span className="text-[var(--state-err-text)]">-{removed}</span>
                </span>
                <span className={`rounded-full border px-1.5 py-0 font-semibold text-[9px] leading-4 ${prSize.cls}`}>
                  {prSize.label}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Row 4: Nested Function Sub-Tickets Checklist */}
        {children.length > 0 && (
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-2 py-1.5 space-y-1">
            <div className="flex items-center justify-between text-[9.5px] font-mono uppercase tracking-[0.04em] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <Wrench className="h-2.5 w-2.5" />
                <span>Functions ({doneChildren}/{children.length})</span>
              </span>
              <span>qwen3.8</span>
            </div>
            <div className="space-y-1">
              {children.map((ch) => {
                const chDone = ch.status === "ready" || ch.status === "merged";
                const chRun = ch.status === "running";
                return (
                  <div
                    key={ch.id}
                    className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-primary)] min-w-0"
                  >
                    {chDone ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--state-ok)]" />
                    ) : chRun ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent-cobalt)]" />
                    ) : (
                      <span className="h-2 w-2 mx-0.5 rounded-full shrink-0 border border-[var(--text-muted)]" />
                    )}
                    <span className="font-mono text-[9.5px] text-[var(--text-muted)] shrink-0">
                      {ch.id}
                    </span>
                    <span
                      className={`truncate ${
                        chDone ? "line-through text-[var(--text-muted)]" : ""
                      }`}
                    >
                      {ch.title}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Row 5: Owned Files + Lead Review Note */}
        {ticket.owned_files && ticket.owned_files.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {ticket.owned_files.slice(0, 3).map((fp) => (
              <span
                key={fp}
                className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--text-secondary)] max-w-full truncate"
              >
                <FileCode2 className="h-2.5 w-2.5 shrink-0 text-[var(--text-muted)]" />
                <span className="truncate">{fp}</span>
              </span>
            ))}
          </div>
        )}

        {ticket.review_note && (
          <div
            className={`rounded-md border px-2 py-1 text-[10.5px] leading-snug flex items-start gap-1.5 ${
              ticket.pr_status === "changes_requested" || ticket.status === "failed"
                ? "border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn-text)]"
                : "border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] text-[var(--state-ok-text)]"
            }`}
          >
            <MessageSquareText className="h-3 w-3 shrink-0 mt-0.5" />
            <span className="line-clamp-2">{ticket.review_note}</span>
          </div>
        )}

        {/* Row 6: Card Footer Actions */}
        {assigned && (
          <div className="pt-1 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => onSelectThread(assigned.id)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-cobalt)] hover:underline cursor-pointer truncate max-w-[130px]"
              title={`Inspect agent ${assigned.title}`}
            >
              <Eye className="h-3 w-3 shrink-0" />
              <span className="truncate">{assigned.title}</span>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              {branch && (
                <button
                  type="button"
                  onClick={() => onOpenDiffs(undefined, assigned.id)}
                  className="studio-btn h-6 px-2 rounded-full text-[10px] inline-flex items-center gap-1 cursor-pointer"
                  title="Review atomic PR diff block-by-block"
                >
                  <FileDiff className="h-2.5 w-2.5" />
                  <span>Diff</span>
                </button>
              )}

              {canOneClickMerge && (
                <button
                  type="button"
                  disabled={isMerging}
                  onClick={() => onMergeThread(assigned)}
                  className="studio-btn-ok h-6 px-2.5 rounded-full text-[10px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  title={`Merge ${assigned.git_branch} → ${targetBranch}`}
                >
                  {isMerging ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  ) : (
                    <GitMerge className="h-2.5 w-2.5" />
                  )}
                  <span>Merge PR</span>
                </button>
              )}
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <section className="studio-card overflow-hidden">
      {/* Top Kanban Header Bar + Merge Policy Segmented Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="studio-kicker">Kanban Tickets &amp; Atomic PRs</span>
          <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
            {counts.ready}/{tasks.length} ready
            {counts.merged > 0 ? ` · ${counts.merged} merged` : ""}
          </span>
          <div className="hidden lg:flex items-center gap-1.5 ml-1">
            <span className="studio-pill-lilac inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[9.5px]">
              <Sparkles className="h-2.5 w-2.5" />
              Lead {counts.tech_lead}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] px-2 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--state-accent-text)]">
              <Layers className="h-2.5 w-2.5" />
              Squad {counts.squad_lead}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--state-warn-text)]">
              <Wrench className="h-2.5 w-2.5" />
              Fn {counts.fn_worker}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Per-Swarm Merge Gate Toggle */}
          <div
            className="inline-flex items-center rounded-full border-[1.5px] border-[var(--border-ink)] bg-[var(--bg-inset)] p-0.5 text-[10.5px]"
            title="Control whether Tech Lead leaves reviewed PRs for human 1-click merge or can auto-merge green PRs"
          >
            <button
              type="button"
              disabled={updatingPolicy}
              onClick={() => {
                if (mergePolicy !== "human_only") void onChangeMergePolicy("human_only");
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                mergePolicy !== "lead_auto_merge"
                  ? "bg-[var(--accent-cobalt)] text-white"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Lock className="h-2.5 w-2.5" />
              <span>Human Merges</span>
            </button>
            <button
              type="button"
              disabled={updatingPolicy}
              onClick={() => {
                if (mergePolicy !== "lead_auto_merge") void onChangeMergePolicy("lead_auto_merge");
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                mergePolicy === "lead_auto_merge"
                  ? "bg-[var(--state-ok)] text-white"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <GitMerge className="h-2.5 w-2.5" />
              <span>Lead Auto-Merge</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="studio-btn h-7 px-2.5 rounded-full text-[11px] inline-flex items-center gap-1 cursor-pointer"
          >
            {adding ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
            <span>{adding ? "Close" : "Add Ticket"}</span>
          </button>
        </div>
      </div>

      {/* Inline Add Ticket Drawer */}
      {adding && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="border-b border-[var(--border-hairline)] bg-[var(--bg-inset)] px-4 py-3 space-y-2.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ticket title (e.g. Build atomic checkout summary PR)"
              required
              className="sm:col-span-6 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--accent-cobalt)]"
            />
            <select
              value={scope}
              onChange={(e) => handleScopeChange(e.target.value as TicketScope)}
              className="sm:col-span-3 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-cobalt)]"
            >
              <option value="architecture">Scope: Architecture</option>
              <option value="feature">Scope: Feature PR</option>
              <option value="function">Scope: Single Function</option>
              <option value="verify">Scope: Verification</option>
            </select>
            <select
              value={intelTier}
              onChange={(e) => setIntelTier(e.target.value as IntelligenceTier)}
              className="sm:col-span-3 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-cobalt)]"
            >
              <option value="tech_lead">Tech Lead (Ergo/Kimi)</option>
              <option value="squad_lead">Squad Lead (Flash)</option>
              <option value="fn_worker">Fn Worker (Qwen 3.8)</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional spec: owned files, acceptance tests, PR target (<300 LOC)..."
              className="flex-1 min-w-[200px] h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--accent-cobalt)]"
            />
            {roots.length > 0 && (
              <select
                value={parentTaskId}
                onChange={(e) => setParentTaskId(e.target.value)}
                className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[11px] text-[var(--text-secondary)]"
              >
                <option value="">Top-level PR ticket</option>
                {roots.map((r) => (
                  <option key={r.id} value={r.id}>
                    Sub-function of {r.id}
                  </option>
                ))}
              </select>
            )}
            <button
              type="submit"
              disabled={saving || !title.trim()}
              className="studio-btn-orange h-8 px-3.5 rounded-full text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              {saving && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Create Ticket</span>
            </button>
          </div>
        </form>
      )}

      {/* 4-Column Kanban Grid */}
      <div className="p-3.5">
        {roots.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-pane)] px-4 py-8 text-center space-y-1.5">
            <div className="text-[13px] font-bold text-[var(--text-primary)]">
              No tickets on the board yet
            </div>
            <p className="text-[12px] text-[var(--text-muted)] max-w-md mx-auto">
              In adaptive mode, the Tech Lead evaluates complexity via{" "}
              <code className="font-mono text-[11px] text-[var(--accent-cobalt)]">
                swarm-topology-planner
              </code>{" "}
              and populates atomic PR tickets here automatically — or click{" "}
              <span className="font-semibold text-[var(--text-primary)]">Add Ticket</span>.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 items-start">
            {COLUMNS.map((col) => {
              const items = columns[col.key];
              return (
                <div
                  key={col.key}
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-2 min-h-[220px] flex flex-col gap-2 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2 px-1 pt-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`h-2 w-2 rounded-full shrink-0 ${col.dotClass}`} />
                      <span className="text-[11.5px] font-extrabold tracking-[-0.01em] text-[var(--text-primary)] truncate">
                        {col.title}
                      </span>
                    </div>
                    <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0 font-mono text-[10px] font-bold text-[var(--text-secondary)] tabular-nums">
                      {items.length}
                    </span>
                  </div>

                  {items.length === 0 ? (
                    <div className="flex-1 rounded-lg border border-dashed border-[var(--border-hairline)] bg-[var(--bg-pane)]/60 px-2.5 py-6 flex items-center justify-center text-center text-[11px] text-[var(--text-muted)]">
                      {col.emptyHint}
                    </div>
                  ) : (
                    <div className="space-y-2.5">{items.map((tk) => renderKanbanCard(tk))}</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
