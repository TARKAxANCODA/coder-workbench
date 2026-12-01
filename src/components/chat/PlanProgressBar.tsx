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
    <div className="shrink-0 border-b border-white/[0.065] bg-[#0F1116]">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-[#161921] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]/60"
      >
        <span className="shrink-0 text-[#687082]">
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>

        <ListChecks
          className={`h-3.5 w-3.5 shrink-0 ${
            allDone
              ? "text-[#22C55E]"
              : metrics.blocked > 0
                ? "text-[#EF4444]"
                : "text-[#3B82F6]"
          }`}
        />

        <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-[#9AA2B1]">
          {metrics.done}/{metrics.total}
        </span>

        <span
          className={`min-w-0 flex-1 truncate text-xs ${
            metrics.current.tone === "done"
              ? "text-[#22C55E]"
              : metrics.current.tone === "blocked"
                ? "text-[#EF4444]"
                : metrics.current.tone === "active"
                  ? "font-medium text-[#E8EAEF]"
                  : "text-[#9AA2B1]"
          }`}
          title={metrics.current.text}
        >
          {metrics.current.text}
        </span>

        <div className="flex shrink-0 items-center gap-2">
          <div
            className="h-1.5 w-14 overflow-hidden rounded-full bg-white/[0.07]"
            aria-hidden="true"
          >
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                allDone
                  ? "bg-[#22C55E]"
                  : metrics.blocked > 0
                    ? "bg-[#EF4444]"
                    : "bg-[#3B82F6]"
              }`}
              style={{ width: `${metrics.pct}%` }}
            />
          </div>
        </div>
      </button>

      {expanded && (
        <div className="max-h-56 overflow-y-auto border-t border-white/[0.065] bg-[#0B0D11] px-3 py-2">
          <ul className="space-y-1.5">
            {plan.items.map((item, idx) => (
              <li
                key={item.id || `${idx}_${item.task}`}
                className={`flex items-start gap-2 rounded px-1.5 py-1 text-xs ${
                  item.status === "in_progress"
                    ? "bg-[#3B82F6]/[0.08]"
                    : item.status === "blocked"
                      ? "bg-[#EF4444]/[0.07]"
                      : ""
                }`}
              >
                <span className="mt-0.5 shrink-0">
                  {item.status === "done" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
                  ) : item.status === "in_progress" ? (
                    <span className="flex h-3.5 w-3.5 items-center justify-center">
                      <span className="animate-pulse-dot h-2 w-2 rounded-full bg-[#3B82F6]" />
                    </span>
                  ) : item.status === "blocked" ? (
                    <AlertOctagon className="h-3.5 w-3.5 text-[#EF4444]" />
                  ) : (
                    <Circle className="h-3.5 w-3.5 text-[#4B5263]" />
                  )}
                </span>

                <span
                  className={`min-w-0 flex-1 break-words leading-snug ${
                    item.status === "done"
                      ? "text-[#687082] line-through decoration-white/20"
                      : item.status === "in_progress"
                        ? "font-medium text-[#E8EAEF]"
                        : item.status === "blocked"
                          ? "text-[#FCA5A5]"
                          : "text-[#9AA2B1]"
                  }`}
                >
                  {item.task}
                </span>

                <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-[#4B5263]">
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
