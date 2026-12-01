import type {
  FileDiffData,
  LiveEvent,
  PendingApproval,
  PlanData,
  WrotePath,
} from "./types";

export function parsePayload<T = Record<string, unknown>>(payload: unknown): T | null {
  if (payload == null) return null;
  if (typeof payload === "string") {
    try {
      return JSON.parse(payload) as T;
    } catch {
      return null;
    }
  }
  if (typeof payload === "object") {
    return payload as T;
  }
  return null;
}

export function extractFileDiffData(payload: unknown): FileDiffData | null {
  const obj = parsePayload<{ data?: unknown }>(payload);
  const data = parsePayload<FileDiffData>(obj?.data);
  if (data && data.kind === "file_diff" && typeof data.path === "string") {
    return data;
  }
  return null;
}

export function extractPlanData(payload: unknown): PlanData | null {
  const obj = parsePayload<{ data?: unknown }>(payload);
  const data = parsePayload<PlanData>(obj?.data);
  if (data && data.kind === "plan" && Array.isArray(data.items)) {
    return data;
  }
  return null;
}

/**
 * Extracts currently unresolved PendingApproval items and their owning run_id
 * from a chronological list of session LiveEvents.
 */
export function extractPendingApprovals(
  events: LiveEvent[],
): { runId: string; approvals: PendingApproval[] } {
  const map = new Map<string, PendingApproval>();
  const resolved = new Set<string>();
  let latestRunId = "";

  for (const ev of events) {
    if (ev.kind === "approval_requested") {
      const p = parsePayload<{
        call_id?: string;
        tool?: string;
        args?: unknown;
        args_hash?: string;
        expires_at?: string;
        wrote?: WrotePath[];
        wrote_more?: number;
        wrote_incomplete?: boolean;
        shared_workspace?: boolean;
      }>(ev.payload);
      if (p?.call_id && p.args_hash) {
        const parsedArgs = parsePayload<Record<string, unknown>>(p.args) ?? {};
        map.set(p.call_id, {
          call_id: p.call_id,
          tool: p.tool || "tool",
          args: parsedArgs,
          args_hash: p.args_hash,
          expires_at: p.expires_at || "",
          wrote: p.wrote,
          wrote_more: p.wrote_more,
          wrote_incomplete: p.wrote_incomplete,
          shared_workspace: p.shared_workspace,
          run_id: ev.run_id,
        });
        latestRunId = ev.run_id || latestRunId;
      }
    } else if (ev.kind === "approval_resolved") {
      const p = parsePayload<{ call_id?: string }>(ev.payload);
      if (p?.call_id) {
        resolved.add(p.call_id);
        map.delete(p.call_id);
      }
    } else if (ev.kind === "run_finished") {
      const p = parsePayload<{
        status?: string;
        pending?: { approvals?: PendingApproval[] };
      }>(ev.payload);
      if (p?.status === "waiting_approval" && p.pending?.approvals?.length) {
        latestRunId = ev.run_id || latestRunId;
        for (const ap of p.pending.approvals) {
          if (!resolved.has(ap.call_id)) {
            const parsedArgs = parsePayload<Record<string, unknown>>(ap.args) ?? {};
            map.set(ap.call_id, {
              ...ap,
              args: parsedArgs,
              run_id: ev.run_id || latestRunId,
            });
          }
        }
      }
    }
  }

  const approvals = Array.from(map.values()).filter((a) => !resolved.has(a.call_id));
  const runId = approvals[0]?.run_id || latestRunId;
  return { runId, approvals };
}

/**
 * Extracts the most recent PlanData from tool_result events.
 */
export function extractLatestPlan(events: LiveEvent[]): PlanData | null {
  let latest: PlanData | null = null;
  for (const ev of events) {
    if (ev.kind === "tool_result") {
      const plan = extractPlanData(ev.payload);
      if (plan) latest = plan;
    }
  }
  return latest;
}

/**
 * Extracts a clean reusable command prefix for bash approval allow rules
 * (e.g. "npm run dev -- --port 3001" -> "npm run", "curl -s http://..." -> "curl").
 */
export function extractBashCommandPrefix(args?: Record<string, unknown>): string {
  if (!args) return "";
  const raw = typeof args.command === "string" ? args.command : typeof args.cmd === "string" ? args.cmd : "";
  const fields = raw.trim().split(/\s+/).filter(Boolean);
  if (fields.length === 0) return "";
  const first = fields[0];
  const twoWordBins = new Set([
    "npm",
    "pnpm",
    "yarn",
    "bun",
    "npx",
    "go",
    "git",
    "cargo",
    "docker",
    "python3",
    "node",
  ]);
  if (fields.length >= 2 && twoWordBins.has(first) && (!fields[1].startsWith("-") || fields[1] === "--test")) {
    return `${first} ${fields[1]}`;
  }
  return first;
}
