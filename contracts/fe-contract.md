# Frontend ↔ Backend Integration Contract (v1)

*Brand-neutral JV Coding Agent Backend (`coder-server` + `workspace-runner`). Works identically for Desktop (Electron/Tauri/VS Code) and Web clients.*

## Authentication

All user and admin endpoints require `Authorization: Bearer <token>`.
- Identity, tenant, and role (`tenant_admin | group_admin | developer | viewer`) come strictly from the bearer token, never from request bodies.
- Responses include `Cache-Control: no-store`. Errors return `{"error": "..."}` with standard HTTP status codes (`400`, `401`, `402` for hard budget cap, `403` for RBAC/model-tier block, `404`, `409`, `503` when runner is offline).

---

## Core TypeScript Types

```ts
export type RunnerMode = "local" | "byo_server" | "hosted";
export type RunnerStatus = "online" | "sleeping" | "waking" | "offline";
export type ThreadState =
  | "idle"
  | "working"
  | "waiting_approval"
  | "waiting_user"
  | "completed"
  | "failed"
  | "budget_blocked";

export interface Workspace {
  id: string;
  tenant_id: string;
  owner_user_id: string;
  group_id?: string;
  name: string;
  runtime_mode: RunnerMode;
  runner_id: string;
  runner_status?: RunnerStatus;
  root_path: string;
  git_remote_url?: string;
  default_branch: string;
  preview_urls?: string[]; // v2 live app preview seam
}

export interface Thread {
  id: string;
  workspace_id: string;
  swarm_id?: string;
  user_id: string;
  title: string;
  session_id: string;
  worktree_mode: "shared" | "worktree";
  worktree_path?: string;
  git_branch?: string;
  selected_tier_slug: string;
  selected_model?: string;
  state: ThreadState;
  activity?: string;
  pending_approval_count: number;
  updated_at: string;
}

export interface SwarmTask {
  id: string;
  title: string;
  thread_id?: string;
  depends_on?: string[];
  status: "queued" | "running" | "waiting_approval" | "ready" | "merged" | "failed";
}

export interface Swarm {
  id: string;
  workspace_id: string;
  user_id: string;
  title: string;
  goal?: string;
  target_branch: string;
  status: "active" | "paused" | "completed";
  tasks?: SwarmTask[];
  updated_at: string;
  created_at: string;
}

export interface SwarmMessage {
  id: string;
  swarm_id: string;
  sender: string;
  recipient?: string;
  kind: "assignment" | "handoff" | "broadcast" | "approval" | "merge" | "note";
  body: string;
  created_at: string;
}

export interface DiffStatResp {
  files: Array<{ path: string; status: "M" | "A" | "D" | "R" | "?"; added: number; removed: number }>;
  total_added: number;
  total_removed: number;
}

export interface WorktreeMergeResp {
  merged: boolean;
  target_branch: string;
  commit_sha?: string;
  conflicts?: string[];
  output?: string;
}

export interface LiveEvent {
  session_id: string;
  run_id: string;
  seq?: number; // present on durable events; pass as ?after_seq= on reconnect
  kind:
    | "assistant_delta"
    | "tool_output"
    | "tool_intent"
    | "tool_started"
    | "tool_result"
    | "approval_requested"
    | "approval_resolved"
    | "question_asked"
    | "run_finished"
    | string;
  ephemeral?: boolean;
  call_id?: string;
  stream?: "stdout" | "stderr"; // on tool_output
  content?: string; // on assistant_delta / tool_output
  reasoning?: string; // on assistant_delta
  payload?: unknown; // structured JSON on durable events
  created_at: string;
}

export interface FileDiffData {
  kind: "file_diff";
  path: string;
  diff: string; // unified diff for Monaco DiffEditor
  added: number;
  removed: number;
}

export interface PlanData {
  kind: "plan";
  items: Array<{ id: string; task: string; status: "pending" | "in_progress" | "done" | "blocked" }>;
}

export interface PendingApproval {
  call_id: string;
  tool: string;
  args: Record<string, unknown>;
  args_hash: string; // MUST be echoed back on approve/edit
  expires_at: string;
  wrote?: Array<{ path: string; how: "write" | "edit"; link?: boolean }>;
  wrote_more?: number;
  wrote_incomplete?: boolean;
  shared_workspace?: boolean;
}

export interface SidebarEvent {
  tenant_id: string;
  workspace_id?: string;
  swarm_id?: string;
  thread_id?: string;
  state?: ThreadState;
  activity?: string;
  pending_approvals: number;
  runner_id?: string;
  runner_status?: RunnerStatus;
  preview_ports?: number[]; // auto-discovered listening dev-server ports on the runner
  pty_id?: string;          // populated on OSC 7501 terminal status transitions
  pty_state?: "idle" | "working" | "blocked" | "done" | "error";
  pty_detail?: string;
  board_message?: SwarmMessage;
  timestamp: string;
}
```

