import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  FolderGit2,
  GitCompare,
  Loader2,
  OctagonX,
  Plus,
  WifiOff,
  Workflow,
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

export interface AgentChatPanelProps {
  diffCount?: number;
  onLaunchSwarm?: () => void;
}

export const AgentChatPanel: React.FC<AgentChatPanelProps> = ({ diffCount = 0, onLaunchSwarm }) => {
  const {
    api,
    me,
    activeView,
    setActiveView,
    activeWorkspace: storeActiveWorkspace,
    setActiveWorkspaceId,
    activeThread,
    setActiveThreadId,
    workspaces,
    runners,
    threads,
    openRunnerModal,
    pendingApprovalsByThreadId,
    setThreadPendingApprovals,
    dispatchPrompt,
    lastDowngradeNotice,
    clearDowngradeNotice,
    pushToast,
  } = useWorkbench();

  const activeThreadId = activeThread?.id ?? null;

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!switcherOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSwitcherOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [switcherOpen]);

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
      (activeThread
        ? workspaces.find((w) => w.id === activeThread.workspace_id) ?? null
        : null) ?? storeActiveWorkspace,
    [workspaces, activeThread, storeActiveWorkspace],
  );

  const workspaceThreads = useMemo(() => {
    if (!activeWorkspace) return threads;
    return threads.filter((t) => t.workspace_id === activeWorkspace.id);
  }, [threads, activeWorkspace]);

  const runnerOnlineById = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const r of runners) {
      map.set(r.id, r.status === "online");
    }
    return map;
  }, [runners]);

  const renderProjectThreadMenu = () => {
    if (!switcherOpen) return null;
    return (
      <div className="absolute left-0 top-full z-50 mt-1.5 w-[292px] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-[var(--shadow-popover)]">
        {/* Workspaces section */}
        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] p-2">
          <div className="mb-1 flex items-center justify-between px-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Project
            </span>
            <button
              type="button"
              onClick={() => {
                setSwitcherOpen(false);
                openRunnerModal("workspace");
              }}
              className="text-[10.5px] font-medium text-[var(--accent-cobalt)] hover:underline cursor-pointer"
            >
              + Add
            </button>
          </div>
          {workspaces.length === 0 ? (
            <div className="px-2 py-1.5 text-[11px] text-[var(--text-muted)]">No workspaces yet</div>
          ) : (
            <div className="space-y-0.5 max-h-32 overflow-y-auto">
              {workspaces.map((ws) => {
                const isSelected = activeWorkspace?.id === ws.id;
                const online = runnerOnlineById.get(ws.runner_id) ?? ws.runner_status === "online";
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => {
                      setActiveWorkspaceId(ws.id);
                      const firstThread = threads.find((t) => t.workspace_id === ws.id);
                      setActiveThreadId(firstThread?.id ?? null);
                      setSwitcherOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[var(--bg-surface-active)] font-semibold text-[var(--text-primary)]"
                        : "text-[var(--text-primary)] hover:bg-[var(--hover-wash)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          online ? "bg-[var(--state-ok)]" : "bg-[var(--text-faint)]"
                        }`}
                      />
                      <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      <span className="truncate">{ws.name}</span>
                    </span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-cobalt)]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Threads section */}
        <div className="p-2">
          <div className="mb-1 px-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Conversations
          </div>
          {workspaceThreads.length === 0 ? (
            <div className="px-2 py-2 text-[11px] text-[var(--text-muted)]">
              No conversations in this project yet.
            </div>
          ) : (
            <div className="max-h-48 space-y-0.5 overflow-y-auto">
              {workspaceThreads.map((t) => {
                const isSelected = t.id === activeThreadId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setActiveThreadId(t.id);
                      setSwitcherOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-primary)] hover:bg-[var(--hover-wash)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${getThreadStateDotClass(t.state)}`}
                      />
                      <span className="truncate">{t.title}</span>
                    </span>
                    {t.git_branch && (
                      <span className="max-w-[90px] shrink-0 truncate font-mono text-[10px] text-[var(--text-muted)]">
                        {t.git_branch}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div className="mt-2 flex items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2">
            <button
              type="button"
              onClick={() => {
                setSwitcherOpen(false);
                openRunnerModal("thread");
              }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-cobalt)] px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-[var(--accent-cobalt-hover)] transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Chat</span>
            </button>
            {onLaunchSwarm && (
              <button
                type="button"
                onClick={() => {
                  setSwitcherOpen(false);
                  onLaunchSwarm();
                }}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                title="Launch multi-agent swarm"
              >
                <Workflow className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Swarm</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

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
      <section className="flex h-full w-full flex-col bg-[var(--bg-canvas)]">
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-3">
          <div ref={switcherRef} className="relative min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setSwitcherOpen((v) => !v)}
              className="flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors cursor-pointer"
            >
              <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--accent-cobalt)]" />
              <span className="truncate">{activeWorkspace?.name || "Select Project"}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </button>
            {renderProjectThreadMenu()}
          </div>
          <button
            type="button"
            onClick={() => openRunnerModal("thread")}
            title="Start a new chat"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
          </button>
        </header>

        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-pane)]">
            <Bot className="h-5 w-5 text-[var(--accent-cobalt)]" />
          </div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Start building</h2>
          <p className="mt-1 max-w-[260px] text-xs leading-relaxed text-[var(--text-muted)]">
            Create a chat in{" "}
            <span className="font-medium text-[var(--text-primary)]">
              {activeWorkspace?.name || getBrandName(me?.tenant.name)}
            </span>{" "}
            to prompt edits or click elements in Live Preview.
          </p>
          <button
            type="button"
            onClick={() => openRunnerModal("thread")}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-cobalt)] px-3.5 py-2 text-xs font-medium text-white shadow-[var(--shadow-cta)] transition-colors hover:bg-[var(--accent-cobalt-hover)] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Chat</span>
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

  const streamTooltip =
    streamStatus === "connecting"
      ? "Connecting stream..."
      : streamStatus === "reconnecting"
        ? `Reconnecting stream${streamError ? `: ${streamError}` : "..."}`
        : "Stream disconnected";

  return (
    <section className="flex h-full min-h-0 w-full flex-col bg-[var(--bg-canvas)]">
      {/* Clean Aligned Header (44px) with Inline Project/Thread Switcher + Diffs Bridge */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-2.5">
        <div ref={switcherRef} className="relative min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setSwitcherOpen((v) => !v)}
            className="flex max-w-full items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-[var(--hover-wash)] cursor-pointer"
            title={`${activeWorkspace?.name ? `${activeWorkspace.name} · ` : ""}${activeThread.title}`}
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${getThreadStateDotClass(activeThread.state)}`}
              title={getThreadStateLabel(activeThread.state)}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)] leading-tight">
                  {activeThread.title}
                </span>
                {activeWorkspace && (
                  <span className="hidden sm:inline shrink-0 text-[11px] font-normal text-[var(--text-muted)] truncate max-w-[100px]">
                    · {activeWorkspace.name}
                  </span>
                )}
              </div>
            </div>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          </button>
          {renderProjectThreadMenu()}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* Show stream dot only when connecting / reconnecting / disconnected */}
          {streamStatus !== "live" && (
            <span
              className="inline-flex h-6 w-5 items-center justify-center"
              title={streamTooltip}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  streamStatus === "connecting" || streamStatus === "reconnecting"
                    ? "bg-[var(--state-warn)] animate-pulse-dot"
                    : "bg-[var(--text-muted)]"
                }`}
              />
            </span>
          )}

          {/* Subtle Bridge Pill to Diffs View whenever files have changed */}
          {diffCount > 0 && activeView !== "diffs" && (
            <button
              type="button"
              onClick={() => setActiveView("diffs")}
              title={`Review ${diffCount} modified file${diffCount === 1 ? "" : "s"} (⌘3)`}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[11px] font-semibold tabular-nums text-[var(--text-primary)] transition-colors hover:border-[var(--accent-cobalt)] hover:text-[var(--accent-cobalt)] cursor-pointer"
            >
              <GitCompare className="h-3 w-3 text-[var(--accent-cobalt)]" />
              <span>{diffCount}</span>
            </button>
          )}

          {/* Abort button when working or waiting_approval */}
          {(activeThread.state === "working" || activeThread.state === "waiting_approval") && (
            <button
              type="button"
              disabled={!canAbort || isAborting}
              onClick={() => void handleAbort()}
              title={canAbort ? "Stop active agent run" : "Waiting for run identifier..."}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-2 text-[11px] font-medium text-[var(--state-err-text)] transition-colors disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              {isAborting ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <OctagonX className="h-3 w-3" />
              )}
              <span>Stop</span>
            </button>
          )}

          {/* Quick New Chat button */}
          <button
            type="button"
            onClick={() => openRunnerModal("thread")}
            title="New Chat"
            aria-label="New Chat"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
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
