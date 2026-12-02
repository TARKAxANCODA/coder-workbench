import React, { useEffect, useRef, useState } from "react";
import { CornerDownLeft, Loader2, Pencil, Sparkles, X, Zap, Clock } from "lucide-react";
import { useWorkbench } from "../../state/store";

export interface InlineEditSelection {
  filePath: string;
  startLine: number;
  endLine: number;
  selectedText: string;
  language?: string;
}

export interface InlineAiEditPopoverProps {
  open: boolean;
  selection: InlineEditSelection | null;
  anchorPosition?: { top: number; left: number } | null;
  onClose: () => void;
  onSubmitted?: () => void;
}

function getBasename(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx >= 0 ? filePath.slice(idx + 1) : filePath;
}

export const InlineAiEditPopover: React.FC<InlineAiEditPopoverProps> = ({
  open,
  selection,
  anchorPosition,
  onClose,
  onSubmitted,
}) => {
  const { activeThread, dispatchPrompt, pushToast } = useWorkbench();

  const [instruction, setInstruction] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [delivery, setDelivery] = useState<"steer" | "queue">("queue");

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isThreadRunning = activeThread?.state === "working";

  // Reset state & autofocus when opened
  useEffect(() => {
    if (!open) return;
    setInstruction("");
    setSubmitting(false);
    setDelivery(isThreadRunning ? "steer" : "queue");
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open, isThreadRunning]);

  // Close on Escape or outside click
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("mousedown", handleMouseDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("mousedown", handleMouseDown);
    };
  }, [open, onClose]);

  if (!open || !selection) return null;

  const lineRange =
    selection.startLine === selection.endLine
      ? `L${selection.startLine}`
      : `L${selection.startLine}–L${selection.endLine}`;
  const lineCount = Math.max(1, selection.endLine - selection.startLine + 1);
  const basename = getBasename(selection.filePath);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = instruction.trim();
    if (!trimmed || submitting) return;

    if (!activeThread) {
      pushToast({
        kind: "warning",
        title: "No active agent thread",
        detail: "Select or create a thread before running an inline AI edit.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const lang = selection.language || "";
      const snippet = selection.selectedText.trim();
      const maxSnippetChars = 4000;
      const clippedSnippet =
        snippet.length > maxSnippetChars
          ? `${snippet.slice(0, maxSnippetChars)}\n/* ... truncated ... */`
          : snippet;

      const structuredPrompt = [
        `Inline edit request for \`${selection.filePath}\` (${lineRange}):`,
        trimmed,
        clippedSnippet
          ? `\nSelected code (${lineRange}):\n\`\`\`${lang}\n${clippedSnippet}\n\`\`\``
          : "",
        `\nApply this targeted change directly in \`${selection.filePath}\` while preserving surrounding code and style.`,
      ]
        .filter(Boolean)
        .join("\n");

      const effectiveDelivery = isThreadRunning ? delivery : "queue";
      const res = await dispatchPrompt(activeThread.id, structuredPrompt, {
        delivery: effectiveDelivery,
      });

      if (res) {
        pushToast({
          kind: "success",
          title: effectiveDelivery === "steer" ? "Inline edit steered to agent" : "Inline edit queued",
          detail: `${basename} (${lineRange}) → ${activeThread.title}`,
        });
        onSubmitted?.();
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Position near Monaco cursor if anchor coordinates provided, otherwise centered upper-stage
  const style: React.CSSProperties = anchorPosition
    ? {
        top: `${Math.max(16, anchorPosition.top)}px`,
        left: `${Math.max(16, anchorPosition.left)}px`,
      }
    : {
        top: "56px",
        left: "50%",
        transform: "translateX(-50%)",
      };

  return (
    <div
      ref={containerRef}
      style={style}
      role="dialog"
      aria-label="Inline AI Edit"
      className="absolute z-40 w-[460px] max-w-[calc(100%-32px)] rounded-lg border border-blue-500/40 bg-[var(--bg-elevated)] shadow-xl"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Pencil className="h-3.5 w-3.5 shrink-0 text-[var(--state-accent-text)]" />
          <span className="text-[12px] font-medium text-[var(--text-primary)]">Inline AI Edit</span>
          <span
            className="min-w-0 truncate rounded bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]"
            title={`${selection.filePath} (${lineRange})`}
          >
            {basename} · {lineRange}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <kbd className="kbd">⌘K</kbd>
          <button
            type="button"
            onClick={onClose}
            className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
            aria-label="Close inline edit"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Prompt Input Form */}
      <form onSubmit={(e) => void handleSubmit(e)} className="p-2.5">
        <div className="relative flex items-center">
          <input
            ref={inputRef}
            type="text"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            disabled={submitting || !activeThread}
            placeholder="Add NPR currency formatter & loading spinner..."
            className="h-9 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] pr-20 pl-3 text-[12.5px] text-[var(--text-primary)] placeholder-[#5B6375] transition-colors focus:border-blue-500/55 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={submitting || !instruction.trim() || !activeThread}
            className="absolute right-1.5 inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-cobalt)] px-2 text-[11px] font-medium text-white transition-colors hover:bg-[var(--accent-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <>
                <span>Apply</span>
                <CornerDownLeft className="h-3 w-3" />
              </>
            )}
          </button>
        </div>

        {/* Context & Delivery Footer */}
        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
          <div className="flex min-w-0 items-center gap-2">
            {activeThread ? (
              <span className="inline-flex min-w-0 items-center gap-1 truncate text-[var(--text-secondary)]">
                <Sparkles className="h-3 w-3 shrink-0 text-[var(--state-accent-text)]" />
                <span className="truncate">{activeThread.title}</span>
              </span>
            ) : (
              <span className="text-[var(--state-warn-text)]">Select an agent thread to dispatch edits</span>
            )}
            <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
              {lineCount} {lineCount === 1 ? "line" : "lines"}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isThreadRunning && (
              <div className="flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setDelivery("steer")}
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors ${
                    delivery === "steer"
                      ? "bg-[var(--state-accent-bg)] text-[var(--state-accent-text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                  title="Inject into the currently running turn immediately"
                >
                  <Zap className="h-2.5 w-2.5" />
                  Steer
                </button>
                <button
                  type="button"
                  onClick={() => setDelivery("queue")}
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors ${
                    delivery === "queue"
                      ? "bg-[var(--hover-wash-strong)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                  title="Queue after current turn completes"
                >
                  <Clock className="h-2.5 w-2.5" />
                  Queue
                </button>
              </div>
            )}
            <span className="text-[10px] text-[var(--text-muted)]">Esc to close</span>
          </div>
        </div>
      </form>
    </div>
  );
};
