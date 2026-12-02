import React, { useMemo } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  GitBranch,
  GitMerge,
  Layers,
  Loader2,
  MessageSquare,
  PlusCircle,
  RotateCcw,
  User,
} from "lucide-react";
import { formatRelativeTime } from "../../lib/format";
import type {
  BlockContribution,
  HunkAction,
  SwarmFileOwnership,
  Thread,
} from "../../lib/types";

export interface DiffHunkBlock {
  index: number;
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: string[];
  added: number;
  removed: number;
  patch: string;
}

export function parseDiffBlocks(filePath: string, rawDiff: string): DiffHunkBlock[] {
  if (!rawDiff.trim()) return [];
  const normalized = rawDiff.replace(/\r\n/g, "\n");
  const allLines = normalized.split("\n");

  let minusHeader = `--- a/${filePath}`;
  let plusHeader = `+++ b/${filePath}`;
  for (const line of allLines) {
    if (line.startsWith("--- ")) minusHeader = line;
    else if (line.startsWith("+++ ")) plusHeader = line;
    else if (line.startsWith("@@ ")) break;
  }

  const headerRe = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;
  const blocks: DiffHunkBlock[] = [];
  let i = 0;

  while (i < allLines.length) {
    const m = headerRe.exec(allLines[i]);
    if (!m) {
      i++;
      continue;
    }
    const headerLine = allLines[i];
    const oldStart = Number(m[1]);
    const oldCount = m[2] !== undefined ? Number(m[2]) : 1;
    const newStart = Number(m[3]);
    const newCount = m[4] !== undefined ? Number(m[4]) : 1;
    i++;

    const lines: string[] = [];
    let oldSeen = 0;
    let newSeen = 0;
    let added = 0;
    let removed = 0;

    while (i < allLines.length) {
      const line = allLines[i];
      if (line.startsWith("@@ ") || line.startsWith("diff --git ")) break;
      if (line.startsWith("\\ No newline at end of file")) {
        lines.push(line);
        i++;
        continue;
      }
      if (oldSeen >= oldCount && newSeen >= newCount) break;

      if (line.startsWith("+")) {
        lines.push(line);
        newSeen++;
        added++;
      } else if (line.startsWith("-")) {
        lines.push(line);
        oldSeen++;
        removed++;
      } else if (line.startsWith(" ") || line === "") {
        lines.push(line === "" ? " " : line);
        oldSeen++;
        newSeen++;
      } else {
        break;
      }
      i++;
    }

    const patch = `${minusHeader}\n${plusHeader}\n${headerLine}\n${lines.join("\n")}\n`;
    blocks.push({
      index: blocks.length,
      header: headerLine,
      oldStart,
      oldCount,
      newStart,
      newCount,
      lines,
      added,
      removed,
      patch,
    });
  }

  return blocks;
}

