import { BRAND_CONFIG } from "../config/brand";
import type {
  AgentProfile,
  AgentSkill,
  ApprovalAllowRule,
  ApprovalDecision,
  BlockContribution,
  BYOKModelSpec,
  BYOKProvider,
  Budget,
  DiffStatResp,
  Group,
  HunkAction,
  HunkActionResp,
  LiveEvent,
  MeResponse,
  ModelTier,
  OrgMemoryNote,
  PreviewStartResp,
  PreviewTokenResp,
  Runner,
  RunnerMode,
  SpawnAgentSpec,
  StartRunResult,
  Swarm,
  SwarmCollisionsResp,
  SwarmDetailResp,
  SwarmMergePolicy,
  SwarmMessage,
  SwarmMessageKind,
  SwarmStatus,
  SwarmTask,
  Tenant,
  TenantFeatures,
  Thread,
  UsageSummaryRow,
  WorktreeMergeResp,
  Workspace,
  WorkspaceFilesResp,
  WorkspacePortsResp,
} from "./types";

export class ApiError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export interface ApiClientConfig {
  baseUrl: string;
  token: string;
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/**
 * Checks whether preview iframes and PTY WebSockets should route same-origin through the
 * frontend server proxy (for Click-to-Prompt DOM access and WS Authorization header injection).
 * True both for same-origin deployments (e.g. Tailscale Serve / Funnel) and local dev proxy.
 */
export function shouldUseLocalProxy(serverUrl: string): boolean {
  if (typeof window === "undefined") return false;
  const norm = normalizeUrl(serverUrl);
  if (norm === normalizeUrl(window.location.origin)) {
    return true;
  }
  const target = normalizeUrl(BRAND_CONFIG.devProxyTarget);
  const sameLoopback =
    norm === target ||
    norm.replace("localhost", "127.0.0.1") === target.replace("localhost", "127.0.0.1");
  const isLocalBrowser =
    window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";
  return sameLoopback && isLocalBrowser;
}

export class CoderApiClient {
  readonly baseUrl: string;
  readonly token: string;

  constructor(cfg: ApiClientConfig) {
    this.baseUrl = normalizeUrl(cfg.baseUrl);
    this.token = cfg.token.trim();
  }

  private async request<T>(
    method: string,
    path: string,
    options?: {
      body?: unknown;
      idempotencyKey?: string;
      allowStatuses?: number[];
      signal?: AbortSignal;
    },
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
    };
    if (options?.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (options?.idempotencyKey) {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }

    const resp = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options?.signal,
    });

