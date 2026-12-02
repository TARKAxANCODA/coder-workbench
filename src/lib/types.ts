// Authoritative v1 Frontend <-> Backend Types matching contracts/fe-contract.md and coder-server

export const MICROCENTS_PER_USD = 100_000_000;

export type Role = "tenant_admin" | "group_admin" | "developer" | "viewer";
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

export type SwarmStatus = "active" | "paused" | "completed";
export type SwarmTaskStatus =
  | "backlog"
  | "queued"
  | "running"
  | "waiting_approval"
  | "in_review"
  | "ready"
  | "merged"
  | "failed";

export type TicketScope = "architecture" | "feature" | "function" | "verify";
export type IntelligenceTier = "tech_lead" | "squad_lead" | "fn_worker";

export type SwarmMessageKind =
  | "assignment"
  | "handoff"
  | "broadcast"
  | "approval"
  | "merge"
  | "note";

export type PrimaryView = "swarm" | "source" | "diffs" | "preview" | "admin";

export interface TenantFeatures {
  org_memory_enabled: boolean;
  org_memory_scope: "off" | "developer" | "group" | "org" | string;
  org_memory_kind: "files" | "hindsight" | string;
  byok_enabled: boolean;
}

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  billing_currency: "NPR" | "USD" | string;
  fx_num: number;
  fx_den: number;
  instructions_md: string;
  instructions_version: number;
  features: TenantFeatures;
  status: string;
  created_at: string;
}

export interface User {
  id: string;
  tenant_id: string;
  external_subject_id?: string;
  email: string;
  display_name: string;
  role: Role;
  status: string;
  group_ids?: string[];
  created_at: string;
}

export interface Group {
  id: string;
  tenant_id: string;
  name: string;
  default_tier_slug: string;
  allowed_tiers: string[];
  approval_policy: Record<string, "allow" | "ask" | "deny" | string>;
  instructions_md: string;
  instructions_version: number;
  created_at: string;
}

export interface ModelTier {
  id: string;
  tenant_id?: string;
  slug: string;
  display_name: string;
  allowed_models: string[];
  default_model: string;
  markup_bps: number;
}

export interface BYOKModelSpec {
  id: string;
  input_microcents_per_mtok: number;
  cached_microcents_per_mtok: number;
  output_microcents_per_mtok: number;
  context_window: number;
  max_output_tokens: number;
}

export interface BYOKProvider {
  id: string;
  tenant_id: string;
  name: string;
  protocol: "openai_chat" | "anthropic" | string;
  base_url: string;
  models: BYOKModelSpec[];
  status: string;
  version: number;
  created_at: string;
}

export interface Budget {
  id: string;
  tenant_id: string;
  scope_type: "tenant" | "group" | "user" | string;
  scope_id: string;
  period: "monthly" | "weekly" | "lifetime" | string;
  period_start: string;
  hard_limit_microcents: number;
  soft_limit_microcents?: number;
  fallback_tier_slug: string;
  spent_microcents: number;
  reserved_microcents: number;
  updated_at: string;
}

export interface UsageSummaryRow {
  key: string;
  runs: number;
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
  wholesale_microcents: number;
  retail_microcents: number;
  billing_currency: string;
}

export interface OrgMemoryNote {
  id: string;
  tenant_id: string;
  scope_type: "org" | "group" | "user" | string;
  scope_id: string;
  name: string;
  content: string;
  tainted: boolean;
  promoted_by?: string;
  updated_at: string;
}

export interface Runner {
  id: string;
  tenant_id: string;
  owner_user_id?: string;
  name: string;
  mode: RunnerMode;
  hostname?: string;
  status: RunnerStatus;
  network_isolated: boolean;
  sandbox_isolated: boolean;
  last_seen_at?: string;
  created_at: string;
}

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
  preview_urls?: string[];
  created_at?: string;
}

