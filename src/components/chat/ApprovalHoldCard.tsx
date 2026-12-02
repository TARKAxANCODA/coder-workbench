import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Edit3,
  Hash,
  Loader2,
  OctagonX,
  ShieldAlert,
  Terminal,
  X,
} from "lucide-react";
import { extractBashCommandPrefix } from "../../lib/events";
import type { ApprovalDecision, PendingApproval } from "../../lib/types";
import { useWorkbench } from "../../state/store";

export interface ApprovalHoldCardProps {
  threadId: string;
  runId: string;
  approvals: PendingApproval[];
  onAborted?: () => void;
}

function formatCountdown(expiresAtIso: string, nowMs: number): { label: string; expired: boolean } | null {
  if (!expiresAtIso) return null;
  const target = Date.parse(expiresAtIso);
  if (Number.isNaN(target)) return null;
  const diffSec = Math.floor((target - nowMs) / 1000);
  if (diffSec <= 0) {
    return { label: "Expired", expired: true };
  }
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) {
    return { label: `${hrs}h ${String(mins).padStart(2, "0")}m`, expired: false };
  }
  if (mins > 0) {
    return { label: `${mins}m ${String(secs).padStart(2, "0")}s`, expired: false };
  }
  return { label: `${secs}s`, expired: false };
}

interface SingleApprovalCardProps {
  threadId: string;
  runId: string;
  approval: PendingApproval;
  nowMs: number;
  onAborted?: () => void;
}

