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
      return { label: "Lead", cls: "border-[#A855F7]/35 bg-[#A855F7]/12 text-[#D8B4FE]" };
    case "explorer":
      return { label: "Explorer", cls: "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#7DD3FC]" };
    case "verifier":
      return { label: "Verifier", cls: "border-[#22C55E]/35 bg-[#22C55E]/12 text-[#86EFAC]" };
    default:
      return { label: "Builder", cls: "border-[#3B82F6]/30 bg-[#3B82F6]/12 text-[#93C5FD]" };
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
      <div className="flex h-full flex-col items-center justify-center p-6 text-center text-[12px] text-[#687082]">
        <Layers className="mb-2 h-5 w-5 text-[#4B5263]" />
        <p className="font-medium text-[#C9CED8]">No reviewable diff blocks in this view</p>
        <p className="mt-1 max-w-sm text-[11.5px] text-[#687082]">
          Switch to Side-by-Side or Unified view for full file inspection, or toggle Staged/Unstaged.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-[#090A0D] p-3.5 space-y-3">
      {/* File-level Swarm Collision Radar Notice */}
      {collision && collision.collision && (
        <div className="rounded-lg border border-[#F59E0B]/35 bg-[#1A140B] px-3 py-2 text-[11.5px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[#FCD34D] font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
              <span>
                Swarm Collision: {collision.contributors.length} agents modified{" "}
                <span className="font-mono text-[#FEF3C7]">{filePath}</span>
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
                        ? "border-[#F59E0B]/50 bg-[#F59E0B]/20 text-[#FEF3C7]"
                        : "border-white/[0.1] bg-[#161921] text-[#CBD5E1] hover:border-[#3B82F6]/50 hover:text-white"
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
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-[#687082]">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[#9AA2B1]">
            {blocks.length} {blocks.length === 1 ? "block" : "blocks"}
          </span>
          <span>·</span>
          <span>
            Accept, stage, or reject individual hunks without merging the whole branch.
          </span>
        </div>
        <span className="font-mono text-[10.5px] text-[#687082]">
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
            className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#0F1116]"
          >
            {/* Card Header: Provenance + Block Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.065] bg-[#141720] px-3 py-2">
              {/* Left: Block index + Contributor Provenance */}
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="rounded bg-[#0B0D11] border border-white/[0.07] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[#9AA2B1]">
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
                    className="inline-flex max-w-[380px] items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0B0D11] px-2 py-0.5 text-[11px] hover:border-[#3B82F6]/45 transition-colors cursor-pointer"
                  >
                    <Bot className="h-3 w-3 shrink-0 text-[#60A5FA]" />
                    <span
                      className={`rounded border px-1 py-0 font-mono text-[9.5px] font-medium ${roleChip.cls}`}
                    >
                      {roleChip.label}
                    </span>
                    <span className="truncate font-medium text-[#E8EAEF]">
                      {contributor.thread_title}
                    </span>
                    {contributor.model && (
                      <span className="hidden md:inline shrink-0 font-mono text-[10px] text-[#687082]">
                        · {contributor.model}
                      </span>
                    )}
                    <span className="shrink-0 font-mono text-[10px] text-[#4B5263]">
                      {formatRelativeTime(contributor.timestamp)}
                    </span>
                  </button>
                ) : (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.065] bg-[#0B0D11] px-2 py-0.5 text-[11px] text-[#9AA2B1]"
                    title="Modified directly on disk or prior to current session log"
                  >
                    <User className="h-3 w-3 text-[#687082]" />
                    <span>{activeThread ? activeThread.title : "Local / Manual edit"}</span>
                    {sourceBranch && (
                      <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-[#687082]">
                        <GitBranch className="h-2.5 w-2.5" />
                        {sourceBranch}
                      </span>
                    )}
                  </span>
                )}

                <span className="font-mono text-[10.5px] tabular-nums">
                  <span className="text-emerald-400">+{block.added}</span>{" "}
                  <span className="text-red-400">-{block.removed}</span>
                </span>
              </div>

              {/* Right: Surgical Block Actions */}
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {canAcceptToTarget && !staged && (
                  appliedToMain ? (
                    <span className="inline-flex h-6 items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/15 px-2 font-mono text-[10.5px] font-medium text-emerald-300">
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
                      className="inline-flex h-6 items-center gap-1 rounded border border-[#3B82F6]/35 bg-[#3B82F6]/12 px-2 text-[11px] font-medium text-[#93C5FD] transition-colors hover:bg-[#3B82F6]/22 disabled:opacity-45 cursor-pointer"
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
                      className="inline-flex h-6 items-center gap-1 rounded border border-white/[0.1] bg-[#161921] px-2 text-[11px] font-medium text-[#9AA2B1] transition-colors hover:border-[#EF4444]/40 hover:bg-[#EF4444]/12 hover:text-[#FCA5A5] disabled:opacity-45 cursor-pointer"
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
                    className="inline-flex h-6 items-center gap-1 rounded border border-white/[0.1] bg-[#161921] px-2 text-[11px] font-medium text-[#CBD5E1] transition-colors hover:bg-[#1C202A] disabled:opacity-45 cursor-pointer"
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
                  className="inline-flex h-6 items-center gap-1 rounded border border-white/[0.08] bg-[#161921] px-2 text-[11px] text-[#9AA2B1] transition-colors hover:border-white/[0.16] hover:text-[#E8EAEF] disabled:opacity-40 cursor-pointer"
                >
                  <MessageSquare className="h-3 w-3" />
                  <span>Ask</span>
                </button>
              </div>
            </div>

            {/* Prompt Motivation Strip when agent provenance exists */}
            {contributor?.prompt_summary && (
              <div className="border-b border-white/[0.05] bg-[#0B0D11]/85 px-3 py-1 text-[11px] text-[#9AA2B1] truncate">
                <span className="font-mono text-[10px] uppercase tracking-wide text-[#687082] mr-1.5">
                  Prompt:
                </span>
                <span className="italic text-[#CBD5E1]">&ldquo;{contributor.prompt_summary}&rdquo;</span>
              </div>
            )}

            {/* Hunk Lines */}
            <div className="overflow-x-auto bg-[#0B0D11] font-mono text-[12px] leading-[20px]">
              <div className="bg-blue-500/[0.07] px-3 py-0.5 text-[11px] text-blue-300/90 border-b border-white/[0.04]">
                {block.header}
              </div>
              {block.lines.map((line, lIdx) => {
                if (line.startsWith("\\ No newline")) {
                  return (
                    <div key={lIdx} className="px-3 text-[11px] text-[#687082]">
                      {line}
                    </div>
                  );
                }
                const isAdd = line.startsWith("+");
                const isDel = line.startsWith("-");
                const oNum = isAdd ? "" : String(oldLine++);
                const nNum = isDel ? "" : String(newLine++);
                const rowCls = isAdd
                  ? "bg-emerald-500/[0.1] text-emerald-200"
                  : isDel
                    ? "bg-red-500/[0.1] text-red-200"
                    : "text-[#B8BFCE]";
                const signCls = isAdd
                  ? "text-emerald-400"
                  : isDel
                    ? "text-red-400"
                    : "text-[#4A5264]";

                return (
                  <div key={lIdx} className={`flex min-w-max ${rowCls}`}>
                    <span className="w-10 shrink-0 select-none border-r border-white/[0.04] px-2 text-right text-[10.5px] tabular-nums text-[#4A5264]">
                      {oNum}
                    </span>
                    <span className="w-10 shrink-0 select-none border-r border-white/[0.04] px-2 text-right text-[10.5px] tabular-nums text-[#4A5264]">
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
