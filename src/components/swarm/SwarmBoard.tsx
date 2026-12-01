import React, { useState } from "react";
import { ArrowRight, Loader2, Send } from "lucide-react";
import { formatRelativeTime } from "../../lib/format";
import type { SwarmMessage, SwarmMessageKind } from "../../lib/types";

export interface SwarmBoardProps {
  messages: SwarmMessage[];
  onPostNote: (body: string) => Promise<void>;
}

const KIND_STYLE: Record<
  SwarmMessageKind,
  { dot: string; label: string; textClass: string }
> = {
  assignment: {
    dot: "bg-[#3B82F6]",
    label: "assignment",
    textClass: "text-[#60A5FA]",
  },
  handoff: {
    dot: "bg-[#818CF8]",
    label: "handoff",
    textClass: "text-[#818CF8]",
  },
  broadcast: {
    dot: "bg-[#E8EAEF]",
    label: "broadcast",
    textClass: "text-[#C7CCD8]",
  },
  approval: {
    dot: "bg-[#F59E0B]",
    label: "approval",
    textClass: "text-[#F59E0B]",
  },
  merge: {
    dot: "bg-[#22C55E]",
    label: "merge",
    textClass: "text-[#22C55E]",
  },
  note: {
    dot: "bg-[#687082]",
    label: "note",
    textClass: "text-[#9AA2B1]",
  },
};

export const SwarmBoard: React.FC<SwarmBoardProps> = ({ messages, onPostNote }) => {
  const [noteBody, setNoteBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = noteBody.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onPostNote(trimmed);
      setNoteBody("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Swarm board"
      className="rounded-[10px] bg-[#0F1116] border border-white/[0.065] flex flex-col min-w-0 overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-white/[0.065]">
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#9AA2B1]">
          Swarm Board
        </span>
        <span className="font-mono tabular-nums text-[10.5px] text-[#687082]">
          {messages.length} {messages.length === 1 ? "event" : "events"}
        </span>
      </div>

      <div className="max-h-[320px] min-h-[140px] overflow-y-auto px-3.5 py-3">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <p className="text-[12px] text-[#687082]">
              No coordination events posted yet.
            </p>
            <p className="mt-1 text-[11px] text-[#4B5263]">
              Assignments, handoffs, approvals, and notes stream here live.
            </p>
          </div>
        ) : (
          <ol className="relative space-y-3 before:absolute before:left-[3.5px] before:top-2 before:bottom-2 before:w-px before:bg-white/[0.07]">
            {messages.map((msg) => {
              const style = KIND_STYLE[msg.kind] ?? KIND_STYLE.note;
              return (
                <li key={msg.id} className="relative pl-4 min-w-0">
                  <span
                    className={`absolute left-0 top-[5px] h-2 w-2 rounded-full ring-2 ring-[#0F1116] ${style.dot}`}
                    title={style.label}
                  />
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-1 min-w-0 text-[12px]">
                      <span className="font-medium text-[#E8EAEF] truncate">
                        {msg.sender || "Coordinator"}
                      </span>
                      {msg.recipient && (
                        <>
                          <ArrowRight className="h-3 w-3 shrink-0 text-[#687082]" />
                          <span className="font-medium text-[#C7CCD8] truncate">
                            {msg.recipient}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] font-mono uppercase tracking-wide ${style.textClass}`}
                      >
                        {style.label}
                      </span>
                      <span className="font-mono tabular-nums text-[10.5px] text-[#687082]">
                        {formatRelativeTime(msg.created_at)}
                      </span>
                    </div>
                  </div>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-[#9AA2B1] break-words whitespace-pre-wrap">
                    {msg.body}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex items-center gap-1.5 px-2.5 py-2 border-t border-white/[0.065] bg-[#0B0D11]"
      >
        <input
          type="text"
          value={noteBody}
          onChange={(e) => setNoteBody(e.target.value)}
          placeholder="Post note to board..."
          disabled={submitting}
          className="flex-1 min-w-0 bg-transparent text-[12px] text-[#E8EAEF] placeholder:text-[#687082] focus:outline-none px-1.5 py-1"
        />
        <button
          type="submit"
          disabled={!noteBody.trim() || submitting}
          title="Post note to swarm board"
          className="h-7 w-7 shrink-0 rounded-md bg-[#161921] hover:bg-[#1C202A] border border-white/[0.065] text-[#9AA2B1] hover:text-[#E8EAEF] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
        </button>
      </form>
    </section>
  );
};
