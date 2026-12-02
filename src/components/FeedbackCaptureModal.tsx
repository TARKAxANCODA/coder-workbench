import React, { useEffect, useRef, useState } from "react";
import { Bug, Lightbulb, Loader2, Sparkles, X } from "lucide-react";
import { getRecentTelemetry } from "../lib/devTelemetry";
import { useWorkbench } from "../state/store";

type FeedbackKind = "bug" | "ux" | "idea";

export const FeedbackCaptureModal: React.FC = () => {
  const {
    feedbackOpen,
    setFeedbackOpen,
    activeView,
    activeWorkspace,
    activeSwarm,
    activeThread,
    selectedFilePath,
    selectedDiffPath,
    selectedPreviewPort,
    previewsByWorkspaceId,
    pendingApprovalsByThreadId,
    sseConnected,
    pushToast,
  } = useWorkbench();

  const [kind, setKind] = useState<FeedbackKind>("ux");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!feedbackOpen) return;
    window.setTimeout(() => inputRef.current?.focus(), 20);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setFeedbackOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [feedbackOpen, setFeedbackOpen]);

  if (!feedbackOpen) return null;

  const recentTelemetry = getRecentTelemetry();
  const errorCount = recentTelemetry.filter(
    (e) => e.kind === "console_error" || e.kind === "page_error" || e.kind === "api_error",
  ).length;
  const activePreviews = activeWorkspace ? (previewsByWorkspaceId[activeWorkspace.id] ?? []) : [];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!note.trim() || saving) return;
    setSaving(true);
    try {
      const payload = {
        kind,
        note: note.trim(),
        url: window.location.href,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        context: {
          active_view: activeView,
          sse_connected: sseConnected,
          workspace_id: activeWorkspace?.id,
          workspace_name: activeWorkspace?.name,
          workspace_root: activeWorkspace?.root_path,
          swarm_id: activeSwarm?.id,
          swarm_title: activeSwarm?.title,
          thread_id: activeThread?.id,
          thread_title: activeThread?.title,
          thread_branch: activeThread?.git_branch,
          thread_state: activeThread?.state,
          selected_file: selectedFilePath,
          selected_diff: selectedDiffPath,
          selected_preview_port: selectedPreviewPort,
          discovered_previews: activePreviews,
          pending_approval_threads: Object.keys(pendingApprovalsByThreadId),
        },
        recent_telemetry: recentTelemetry,
      };

      const resp = await fetch("/__dev/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      setNote("");
      setFeedbackOpen(false);
      pushToast({
        kind: "success",
        title: "Feedback captured",
        detail: "Saved snapshot to .dev-feedback/log.jsonl with active view & thread context.",
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not save feedback",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 backdrop-blur-[1px] pt-20 px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setFeedbackOpen(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Capture live feedback"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-[460px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-[var(--shadow-popover)] overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Bug className="h-3.5 w-3.5 text-[var(--state-accent-text)]" />
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">Pin Live Feedback</span>
            <span className="kbd">⌘⇧F</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackOpen(false)}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
            aria-label="Close feedback capture"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {/* Kind pills */}
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "ux", label: "UX Polish", icon: <Sparkles className="h-3 w-3" /> },
                { id: "bug", label: "Bug", icon: <Bug className="h-3 w-3" /> },
                { id: "idea", label: "Feature Idea", icon: <Lightbulb className="h-3 w-3" /> },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKind(opt.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  kind === opt.id
                    ? "border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] text-[var(--state-accent-text)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-inset)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>

          {/* Note */}
          <textarea
            ref={inputRef}
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && note.trim()) {
                e.preventDefault();
                void handleSubmit(e);
              }
            }}
            placeholder="Describe what felt clunky, broke, or should work differently here..."
            className="w-full resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--state-accent-border)] focus:outline-none"
          />

          {/* Auto-captured context strip */}
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-3 py-2 font-mono text-[10.5px] text-[var(--text-secondary)] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">
                view:<span className="text-[var(--text-primary)]">{activeView}</span>
                {activeWorkspace ? ` · space:${activeWorkspace.name}` : ""}
                {activeThread ? ` · ${activeThread.git_branch || activeThread.title}` : ""}
              </span>
              {selectedPreviewPort && (
                <span className="shrink-0 text-[var(--state-accent-text)]">:{selectedPreviewPort}</span>
              )}
            </div>
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>Saves to .dev-feedback/log.jsonl</span>
              <span className={errorCount > 0 ? "text-[var(--state-warn)]" : ""}>
                {errorCount} recent {errorCount === 1 ? "error" : "errors"} attached
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setFeedbackOpen(false)}
              className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!note.trim() || saving}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[var(--accent-cobalt)] px-3 text-[11.5px] font-medium text-white hover:bg-[var(--accent-cobalt-hover)] disabled:opacity-45"
            >
              {saving && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Save Snapshot</span>
              <span className="font-mono text-[10px] opacity-75">⌘↵</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