    const text = await resp.text();
    let parsed: unknown = undefined;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!resp.ok && !(options?.allowStatuses && options.allowStatuses.includes(resp.status))) {
      const errMsg =
        typeof parsed === "object" && parsed !== null && "error" in parsed
          ? String((parsed as { error: unknown }).error)
          : resp.statusText || `HTTP ${resp.status}`;
      throw new ApiError(resp.status, errMsg, parsed);
    }

    return parsed as T;
  }

  // ---- Identity & Runners ----

  getMe(): Promise<MeResponse> {
    return this.request<MeResponse>("GET", "/v1/me");
  }

  async listAgentProfiles(): Promise<AgentProfile[]> {
    const res = await this.request<{ profiles: AgentProfile[] | null }>("GET", "/v1/agent-profiles");
    return res.profiles ?? [];
  }

  async listSkills(): Promise<AgentSkill[]> {
    const res = await this.request<{ skills: AgentSkill[] | null }>("GET", "/v1/skills");
    return res.skills ?? [];
  }

  upsertSkill(body: {
    id: string;
    name: string;
    description?: string;
    applies_to_roles?: string[];
    content_md: string;
  }): Promise<AgentSkill> {
    return this.request<AgentSkill>("POST", "/v1/skills", { body });
  }

  async listRunners(): Promise<Runner[]> {
    const res = await this.request<{ runners: Runner[] | null }>("GET", "/v1/runners");
    return res.runners ?? [];
  }

  createRunner(body: {
    name: string;
    mode?: RunnerMode;
    network_isolated?: boolean;
    sandbox_isolated?: boolean;
  }): Promise<{ runner: Runner; runner_token: string }> {
    return this.request("POST", "/v1/runners", { body });
  }

  // ---- Workspaces, Files, Git, Ports, Preview, Uploads ----

  async listWorkspaces(): Promise<Workspace[]> {
    const res = await this.request<{ workspaces: Workspace[] | null }>("GET", "/v1/workspaces");
    return res.workspaces ?? [];
  }

  createWorkspace(body: {
    name: string;
    group_id?: string;
    runtime_mode?: RunnerMode;
    runner_id: string;
    root_path: string;
    git_remote_url?: string;
    default_branch?: string;
  }): Promise<Workspace> {
    return this.request<Workspace>("POST", "/v1/workspaces", { body });
  }

  getWorkspaceFiles(
    workspaceId: string,
    path = ".",
    threadId?: string,
  ): Promise<WorkspaceFilesResp> {
    const params = new URLSearchParams({ path });
    if (threadId) params.set("thread_id", threadId);
    return this.request<WorkspaceFilesResp>(
      "GET",
      `/v1/workspaces/${encodeURIComponent(workspaceId)}/files?${params.toString()}`,
    );
  }

  putWorkspaceFile(
    workspaceId: string,
    path: string,
    content: string,
    threadId?: string,
  ): Promise<{ path: string; bytes: number }> {
    const qs = threadId ? `?thread_id=${encodeURIComponent(threadId)}` : "";
    return this.request("PUT", `/v1/workspaces/${encodeURIComponent(workspaceId)}/files${qs}`, {
      body: { path, content },
    });
  }

  getGitStatus(workspaceId: string, threadId?: string): Promise<{ status: string }> {
    const qs = threadId ? `?thread_id=${encodeURIComponent(threadId)}` : "";
    return this.request("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/git/status${qs}`);
  }

  getGitDiff(
    workspaceId: string,
    opts?: { path?: string; staged?: boolean; threadId?: string },
  ): Promise<{ diff: string }> {
    const params = new URLSearchParams();
    if (opts?.path) params.set("path", opts.path);
    if (opts?.staged) params.set("staged", "true");
    if (opts?.threadId) params.set("thread_id", opts.threadId);
    const qs = params.toString() ? `?${params.toString()}` : "";
    return this.request("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/git/diff${qs}`);
  }

  async getGitDiffStat(workspaceId: string, threadId?: string): Promise<DiffStatResp> {
    const qs = threadId ? `?thread_id=${encodeURIComponent(threadId)}` : "";
    const res = await this.request<DiffStatResp>(
      "GET",
      `/v1/workspaces/${encodeURIComponent(workspaceId)}/git/diff-stat${qs}`,
    );
    return {
      files: res.files ?? [],
      total_added: res.total_added ?? 0,
      total_removed: res.total_removed ?? 0,
    };
  }

  applyGitHunk(
    workspaceId: string,
    body: { thread_id?: string; path: string; action: HunkAction; patch: string },
  ): Promise<HunkActionResp> {
    return this.request<HunkActionResp>(
      "POST",
      `/v1/workspaces/${encodeURIComponent(workspaceId)}/git/hunk`,
      { body, allowStatuses: [409] },
    );
  }

  async getGitProvenance(
    workspaceId: string,
    path?: string,
    threadId?: string,
  ): Promise<BlockContribution[]> {
    const params = new URLSearchParams();
    if (path) params.set("path", path);
    if (threadId) params.set("thread_id", threadId);
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = await this.request<{ path: string; contributions: BlockContribution[] | null }>(
      "GET",
      `/v1/workspaces/${encodeURIComponent(workspaceId)}/git/provenance${qs}`,
    );
    return res.contributions ?? [];
  }

  mergeThreadWorktree(
    workspaceId: string,
    threadId: string,
    body?: {
      target_branch?: string;
      auto_commit?: boolean;
      commit_message?: string;
      squash?: boolean;
      remove_worktree?: boolean;
    },
  ): Promise<WorktreeMergeResp> {
    return this.request<WorktreeMergeResp>(
      "POST",
      `/v1/workspaces/${encodeURIComponent(workspaceId)}/threads/${encodeURIComponent(threadId)}/merge`,
      {
        body: body ?? { auto_commit: true },
        allowStatuses: [409],
      },
    );
  }

  async getWorkspacePorts(workspaceId: string): Promise<WorkspacePortsResp> {
    const res = await this.request<WorkspacePortsResp>(
      "GET",
      `/v1/workspaces/${encodeURIComponent(workspaceId)}/ports`,
    );
    return {
      workspace_id: res.workspace_id,
      ports: res.ports ?? [],
      previews: res.previews ?? [],
    };
  }

  createPreviewToken(workspaceId: string, port: number): Promise<PreviewTokenResp> {
    return this.request<PreviewTokenResp>(
      "POST",
      `/v1/workspaces/${encodeURIComponent(workspaceId)}/preview-token`,
      { body: { port } },
    );
  }

  startWorkspacePreview(
    workspaceId: string,
    opts?: { threadId?: string; command?: string; port?: number },
  ): Promise<PreviewStartResp> {
    const path = opts?.threadId
      ? `/v1/workspaces/${encodeURIComponent(workspaceId)}/threads/${encodeURIComponent(opts.threadId)}/preview/start`
      : `/v1/workspaces/${encodeURIComponent(workspaceId)}/preview/start`;
    const body: Record<string, unknown> = {};
    if (opts?.command) body.command = opts.command;
    if (opts?.port) body.port = opts.port;
    return this.request<PreviewStartResp>("POST", path, {
      body: Object.keys(body).length > 0 ? body : undefined,
    });
  }

  stopWorkspacePreview(
    workspaceId: string,
    threadId?: string,
  ): Promise<{ stopped: boolean; cwd?: string }> {
    const path = threadId
      ? `/v1/workspaces/${encodeURIComponent(workspaceId)}/threads/${encodeURIComponent(threadId)}/preview/stop`
      : `/v1/workspaces/${encodeURIComponent(workspaceId)}/preview/stop`;
    return this.request("POST", path);
  }

  resolvePreviewIframeUrl(previewUrlPath: string): string {
    if (previewUrlPath.startsWith("http://") || previewUrlPath.startsWith("https://")) {
      return previewUrlPath;
    }
    if (shouldUseLocalProxy(this.baseUrl)) {
      return previewUrlPath; // Same-origin via Vite dev/preview proxy
    }
    return `${this.baseUrl}${previewUrlPath}`;
  }

  resolveTerminalWsUrl(workspaceId: string, ptyId: string, threadId?: string): string {
    const params = new URLSearchParams();
    if (threadId) params.set("thread_id", threadId);
    if (shouldUseLocalProxy(this.baseUrl)) {
      params.set("access_token", this.token);
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${window.location.host}/v1/workspaces/${encodeURIComponent(workspaceId)}/terminals/${encodeURIComponent(ptyId)}?${params.toString()}`;
    }
    const wsBase = this.baseUrl.replace(/^http/, "ws");
    const qs = params.toString() ? `?${params.toString()}` : "";
    return `${wsBase}/v1/workspaces/${encodeURIComponent(workspaceId)}/terminals/${encodeURIComponent(ptyId)}${qs}`;
  }

  uploadWorkspaceFile(
    workspaceId: string,
    filename: string,
    contentBase64: string,
    threadId?: string,
  ): Promise<{ path: string; bytes: number }> {
    const qs = threadId ? `?thread_id=${encodeURIComponent(threadId)}` : "";
    return this.request("POST", `/v1/workspaces/${encodeURIComponent(workspaceId)}/uploads${qs}`, {
      body: { filename, content_base64: contentBase64 },
    });
  }

  // ---- Threads & Runs ----

  async listThreads(workspaceId: string): Promise<Thread[]> {
    const res = await this.request<{ threads: Thread[] | null }>(
      "GET",
      `/v1/workspaces/${encodeURIComponent(workspaceId)}/threads`,
    );
    return res.threads ?? [];
  }

  createThread(
    workspaceId: string,
    body: {
      title: string;
      swarm_id?: string;
      agent_profile_id?: string;
      worktree_mode?: "shared" | "worktree";
      branch?: string;
      selected_tier_slug?: string;
      selected_model?: string;
    },
  ): Promise<Thread> {
    return this.request<Thread>(
      "POST",
      `/v1/workspaces/${encodeURIComponent(workspaceId)}/threads`,
      { body },
    );
  }

  startThreadRun(
    threadId: string,
    body: {
      prompt: string;
      delivery?: "queue" | "steer";
      tier_slug?: string;
      model_id?: string;
    },
    idempotencyKey?: string,
  ): Promise<StartRunResult> {
    return this.request<StartRunResult>(
      "POST",
      `/v1/threads/${encodeURIComponent(threadId)}/runs`,
      { body, idempotencyKey },
    );
  }

  async getThreadEvents(
    threadId: string,
    afterSeq = 0,
  ): Promise<{ thread: Thread; events: LiveEvent[] }> {
    const res = await this.request<{ thread: Thread; events: LiveEvent[] | null }>(
      "GET",
      `/v1/threads/${encodeURIComponent(threadId)}/events?after_seq=${afterSeq}`,
    );
    return { thread: res.thread, events: res.events ?? [] };
  }

  submitApprovals(
    runId: string,
    decisions: ApprovalDecision[],
    idempotencyKey?: string,
  ): Promise<{ run_id: string; session_id: string; saved_rules?: ApprovalAllowRule[] }> {
    return this.request("POST", `/v1/runs/${encodeURIComponent(runId)}/approvals`, {
      body: { decisions },
      idempotencyKey,
    });
  }

  async listApprovalRules(workspaceId?: string): Promise<ApprovalAllowRule[]> {
    const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
    const res = await this.request<{ rules: ApprovalAllowRule[] | null }>(
      "GET",
      `/v1/approval-rules${qs}`,
    );
    return res.rules ?? [];
  }

  deleteApprovalRule(ruleId: string): Promise<{ status: string }> {
    return this.request("DELETE", `/v1/approval-rules/${encodeURIComponent(ruleId)}`);
  }

  abortRun(runId: string): Promise<{ status: string }> {
    return this.request("POST", `/v1/runs/${encodeURIComponent(runId)}/abort`);
  }

  // ---- Swarms ----

  async listSwarms(workspaceId?: string): Promise<Swarm[]> {
    const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
    const res = await this.request<{ swarms: Swarm[] | null }>("GET", `/v1/swarms${qs}`);
    return res.swarms ?? [];
  }

  async createSwarm(body: {
    workspace_id: string;
    title: string;
    goal?: string;
    target_branch?: string;
    merge_policy?: SwarmMergePolicy;
    tasks?: SwarmTask[];
    agents?: SpawnAgentSpec[];
    auto_coordinate?: boolean;
    coordinator_tier_slug?: string;
  }): Promise<SwarmDetailResp> {
    const res = await this.request<SwarmDetailResp>("POST", "/v1/swarms", { body });
    return {
      swarm: res.swarm,
      threads: res.threads ?? [],
      messages: res.messages ?? [],
    };
  }

  async getSwarmCollisions(swarmId: string): Promise<SwarmCollisionsResp> {
    const res = await this.request<SwarmCollisionsResp>(
      "GET",
      `/v1/swarms/${encodeURIComponent(swarmId)}/collisions`,
    );
    return {
      swarm_id: res.swarm_id,
      files: res.files ?? [],
      collisions: res.collisions ?? [],
    };
  }

  async getSwarm(swarmId: string): Promise<SwarmDetailResp> {
    const res = await this.request<SwarmDetailResp>(
      "GET",
      `/v1/swarms/${encodeURIComponent(swarmId)}`,
    );
    return {
      swarm: res.swarm,
      threads: res.threads ?? [],
      messages: res.messages ?? [],
    };
  }

  patchSwarm(
    swarmId: string,
    body: {
      title?: string;
      status?: SwarmStatus;
      tasks?: SwarmTask[];
      merge_policy?: SwarmMergePolicy;
    },
  ): Promise<Swarm> {
    return this.request<Swarm>("PATCH", `/v1/swarms/${encodeURIComponent(swarmId)}`, { body });
  }

  spawnSwarmAgent(
    swarmId: string,
    spec: SpawnAgentSpec,
  ): Promise<{ thread: Thread; message: SwarmMessage; run?: StartRunResult }> {
    return this.request("POST", `/v1/swarms/${encodeURIComponent(swarmId)}/agents`, {
      body: spec,
    });
  }

  broadcastSwarm(
    swarmId: string,
    body: {
      prompt: string;
      target_thread_id?: string;
      delivery?: "queue" | "steer";
      tier_slug?: string;
      model_id?: string;
    },
  ): Promise<{
    dispatched: Array<{ thread_id: string; title: string; run_id?: string; error?: string }>;
    message: SwarmMessage;
  }> {
    return this.request("POST", `/v1/swarms/${encodeURIComponent(swarmId)}/broadcast`, { body });
  }

  postSwarmMessage(
    swarmId: string,
    body: {
      sender?: string;
      recipient?: string;
      kind?: SwarmMessageKind;
      body: string;
    },
  ): Promise<SwarmMessage> {
    return this.request<SwarmMessage>(
      "POST",
      `/v1/swarms/${encodeURIComponent(swarmId)}/messages`,
      { body },
    );
  }

  // ---- Admin Governance ----

  getAdminTenant(): Promise<Tenant> {
    return this.request<Tenant>("GET", "/v1/admin/tenant");
  }

  patchAdminTenant(body: {
    instructions_md?: string;
    features?: TenantFeatures;
  }): Promise<Tenant> {
    return this.request<Tenant>("PATCH", "/v1/admin/tenant", { body });
  }

  async listAdminGroups(): Promise<Group[]> {
    const res = await this.request<{ groups: Group[] | null }>("GET", "/v1/admin/groups");
    return res.groups ?? [];
  }

  createAdminGroup(body: {
    name: string;
    default_tier_slug: string;
    allowed_tiers: string[];
    approval_policy: Record<string, string>;
    instructions_md?: string;
  }): Promise<Group> {
    return this.request<Group>("POST", "/v1/admin/groups", { body });
  }

  addAdminGroupMember(groupId: string, userId: string): Promise<{ status: string }> {
    return this.request("POST", `/v1/admin/groups/${encodeURIComponent(groupId)}/members`, {
      body: { user_id: userId },
    });
  }

  async listAdminTiers(): Promise<ModelTier[]> {
    const res = await this.request<{ tiers: ModelTier[] | null }>("GET", "/v1/admin/tiers");
    return res.tiers ?? [];
  }

  upsertAdminTier(body: {
    slug: string;
    display_name: string;
    allowed_models: string[];
    default_model: string;
    markup_bps: number;
  }): Promise<ModelTier> {
    return this.request<ModelTier>("POST", "/v1/admin/tiers", { body });
  }

  setUserTierOverride(
    userId: string,
    tierSlug: string,
    allowed: boolean,
  ): Promise<{ status: string }> {
    return this.request("PUT", `/v1/admin/users/${encodeURIComponent(userId)}/tiers`, {
      body: { tier_slug: tierSlug, allowed },
    });
  }

  async listAdminBudgets(): Promise<Budget[]> {
    const res = await this.request<{ budgets: Budget[] | null }>("GET", "/v1/admin/budgets");
    return res.budgets ?? [];
  }

  upsertAdminBudget(body: {
    scope_type: string;
    scope_id: string;
    period?: string;
    hard_limit_microcents: number;
    soft_limit_microcents?: number;
    fallback_tier_slug?: string;
  }): Promise<Budget> {
    return this.request<Budget>("POST", "/v1/admin/budgets", { body });
  }

  async listAdminBYOK(): Promise<BYOKProvider[]> {
    const res = await this.request<{ providers: BYOKProvider[] | null }>(
      "GET",
      "/v1/admin/byok-providers",
    );
    return res.providers ?? [];
  }

  upsertAdminBYOK(body: {
    name: string;
    protocol: string;
    base_url: string;
    api_key: string;
    models: BYOKModelSpec[];
  }): Promise<BYOKProvider> {
    return this.request<BYOKProvider>("POST", "/v1/admin/byok-providers", { body });
  }

  async getAdminUsageSummary(
    groupBy: "user" | "group" | "model" | "day" = "user",
  ): Promise<{ group_by: string; rows: UsageSummaryRow[] }> {
    const res = await this.request<{ group_by: string; rows: UsageSummaryRow[] | null }>(
      "GET",
      `/v1/admin/usage/summary?group_by=${encodeURIComponent(groupBy)}`,
    );
    return { group_by: res.group_by, rows: res.rows ?? [] };
  }

  async listAdminMemory(cleanOnly = false): Promise<OrgMemoryNote[]> {
    const qs = cleanOnly ? "?clean_only=true" : "";
    const res = await this.request<{ notes: OrgMemoryNote[] | null }>(
      "GET",
      `/v1/admin/memory${qs}`,
    );
    return res.notes ?? [];
  }

  upsertAdminMemory(body: {
    scope_type?: string;
    scope_id?: string;
    name: string;
    content: string;
  }): Promise<OrgMemoryNote> {
    return this.request<OrgMemoryNote>("POST", "/v1/admin/memory", { body });
  }

  promoteAdminMemory(noteId: string): Promise<{ status: string }> {
    return this.request("POST", `/v1/admin/memory/${encodeURIComponent(noteId)}/promote`);
  }
}