export interface AgentProfile {
  id: string;
  tenant_id?: string;
  name: string;
  description: string;
  version: number;
  default_tier_slug: string;
  default_model?: string;
  intelligence_class?: "frontier" | "flash" | "micro" | string;
  default_worktree: "shared" | "worktree" | "inherit_parent";
  role_prompt: string;
  tool_policy_override?: Record<string, string>;
  can_spawn_subagents: boolean;
  allowed_child_roles?: string[];
  read_only: boolean;
  max_steps: number;
  max_usd: number;
  builtin: boolean;
  updated_at?: string;
}

export interface Thread {
  id: string;
  workspace_id: string;
  swarm_id?: string;
  parent_thread_id?: string;
  agent_profile_id?: string;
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
  created_at?: string;
}

export type SwarmMergePolicy = "human_only" | "lead_auto_merge";
export type PRStatus = "draft" | "open" | "changes_requested" | "approved" | "merged";

export interface AgentSkill {
  id: string;
  tenant_id?: string;
  name: string;
  description: string;
  applies_to_roles: string[];
  content_md: string;
  version: number;
  builtin: boolean;
  updated_at?: string;
}

export interface SwarmTask {
  id: string;
  title: string;
  description?: string;
  acceptance_criteria?: string[];
  owned_files?: string[];
  scope?: TicketScope | string;
  intelligence_tier?: IntelligenceTier | string;
  model_hint?: string;
  parent_task_id?: string;
  thread_id?: string;
  branch?: string;
  pr_status?: PRStatus | string;
  added_lines?: number;
  removed_lines?: number;
  depends_on?: string[];
  status: SwarmTaskStatus;
  review_note?: string;
}

export interface Swarm {
  id: string;
  workspace_id: string;
  user_id: string;
  title: string;
  goal?: string;
  target_branch: string;
  merge_policy?: SwarmMergePolicy | string;
  status: SwarmStatus;
  tasks?: SwarmTask[];
  updated_at: string;
  created_at: string;
}

export interface SwarmMessage {
  id: string;
  swarm_id: string;
  sender: string;
  recipient?: string;
  kind: SwarmMessageKind;
  body: string;
  created_at: string;
}

export interface DiffFileStat {
  path: string;
  status: "M" | "A" | "D" | "R" | "?" | string;
  added: number;
  removed: number;
}

