import React, { useEffect, useMemo, useRef, useState } from "react";
import { AtSign, GitBranch, Loader2, Send, X } from "lucide-react";
import { getPreferredDefaultTier } from "../../lib/format";
import type { ModelTier, Thread } from "../../lib/types";

export interface SwarmCommandBarProps {
  threads: Thread[];
  tiers: ModelTier[];
  disabled?: boolean;
  onBroadcast: (opts: {
    prompt: string;
    targetThreadId?: string;
    delivery: "queue" | "steer";
    tierSlug?: string;
  }) => Promise<void>;
}

function getStateDotClass(state: Thread["state"]): string {
  switch (state) {
    case "working":
      return "bg-[var(--state-ok)] animate-pulse-dot";
    case "waiting_approval":
      return "bg-[var(--state-warn)]";
    case "waiting_user":
      return "bg-[var(--accent-cobalt)]";
    case "completed":
      return "bg-[var(--state-ok)]";
    case "failed":
    case "budget_blocked":
      return "bg-[var(--state-err)]";
    default:
      return "bg-[var(--text-muted)]";
  }
}

export const SwarmCommandBar: React.FC<SwarmCommandBarProps> = ({
  threads,
  tiers,
  disabled = false,
  onBroadcast,
}) => {
  const [prompt, setPrompt] = useState("");
  const [targetThreadId, setTargetThreadId] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<"queue" | "steer">("queue");
  const sortedTiers = useMemo(() => {
    const rank = (slug: string) =>
      slug === "standard" ? 0 : slug === "economy" ? 1 : slug === "premium" ? 2 : 3;
    return [...tiers].sort((a, b) => rank(a.slug) - rank(b.slug) || a.slug.localeCompare(b.slug));
  }, [tiers]);

  const [selectedTierSlug, setSelectedTierSlug] = useState<string>(
    () => getPreferredDefaultTier(sortedTiers)?.slug ?? "",
  );
  const [sending, setSending] = useState(false);

  // @mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStartIdx, setMentionStartIdx] = useState<number>(-1);
  const [mentionCursor, setMentionCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!selectedTierSlug && tiers.length > 0) {
      setSelectedTierSlug(getPreferredDefaultTier(tiers)?.slug ?? tiers[0].slug);
    }
  }, [tiers, selectedTierSlug]);

  // Clear stale target if thread is removed or swarm changes
  useEffect(() => {
    if (targetThreadId && !threads.some((t) => t.id === targetThreadId)) {
      setTargetThreadId(null);
    }
  }, [threads, targetThreadId]);

  const targetThread = useMemo(
    () => threads.find((t) => t.id === targetThreadId) ?? null,
    [threads, targetThreadId],
  );

  const mentionMatches = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (th) =>
        th.title.toLowerCase().includes(q) ||
        (th.git_branch && th.git_branch.toLowerCase().includes(q)),
    );
  }, [threads, mentionQuery]);

  useEffect(() => {
    setMentionCursor(0);
  }, [mentionQuery, mentionMatches.length]);

  const updateMentionTrigger = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const match = /(^|\s)@([^\s]*)$/.exec(before);
    if (match) {
      const atIdx = before.lastIndexOf("@");
      setMentionStartIdx(atIdx);
      setMentionQuery(match[2] ?? "");
    } else {
      setMentionStartIdx(-1);
      setMentionQuery(null);
    }
  };

  const applyMentionSelection = (thread: Thread) => {
    setTargetThreadId(thread.id);
    if (mentionStartIdx >= 0 && inputRef.current) {
      const caret = inputRef.current.selectionStart ?? prompt.length;
      const before = prompt.slice(0, mentionStartIdx);
      const after = prompt.slice(caret).replace(/^\s+/, "");
      const next = `${before}${after}`.trimStart();
      setPrompt(next);
    }
    setMentionStartIdx(-1);
    setMentionQuery(null);
    inputRef.current?.focus();
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setPrompt(val);
    updateMentionTrigger(val, e.target.selectionStart ?? val.length);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (mentionQuery !== null && mentionMatches.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionCursor((c) => (c + 1) % mentionMatches.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionCursor((c) => (c - 1 + mentionMatches.length) % mentionMatches.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const picked = mentionMatches[mentionCursor];
        if (picked) applyMentionSelection(picked);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionQuery(null);
        setMentionStartIdx(-1);
        return;
      }
    }
    if (e.key === "Backspace" && prompt.length === 0 && targetThreadId) {
      setTargetThreadId(null);
    }
  };

  const resolveManualLeadingMention = (
    raw: string,
  ): { resolvedThreadId?: string; cleanPrompt: string } => {
    if (targetThreadId) {
      return { resolvedThreadId: targetThreadId, cleanPrompt: raw.trim() };
    }
    const trimmed = raw.trim();
    if (!trimmed.startsWith("@")) {
      return { cleanPrompt: trimmed };
    }
    const lower = trimmed.slice(1).toLowerCase();
    // Match longest thread title or branch prefix first
    const sorted = [...threads].sort((a, b) => b.title.length - a.title.length);
    for (const th of sorted) {
      const titleLower = th.title.toLowerCase();
      if (lower.startsWith(titleLower)) {
        const rest = trimmed.slice(1 + th.title.length).trim();
        return { resolvedThreadId: th.id, cleanPrompt: rest || trimmed };
      }
      if (th.git_branch && lower.startsWith(th.git_branch.toLowerCase())) {
        const rest = trimmed.slice(1 + th.git_branch.length).trim();
        return { resolvedThreadId: th.id, cleanPrompt: rest || trimmed };
      }
    }
    return { cleanPrompt: trimmed };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled || sending || threads.length === 0) return;
    const { resolvedThreadId, cleanPrompt } = resolveManualLeadingMention(prompt);
    if (!cleanPrompt) return;

    setSending(true);
    try {
      await onBroadcast({
        prompt: cleanPrompt,
        targetThreadId: resolvedThreadId,
        delivery,
        tierSlug: selectedTierSlug || undefined,
      });
      setPrompt("");
      setTargetThreadId(null);
      setMentionQuery(null);
      setMentionStartIdx(-1);
    } finally {
      setSending(false);
    }
  };

  const isMenuOpen = mentionQuery !== null && threads.length > 0;
  const canSend = !disabled && !sending && threads.length > 0 && prompt.trim().length > 0;

  return (
    <div className="shrink-0 relative bg-[var(--bg-pane)] border-t border-[var(--border-hairline)] px-4 py-2.5">
      {/* Inline @agent Mention Autocomplete Dropdown */}
      {isMenuOpen && (
        <div className="absolute left-4 right-4 sm:right-auto sm:w-96 bottom-full mb-2 z-30 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden">
          <div className="px-2.5 py-1.5 border-b border-[var(--border-hairline)] flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1 uppercase tracking-wider font-medium">
              <AtSign className="h-3 w-3 text-[var(--state-accent-text)]" />
              Direct Agent
            </span>
            <span className="font-mono">↑↓ · Enter</span>
          </div>
          {mentionMatches.length === 0 ? (
            <div className="px-3 py-2.5 text-[12px] text-[var(--text-muted)]">
              No matching agent in this swarm.
            </div>
          ) : (
            <ul className="max-h-52 overflow-y-auto py-1">
              {mentionMatches.map((th, idx) => {
                const active = idx === mentionCursor;
                return (
                  <li key={th.id}>
                    <button
                      type="button"
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        applyMentionSelection(th);
                      }}
                      className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left text-[12px] transition-colors cursor-pointer ${
                        active
                          ? "bg-[var(--state-accent-bg)] text-[var(--text-primary)]"
                          : "text-[var(--text-primary)] hover:bg-[var(--hover-wash)]"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${getStateDotClass(th.state)}`}
                        />
                        <span className="font-medium truncate">{th.title}</span>
                      </div>
                      {th.git_branch && (
                        <span className="shrink-0 inline-flex items-center gap-1 font-mono text-[10.5px] text-[var(--text-muted)] max-w-[130px] truncate">
                          <GitBranch className="h-2.5 w-2.5 shrink-0" />
                          <span className="truncate">{th.git_branch}</span>
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
        {/* Input Container with Optional @Agent Target Chip */}
        <div className="flex-1 min-w-[200px] flex items-center gap-1.5 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] focus-within:border-[var(--state-accent-border)] px-2.5 h-9 transition-colors">
          {targetThread && (
            <span className="shrink-0 inline-flex items-center gap-1 rounded bg-[var(--state-accent-bg)] border border-[var(--state-accent-border)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--state-accent-text)]">
              <span>@{targetThread.title}</span>
              <button
                type="button"
                onClick={() => setTargetThreadId(null)}
                className="hover:text-white cursor-pointer"
                title="Clear target (broadcast to all agents)"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}

          <input
            ref={inputRef}
            type="text"
            value={prompt}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            disabled={disabled || sending || threads.length === 0}
            placeholder={
              disabled
                ? "Swarm is paused — resume swarm to send instructions..."
                : threads.length === 0
                  ? "Spawn an agent to start broadcasting instructions..."
                  : targetThread
                    ? `Direct instruction to ${targetThread.title}...`
                    : "Broadcast instruction to all agents, or type @agent to direct one..."
            }
            className="flex-1 min-w-0 bg-transparent text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-50"
          />
        </div>

        {/* Right Controls: Delivery Toggle + Tier Selector + Send */}
        <div className="flex items-center gap-2 shrink-0 ml-auto">
          {/* Queue / Steer segmented toggle */}
          <div
            role="group"
            aria-label="Delivery mode"
            className="inline-flex items-center rounded-md bg-[var(--bg-inset)] border border-[var(--border-hairline)] p-0.5 h-9"
          >
            <button
              type="button"
              onClick={() => setDelivery("queue")}
              title="Queue instruction after current tool call completes"
              className={`h-full px-2 rounded-[5px] text-[11px] font-medium transition-colors cursor-pointer ${
                delivery === "queue"
                  ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              }`}
            >
              Queue
            </button>
            <button
              type="button"
              onClick={() => setDelivery("steer")}
              title="Steer active run immediately with new instruction"
              className={`h-full px-2 rounded-[5px] text-[11px] font-medium transition-colors cursor-pointer ${
                delivery === "steer"
                  ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
              }`}
            >
              Steer
            </button>
          </div>

          {/* Model Tier Selector */}
          {tiers.length > 0 && (
            <select
              aria-label="Model tier"
              value={selectedTierSlug}
              onChange={(e) => setSelectedTierSlug(e.target.value)}
              disabled={disabled || sending}
              className="h-9 max-w-[205px] rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-hairline)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)] cursor-pointer disabled:opacity-50"
            >
              {sortedTiers.map((tier) => (
                <option key={tier.slug} value={tier.slug} className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">
                  {tier.display_name} · {tier.default_model}
                </option>
              ))}
            </select>
          )}

          {/* Send Button */}
          <button
            type="submit"
            disabled={!canSend}
            title={
              targetThread
                ? `Send to ${targetThread.title} (${delivery})`
                : `Broadcast to all ${threads.length} agents (${delivery})`
            }
            className="studio-btn-cobalt h-9 px-4 rounded-full text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {sending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">{targetThread ? "Direct" : "Broadcast"}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
