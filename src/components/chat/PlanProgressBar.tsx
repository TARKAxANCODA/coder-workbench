import React, { useMemo, useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ListChecks,
} from "lucide-react";
import type { PlanData, PlanItem } from "../../lib/types";

export interface PlanProgressBarProps {
  plan: PlanData;
}

const statusOrderLabel = (items: PlanItem[]): { text: string; tone: "active" | "done" | "blocked" | "idle" } => {
  const inProgress = items.find((i) => i.status === "in_progress");
  if (inProgress) {
    return { text: inProgress.task, tone: "active" };
  }
  const blocked = items.find((i) => i.status === "blocked");
  if (blocked) {
    return { text: `Blocked: ${blocked.task}`, tone: "blocked" };
  }
  const doneCount = items.filter((i) => i.status === "done").length;
  if (items.length > 0 && doneCount === items.length) {
    return { text: "All plan steps completed", tone: "done" };
  }
  const nextPending = items.find((i) => i.status === "pending");
  if (nextPending) {
    return { text: nextPending.task, tone: "idle" };
  }
  return { text: "Execution plan", tone: "idle" };
};

export const PlanProgressBar: React.FC<PlanProgressBarProps> = ({ plan }) => {
  const [expanded, setExpanded] = useState(false);

  const metrics = useMemo(() => {
    const total = plan.items.length;
    const done = plan.items.filter((i) => i.status === "done").length;
    const blocked = plan.items.filter((i) => i.status === "blocked").length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    const current = statusOrderLabel(plan.items);
    return { total, done, blocked, pct, current };
  }, [plan.items]);

  if (metrics.total === 0) {
    return null;
  }

  const allDone = metrics.done === metrics.total;

  return (
    <div className="shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)]">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--bg-surface)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]/60"
      >
        <span className="shrink-0 text-[var(--text-muted)]">
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>

        <ListChecks
          className={`h-3.5 w-3.5 shrink-0 ${
            allDone
              ? "text-[var(--state-ok)]"
              : metrics.blocked > 0
                ? "text-[var(--state-err)]"
                : "text-[var(--state-accent-text)]"
          }`}
        />

        <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
          {metrics.done}/{metrics.total}
        </span>

        <span
          className={`min-w-0 flex-1 truncate text-xs ${
            metrics.current.tone === "done"
              ? "text-[var(--state-ok)]"
              : metrics.current.tone === "blocked"
                ? "text-[var(--state-err)]"
                : metrics.current.tone === "active"
                  ? "font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)]"
          }`}
          title={metrics.current.text}
        >
          {metrics.current.text}
        </span>

        <div className="flex shrink-0 items-center gap-2">
          <div
            className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--hover-wash)]"
            aria-hidden="true"
          >
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                allDone
                  ? "bg-[var(--state-ok)]"
                  : metrics.blocked > 0
                    ? "bg-[var(--state-err)]"
                    : "bg-[var(--accent-cobalt)]"
              }`}
              style={{ width: `${metrics.pct}%` }}
            />
          </div>
        </div>
      </button>

      {expanded && (
        <div className="max-h-56 overflow-y-auto border-t border-[var(--border-hairline)] bg-[var(--bg-inset)] px-3 py-2">
          <ul className="space-y-1.5">
            {plan.items.map((item, idx) => (
              <li
                key={item.id || `${idx}_${item.task}`}
                className={`flex items-start gap-2 rounded px-1.5 py-1 text-xs ${
                  item.status === "in_progress"
                    ? "bg-[var(--state-accent-bg)]"
                    : item.status === "blocked"
                      ? "bg-[var(--state-err-bg)]"
                      : ""
                }`}
              >
                <span className="mt-0.5 shrink-0">
                  {item.status === "done" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--state-ok)]" />
                  ) : item.status === "in_progress" ? (
                    <span className="flex h-3.5 w-3.5 items-center justify-center">
                      <span className="animate-pulse-dot h-2 w-2 rounded-full bg-[var(--accent-cobalt)]" />
                    </span>
                  ) : item.status === "blocked" ? (
                    <AlertOctagon className="h-3.5 w-3.5 text-[var(--state-err)]" />
                  ) : (
                    <Circle className="h-3.5 w-3.5 text-[var(--text-faint)]" />
                  )}
                </span>

                <span
                  className={`min-w-0 flex-1 break-words leading-snug ${
                    item.status === "done"
                      ? "text-[var(--text-muted)] line-through decoration-white/20"
                      : item.status === "in_progress"
                        ? "font-medium text-[var(--text-primary)]"
                        : item.status === "blocked"
                          ? "text-[var(--state-err-text)]"
                          : "text-[var(--text-secondary)]"
                  }`}
                >
                  {item.task}
                </span>

                <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-[var(--text-faint)]">
                  {item.status === "in_progress"
                    ? "active"
                    : item.status === "done"
                      ? "done"
                      : item.status === "blocked"
                        ? "blocked"
                        : "todo"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