---

## Developer IDE & Agent Endpoints

### Identity & Runners
- `GET /v1/me` — returns `{user, tenant, tiers, budgets}` (includes the caller's effective personal/group/tenant budgets for the sidebar meter).
- `GET /v1/runners` — list visible runners with live `online | offline` status.
- `POST /v1/runners` — register a runner (`{name, mode: "local" | "byo_server" | "hosted"}`) and receive `{runner, runner_token}` (shown once).
- `GET /v1/runners/connect` *(WebSocket, runner token auth)* — outbound persistent tunnel dialed by `workspace-runner`.

### Workspaces (Spaces), Files, Git & Interactive Terminal
- `GET /v1/workspaces` — list visible workspaces + live `runner_status`.
- `POST /v1/workspaces` — bind a directory on an online/registered runner (`{name, group_id?, runner_id, root_path, git_remote_url?, default_branch?}`).
- `GET /v1/workspaces/{id}/files?path=.&thread_id=...` — returns `{kind: "dir", entries: [...]}` or `{kind: "file", size, content}`.
- `PUT /v1/workspaces/{id}/files?thread_id=...` — save editor buffer (`{path, content}`).
- `GET /v1/workspaces/{id}/git/status?thread_id=...` — returns `{status}`.
- `GET /v1/workspaces/{id}/git/diff?path=...&staged=false&thread_id=...` — returns `{diff}`.
- `GET /v1/workspaces/{id}/git/diff-stat?thread_id=...` — returns `DiffStatResp` (`{files: [{path, status, added, removed}], total_added, total_removed}`).
- `POST /v1/workspaces/{id}/threads/{thread_id}/merge` — safely merges a worktree branch into `target_branch` (`{target_branch?, auto_commit?: true, commit_message?, squash?, remove_worktree?}`). Returns `200 WorktreeMergeResp` on clean merge, or `409 WorktreeMergeResp` with `conflicts[]` after automatically aborting so the target branch stays clean.
- `GET /v1/workspaces/{id}/ports` — returns live auto-discovered dev-server ports (`{workspace_id, ports: [5173], previews: [{port, path}]}`).
- `POST /v1/workspaces/{id}/preview-token` — mints a 15-minute HMAC token scoped strictly to `(tenant, workspace, port)`:
  - Body: `{"port": 5173}` → returns `{"token": "...", "expires_in": 900, "preview_url": "/v1/workspaces/{id}/preview/5173/?pt=..."}`.
- `ANY /v1/workspaces/{id}/preview/{port}/{rest...}` *(HTTP + WebSocket HMR)* — reverse-proxies straight to `127.0.0.1:{port}` on the workspace's `workspace-runner`. Loading `?pt=...` sets a path-scoped `HttpOnly` cookie so all relative `<script>`, `<link>`, fetch, and Vite/Next.js HMR WebSocket calls work inside a sandboxed `<iframe>` without exposing the user's bearer token.
- `POST /v1/workspaces/{id}/uploads?thread_id=...` — drag-and-drop file/screenshot upload (`{"filename": "bug.png", "content_base64": "..."}`, max 4 MiB) → writes to `.workspace-uploads/<filename>` and returns `{path, bytes}`.
- `WS /v1/workspaces/{id}/terminals/{pty_id}?thread_id=...` — interactive `xterm.js` terminal:
  - Server sends binary frames containing raw PTY bytes (starts with up to 128 KB scrollback replay on reconnect) and parses `OSC 7501` status updates into the sidebar SSE stream.
  - Client sends binary/text frames for stdin, or JSON text frame `{"resize":{"cols":120,"rows":32}}` to resize.

### Swarm Management Suite & Parallel Threads (Worktrees)
- `GET /v1/swarms?workspace_id=...` — list swarms across the tenant (or scoped to one workspace).
- `POST /v1/swarms` — create a swarm and optionally spawn initial parallel worktree agents:
  - Body: `{workspace_id, title, goal?, target_branch?, tasks?, agents?: [{title, branch?, worktree_mode?, tier_slug?, model_id?, prompt?}]}`
  - Returns `201`: `{swarm, threads, messages}`.
- `GET /v1/swarms/{id}` — returns `{swarm, threads, messages}` (live agent roster, task DAG, and board feed).
- `PATCH /v1/swarms/{id}` — update `{title?, status?, tasks?}`.
- `POST /v1/swarms/{id}/agents` — spawn a new isolated worktree agent into an existing swarm (`{title, branch?, worktree_mode?, tier_slug?, model_id?, prompt?}`).
- `POST /v1/swarms/{id}/broadcast` — broadcast an instruction to all swarm agents or direct one via `target_thread_id` / `@AgentTitle` prefix (`{prompt, target_thread_id?, delivery?, tier_slug?, model_id?}`).
- `POST /v1/swarms/{id}/messages` — post an entry to the Swarm Board (`{sender?, recipient?, kind?, body}`).
- `GET /v1/workspaces/{id}/threads` — list parallel threads in a workspace.
- `POST /v1/workspaces/{id}/threads` — create a thread (`{title, swarm_id?, worktree_mode: "shared" | "worktree", branch?, selected_tier_slug?, selected_model?}`).
- `POST /v1/threads/{id}/runs` *(supports `Idempotency-Key` header)* — start or steer an agent run:
  - Body: `{"prompt": "...", "delivery": "queue" | "steer", "tier_slug?": "standard", "model_id?": "deepseek-v4.1-flash"}`
  - Returns `202`: `{run_id, session_id, effective_tier, effective_model, downgraded?, downgrade_reason?, created}`
  - Returns `402` if tenant, group, or developer hard budget cap is exceeded; `403` if model/tier is disallowed.
- `GET /v1/threads/{id}/events?after_seq=0` — durable event log replay.
- `GET /v1/threads/{id}/stream?after_seq=0` *(SSE)* — replays durable events after `after_seq`, then streams live `assistant_delta`, `tool_output`, `tool_intent`, `tool_result` (with `payload.data` carrying `FileDiffData` or `PlanData`), `approval_requested`, and `run_finished`.
- `POST /v1/runs/{id}/approvals` — resolve held tool approvals:
  - Body: `{"decisions": [{"call_id": "c1", "decision": "approve" | "edit" | "deny", "args_hash": "...", "args?": {...}, "reason?": "..."}]}`
- `POST /v1/runs/{id}/abort` — durably abort the active run and queued submissions.
- `GET /v1/events/workspace-state` *(SSE)* — multiplexed sidebar state rollup (`event: snapshot` followed by `event: state` `SidebarEvent` frames across all Spaces and parallel Threads).

---

## Tenant Admin Governance Endpoints (`tenant_admin` / `group_admin`)

- `GET / PATCH /v1/admin/tenant` — read or update org-wide coding instructions (`instructions_md`) and feature flags (`features.org_memory_enabled`, `org_memory_scope`, `byok_enabled`).
- `GET / POST /v1/admin/groups` & `POST /v1/admin/groups/{id}/members` — manage teams, allowed tiers, approval policy ceilings (`read`/`write`/`edit`/`bash`/`git_push`), and team coding rules.
- `GET / POST /v1/admin/tiers` & `PUT /v1/admin/users/{id}/tiers` — define Economy/Standard/Premium/custom model tiers, markup basis points, and per-developer overrides.
- `GET / POST /v1/admin/budgets` — set monthly/weekly `hard_limit_microcents`, optional `soft_limit_microcents`, and `fallback_tier_slug` (`economy`) per `tenant`, `group`, or `user`.
- `GET / POST /v1/admin/byok-providers` — register write-only external provider keys (HTTPS SSRF-validated, sealed in encrypted vault / Infisical, never returned).
- `GET /v1/admin/usage/summary?group_by=user|group|model|day` — dual-ledger usage rollup (`wholesale_microcents` vs `retail_microcents`, token & cache breakdown, billing currency).
- `GET / POST /v1/admin/memory` & `POST /v1/admin/memory/{id}/promote` — curate and promote clean org-wide coding knowledge when `org_memory_enabled` is turned on.
