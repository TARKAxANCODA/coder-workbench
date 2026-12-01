import React, { useEffect, useMemo, useRef, useState } from "react";
import { AtSign, GitBranch, Loader2, Send, X } from "lucide-react";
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
      return "bg-[#22C55E] animate-pulse-dot";
    case "waiting_approval":
      return "bg-[#F59E0B]";
    case "waiting_user":
      return "bg-[#3B82F6]";
    case "completed":
      return "bg-[#22C55E]";
    case "failed":
    case "budget_blocked":
      return "bg-[#EF4444]";
    default:
      return "bg-[#687082]";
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
  const [selectedTierSlug, setSelectedTierSlug] = useState<string>(() => tiers[0]?.slug ?? "");
  const [sending, setSending] = useState(false);

  // @mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStartIdx, setMentionStartIdx] = useState<number>(-1);
  const [mentionCursor, setMentionCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!selectedTierSlug && tiers.length > 0) {
      setSelectedTierSlug(tiers[0].slug);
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
    <div className="shrink-0 relative bg-[#0F1116] border-t border-white/[0.065] px-4 py-2.5">
      {/* Inline @agent Mention Autocomplete Dropdown */}
      {isMenuOpen && (
        <div className="absolute left-4 right-4 sm:right-auto sm:w-96 bottom-full mb-2 z-30 rounded-lg bg-[#141720] border border-white/[0.1] shadow-2xl overflow-hidden">
          <div className="px-2.5 py-1.5 border-b border-white/[0.065] flex items-center justify-between text-[10.5px] text-[#687082]">
            <span className="inline-flex items-center gap-1 uppercase tracking-wider font-medium">
              <AtSign className="h-3 w-3 text-[#3B82F6]" />
              Direct Agent
            </span>
            <span className="font-mono">↑↓ · Enter</span>
          </div>
          {mentionMatches.length === 0 ? (
            <div className="px-3 py-2.5 text-[12px] text-[#687082]">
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
                          ? "bg-[#3B82F6]/15 text-[#E8EAEF]"
                          : "text-[#C7CCD8] hover:bg-white/[0.04]"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${getStateDotClass(th.state)}`}
                        />
                        <span className="font-medium truncate">{th.title}</span>
                      </div>
                      {th.git_branch && (
                        <span className="shrink-0 inline-flex items-center gap-1 font-mono text-[10.5px] text-[#687082] max-w-[130px] truncate">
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
        <div className="flex-1 min-w-[200px] flex items-center gap-1.5 rounded-lg bg-[#0B0D11] border border-white/[0.08] focus-within:border-[#3B82F6]/55 px-2.5 h-9 transition-colors">
          {targetThread && (
            <span className="shrink-0 inline-flex items-center gap-1 rounded bg-[#3B82F6]/15 border border-[#3B82F6]/35 px-1.5 py-0.5 text-[11px] font-medium text-[#93C5FD]">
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
            className="flex-1 min-w-0 bg-transparent text-[12.5px] text-[#E8EAEF] placeholder:text-[#687082] focus:outline-none disabled:opacity-50"
          />
        </div>

        {/* Right Controls: Delivery Toggle + Tier Selector + Send */}
        <div className="flex items-center gap-2 shrink-0 ml-auto">
          {/* Queue / Steer segmented toggle */}
          <div
            role="group"
            aria-label="Delivery mode"
            className="inline-flex items-center rounded-md bg-[#0B0D11] border border-white/[0.065] p-0.5 h-9"
          >
            <button
              type="button"
              onClick={() => setDelivery("queue")}
              title="Queue instruction after current tool call completes"
              className={`h-full px-2 rounded-[5px] text-[11px] font-medium transition-colors cursor-pointer ${
                delivery === "queue"
                  ? "bg-[#1C202A] text-[#E8EAEF]"
                  : "text-[#687082] hover:text-[#9AA2B1]"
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
                  ? "bg-[#1C202A] text-[#E8EAEF]"
                  : "text-[#687082] hover:text-[#9AA2B1]"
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
              className="h-9 max-w-[205px] rounded-md bg-[#161921] hover:bg-[#1C202A] border border-white/[0.065] px-2.5 text-[11.5px] font-medium text-[#E8EAEF] focus:outline-none focus:border-[#3B82F6]/60 cursor-pointer disabled:opacity-50"
            >
              {tiers.map((tier) => (
                <option key={tier.slug} value={tier.slug} className="bg-[#141720] text-[#E8EAEF]">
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
            className="h-9 px-3 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] active:bg-[#1D4ED8] text-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