export interface DiffStatResp {
  files: DiffFileStat[];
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

export type HunkAction = "stage" | "unstage" | "revert" | "accept_to_target";

export interface HunkActionResp {
  applied: boolean;
  action: HunkAction | string;
  path: string;
  conflict?: boolean;
  output?: string;
}

export interface BlockContribution {
  thread_id: string;
  thread_title: string;
  agent_profile_id: string;
  git_branch?: string;
  model?: string;
  run_id: string;
  call_id: string;
  tool: "edit" | "write" | string;
  path: string;
  prompt_summary?: string;
  old_snippet?: string;
  new_snippet?: string;
  timestamp: string;
}

export interface SwarmFileContributor {
  thread_id: string;
  title: string;
  agent_profile_id: string;
  branch?: string;
  status: string;
  added: number;
  removed: number;
}

export interface SwarmFileOwnership {
  path: string;
  collision: boolean;
  contributors: SwarmFileContributor[];
}

export interface SwarmCollisionsResp {
  swarm_id: string;
  files: SwarmFileOwnership[];
  collisions: SwarmFileOwnership[];
}

export interface PreviewPortInfo {
  port: number;
  path: string;
  cwd?: string;
  thread_id?: string;
  branch?: string;
  managed?: boolean;
  command?: string;
}

export interface PortBinding {
  port: number;
  cwd?: string;
  pid?: number;
  managed?: boolean;
  command?: string;
}

export interface WorkspacePortsResp {
  workspace_id: string;
  ports: number[];
  previews: PreviewPortInfo[];
}

export interface PreviewStartResp {
  port: number;
  cwd: string;
  command: string;
  pid?: number;
  reused?: boolean;
  thread_id?: string;
  branch?: string;
  managed?: boolean;
  preview_url: string;
}

export interface ApprovalAllowRule {
  id: string;
  tenant_id: string;
  scope_type: "workspace" | "user" | string;
  scope_id: string;
  tool: string;
  command_prefix?: string;
  created_by: string;
  created_at: string;
}

export interface PreviewTokenResp {
  token: string;
  expires_in: number;
  preview_url: string;
}

export interface WorkspaceDirResp {
  kind: "dir";
  path: string;
  entries: string[];
}

export interface WorkspaceFileResp {
  kind: "file";
  path: string;
  size: number;
  content: string;
}

export type WorkspaceFilesResp = WorkspaceDirResp | WorkspaceFileResp;

export interface StartRunResult {
  run_id: string;
  session_id: string;
  effective_tier: string;
  effective_model: string;
  downgraded?: boolean;
  downgrade_reason?: string;
  created: boolean;
}

export interface FileDiffData {
  kind: "file_diff";
  path: string;
  diff: string;
  added: number;
  removed: number;
}

export interface PlanItem {
  id: string;
  task: string;
  status: "pending" | "in_progress" | "done" | "blocked";
}

export interface PlanData {
  kind: "plan";
  items: PlanItem[];
}

export interface WrotePath {
  path: string;
  how: "write" | "edit" | string;
  link?: boolean;
}

export interface PendingApproval {
  call_id: string;
  tool: string;
  args: Record<string, unknown>;
  args_hash: string;
  expires_at: string;
  wrote?: WrotePath[];
  wrote_more?: number;
  wrote_incomplete?: boolean;
  shared_workspace?: boolean;
  run_id?: string;
}

export interface ApprovalDecision {
  call_id: string;
  decision: "approve" | "edit" | "deny";
  args_hash: string;
  args?: Record<string, unknown>;
  reason?: string;
  scope?: "once" | "workspace" | "always";
  tool?: string;
  command_prefix?: string;
}

export interface LiveEvent {
  session_id: string;
  run_id: string;
  seq?: number;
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
    | "assistant_message"
    | "input_received"
    | "input_admitted"
    | "run_started"
    | "notice"
    | string;
  ephemeral?: boolean;
  call_id?: string;
  stream?: "stdout" | "stderr";
  content?: string;
  reasoning?: string;
  payload?: unknown;
  created_at: string;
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
  preview_ports?: number[];
  preview_bindings?: PortBinding[];
  pty_id?: string;
  pty_state?: "idle" | "working" | "blocked" | "done" | "error";
  pty_detail?: string;
  board_message?: SwarmMessage;
  timestamp: string;
}

export interface MeResponse {
  user: User;
  tenant: Tenant;
  tiers: ModelTier[];
  budgets: Budget[];
}

export interface SpawnAgentSpec {
  title: string;
  agent_profile_id?: string;
  worktree_mode?: "shared" | "worktree";
  branch?: string;
  tier_slug?: string;
  model_id?: string;
  prompt?: string;
}

export interface SwarmDetailResp {
  swarm: Swarm;
  threads: Thread[];
  messages: SwarmMessage[];
}

export interface UpNextItem {
  id: string;
  prompt: string;
  delivery: "queue" | "steer";
  tier_slug?: string;
  model_id?: string;
  created_at: string;
}

export interface AttentionItem {
  id: string;
  threadId: string;
  workspaceId: string;
  swarmId?: string;
  title: string;
  branch?: string;
  priority: 1 | 2 | 3; // 1 = waiting_approval, 2 = waiting_user, 3 = completed
  kind: "approval" | "question" | "completed";
  detail: string;
  updatedAt: string;
}

export interface TerminalStatusInfo {
  ptyId: string;
  runnerId: string;
  state: "idle" | "working" | "blocked" | "done" | "error";
  detail?: string;
  updatedAt: string;
}
