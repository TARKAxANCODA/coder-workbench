import React, { useMemo, useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import type { Swarm, SwarmTask, SwarmTaskStatus, Thread } from "../../lib/types";

export interface TaskDependencyGraphProps {
  swarm: Swarm;
  threads: Thread[];
  activeThreadId: string | null;
  mergedThreadIds: Set<string>;
  onSelectThread: (threadId: string) => void;
  onAddTask: (task: SwarmTask) => Promise<void>;
}

interface PositionedNode {
  task: SwarmTask;
  layer: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

const NODE_W = 132;
const NODE_H = 42;
const COL_GAP = 38;
const ROW_GAP = 12;
const PAD_X = 14;
const PAD_Y = 14;

const STATUS_STYLE: Record<
  SwarmTaskStatus,
  {
    fill: string;
    stroke: string;
    dot: string;
    label: string;
    labelColor: string;
  }
> = {
  merged: {
    fill: "var(--state-ok-bg)",
    stroke: "var(--state-ok-border)",
    dot: "var(--state-ok)",
    label: "Merged",
    labelColor: "var(--state-ok-text)",
  },
  ready: {
    fill: "var(--state-ok-bg)",
    stroke: "var(--state-ok-border)",
    dot: "var(--state-ok)",
    label: "Ready",
    labelColor: "var(--state-ok-text)",
  },
  running: {
    fill: "var(--state-accent-bg)",
    stroke: "var(--accent-cobalt)",
    dot: "var(--accent-cobalt)",
    label: "Running",
    labelColor: "var(--state-accent-text)",
  },
  waiting_approval: {
    fill: "var(--state-warn-bg)",
    stroke: "var(--state-warn-border)",
    dot: "var(--state-warn)",
    label: "Approval",
    labelColor: "var(--state-warn-text)",
  },
  in_review: {
    fill: "var(--accent-lilac-bg)",
    stroke: "var(--accent-lilac-border)",
    dot: "var(--accent-cobalt)",
    label: "In Review",
    labelColor: "var(--accent-lilac-text)",
  },
  failed: {
    fill: "var(--state-err-bg)",
    stroke: "var(--state-err-border)",
    dot: "var(--state-err)",
    label: "Failed",
    labelColor: "var(--state-err-text)",
  },
  backlog: {
    fill: "var(--bg-inset)",
    stroke: "var(--border-hairline)",
    dot: "var(--text-faint)",
    label: "Backlog",
    labelColor: "var(--text-muted)",
  },
  queued: {
    fill: "var(--bg-inset)",
    stroke: "var(--border-subtle)",
    dot: "var(--text-muted)",
    label: "Queued",
    labelColor: "var(--text-muted)",
  },
};

function mapThreadToTaskStatus(thread: Thread, merged: boolean): SwarmTaskStatus {
  if (merged) return "merged";
  switch (thread.state) {
    case "working":
      return "running";
    case "waiting_approval":
      return "waiting_approval";
    case "completed":
      return "ready";
    case "failed":
    case "budget_blocked":
      return "failed";
    default:
      return "queued";
  }
}

function truncateSvgLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1)}…`;
}

function computeDagLayout(tasks: SwarmTask[]): {
  nodes: PositionedNode[];
  edges: Array<{ from: PositionedNode; to: PositionedNode; done: boolean }>;
  width: number;
  height: number;
} {
  if (tasks.length === 0) {
    return { nodes: [], edges: [], width: 280, height: 110 };
  }

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const memo = new Map<string, number>();

  const getLayer = (id: string, stack: Set<string>): number => {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    if (stack.has(id)) return 0; // Break cycles safely
    const task = byId.get(id);
    if (!task || !task.depends_on || task.depends_on.length === 0) {
      memo.set(id, 0);
      return 0;
    }
    stack.add(id);
    let maxParent = -1;
    for (const depId of task.depends_on) {
      if (byId.has(depId)) {
        maxParent = Math.max(maxParent, getLayer(depId, stack));
      }
    }
    stack.delete(id);
    const layer = maxParent + 1;
    memo.set(id, layer);
    return layer;
  };

  const columns = new Map<number, SwarmTask[]>();
  let maxLayer = 0;
  for (const task of tasks) {
    const layer = getLayer(task.id, new Set<string>());
    maxLayer = Math.max(maxLayer, layer);
    const col = columns.get(layer) ?? [];
    col.push(task);
    columns.set(layer, col);
  }

  let maxColHeight = 0;
  for (let l = 0; l <= maxLayer; l++) {
    const col = columns.get(l) ?? [];
    const h = col.length * NODE_H + Math.max(0, col.length - 1) * ROW_GAP;
    if (h > maxColHeight) maxColHeight = h;
  }

  const positioned: PositionedNode[] = [];
  const posById = new Map<string, PositionedNode>();

  for (let l = 0; l <= maxLayer; l++) {
    const col = columns.get(l) ?? [];
    const colH = col.length * NODE_H + Math.max(0, col.length - 1) * ROW_GAP;
    const offsetY = PAD_Y + (maxColHeight - colH) / 2;
    const x = PAD_X + l * (NODE_W + COL_GAP);

    col.forEach((task, idx) => {
      const y = offsetY + idx * (NODE_H + ROW_GAP);
      const node: PositionedNode = { task, layer: l, x, y, w: NODE_W, h: NODE_H };
      positioned.push(node);
      posById.set(task.id, node);
    });
  }

  const edges: Array<{ from: PositionedNode; to: PositionedNode; done: boolean }> = [];
  for (const node of positioned) {
    for (const depId of node.task.depends_on ?? []) {
      const parent = posById.get(depId);
      if (parent && parent.task.id !== node.task.id) {
        const done = parent.task.status === "merged" || parent.task.status === "ready";
        edges.push({ from: parent, to: node, done });
      }
    }
  }

  const width = Math.max(280, PAD_X * 2 + (maxLayer + 1) * NODE_W + maxLayer * COL_GAP);
  const height = Math.max(110, PAD_Y * 2 + maxColHeight);

  return { nodes: positioned, edges, width, height };
}

export const TaskDependencyGraph: React.FC<TaskDependencyGraphProps> = ({
  swarm,
  threads,
  activeThreadId,
  mergedThreadIds,
  onSelectThread,
  onAddTask,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [threadId, setThreadId] = useState("");
  const [status, setStatus] = useState<SwarmTaskStatus>("queued");
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const hasExplicitTasks = Boolean(swarm.tasks && swarm.tasks.length > 0);

  const effectiveTasks = useMemo<SwarmTask[]>(() => {
    if (swarm.tasks && swarm.tasks.length > 0) {
      return swarm.tasks;
    }
    if (threads.length === 0) return [];
    const threadTasks: SwarmTask[] = threads.map((th) => ({
      id: `auto_${th.id}`,
      title: th.title,
      thread_id: th.id,
      status: mapThreadToTaskStatus(th, mergedThreadIds.has(th.id)),
    }));
    const allMerged = threadTasks.every((t) => t.status === "merged");
    const allReady = threadTasks.every((t) => t.status === "ready" || t.status === "merged");
    const mergeNode: SwarmTask = {
      id: "auto_merge_sink",
      title: `Merge → ${swarm.target_branch}`,
      depends_on: threadTasks.map((t) => t.id),
      status: allMerged ? "merged" : allReady ? "ready" : "queued",
    };
    return [...threadTasks, mergeNode];
  }, [swarm.tasks, swarm.target_branch, threads, mergedThreadIds]);

  const layout = useMemo(() => computeDagLayout(effectiveTasks), [effectiveTasks]);

  const toggleDependency = (depId: string) => {
    setDependsOn((prev) =>
      prev.includes(depId) ? prev.filter((x) => x !== depId) : [...prev, depId],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle || saving) return;
    setSaving(true);
    try {
      const newTask: SwarmTask = {
        id: `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        title: cleanTitle,
        status,
        ...(threadId ? { thread_id: threadId } : {}),
        ...(dependsOn.length > 0 ? { depends_on: dependsOn } : {}),
      };
      await onAddTask(newTask);
      setTitle("");
      setThreadId("");
      setStatus("queued");
      setDependsOn([]);
      setPopoverOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-label="Task dependency graph"
      className="studio-card relative flex flex-col min-w-0 overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[var(--border-hairline)]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Task Graph
          </span>
          {!hasExplicitTasks && threads.length > 0 && (
            <span className="rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-1.5 py-0.5 font-mono text-[9.5px] leading-none text-[var(--text-muted)]">
              auto
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setPopoverOpen((v) => !v)}
          className="h-6 px-2 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-hairline)] text-[11px] font-medium text-[var(--text-primary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 transition-colors cursor-pointer"
        >
          {popoverOpen ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
          <span>{popoverOpen ? "Close" : "Add Task"}</span>
        </button>
      </div>

      {/* Inline + Add Task Popover */}
      {popoverOpen && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="p-3 border-b border-[var(--border-hairline)] bg-[var(--bg-inset)] flex flex-col gap-2.5"
        >
          <div className="grid grid-cols-1 gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Milestone title (e.g. Integration & Merge)"
              autoFocus
              required
              className="w-full h-8 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-2.5 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--state-accent-border)]"
            />

            <div className="grid grid-cols-2 gap-2">
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as SwarmTaskStatus)}
                className="h-8 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-2 text-[11.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)]"
              >
                <option value="queued">Queued</option>
                <option value="running">Running</option>
                <option value="waiting_approval">Needs Approval</option>
                <option value="ready">Ready</option>
                <option value="merged">Merged</option>
                <option value="failed">Failed</option>
              </select>

              <select
                value={threadId}
                onChange={(e) => setThreadId(e.target.value)}
                className="h-8 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-2 text-[11.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)]"
              >
                <option value="">No linked agent</option>
                {threads.map((th) => (
                  <option key={th.id} value={th.id}>
                    {th.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {hasExplicitTasks && swarm.tasks && swarm.tasks.length > 0 && (
            <div>
              <div className="text-[10.5px] font-medium text-[var(--text-muted)] mb-1">Depends on</div>
              <div className="max-h-24 overflow-y-auto flex flex-wrap gap-1.5">
                {swarm.tasks.map((t) => {
                  const checked = dependsOn.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] cursor-pointer transition-colors ${
                        checked
                          ? "bg-[var(--state-accent-bg)] border-[var(--state-accent-border)] text-[var(--text-primary)]"
                          : "bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-subtle)]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDependency(t.id)}
                        className="sr-only"
                      />
                      <span className="truncate max-w-[130px]">{t.title}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setPopoverOpen(false)}
              className="h-7 px-2.5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-hairline)] text-[11.5px] text-[var(--text-secondary)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!title.trim() || saving}
              className="h-7 px-3 rounded bg-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt-hover)] text-[11.5px] font-medium text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              {saving && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Save Task</span>
            </button>
          </div>
        </form>
      )}

      {/* SVG DAG Viewport */}
      <div className="px-2 py-2.5 bg-[var(--bg-inset)] rounded-b-[10px]">
        {effectiveTasks.length === 0 ? (
          <div className="py-8 text-center text-[12px] text-[var(--text-muted)]">
            Spawn agents or add milestones to visualize execution dependencies.
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            preserveAspectRatio="xMidYMid meet"
            className="block w-full h-auto max-h-[210px] select-none"
            role="img"
            aria-label="Swarm task dependency DAG"
          >
            <defs>
              <marker
                id="dag-arrow-muted"
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--text-muted)" />
              </marker>
              <marker
                id="dag-arrow-done"
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--state-ok)" />
              </marker>
            </defs>

            {/* Cubic Bezier Dependency Edges */}
            {layout.edges.map((edge) => {
              const x1 = edge.from.x + edge.from.w;
              const y1 = edge.from.y + edge.from.h / 2;
              const x2 = edge.to.x - 2;
              const y2 = edge.to.y + edge.to.h / 2;
              const mx = (x1 + x2) / 2;
              const d = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
              return (
                <path
                  key={`${edge.from.task.id}->${edge.to.task.id}`}
                  d={d}
                  fill="none"
                  stroke={edge.done ? "var(--state-ok)" : "var(--border-subtle)"}
                  strokeWidth={1.5}
                  markerEnd={edge.done ? "url(#dag-arrow-done)" : "url(#dag-arrow-muted)"}
                />
              );
            })}

            {/* Interactive DAG Nodes */}
            {layout.nodes.map((node) => {
              const st = STATUS_STYLE[node.task.status] ?? STATUS_STYLE.queued;
              const isLinked = Boolean(node.task.thread_id);
              const isSelected = Boolean(
                node.task.thread_id && node.task.thread_id === activeThreadId,
              );
              const isRunning = node.task.status === "running";
              const isDone = node.task.status === "merged" || node.task.status === "ready";

              return (
                <g
                  key={node.task.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => {
                    if (node.task.thread_id) {
                      onSelectThread(node.task.thread_id);
                    }
                  }}
                  className={isLinked ? "cursor-pointer" : "cursor-default"}
                >
                  <title>
                    {`${node.task.title} (${st.label})${
                      isLinked ? " — Click to inspect agent" : ""
                    }`}
                  </title>
                  <rect
                    x={0}
                    y={0}
                    width={node.w}
                    height={node.h}
                    rx={8}
                    fill={st.fill}
                    stroke={isSelected ? "var(--accent-cobalt)" : st.stroke}
                    strokeWidth={isSelected ? 1.8 : 1.25}
                  />

                  {/* Status dot / checkmark */}
                  {isDone ? (
                    <g transform="translate(10, 12)">
                      <circle cx={4} cy={4} r={4} fill="var(--state-ok-bg)" />
                      <path
                        d="M 2.2 4.1 L 3.5 5.4 L 6 2.8"
                        fill="none"
                        stroke="var(--state-ok)"
                        strokeWidth={1.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                  ) : (
                    <circle
                      cx={14}
                      cy={16}
                      r={3.2}
                      fill={st.dot}
                      className={isRunning ? "animate-pulse-dot" : undefined}
                    />
                  )}

                  {/* Task Title */}
                  <text
                    x={24}
                    y={19.5}
                    fill="var(--text-primary)"
                    fontSize={11}
                    fontWeight={600}
                    fontFamily="var(--font-sans)"
                  >
                    {truncateSvgLabel(node.task.title, 15)}
                  </text>

                  {/* Status Sub-label */}
                  <text
                    x={24}
                    y={33}
                    fill={st.labelColor}
                    fontSize={9.5}
                    fontFamily="var(--font-mono)"
                  >
                    {st.label}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </section>
  );
};
