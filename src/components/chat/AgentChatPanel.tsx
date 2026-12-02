import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  GitBranch,
  Loader2,
  OctagonX,
  PanelRightClose,
  Plus,
  WifiOff,
  X,
} from "lucide-react";
import { getBrandName } from "../../config/brand";
import { extractLatestPlan, extractPendingApprovals } from "../../lib/events";
import { connectSSE } from "../../lib/sse";
import type { LiveEvent, StartRunResult, ThreadState } from "../../lib/types";
import { useWorkbench } from "../../state/store";
import { Composer } from "./Composer";
import {
  EventTimeline,
  type OptimisticUserMessage,
  type StreamingAssistantBuffer,
  type StreamingToolOutputBuffer,
} from "./EventTimeline";
import { PlanProgressBar } from "./PlanProgressBar";

const MAX_TOOL_STREAM_CHARS = 160_000;

function appendBounded(prev: string, chunk: string): string {
  const combined = prev + chunk;
  if (combined.length <= MAX_TOOL_STREAM_CHARS) {
    return combined;
  }
  const marker = "[...earlier output truncated...]\n";
  return marker + combined.slice(combined.length - (MAX_TOOL_STREAM_CHARS - marker.length));
}

function getThreadStateDotClass(state: ThreadState): string {
  switch (state) {
    case "working":
      return "bg-[var(--state-ok)] animate-pulse-dot";
    case "waiting_approval":
      return "bg-[var(--state-warn)] animate-pulse-dot";
    case "waiting_user":
      return "bg-[var(--state-info)] animate-pulse-dot";
    case "completed":
      return "bg-[var(--state-ok)]";
    case "failed":
    case "budget_blocked":
      return "bg-[var(--state-err)]";
    case "idle":
    default:
      return "bg-[var(--text-muted)]";
  }
}

function getThreadStateLabel(state: ThreadState): string {
  switch (state) {
    case "working":
      return "Working";
    case "waiting_approval":
      return "Approval required";
    case "waiting_user":
      return "Waiting for answer";
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
    case "budget_blocked":
      return "Budget limit reached";
    case "idle":
    default:
      return "Idle";
  }
}

type StreamStatus = "connecting" | "live" | "reconnecting" | "disconnected";