const SingleApprovalCard: React.FC<SingleApprovalCardProps> = ({
  threadId,
  runId,
  approval,
  nowMs,
  onAborted,
}) => {
  const { api, resolveApproval, pushToast } = useWorkbench();
  const [mode, setMode] = useState<"default" | "edit" | "deny">("default");
  const [editJson, setEditJson] = useState<string>(() => JSON.stringify(approval.args ?? {}, null, 2));
  const [denyReason, setDenyReason] = useState("");
  const [submitting, setSubmitting] = useState<
    "approve" | "approve_workspace" | "approve_always" | "edit" | "deny" | "abort" | null
  >(null);
  const [copied, setCopied] = useState(false);

  const effectiveRunId = approval.run_id || runId;

  // Reset editor if call_id changes
  useEffect(() => {
    setEditJson(JSON.stringify(approval.args ?? {}, null, 2));
    setDenyReason("");
    setMode("default");
  }, [approval.call_id, approval.args]);

  const countdown = useMemo(
    () => formatCountdown(approval.expires_at, nowMs),
    [approval.expires_at, nowMs],
  );

  const parsedEdit = useMemo((): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } => {
    try {
      const parsed: unknown = JSON.parse(editJson);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return { ok: false, error: "Arguments must be a JSON object ({ ... })." };
      }
      return { ok: true, value: parsed as Record<string, unknown> };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid JSON syntax",
      };
    }
  }, [editJson]);

  const primaryCommand = useMemo(() => {
    const cmd = approval.args?.command;
    return typeof cmd === "string" && cmd.trim().length > 0 ? cmd : null;
  }, [approval.args]);

  const extraArgs = useMemo(() => {
    if (!primaryCommand) return approval.args ?? {};
    const rest: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(approval.args ?? {})) {
      if (k !== "command") rest[k] = v;
    }
    return rest;
  }, [approval.args, primaryCommand]);

  const formattedArgs = useMemo(() => JSON.stringify(approval.args ?? {}, null, 2), [approval.args]);

  const hasTaintWarning =
    (approval.wrote && approval.wrote.length > 0) ||
    Boolean(approval.wrote_incomplete) ||
    Boolean(approval.shared_workspace);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(primaryCommand ?? formattedArgs);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const commandPrefix = useMemo(
    () => (approval.tool === "bash" ? extractBashCommandPrefix(approval.args) : ""),
    [approval.tool, approval.args],
  );

  const submitDecision = async (
    decision: ApprovalDecision,
    action: "approve" | "approve_workspace" | "approve_always" | "edit" | "deny",
  ) => {
    if (!effectiveRunId) {
      pushToast({
        kind: "error",
        title: "Missing run identifier",
        detail: "Cannot submit approval because the run ID is unavailable.",
      });
      return;
    }
    setSubmitting(action);
    try {
      await resolveApproval(threadId, effectiveRunId, [decision]);
    } catch {
      // Store already pushes toast
    } finally {
      setSubmitting(null);
    }
  };

  const handleApprove = (scope: "once" | "workspace" | "always" = "once") => {
    const action =
      scope === "workspace"
        ? "approve_workspace"
        : scope === "always"
          ? "approve_always"
          : "approve";
    void submitDecision(
      {
        call_id: approval.call_id,
        decision: "approve",
        args_hash: approval.args_hash,
        ...(scope !== "once"
          ? {
              scope,
              tool: approval.tool,
              ...(commandPrefix ? { command_prefix: commandPrefix } : {}),
            }
          : {}),
      },
      action,
    );
  };

  const handleSubmitEdit = () => {
    if (!parsedEdit.ok) return;
    void submitDecision(
      {
        call_id: approval.call_id,
        decision: "edit",
        args_hash: approval.args_hash,
        args: parsedEdit.value,
      },
      "edit",
    );
  };

  const handleConfirmDeny = () => {
    const reason = denyReason.trim();
    void submitDecision(
      {
        call_id: approval.call_id,
        decision: "deny",
        args_hash: approval.args_hash,
        ...(reason ? { reason } : {}),
      },
      "deny",
    );
  };

  const handleAbort = async () => {
    if (!api || !effectiveRunId) return;
    setSubmitting("abort");
    try {
      await api.abortRun(effectiveRunId);
      pushToast({
        kind: "info",
        title: "Abort requested",
        detail: `Terminating run ${effectiveRunId.slice(0, 10)}`,
      });
      onAborted?.();
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to abort run",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSubmitting(null);
    }
  };

  const busy = submitting !== null;

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)]">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--state-warn)]" />
          <span className="truncate text-xs font-semibold tracking-tight text-[var(--state-warn-text)]">
            Approval Required
          </span>
          <span className="shrink-0 rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--state-warn-text)]">
            {approval.tool}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {countdown && (
            <span
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                countdown.expired
                  ? "border-[var(--state-err-border)] bg-[var(--state-err-bg)] text-[var(--state-err-text)]"
                  : "border-[var(--state-warn-border)] bg-[var(--bg-inset)] text-[var(--state-warn-text)]"
              }`}
              title={`Expires at ${approval.expires_at}`}
            >
              <Clock className="h-3 w-3" />
              {countdown.label}
            </span>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="space-y-2.5 p-3">
        {/* Exact command / formatted JSON arguments box */}
        <div className="relative overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)]">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-2.5 py-1">
            <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              {primaryCommand ? (
                <>
                  <Terminal className="h-3 w-3 text-[var(--text-secondary)]" />
                  <span>Command</span>
                </>
              ) : (
                <span>Arguments</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
              title="Copy arguments"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-[var(--state-ok)]" />
                  <span className="text-[var(--state-ok)]">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          {primaryCommand ? (
            <div className="space-y-2 p-2.5">
              <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all font-mono text-xs leading-relaxed text-[var(--text-primary)]">
                <span className="select-none text-[var(--text-muted)]">$ </span>
                {primaryCommand}
              </pre>
              {Object.keys(extraArgs).length > 0 && (
                <pre className="max-h-28 overflow-auto border-t border-[var(--border-hairline)] pt-2 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {JSON.stringify(extraArgs, null, 2)}
                </pre>
              )}
            </div>
          ) : (
            <pre className="max-h-52 overflow-auto p-2.5 font-mono text-xs leading-relaxed text-[var(--text-primary)]">
              {formattedArgs}
            </pre>
          )}
        </div>

        {/* SEC-39 Tainted workspace files warning */}
        {hasTaintWarning && (
          <div className="rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-2.5 py-2 text-xs">
            <div className="flex items-center gap-1.5 font-medium text-[var(--state-err-text)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--state-err)]" />
              <span>Tainted Files Modified in Workspace</span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[var(--state-err-text)]">
              This session processed outside content and modified files that this command may execute or read.
            </p>

            {approval.wrote && approval.wrote.length > 0 && (
              <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto rounded border border-[var(--state-err-border)] bg-[var(--bg-inset)] p-1.5">
                {approval.wrote.map((w, idx) => (
                  <li
                    key={`${w.path}_${idx}`}
                    className="flex items-center justify-between gap-2 px-1 py-0.5 font-mono text-[11px]"
                  >
                    <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]" title={w.path}>
                      {w.path}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {w.link && (
                        <span className="rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1 py-[1px] text-[9px] uppercase text-[var(--state-warn-text)]">
                          link
                        </span>
                      )}
                      <span
                        className={`rounded border px-1.5 py-[1px] text-[10px] uppercase ${
                          w.how === "write"
                            ? "border-[var(--state-err-border)] bg-[var(--state-err-bg)] text-[var(--state-err-text)]"
                            : "border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn-text)]"
                        }`}
                      >
                        {w.how}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {typeof approval.wrote_more === "number" && approval.wrote_more > 0 && (
              <div className="mt-1.5 font-mono text-[11px] text-[var(--state-warn-text)]">
                +{approval.wrote_more} more modified file{approval.wrote_more === 1 ? "" : "s"}
              </div>
            )}

            {approval.wrote_incomplete && (
              <div className="mt-1.5 text-[11px] font-medium text-[var(--state-err-text)]">
                Warning: File list is incomplete — treat every workspace file as potentially modified.
              </div>
            )}

            {approval.shared_workspace && (
              <div className="mt-1 text-[11px] text-[var(--state-warn-text)]">
                Shared workspace: other concurrent sessions may also have modified files here.
              </div>
            )}
          </div>
        )}

        {/* Verification metadata row */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
          <span
            className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)]"
            title={`Verified args_hash: ${approval.args_hash}`}
          >
            <Hash className="h-2.5 w-2.5 text-[var(--text-muted)]" />
            <span>{approval.args_hash.slice(0, 12)}</span>
          </span>
          <span className="font-mono text-[10px] text-[var(--text-muted)]">
            call {approval.call_id.slice(0, 12)}
          </span>
        </div>

        {/* Inline Edit Args editor */}
        {mode === "edit" && (
          <div className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--text-primary)]">Edit Tool Arguments (JSON)</span>
              <button
                type="button"
                onClick={() => {
                  setEditJson(JSON.stringify(approval.args ?? {}, null, 2));
                  setMode("default");
                }}
                className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
            </div>
            <textarea
              value={editJson}
              onChange={(e) => setEditJson(e.target.value)}
              rows={6}
              spellCheck={false}
              className="w-full resize-y rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-cobalt)] focus:outline-none"
            />
            {!parsedEdit.ok && (
              <div className="font-mono text-[11px] text-[var(--state-err)]">{parsedEdit.error}</div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setMode("default")}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !parsedEdit.ok}
                onClick={handleSubmitEdit}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--state-ok)] px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-[var(--state-ok)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitting === "edit" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Submit Edited Approval
              </button>
            </div>
          </div>
        )}

        {/* Inline Deny Reason box */}
        {mode === "deny" && (
          <div className="space-y-2 rounded-md border border-[var(--state-err-border)] bg-[var(--bg-inset)] p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--state-err-text)]">Deny Tool Call</span>
              <button
                type="button"
                onClick={() => setMode("default")}
                className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
            </div>
            <input
              type="text"
              value={denyReason}
              onChange={(e) => setDenyReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) {
                  e.preventDefault();
                  handleConfirmDeny();
                } else if (e.key === "Escape") {
                  setMode("default");
                }
              }}
              placeholder="Optional reason for the agent (e.g. run unit tests only, skip push)..."
              autoFocus
              className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:border-red-400/60 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setMode("default")}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDeny}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-2.5 py-1 text-xs font-medium text-[var(--state-err-text)] transition-colors hover:bg-[var(--state-err-bg)] disabled:opacity-50"
              >
                {submitting === "deny" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <X className="h-3.5 w-3.5" />
                )}
                Confirm Deny
              </button>
            </div>
          </div>
        )}

        {/* Primary Action Row */}
        <div className="space-y-1.5 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleApprove("once")}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--state-ok)] px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--state-ok)] active:bg-[#15803D] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting === "approve" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Allow Once
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => handleApprove("workspace")}
              title={
                commandPrefix
                  ? `Allow "${commandPrefix}" in this project without asking again`
                  : `Allow ${approval.tool} in this project without asking again`
              }
              className="inline-flex items-center gap-1 rounded-md border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-2 py-1.5 text-[11.5px] font-medium text-[var(--state-ok-text)] transition-colors hover:bg-[var(--state-ok-bg)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting === "approve_workspace" && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Allow for Project</span>
              {commandPrefix && (
                <span className="font-mono text-[10px] text-[var(--state-ok-text)]/75">({commandPrefix})</span>
              )}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => handleApprove("always")}
              title={
                commandPrefix
                  ? `Always allow "${commandPrefix}" across all your projects (bounded by group admin deny rules)`
                  : `Always allow ${approval.tool} across all your projects`
              }
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting === "approve_always" && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Always Allow</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setMode((m) => (m === "edit" ? "default" : "edit"))}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                  mode === "edit"
                    ? "border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Edit3 className="h-3 w-3" />
                Edit Args
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => setMode((m) => (m === "deny" ? "default" : "deny"))}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                  mode === "deny"
                    ? "border-[var(--state-err-border)] bg-[var(--state-err-bg)] text-[var(--state-err-text)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--state-err-border)] hover:bg-[var(--state-err-bg)] hover:text-[var(--state-err-text)]"
                }`}
              >
                <X className="h-3 w-3" />
                Deny
              </button>
            </div>

            <button
              type="button"
              disabled={busy || !api || !effectiveRunId}
              onClick={() => void handleAbort()}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--state-err-text)] transition-colors hover:bg-[var(--state-err-bg)] hover:text-[var(--state-err-text)] disabled:cursor-not-allowed disabled:opacity-40"
              title="Abort this agent run immediately"
            >
              {submitting === "abort" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <OctagonX className="h-3 w-3" />
              )}
              Abort Run
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ApprovalHoldCard: React.FC<ApprovalHoldCardProps> = ({
  threadId,
  runId,
  approvals,
  onAborted,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const hasExpiry = approvals.some((a) => Boolean(a.expires_at));

  useEffect(() => {
    if (!hasExpiry) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasExpiry]);

  if (approvals.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2.5 pt-1" role="region" aria-label="Pending tool approvals">
      {approvals.map((approval) => (
        <SingleApprovalCard
          key={approval.call_id}
          threadId={threadId}
          runId={runId}
          approval={approval}
          nowMs={nowMs}
          onAborted={onAborted}
        />
      ))}
    </div>
  );
};