function matchBlockContributor(
  hunk: DiffHunkBlock,
  contributions: BlockContribution[],
  activeThreadId?: string,
): BlockContribution | null {
  if (contributions.length === 0) return null;

  const addedSamples = hunk.lines
    .filter((l) => l.startsWith("+"))
    .map((l) => l.slice(1).trim())
    .filter((l) => l.length >= 4);
  const removedSamples = hunk.lines
    .filter((l) => l.startsWith("-"))
    .map((l) => l.slice(1).trim())
    .filter((l) => l.length >= 4);

  let best: BlockContribution | null = null;
  let bestScore = 0;

  for (const c of contributions) {
    let score = 0;
    const newSnip = c.new_snippet || "";
    const oldSnip = c.old_snippet || "";

    for (const s of addedSamples) {
      if (newSnip && newSnip.includes(s)) score += 3;
    }
    for (const s of removedSamples) {
      if (oldSnip && oldSnip.includes(s)) score += 2;
    }
    if (score > 0 && activeThreadId && c.thread_id === activeThreadId) {
      score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  if (best) return best;
  // Fallback: most recent contribution to this file by the active thread.
  if (activeThreadId) {
    const byActive = contributions.find((c) => c.thread_id === activeThreadId);
    if (byActive) return byActive;
  }
  return contributions[0] ?? null;
}

function getRoleChip(roleId?: string): { label: string; cls: string } {
  const role = (roleId || "coder").toLowerCase();
  switch (role) {
    case "coordinator":
    case "tech_lead":
      return { label: "Tech Lead", cls: "border-[var(--accent-lilac-border)] bg-[var(--accent-lilac-bg)] text-[var(--accent-lilac-text)]" };
    case "squad_lead":
      return { label: "Squad Lead", cls: "border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] text-[var(--state-accent-text)]" };
    case "fn_worker":
      return { label: "Fn Worker", cls: "border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn-text)]" };
    case "explorer":
      return { label: "Explorer", cls: "border-[var(--state-info-border)] bg-[var(--state-info-bg)] text-[var(--state-info-text)]" };
    case "verifier":
      return { label: "Verifier", cls: "border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] text-[var(--state-ok-text)]" };
    default:
      return { label: "Builder", cls: "border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-primary)]" };
  }
}

export interface BlockDiffReviewerProps {
  filePath: string;
  rawDiff: string;
  staged: boolean;
  canAcceptToTarget: boolean;
  targetBranch: string;
  sourceBranch: string;
  activeThread: Thread | null;
  contributions: BlockContribution[];
  collision?: SwarmFileOwnership | null;
  busyKey: string | null;
  appliedToTargetKeys: Record<string, boolean>;
  onHunkAction: (blockKey: string, action: HunkAction, patch: string) => Promise<void>;
  onAskAgentAboutBlock: (block: DiffHunkBlock, contributor: BlockContribution | null) => void;
  onInspectThread: (threadId: string) => void;
  onSwitchBranchFile: (path: string, threadId: string) => void;
}

export const BlockDiffReviewer: React.FC<BlockDiffReviewerProps> = ({
  filePath,
  rawDiff,
  staged,
  canAcceptToTarget,
  targetBranch,
  sourceBranch,
  activeThread,
  contributions,
  collision,
  busyKey,
  appliedToTargetKeys,
  onHunkAction,
  onAskAgentAboutBlock,
  onInspectThread,
  onSwitchBranchFile,
}) => {
  const blocks = useMemo(() => parseDiffBlocks(filePath, rawDiff), [filePath, rawDiff]);

  if (blocks.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center text-[12px] text-[var(--text-muted)]">
        <Layers className="mb-2 h-5 w-5 text-[var(--text-faint)]" />
        <p className="font-medium text-[var(--text-primary)]">No reviewable diff blocks in this view</p>
        <p className="mt-1 max-w-sm text-[11.5px] text-[var(--text-muted)]">
          Switch to Side-by-Side or Unified view for full file inspection, or toggle Staged/Unstaged.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-[var(--bg-canvas)] p-3.5 space-y-3">
      {/* File-level Swarm Collision Radar Notice */}
      {collision && collision.collision && (
        <div className="rounded-lg border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-3 py-2 text-[11.5px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[var(--state-warn-text)] font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--state-warn)]" />
              <span>
                Swarm Collision: {collision.contributors.length} agents modified{" "}
                <span className="font-mono text-[var(--state-warn-text)]">{filePath}</span>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {collision.contributors.map((c) => {
                const isCurrent = c.thread_id === activeThread?.id;
                return (
                  <button
                    key={c.thread_id}
                    type="button"
                    onClick={() => onSwitchBranchFile(filePath, c.thread_id)}
                    className={`rounded border px-2 py-0.5 font-mono text-[10.5px] transition-colors cursor-pointer ${
                      isCurrent
                        ? "border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn-text)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--state-accent-border)] hover:text-white"
                    }`}
                  >
                    {c.title} (+{c.added} -{c.removed})
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-[var(--text-muted)]">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[var(--text-secondary)]">
            {blocks.length} {blocks.length === 1 ? "block" : "blocks"}
          </span>
          <span>·</span>
          <span>
            Accept, stage, or reject individual hunks without merging the whole branch.
          </span>
        </div>
        <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
          {sourceBranch} {canAcceptToTarget ? `→ ${targetBranch}` : ""}
        </span>
      </div>

      {/* Individual Hunk Review Cards */}
      {blocks.map((block) => {
        const blockKey = `${filePath}:${block.index}:${block.oldStart}:${block.newStart}`;
        const contributor = matchBlockContributor(block, contributions, activeThread?.id);
        const appliedToMain = Boolean(appliedToTargetKeys[blockKey]);
        const isBusy = busyKey !== null && busyKey.startsWith(blockKey);
        const roleChip = getRoleChip(
          contributor?.agent_profile_id || activeThread?.agent_profile_id,
        );

        let oldLine = block.oldStart;
        let newLine = block.newStart;

        return (
          <article
            key={blockKey}
            className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-pane)]"
          >
            {/* Card Header: Provenance + Block Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
              {/* Left: Block index + Contributor Provenance */}
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="rounded bg-[var(--bg-inset)] border border-[var(--border-hairline)] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]">
                  Block #{block.index + 1} · L{block.newStart}–{block.newStart + Math.max(block.newCount - 1, 0)}
                </span>

                {contributor ? (
                  <button
                    type="button"
                    onClick={() => onInspectThread(contributor.thread_id)}
                    title={
                      contributor.prompt_summary
                        ? `Prompt: "${contributor.prompt_summary}" — click to inspect thread`
                        : "Click to inspect contributing agent thread"
                    }
                    className="inline-flex max-w-[380px] items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-[11px] hover:border-[var(--state-accent-border)] transition-colors cursor-pointer"
                  >
                    <Bot className="h-3 w-3 shrink-0 text-[var(--state-accent-text)]" />
                    <span
                      className={`rounded border px-1 py-0 font-mono text-[9.5px] font-medium ${roleChip.cls}`}
                    >
                      {roleChip.label}
                    </span>
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {contributor.thread_title}
                    </span>
                    {contributor.model && (
                      <span className="hidden md:inline shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                        · {contributor.model}
                      </span>
                    )}
                    <span className="shrink-0 font-mono text-[10px] text-[var(--text-faint)]">
                      {formatRelativeTime(contributor.timestamp)}
                    </span>
                  </button>
                ) : (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                    title="Modified directly on disk or prior to current session log"
                  >
                    <User className="h-3 w-3 text-[var(--text-muted)]" />
                    <span>{activeThread ? activeThread.title : "Local / Manual edit"}</span>
                    {sourceBranch && (
                      <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        <GitBranch className="h-2.5 w-2.5" />
                        {sourceBranch}
                      </span>
                    )}
                  </span>
                )}

                <span className="font-mono text-[10.5px] tabular-nums">
                  <span className="text-[var(--state-ok-text)]">+{block.added}</span>{" "}
                  <span className="text-[var(--state-err-text)]">-{block.removed}</span>
                </span>
              </div>

              {/* Right: Surgical Block Actions */}
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {canAcceptToTarget && !staged && (
                  appliedToMain ? (
                    <span className="inline-flex h-6 items-center gap-1 rounded border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-2 font-mono text-[10.5px] font-medium text-[var(--state-ok-text)]">
                      <Check className="h-3 w-3" />
                      Applied → {targetBranch}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void onHunkAction(blockKey, "accept_to_target", block.patch)}
                      title={`Accept and apply ONLY this block directly onto ${targetBranch}`}
                      className="inline-flex h-6 items-center gap-1 rounded bg-emerald-600 px-2 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-45 cursor-pointer"
                    >
                      {busyKey === `${blockKey}:accept_to_target` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <GitMerge className="h-3 w-3" />
                      )}
                      <span>Accept → {targetBranch}</span>
                    </button>
                  )
                )}

                {!staged ? (
                  <>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void onHunkAction(blockKey, "stage", block.patch)}
                      title="Stage only this block in git index"
                      className="inline-flex h-6 items-center gap-1 rounded border border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] px-2 text-[11px] font-medium text-[var(--state-accent-text)] transition-colors hover:bg-[var(--state-accent-bg)] disabled:opacity-45 cursor-pointer"
                    >
                      {busyKey === `${blockKey}:stage` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <PlusCircle className="h-3 w-3" />
                      )}
                      <span>Stage</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void onHunkAction(blockKey, "revert", block.patch)}
                      title="Reject and revert only this block in the worktree"
                      className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--state-err-border)] hover:bg-[var(--state-err-bg)] hover:text-[var(--state-err-text)] disabled:opacity-45 cursor-pointer"
                    >
                      {busyKey === `${blockKey}:revert` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3 w-3" />
                      )}
                      <span>Reject</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void onHunkAction(blockKey, "unstage", block.patch)}
                    title="Unstage only this block"
                    className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-45 cursor-pointer"
                  >
                    {busyKey === `${blockKey}:unstage` ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3 w-3" />
                    )}
                    <span>Unstage</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isBusy || !activeThread}
                  onClick={() => onAskAgentAboutBlock(block, contributor)}
                  title="Ask agent to revise this block"
                  className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                >
                  <MessageSquare className="h-3 w-3" />
                  <span>Ask</span>
                </button>
              </div>
            </div>

            {/* Prompt Motivation Strip when agent provenance exists */}
            {contributor?.prompt_summary && (
              <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-inset)] px-3 py-1 text-[11px] text-[var(--text-secondary)] truncate">
                <span className="font-mono text-[10px] uppercase tracking-wide text-[var(--text-muted)] mr-1.5">
                  Prompt:
                </span>
                <span className="italic text-[var(--text-primary)]">&ldquo;{contributor.prompt_summary}&rdquo;</span>
              </div>
            )}

            {/* Hunk Lines */}
            <div className="overflow-x-auto bg-[var(--bg-inset)] font-mono text-[12px] leading-[20px]">
              <div className="bg-blue-500/[0.07] px-3 py-0.5 text-[11px] text-[var(--state-accent-text)] border-b border-[var(--border-hairline)]">
                {block.header}
              </div>
              {block.lines.map((line, lIdx) => {
                if (line.startsWith("\\ No newline")) {
                  return (
                    <div key={lIdx} className="px-3 text-[11px] text-[var(--text-muted)]">
                      {line}
                    </div>
                  );
                }
                const isAdd = line.startsWith("+");
                const isDel = line.startsWith("-");
                const oNum = isAdd ? "" : String(oldLine++);
                const nNum = isDel ? "" : String(newLine++);
                const rowCls = isAdd
                  ? "bg-[var(--state-ok-bg)] text-[var(--state-ok-text)]"
                  : isDel
                    ? "bg-[var(--state-err-bg)] text-[var(--state-err-text)]"
                    : "text-[var(--text-secondary)]";
                const signCls = isAdd
                  ? "text-[var(--state-ok-text)]"
                  : isDel
                    ? "text-[var(--state-err-text)]"
                    : "text-[var(--text-faint)]";

                return (
                  <div key={lIdx} className={`flex min-w-max ${rowCls}`}>
                    <span className="w-10 shrink-0 select-none border-r border-[var(--border-hairline)] px-2 text-right text-[10.5px] tabular-nums text-[var(--text-faint)]">
                      {oNum}
                    </span>
                    <span className="w-10 shrink-0 select-none border-r border-[var(--border-hairline)] px-2 text-right text-[10.5px] tabular-nums text-[var(--text-faint)]">
                      {nNum}
                    </span>
                    <span className={`w-5 shrink-0 select-none text-center ${signCls}`}>
                      {line[0] || " "}
                    </span>
                    <span className="pr-4 whitespace-pre">{line.slice(1)}</span>
                  </div>
                );
              })}
            </div>
          </article>
        );
      })}
    </div>
  );
};