export const AgentChatPanel: React.FC = () => {
  const {
    api,
    me,
    activeThread,
    workspaces,
    toggleChat,
    openRunnerModal,
    pendingApprovalsByThreadId,
    setThreadPendingApprovals,
    dispatchPrompt,
    lastDowngradeNotice,
    clearDowngradeNotice,
    pushToast,
  } = useWorkbench();

  const activeThreadId = activeThread?.id ?? null;

  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [streamingAssistant, setStreamingAssistant] = useState<
    Record<string, StreamingAssistantBuffer>
  >({});
  const [streamingToolOutputs, setStreamingToolOutputs] = useState<
    Record<string, StreamingToolOutputBuffer>
  >({});
  const [optimisticMessages, setOptimisticMessages] = useState<OptimisticUserMessage[]>([]);
  const [latestRunId, setLatestRunId] = useState<string>("");
  const [streamStatus, setStreamStatus] = useState<StreamStatus>("disconnected");
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isAborting, setIsAborting] = useState(false);

  const seenSeqsRef = useRef<Set<number>>(new Set());
  const hasOpenedRef = useRef(false);

  // Connect live to GET /v1/threads/{id}/stream?after_seq=N whenever activeThreadId changes
  useEffect(() => {
    seenSeqsRef.current = new Set();
    hasOpenedRef.current = false;
    setEvents([]);
    setStreamingAssistant({});
    setStreamingToolOutputs({});
    setOptimisticMessages([]);
    setLatestRunId("");
    setStreamError(null);

    if (!api || !activeThreadId) {
      setStreamStatus("disconnected");
      setIsLoadingHistory(false);
      return;
    }

    setStreamStatus("connecting");
    setIsLoadingHistory(true);

    const stop = connectSSE({
      url: `${api.baseUrl}/v1/threads/${encodeURIComponent(activeThreadId)}/stream?after_seq=0`,
      getUrl: (seq) =>
        `${api.baseUrl}/v1/threads/${encodeURIComponent(activeThreadId)}/stream?after_seq=${seq}`,
      initialSeq: 0,
      token: api.token,
      onOpen: () => {
        hasOpenedRef.current = true;
        setStreamStatus("live");
        setStreamError(null);
        setIsLoadingHistory(false);
      },
      onError: (err) => {
        setStreamStatus("reconnecting");
        setStreamError(err.message);
        setIsLoadingHistory(false);
      },
      onMessage: (msg) => {
        let ev: LiveEvent;
        try {
          ev = JSON.parse(msg.data) as LiveEvent;
        } catch {
          return;
        }

        if (ev.run_id) {
          setLatestRunId((prev) => (prev === ev.run_id ? prev : ev.run_id));
        }

        // Ephemeral streaming assistant delta
        if (ev.kind === "assistant_delta") {
          const runKey = ev.run_id || "__active__";
          const contentChunk = typeof ev.content === "string" ? ev.content : "";
          const reasoningChunk = typeof ev.reasoning === "string" ? ev.reasoning : "";
          if (!contentChunk && !reasoningChunk) return;

          setStreamingAssistant((prev) => {
            const existing = prev[runKey];
            return {
              ...prev,
              [runKey]: {
                runId: runKey,
                content: (existing?.content ?? "") + contentChunk,
                reasoning: (existing?.reasoning ?? "") + reasoningChunk,
                updatedAt: ev.created_at || new Date().toISOString(),
              },
            };
          });
          return;
        }

        // Ephemeral streaming tool output (stdout / stderr)
        if (ev.kind === "tool_output") {
          const callId = ev.call_id;
          const chunk = typeof ev.content === "string" ? ev.content : "";
          if (!callId || !chunk) return;
          const streamName = ev.stream === "stderr" ? "stderr" : "stdout";

          setStreamingToolOutputs((prev) => {
            const curr = prev[callId] ?? { stdout: "", stderr: "" };
            return {
              ...prev,
              [callId]: {
                stdout: streamName === "stdout" ? appendBounded(curr.stdout, chunk) : curr.stdout,
                stderr: streamName === "stderr" ? appendBounded(curr.stderr, chunk) : curr.stderr,
              },
            };
          });
          return;
        }

        // Durable events: deduplicate strictly by seq so reconnect replays never duplicate entries
        if (typeof ev.seq === "number" && ev.seq > 0) {
          if (seenSeqsRef.current.has(ev.seq)) {
            return;
          }
          seenSeqsRef.current.add(ev.seq);
        }

        setEvents((prev) => {
          const last = prev[prev.length - 1];
          if (!last || !ev.seq || !last.seq || ev.seq > last.seq) {
            return [...prev, ev];
          }
          const next = [...prev, ev];
          next.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
          return next;
        });

        // Clear ephemeral assistant streaming buffer once durable message or run completion arrives
        if (ev.kind === "assistant_message" || ev.kind === "run_finished") {
          const runKey = ev.run_id || "__active__";
          setStreamingAssistant((prev) => {
            if (!(runKey in prev) && !("__active__" in prev)) return prev;
            const next = { ...prev };
            delete next[runKey];
            delete next.__active__;
            return next;
          });
        }
      },
    });

    return () => {
      stop();
    };
  }, [api, activeThreadId]);

  // Extract PendingApprovals & latest PlanData from durable events
  const extractedApprovals = useMemo(() => extractPendingApprovals(events), [events]);
  const latestPlan = useMemo(() => extractLatestPlan(events), [events]);
  const hasApprovalLifecycleEvents = useMemo(
    () =>
      events.some(
        (ev) =>
          ev.kind === "approval_requested" ||
          ev.kind === "approval_resolved" ||
          ev.kind === "run_finished",
      ),
    [events],
  );

  // Sync extracted pending approvals into shared store
  useEffect(() => {
    if (!activeThreadId) return;
    if (extractedApprovals.approvals.length > 0) {
      setThreadPendingApprovals(
        activeThreadId,
        extractedApprovals.runId,
        extractedApprovals.approvals,
      );
      return;
    }
    // Only clear store approvals once we actually have approval/run lifecycle events or thread isn't waiting
    if (hasApprovalLifecycleEvents || (hasOpenedRef.current && activeThread?.state !== "waiting_approval")) {
      setThreadPendingApprovals(activeThreadId, extractedApprovals.runId, []);
    }
  }, [
    activeThreadId,
    activeThread?.state,
    extractedApprovals,
    hasApprovalLifecycleEvents,
    setThreadPendingApprovals,
  ]);

  // Resolve effective pending approvals (prefer live stream, fall back to store hydration during connect)
  const storePending = activeThreadId ? pendingApprovalsByThreadId[activeThreadId] : undefined;
  const effectiveApprovals =
    extractedApprovals.approvals.length > 0
      ? extractedApprovals.approvals
      : activeThread?.state === "waiting_approval" && storePending?.approvals.length
        ? storePending.approvals
        : [];
  const effectiveApprovalRunId =
    extractedApprovals.runId || storePending?.runId || latestRunId;

  const activeRunId = effectiveApprovalRunId || latestRunId;

  const activeWorkspace = useMemo(
    () =>
      activeThread
        ? workspaces.find((w) => w.id === activeThread.workspace_id) ?? null
        : null,
    [workspaces, activeThread],
  );

  const handleOptimisticSend = useCallback((msg: OptimisticUserMessage) => {
    setOptimisticMessages((prev) => [...prev.slice(-15), msg]);
  }, []);

  const handleRunStarted = useCallback((res: StartRunResult) => {
    if (res.run_id) {
      setLatestRunId(res.run_id);
    }
  }, []);

  const handleQuickReply = useCallback(
    async (answer: string) => {
      if (!activeThread) return;
      const trimmed = answer.trim();
      if (!trimmed) return;
      handleOptimisticSend({
        id: `ans_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        prompt: trimmed,
        delivery: "queue",
        createdAt: new Date().toISOString(),
      });
      const res = await dispatchPrompt(activeThread.id, trimmed, {
        delivery: "queue",
        tierSlug: activeThread.selected_tier_slug || undefined,
        modelId: activeThread.selected_model || undefined,
      });
      if (res) {
        handleRunStarted(res);
      }
    },
    [activeThread, dispatchPrompt, handleOptimisticSend, handleRunStarted],
  );

  const handleAbort = async () => {
    if (!api || !activeRunId || isAborting) return;
    setIsAborting(true);
    try {
      await api.abortRun(activeRunId);
      pushToast({
        kind: "info",
        title: "Abort requested",
        detail: `Stopping run ${activeRunId.slice(0, 10)}`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to abort run",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsAborting(false);
    }
  };

  // Empty state when no thread is selected
  if (!activeThread) {
    return (
      <section className="flex h-full w-full flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
        <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-3">
          <div className="flex min-w-0 items-center gap-2">
            <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <span className="truncate text-xs font-semibold text-[var(--text-primary)]">Agent</span>
          </div>
          <button
            type="button"
            onClick={toggleChat}
            title="Collapse agent panel"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
          >
            <PanelRightClose className="h-3.5 w-3.5" />
          </button>
        </header>

        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)]">
            <Bot className="h-5 w-5 text-[var(--text-muted)]" />
          </div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">No thread selected</h2>
          <p className="mt-1 max-w-[260px] text-xs leading-relaxed text-[var(--text-muted)]">
            Select a thread from the sidebar or launch a new isolated agent thread in{" "}
            {getBrandName(me?.tenant.name)}.
          </p>
          <button
            type="button"
            onClick={() => openRunnerModal("thread")}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-cobalt)] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-cobalt-hover)]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Agent Thread</span>
          </button>
        </div>
      </section>
    );
  }

  const canAbort =
    (activeThread.state === "working" || activeThread.state === "waiting_approval") &&
    Boolean(activeRunId);
  const showDowngradeBanner = lastDowngradeNotice?.threadId === activeThread.id;
  const runnerOffline = activeWorkspace?.runner_status === "offline";
  const tierModelChip = activeThread.selected_model || activeThread.selected_tier_slug;

  const streamDotClass =
    streamStatus === "live"
      ? "bg-[var(--state-ok)]"
      : streamStatus === "connecting" || streamStatus === "reconnecting"
        ? "bg-[var(--state-warn)] animate-pulse-dot"
        : "bg-[var(--text-muted)]";

  const streamTooltip =
    streamStatus === "live"
      ? "Thread SSE stream live"
      : streamStatus === "connecting"
        ? "Connecting thread stream..."
        : streamStatus === "reconnecting"
          ? `Reconnecting stream${streamError ? `: ${streamError}` : "..."}`
          : "Stream disconnected";

  return (
    <section className="flex h-full min-h-0 w-full flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
      {/* Header */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${getThreadStateDotClass(activeThread.state)}`}
            title={getThreadStateLabel(activeThread.state)}
          />
          <h2
            className="min-w-0 truncate text-xs font-semibold text-[var(--text-primary)]"
            title={activeThread.title}
          >
            {activeThread.title}
          </h2>

          {activeThread.git_branch && (
            <span
              className="hidden max-w-[115px] shrink items-center gap-1 overflow-hidden rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] sm:inline-flex"
              title={`Branch: ${activeThread.git_branch}`}
            >
              <GitBranch className="h-2.5 w-2.5 shrink-0 text-[var(--text-muted)]" />
              <span className="truncate">{activeThread.git_branch}</span>
            </span>
          )}

          {tierModelChip && (
            <span
              className="hidden max-w-[120px] shrink truncate rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] md:inline-block"
              title={`Tier: ${activeThread.selected_tier_slug}${activeThread.selected_model ? ` · Model: ${activeThread.selected_model}` : ""}`}
            >
              {tierModelChip}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Stream status indicator dot */}
          <span
            className="inline-flex h-5 w-5 items-center justify-center rounded"
            title={streamTooltip}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${streamDotClass}`} />
          </span>

          {/* Abort button when working or waiting_approval */}
          {(activeThread.state === "working" || activeThread.state === "waiting_approval") && (
            <button
              type="button"
              disabled={!canAbort || isAborting}
              onClick={() => void handleAbort()}
              title={canAbort ? "Abort active agent run" : "Waiting for run identifier..."}
              className="inline-flex h-6 items-center gap-1 rounded border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-2 text-[11px] font-medium text-[var(--state-err-text)] transition-colors hover:bg-[var(--state-err-bg)] hover:text-[var(--state-err-text)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isAborting ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <OctagonX className="h-3 w-3" />
              )}
              <span>Abort</span>
            </button>
          )}

          {/* Collapse button */}
          <button
            type="button"
            onClick={toggleChat}
            title="Collapse agent panel"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
          >
            <PanelRightClose className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Offline workspace runner notice */}
      {runnerOffline && (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-3 py-1.5 text-[11px] text-[var(--state-warn-text)]">
          <WifiOff className="h-3.5 w-3.5 shrink-0 text-[var(--state-warn)]" />
          <span className="min-w-0 flex-1 truncate">
            Workspace runner is offline. Reconnect the runner to execute new tool runs.
          </span>
        </div>
      )}

      {/* Soft-cap Auto-Downgrade Notice Banner */}
      {showDowngradeBanner && lastDowngradeNotice && (
        <div className="flex shrink-0 items-start gap-2 border-b border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-3 py-2 text-xs text-[var(--state-warn-text)]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--state-warn)]" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium text-[var(--state-warn-text)]">Auto-downgraded</span>
              <span className="rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-[1px] font-mono text-[10px] text-[var(--state-warn-text)]">
                {lastDowngradeNotice.effectiveTier}
              </span>
              {lastDowngradeNotice.effectiveModel && (
                <span className="truncate font-mono text-[10px] text-[var(--state-warn-text)]">
                  {lastDowngradeNotice.effectiveModel}
                </span>
              )}
            </div>
            <p className="text-[11px] leading-snug text-[var(--state-warn-text)]">
              {lastDowngradeNotice.reason}
            </p>
          </div>
          <button
            type="button"
            onClick={clearDowngradeNotice}
            title="Dismiss downgrade notice"
            className="shrink-0 rounded p-0.5 text-[var(--state-warn-text)] transition-colors hover:bg-[var(--state-warn-bg)] hover:text-[var(--state-warn-text)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Sticky Plan Progress Bar */}
      {latestPlan && <PlanProgressBar plan={latestPlan} />}

      {/* Scrollable Event Timeline */}
      <EventTimeline
        threadId={activeThread.id}
        events={events}
        streamingAssistant={streamingAssistant}
        streamingToolOutputs={streamingToolOutputs}
        optimisticMessages={optimisticMessages}
        pendingApprovals={effectiveApprovals}
        pendingApprovalRunId={effectiveApprovalRunId}
        isLoadingHistory={isLoadingHistory}
        threadState={activeThread.state}
        onQuickReply={handleQuickReply}
      />

      {/* Never-locked Prompt Composer & Up Next Queue */}
      <Composer
        thread={activeThread}
        onOptimisticSend={handleOptimisticSend}
        onRunStarted={handleRunStarted}
      />
    </section>
  );
};
