import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BRAND_CONFIG } from "../config/brand";
import { ApiError, CoderApiClient } from "../lib/api";
import { playFlowChime } from "../lib/chime";
import { extractPendingApprovals } from "../lib/events";
import { connectSSE } from "../lib/sse";
import type {
  AgentProfile,
  ApprovalDecision,
  AttentionItem,
  MeResponse,
  PendingApproval,
  PreviewPortInfo,
  PrimaryView,
  Runner,
  SidebarEvent,
  StartRunResult,
  Swarm,
  SwarmMessage,
  TerminalStatusInfo,
  Thread,
  UpNextItem,
  Workspace,
} from "../lib/types";

const STORAGE_SERVER_URL = "workbench.serverUrl";
const STORAGE_TOKEN = "workbench.token";
const STORAGE_CHIME = "workbench.chimeEnabled";
const STORAGE_LINUX_WEBRTC = "workbench.linuxDesktopUrl";
const STORAGE_THEME = "workbench.theme";

export type WorkbenchTheme = "light" | "dark";

export interface ToastMessage {
  id: string;
  kind: "info" | "success" | "warning" | "error";
  title: string;
  detail?: string;
}

export interface DowngradeNotice {
  threadId: string;
  effectiveTier: string;
  effectiveModel: string;
  reason: string;
}

interface WorkbenchContextValue {
  // Connection & auth
  serverUrl: string;
  token: string;
  api: CoderApiClient | null;
  isAuthenticated: boolean;
  isConnecting: boolean;
  authError: string | null;
  connect: (url: string, bearerToken: string) => Promise<boolean>;
  disconnect: () => void;

  // Identity & cluster state
  me: MeResponse | null;
  agentProfiles: AgentProfile[];
  runners: Runner[];
  workspaces: Workspace[];
  swarms: Swarm[];
  threads: Thread[];
  swarmMessagesBySwarmId: Record<string, SwarmMessage[]>;
  previewPortsByRunnerId: Record<string, number[]>;
  previewsByWorkspaceId: Record<string, PreviewPortInfo[]>;
  terminalStatusByPtyId: Record<string, TerminalStatusInfo>;
  sseConnected: boolean;

  // Refreshers
  refreshAll: () => Promise<void>;
  refreshMe: () => Promise<void>;
  refreshRunners: () => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  refreshSwarms: () => Promise<void>;
  refreshThreads: (workspaceId?: string) => Promise<void>;
  refreshSwarmDetail: (swarmId: string) => Promise<void>;
  refreshWorkspacePorts: (workspaceId: string) => Promise<PreviewPortInfo[]>;

  // Selection & navigation
  activeView: PrimaryView;
  setActiveView: (v: PrimaryView) => void;
  activeWorkspaceId: string | null;
  setActiveWorkspaceId: (id: string | null) => void;
  activeWorkspace: Workspace | null;
  activeSwarmId: string | null;
  setActiveSwarmId: (id: string | null) => void;
  activeSwarm: Swarm | null;
  activeThreadId: string | null;
  setActiveThreadId: (id: string | null) => void;
  activeThread: Thread | null;
  selectedFilePath: string | null;
  setSelectedFilePath: (path: string | null) => void;
  selectedDiffPath: string | null;
  setSelectedDiffPath: (path: string | null) => void;
  selectedPreviewPort: number | null;
  setSelectedPreviewPort: (port: number | null) => void;
  openFileInSource: (path: string, threadId?: string) => void;
  openFileInDiffs: (path?: string, threadId?: string) => void;
  openPortInPreview: (port: number, threadId?: string) => void;
  inspectThread: (threadId: string, view?: PrimaryView) => void;

  // Layout & Flow-State UX
  theme: WorkbenchTheme;
  setTheme: (t: WorkbenchTheme) => void;
  toggleTheme: () => void;
  focusMode: boolean;
  toggleFocusMode: () => void;
  chimeEnabled: boolean;
  toggleChime: () => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
  toggleSidebar: () => void;
  chatCollapsed: boolean;
  setChatCollapsed: (v: boolean) => void;
  toggleChat: () => void;
  terminalOpen: boolean;
  setTerminalOpen: (v: boolean) => void;
  toggleTerminal: () => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (v: boolean) => void;
  feedbackOpen: boolean;
  setFeedbackOpen: (v: boolean) => void;
  runnerModalOpen: boolean;
  setRunnerModalOpen: (v: boolean) => void;
  runnerModalTab: "runner" | "workspace" | "thread";
  openRunnerModal: (tab?: "runner" | "workspace" | "thread") => void;
  linuxDesktopUrl: string;
  setLinuxDesktopUrl: (url: string) => void;

  // Attention Queue (Cmd+Shift+N)
  attentionQueue: AttentionItem[];
  dismissAttentionItem: (threadId: string) => void;
  jumpToNextAttention: () => void;

  // Up Next Queue (never-locked composer)
  upNextByThreadId: Record<string, UpNextItem[]>;
  addUpNext: (threadId: string, item: Omit<UpNextItem, "id" | "created_at">) => void;
  updateUpNext: (threadId: string, itemId: string, prompt: string) => void;
  removeUpNext: (threadId: string, itemId: string) => void;
  reorderUpNext: (threadId: string, fromIdx: number, toIdx: number) => void;

  // Approvals & Runs
  pendingApprovalsByThreadId: Record<string, { runId: string; approvals: PendingApproval[] }>;
  setThreadPendingApprovals: (threadId: string, runId: string, approvals: PendingApproval[]) => void;
  ensurePendingApprovalsLoaded: (threadId: string) => Promise<void>;
  resolveApproval: (
    threadId: string,
    runId: string,
    decisions: ApprovalDecision[],
  ) => Promise<void>;
  dispatchPrompt: (
    threadId: string,
    prompt: string,
    opts?: { delivery?: "queue" | "steer"; tierSlug?: string; modelId?: string },
  ) => Promise<StartRunResult | null>;
  lastDowngradeNotice: DowngradeNotice | null;
  clearDowngradeNotice: () => void;

  // Toasts
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, "id">) => void;
  dismissToast: (id: string) => void;
}

const WorkbenchContext = createContext<WorkbenchContextValue | null>(null);

function readStorage(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, val: string): void {
  try {
    window.localStorage.setItem(key, val);
  } catch {
    // Ignore private mode storage errors
  }
}

function removeStorage(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export const WorkbenchProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [serverUrl, setServerUrl] = useState<string>(() =>
    readStorage(STORAGE_SERVER_URL, BRAND_CONFIG.defaultServerUrl),
  );
  const [token, setToken] = useState<string>(() => readStorage(STORAGE_TOKEN, ""));
  const [api, setApi] = useState<CoderApiClient | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [me, setMe] = useState<MeResponse | null>(null);
  const [agentProfiles, setAgentProfiles] = useState<AgentProfile[]>([]);
  const [runners, setRunners] = useState<Runner[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [swarms, setSwarms] = useState<Swarm[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [swarmMessagesBySwarmId, setSwarmMessagesBySwarmId] = useState<
    Record<string, SwarmMessage[]>
  >({});
  const [previewPortsByRunnerId, setPreviewPortsByRunnerId] = useState<Record<string, number[]>>(
    {},
  );
  const [previewsByWorkspaceId, setPreviewsByWorkspaceId] = useState<
    Record<string, PreviewPortInfo[]>
  >({});
  const [terminalStatusByPtyId, setTerminalStatusByPtyId] = useState<
    Record<string, TerminalStatusInfo>
  >({});
  const [sseConnected, setSseConnected] = useState(false);

  const [activeView, setActiveView] = useState<PrimaryView>("preview");
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [activeSwarmId, setActiveSwarmId] = useState<string | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [selectedDiffPath, setSelectedDiffPath] = useState<string | null>(null);
  const [selectedPreviewPort, setSelectedPreviewPort] = useState<number | null>(null);

  const [theme, setThemeState] = useState<WorkbenchTheme>(() =>
    readStorage(STORAGE_THEME, "light") === "dark" ? "dark" : "light",
  );
  const [focusMode, setFocusMode] = useState(false);
  const [chimeEnabled, setChimeEnabled] = useState<boolean>(
    () => readStorage(STORAGE_CHIME, "false") === "true",
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [runnerModalOpen, setRunnerModalOpen] = useState(false);
  const [runnerModalTab, setRunnerModalTab] = useState<"runner" | "workspace" | "thread">(
    "workspace",
  );
  const [linuxDesktopUrl, setLinuxDesktopUrlState] = useState<string>(() =>
    readStorage(STORAGE_LINUX_WEBRTC, BRAND_CONFIG.linuxDesktopWebRtcUrl),
  );

  const [dismissedAttentionIds, setDismissedAttentionIds] = useState<Record<string, string>>({});
  const [upNextByThreadId, setUpNextByThreadId] = useState<Record<string, UpNextItem[]>>({});
  const [pendingApprovalsByThreadId, setPendingApprovalsByThreadId] = useState<
    Record<string, { runId: string; approvals: PendingApproval[] }>
  >({});
  const [lastDowngradeNotice, setLastDowngradeNotice] = useState<DowngradeNotice | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const chimeRef = useRef(chimeEnabled);
  chimeRef.current = chimeEnabled;
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const prevThreadStatesRef = useRef<Record<string, string>>({});
  const attentionCursorRef = useRef(0);
  const loadingApprovalsRef = useRef<Set<string>>(new Set());

  const pushToast = useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const setLinuxDesktopUrl = useCallback((url: string) => {
    setLinuxDesktopUrlState(url);
    writeStorage(STORAGE_LINUX_WEBRTC, url);
  }, []);

  const refreshMe = useCallback(async () => {
    if (!api) return;
    const res = await api.getMe();
    setMe(res);
  }, [api]);

  const refreshRunners = useCallback(async () => {
    if (!api) return;
    const list = await api.listRunners();
    setRunners(list);
  }, [api]);

  const refreshWorkspaces = useCallback(async () => {
    if (!api) return;
    const list = await api.listWorkspaces();
    setWorkspaces(list);
    setActiveWorkspaceId((curr) => {
      if (curr && list.some((w) => w.id === curr)) return curr;
      return list[0]?.id ?? null;
    });
  }, [api]);

  const refreshSwarms = useCallback(async () => {
    if (!api) return;
    const list = await api.listSwarms();
    setSwarms(list);
    setActiveSwarmId((curr) => {
      if (curr && list.some((s) => s.id === curr)) return curr;
      return list[0]?.id ?? null;
    });
  }, [api]);

  const refreshThreads = useCallback(
    async (workspaceId?: string) => {
      if (!api) return;
      const targetWs = workspaceId ?? activeWorkspaceId;
      if (!targetWs) return;
      const list = await api.listThreads(targetWs);
      setThreads((prev) => {
        const others = prev.filter((t) => t.workspace_id !== targetWs);
        const merged = [...others, ...list];
        merged.sort((a, b) => Date.parse(b.updated_at || "") - Date.parse(a.updated_at || ""));
        return merged;
      });
      setActiveThreadId((curr) => {
        if (curr && list.some((t) => t.id === curr)) return curr;
        return list[0]?.id ?? curr;
      });
    },
    [api, activeWorkspaceId],
  );

  const refreshSwarmDetail = useCallback(
    async (swarmId: string) => {
      if (!api) return;
      const detail = await api.getSwarm(swarmId);
      setSwarms((prev) => {
        const exists = prev.some((s) => s.id === detail.swarm.id);
        return exists
          ? prev.map((s) => (s.id === detail.swarm.id ? detail.swarm : s))
          : [detail.swarm, ...prev];
      });
      setSwarmMessagesBySwarmId((prev) => ({
        ...prev,
        [swarmId]: detail.messages,
      }));
      if (detail.threads.length > 0) {
        setThreads((prev) => {
          const byId = new Map(prev.map((t) => [t.id, t]));
          for (const th of detail.threads) {
            byId.set(th.id, th);
          }
          return Array.from(byId.values()).sort(
            (a, b) => Date.parse(b.updated_at || "") - Date.parse(a.updated_at || ""),
          );
        });
      }
    },
    [api],
  );

  const refreshWorkspacePorts = useCallback(
    async (workspaceId: string): Promise<PreviewPortInfo[]> => {
      if (!api || !workspaceId) return [];
      try {
        const res = await api.getWorkspacePorts(workspaceId);
        setPreviewsByWorkspaceId((prev) => ({ ...prev, [workspaceId]: res.previews }));
        const ws = workspaces.find((w) => w.id === workspaceId);
        if (ws) {
          setPreviewPortsByRunnerId((prev) => ({ ...prev, [ws.runner_id]: res.ports }));
        }
        return res.previews;
      } catch {
        return [];
      }
    },
    [api, workspaces],
  );

  const loadWorkspaceData = useCallback(async (client: CoderApiClient) => {
    const [meRes, profileList, runnerList, wsList, swarmList] = await Promise.all([
      client.getMe(),
      client.listAgentProfiles().catch(() => [] as AgentProfile[]),
      client.listRunners(),
      client.listWorkspaces(),
      client.listSwarms(),
    ]);
    setMe(meRes);
    setAgentProfiles(profileList);
    setRunners(runnerList);
    setWorkspaces(wsList);
    setSwarms(swarmList);

    const threadLists = await Promise.all(
      wsList.map((w) => client.listThreads(w.id).catch(() => [] as Thread[])),
    );
    const allThreads = threadLists
      .flat()
      .sort((a, b) => Date.parse(b.updated_at || "") - Date.parse(a.updated_at || ""));
    setThreads(allThreads);

    // Hydrate initial preview ports + worktree ownership for online workspaces
    await Promise.all(
      wsList.map(async (w) => {
        try {
          const p = await client.getWorkspacePorts(w.id);
          setPreviewsByWorkspaceId((prev) => ({ ...prev, [w.id]: p.previews }));
          if (p.ports.length > 0) {
            setPreviewPortsByRunnerId((prev) => ({ ...prev, [w.runner_id]: p.ports }));
          }
        } catch {
          // Offline runner is fine
        }
      }),
    );

    setActiveWorkspaceId((curr) =>
      curr && wsList.some((w) => w.id === curr) ? curr : (wsList[0]?.id ?? null),
    );
    setActiveSwarmId((curr) =>
      curr && swarmList.some((s) => s.id === curr) ? curr : (swarmList[0]?.id ?? null),
    );
    setActiveThreadId((curr) =>
      curr && allThreads.some((t) => t.id === curr) ? curr : (allThreads[0]?.id ?? null),
    );
  }, []);

  const refreshAll = useCallback(async () => {
    if (!api) return;
    await loadWorkspaceData(api);
  }, [api, loadWorkspaceData]);

  const connect = useCallback(
    async (url: string, bearerToken: string): Promise<boolean> => {
      const cleanUrl = url.trim().replace(/\/+$/, "");
      const cleanToken = bearerToken.trim();
      if (!cleanUrl || !cleanToken) {
        setAuthError("Server URL and bearer token are required.");
        return false;
      }
      setIsConnecting(true);
      setAuthError(null);
      try {
        const client = new CoderApiClient({ baseUrl: cleanUrl, token: cleanToken });
        await loadWorkspaceData(client);
        setServerUrl(cleanUrl);
        setToken(cleanToken);
        setApi(client);
        writeStorage(STORAGE_SERVER_URL, cleanUrl);
        writeStorage(STORAGE_TOKEN, cleanToken);
        return true;
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? `${err.status}: ${err.message}`
            : err instanceof Error
              ? err.message
              : "Failed to connect to server";
        setAuthError(msg);
        setApi(null);
        setMe(null);
        return false;
      } finally {
        setIsConnecting(false);
      }
    },
    [loadWorkspaceData],
  );

  const disconnect = useCallback(() => {
    setApi(null);
    setMe(null);
    setAgentProfiles([]);
    setRunners([]);
    setWorkspaces([]);
    setSwarms([]);
    setThreads([]);
    setSwarmMessagesBySwarmId({});
    setPreviewPortsByRunnerId({});
    setPreviewsByWorkspaceId({});
    setTerminalStatusByPtyId({});
    setPendingApprovalsByThreadId({});
    setSseConnected(false);
    setToken("");
    removeStorage(STORAGE_TOKEN);
  }, []);

  // Auto-reconnect on initial mount if stored token exists
  const bootedRef = useRef(false);
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    const savedUrl = readStorage(STORAGE_SERVER_URL, BRAND_CONFIG.defaultServerUrl);
    const savedTok = readStorage(STORAGE_TOKEN, "");
    if (savedUrl && savedTok) {
      void connect(savedUrl, savedTok);
    }
  }, [connect]);

  // Hydrate pending approval payloads for threads waiting for approval
  const setThreadPendingApprovals = useCallback(
    (threadId: string, runId: string, approvals: PendingApproval[]) => {
      setPendingApprovalsByThreadId((prev) => {
        if (approvals.length === 0) {
          if (!prev[threadId]) return prev;
          const next = { ...prev };
          delete next[threadId];
          return next;
        }
        return { ...prev, [threadId]: { runId, approvals } };
      });
    },
    [],
  );

  const ensurePendingApprovalsLoaded = useCallback(
    async (threadId: string) => {
      if (!api || loadingApprovalsRef.current.has(threadId)) return;
      loadingApprovalsRef.current.add(threadId);
      try {
        const res = await api.getThreadEvents(threadId, 0);
        const extracted = extractPendingApprovals(res.events);
        setThreadPendingApprovals(threadId, extracted.runId, extracted.approvals);
      } catch {
        // Ignore transient fetch errors
      } finally {
        loadingApprovalsRef.current.delete(threadId);
      }
    },
    [api, setThreadPendingApprovals],
  );

  // Auto-load pending approval details whenever any thread enters waiting_approval
  useEffect(() => {
    if (!api) return;
    for (const th of threads) {
      if (th.state === "waiting_approval" && !pendingApprovalsByThreadId[th.id]) {
        void ensurePendingApprovalsLoaded(th.id);
      }
    }
  }, [api, threads, pendingApprovalsByThreadId, ensurePendingApprovalsLoaded]);

  // Multiplexed Sidebar SSE stream (/v1/events/workspace-state)
  useEffect(() => {
    if (!api) return;
    const stop = connectSSE({
      url: `${api.baseUrl}/v1/events/workspace-state`,
      token: api.token,
      onOpen: () => {
        setSseConnected(true);
        // Re-sync live runner & workspace status whenever SSE (re)connects after a server restart.
        void api
          .listRunners()
          .then((list) => {
            setRunners(list);
            const statusById = new Map(list.map((r) => [r.id, r.status]));
            setWorkspaces((prev) =>
              prev.map((w) => ({
                ...w,
                runner_status: statusById.get(w.runner_id) ?? w.runner_status,
              })),
            );
          })
          .catch(() => {});
      },
      onError: () => setSseConnected(false),
      onMessage: (msg) => {
        if (msg.event === "snapshot") {
          try {
            const snap = JSON.parse(msg.data) as {
              threads?: Thread[] | null;
              swarms?: Swarm[] | null;
              runners?: Runner[] | null;
            };
            if (Array.isArray(snap.threads)) {
              const sorted = [...snap.threads].sort(
                (a, b) => Date.parse(b.updated_at || "") - Date.parse(a.updated_at || ""),
              );
              setThreads(sorted);
              for (const t of sorted) {
                prevThreadStatesRef.current[t.id] = t.state;
              }
            }
            if (Array.isArray(snap.swarms)) {
              setSwarms(snap.swarms);
            }
            if (Array.isArray(snap.runners)) {
              setRunners(snap.runners);
              const statusById = new Map(snap.runners.map((r) => [r.id, r.status]));
              setWorkspaces((prev) =>
                prev.map((w) => ({
                  ...w,
                  runner_status: statusById.get(w.runner_id) ?? w.runner_status,
                })),
              );
            }
          } catch {
            // Ignore malformed frame
          }
          return;
        }

        if (msg.event === "state") {
          let ev: SidebarEvent;
          try {
            ev = JSON.parse(msg.data) as SidebarEvent;
          } catch {
            return;
          }

          if (ev.runner_id && ev.runner_status) {
            setRunners((prev) =>
              prev.map((r) => (r.id === ev.runner_id ? { ...r, status: ev.runner_status! } : r)),
            );
            setWorkspaces((prev) =>
              prev.map((w) =>
                w.runner_id === ev.runner_id ? { ...w, runner_status: ev.runner_status } : w,
              ),
            );
          }

          if (ev.runner_id && (ev.preview_ports || ev.preview_bindings)) {
            setPreviewPortsByRunnerId((prev) => ({
              ...prev,
              [ev.runner_id!]: ev.preview_ports ?? prev[ev.runner_id!] ?? [],
            }));
            // Refresh enriched worktree-to-port bindings for workspaces on this runner.
            setWorkspaces((currWs) => {
              for (const w of currWs) {
                if (w.runner_id === ev.runner_id) {
                  void api
                    .getWorkspacePorts(w.id)
                    .then((res) => {
                      setPreviewsByWorkspaceId((prev) => ({ ...prev, [w.id]: res.previews }));
                    })
                    .catch(() => {});
                }
              }
              return currWs;
            });
          }

          if (ev.pty_id && ev.pty_state) {
            setTerminalStatusByPtyId((prev) => ({
              ...prev,
              [ev.pty_id!]: {
                ptyId: ev.pty_id!,
                runnerId: ev.runner_id || "",
                state: ev.pty_state!,
                detail: ev.pty_detail,
                updatedAt: ev.timestamp,
              },
            }));
          }

          if (ev.swarm_id && ev.board_message) {
            const bm = ev.board_message;
            setSwarmMessagesBySwarmId((prev) => {
              const existing = prev[ev.swarm_id!] ?? [];
              if (existing.some((m) => m.id === bm.id)) return prev;
              return { ...prev, [ev.swarm_id!]: [bm, ...existing] };
            });
          }

          if (ev.thread_id) {
            const prevState = prevThreadStatesRef.current[ev.thread_id];
            const nextState = ev.state;
            if (nextState) {
              prevThreadStatesRef.current[ev.thread_id] = nextState;
            }

            setThreads((prev) => {
              const exists = prev.some((t) => t.id === ev.thread_id);
              if (!exists) {
                if (ev.workspace_id) {
                  void api
                    .listThreads(ev.workspace_id)
                    .then((fresh) => {
                      setThreads((curr) => {
                        const map = new Map(curr.map((x) => [x.id, x]));
                        for (const item of fresh) map.set(item.id, item);
                        return Array.from(map.values()).sort(
                          (a, b) => Date.parse(b.updated_at || "") - Date.parse(a.updated_at || ""),
                        );
                      });
                    })
                    .catch(() => {});
                }
                if (ev.swarm_id) {
                  void refreshSwarmDetail(ev.swarm_id).catch(() => {});
                }
                return prev;
              }
              return prev.map((t) =>
                t.id === ev.thread_id
                  ? {
                      ...t,
                      state: ev.state ?? t.state,
                      activity: ev.activity ?? t.activity,
                      pending_approval_count: ev.pending_approvals ?? t.pending_approval_count,
                      updated_at: ev.timestamp || t.updated_at,
                    }
                  : t,
              );
            });

            if (nextState === "waiting_approval") {
              void ensurePendingApprovalsLoaded(ev.thread_id);
              if (prevState !== "waiting_approval") {
                if (chimeRef.current) playFlowChime("approval");
                pushToast({
                  kind: "warning",
                  title: "Approval needed",
                  detail: ev.activity || "An agent run is waiting for tool approval.",
                });
              }
            } else if (nextState === "completed" && prevState === "working") {
              if (chimeRef.current) playFlowChime("completed");
              if (!focusModeRef.current) {
                pushToast({
                  kind: "success",
                  title: "Agent finished",
                  detail: ev.activity || "Diffs ready for review.",
                });
              }
              void api
                .getMe()
                .then(setMe)
                .catch(() => {});
            } else if (nextState === "working") {
              setThreadPendingApprovals(ev.thread_id, "", []);
            }
          }
        }
      },
    });
    return () => {
      stop();
      setSseConnected(false);
    };
  }, [api, ensurePendingApprovalsLoaded, pushToast, setThreadPendingApprovals]);

  // Derived active objects — strictly scoped to activeWorkspace so switching Spaces
  // never leaks a worktree thread_id or swarm from another repository.
  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0] ?? null,
    [workspaces, activeWorkspaceId],
  );
  const activeSwarm = useMemo(() => {
    const scoped = activeWorkspace
      ? swarms.filter((s) => s.workspace_id === activeWorkspace.id)
      : swarms;
    return scoped.find((s) => s.id === activeSwarmId) ?? scoped[0] ?? null;
  }, [swarms, activeSwarmId, activeWorkspace]);
  const activeThread = useMemo(() => {
    const scoped = activeWorkspace
      ? threads.filter((t) => t.workspace_id === activeWorkspace.id)
      : threads;
    return scoped.find((t) => t.id === activeThreadId) ?? scoped[0] ?? null;
  }, [threads, activeThreadId, activeWorkspace]);

  // Attention Queue: waiting_approval (1) -> waiting_user (2) -> completed (3)
  const attentionQueue = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = [];
    for (const t of threads) {
      const dismissedAt = dismissedAttentionIds[t.id];
      if (t.state === "waiting_approval") {
        items.push({
          id: `att_${t.id}`,
          threadId: t.id,
          workspaceId: t.workspace_id,
          swarmId: t.swarm_id,
          title: t.title,
          branch: t.git_branch,
          priority: 1,
          kind: "approval",
          detail: t.activity || "Approval required",
          updatedAt: t.updated_at,
        });
      } else if (t.state === "waiting_user") {
        items.push({
          id: `att_${t.id}`,
          threadId: t.id,
          workspaceId: t.workspace_id,
          swarmId: t.swarm_id,
          title: t.title,
          branch: t.git_branch,
          priority: 2,
          kind: "question",
          detail: t.activity || "Waiting for your answer",
          updatedAt: t.updated_at,
        });
      } else if (t.state === "completed" && dismissedAt !== t.updated_at) {
        items.push({
          id: `att_${t.id}`,
          threadId: t.id,
          workspaceId: t.workspace_id,
          swarmId: t.swarm_id,
          title: t.title,
          branch: t.git_branch,
          priority: 3,
          kind: "completed",
          detail: t.activity || "Ready to review & merge",
          updatedAt: t.updated_at,
        });
      }
    }
    items.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return Date.parse(b.updatedAt || "") - Date.parse(a.updatedAt || "");
    });
    return items;
  }, [threads, dismissedAttentionIds]);

  const dismissAttentionItem = useCallback(
    (threadId: string) => {
      const th = threads.find((t) => t.id === threadId);
      setDismissedAttentionIds((prev) => ({
        ...prev,
        [threadId]: th?.updated_at ?? new Date().toISOString(),
      }));
    },
    [threads],
  );

  const inspectThread = useCallback(
    (threadId: string, view?: PrimaryView) => {
      const th = threads.find((t) => t.id === threadId);
      setActiveThreadId(threadId);
      if (th) {
        setActiveWorkspaceId(th.workspace_id);
        if (th.swarm_id) setActiveSwarmId(th.swarm_id);
      }
      if (view) {
        setActiveView(view);
      }
      setChatCollapsed(false);
    },
    [threads],
  );

  const jumpToNextAttention = useCallback(() => {
    if (attentionQueue.length === 0) {
      pushToast({ kind: "info", title: "Inbox zero", detail: "No pending approvals or finished runs." });
      return;
    }
    const idx = attentionCursorRef.current % attentionQueue.length;
    attentionCursorRef.current = (idx + 1) % attentionQueue.length;
    const item = attentionQueue[idx];
    if (!item) return;

    setActiveWorkspaceId(item.workspaceId);
    if (item.swarmId) setActiveSwarmId(item.swarmId);
    setActiveThreadId(item.threadId);
    setChatCollapsed(false);

    if (item.kind === "completed") {
      setActiveView("diffs");
    } else if (activeView === "admin") {
      setActiveView("swarm");
    }
  }, [attentionQueue, activeView, pushToast]);

  const openFileInSource = useCallback(
    (path: string, threadId?: string) => {
      if (threadId) setActiveThreadId(threadId);
      setSelectedFilePath(path);
      setActiveView("source");
    },
    [],
  );

  const openFileInDiffs = useCallback(
    (path?: string, threadId?: string) => {
      if (threadId) setActiveThreadId(threadId);
      if (path) setSelectedDiffPath(path);
      setActiveView("diffs");
    },
    [],
  );

  const openPortInPreview = useCallback(
    (port: number, threadId?: string) => {
      if (threadId) setActiveThreadId(threadId);
      setSelectedPreviewPort(port);
      setActiveView("preview");
    },
    [],
  );

  // Up Next queue management
  const addUpNext = useCallback(
    (threadId: string, item: Omit<UpNextItem, "id" | "created_at">) => {
      const entry: UpNextItem = {
        ...item,
        id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        created_at: new Date().toISOString(),
      };
      setUpNextByThreadId((prev) => ({
        ...prev,
        [threadId]: [...(prev[threadId] ?? []), entry],
      }));
    },
    [],
  );

  const updateUpNext = useCallback((threadId: string, itemId: string, prompt: string) => {
    setUpNextByThreadId((prev) => ({
      ...prev,
      [threadId]: (prev[threadId] ?? []).map((i) => (i.id === itemId ? { ...i, prompt } : i)),
    }));
  }, []);

  const removeUpNext = useCallback((threadId: string, itemId: string) => {
    setUpNextByThreadId((prev) => ({
      ...prev,
      [threadId]: (prev[threadId] ?? []).filter((i) => i.id !== itemId),
    }));
  }, []);

  const reorderUpNext = useCallback((threadId: string, fromIdx: number, toIdx: number) => {
    setUpNextByThreadId((prev) => {
      const list = [...(prev[threadId] ?? [])];
      if (fromIdx < 0 || toIdx < 0 || fromIdx >= list.length || toIdx >= list.length) return prev;
      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      return { ...prev, [threadId]: list };
    });
  }, []);

  const dispatchPrompt = useCallback(
    async (
      threadId: string,
      prompt: string,
      opts?: { delivery?: "queue" | "steer"; tierSlug?: string; modelId?: string },
    ): Promise<StartRunResult | null> => {
      if (!api || !prompt.trim()) return null;
      try {
        const res = await api.startThreadRun(threadId, {
          prompt: prompt.trim(),
          delivery: opts?.delivery ?? "queue",
          tier_slug: opts?.tierSlug,
          model_id: opts?.modelId,
        });
        if (res.downgraded) {
          setLastDowngradeNotice({
            threadId,
            effectiveTier: res.effective_tier,
            effectiveModel: res.effective_model,
            reason:
              res.downgrade_reason ||
              `Soft budget cap reached — auto-downgraded to ${res.effective_tier} (${res.effective_model}).`,
          });
          pushToast({
            kind: "warning",
            title: `Downgraded to ${res.effective_tier}`,
            detail: res.downgrade_reason || res.effective_model,
          });
        }
        return res;
      } catch (err) {
        if (err instanceof ApiError && err.status === 402) {
          pushToast({
            kind: "error",
            title: "Hard budget limit reached",
            detail: err.message,
          });
        } else if (err instanceof ApiError && err.status === 403) {
          pushToast({
            kind: "error",
            title: "Model tier disallowed",
            detail: err.message,
          });
        } else {
          pushToast({
            kind: "error",
            title: "Failed to start run",
            detail: err instanceof Error ? err.message : String(err),
          });
        }
        return null;
      }
    },
    [api, pushToast],
  );

  // Auto-drain local Up Next queue when a thread settles to completed/idle
  const drainingRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!api) return;
    for (const th of threads) {
      if (th.state === "working" || th.state === "waiting_approval" || th.state === "waiting_user") {
        continue;
      }
      const queued = upNextByThreadId[th.id];
      if (!queued || queued.length === 0 || drainingRef.current.has(th.id)) continue;
      const next = queued[0];
      drainingRef.current.add(th.id);
      setUpNextByThreadId((prev) => ({
        ...prev,
        [th.id]: (prev[th.id] ?? []).slice(1),
      }));
      void dispatchPrompt(th.id, next.prompt, {
        delivery: next.delivery,
        tierSlug: next.tier_slug,
        modelId: next.model_id,
      }).finally(() => {
        drainingRef.current.delete(th.id);
      });
    }
  }, [api, threads, upNextByThreadId, dispatchPrompt]);

  const resolveApproval = useCallback(
    async (threadId: string, runId: string, decisions: ApprovalDecision[]) => {
      if (!api) return;
      try {
        const res = await api.submitApprovals(runId, decisions);
        setPendingApprovalsByThreadId((prev) => {
          const entry = prev[threadId];
          if (!entry) return prev;
          const decidedIds = new Set(decisions.map((d) => d.call_id));
          const remaining = entry.approvals.filter((a) => !decidedIds.has(a.call_id));
          if (remaining.length === 0) {
            const next = { ...prev };
            delete next[threadId];
            return next;
          }
          return { ...prev, [threadId]: { ...entry, approvals: remaining } };
        });
        const savedCount = res.saved_rules?.length ?? 0;
        const label = decisions.every((d) => d.decision === "deny")
          ? "Denied tool call"
          : savedCount > 0
            ? "Approved & saved allow rule"
            : "Approved — resuming agent";
        const savedDetail =
          savedCount > 0 && res.saved_rules?.[0]
            ? `${res.saved_rules[0].scope_type === "workspace" ? "Allowed for project" : "Always allowed"}: ${res.saved_rules[0].tool}${res.saved_rules[0].command_prefix ? ` (${res.saved_rules[0].command_prefix})` : ""}`
            : undefined;
        pushToast({ kind: "success", title: label, detail: savedDetail });
      } catch (err) {
        pushToast({
          kind: "error",
          title: "Approval submission failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    },
    [api, pushToast],
  );

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", theme === "dark");
    }
    writeStorage(STORAGE_THEME, theme);
  }, [theme]);

  const setTheme = useCallback((next: WorkbenchTheme) => {
    setThemeState(next);
  }, []);
  const toggleTheme = useCallback(() => {
    setThemeState((v) => (v === "dark" ? "light" : "dark"));
  }, []);

  const toggleFocusMode = useCallback(() => setFocusMode((v) => !v), []);
  const toggleChime = useCallback(() => {
    setChimeEnabled((v) => {
      const next = !v;
      writeStorage(STORAGE_CHIME, String(next));
      if (next) playFlowChime("completed");
      return next;
    });
  }, []);
  const toggleSidebar = useCallback(() => setSidebarCollapsed((v) => !v), []);
  const toggleChat = useCallback(() => setChatCollapsed((v) => !v), []);
  const toggleTerminal = useCallback(() => setTerminalOpen((v) => !v), []);
  const openRunnerModal = useCallback((tab: "runner" | "workspace" | "thread" = "workspace") => {
    setRunnerModalTab(tab);
    setRunnerModalOpen(true);
  }, []);

  // Global Keyboard-First Hotkeys
  useEffect(() => {
    if (!api) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          Boolean(target.closest(".monaco-editor")) ||
          Boolean(target.closest(".xterm")));

      // Cmd+K / Ctrl+K -> Command Palette (unless inside Monaco where Cmd+K is Inline AI Edit)
      if (mod && !e.shiftKey && e.key.toLowerCase() === "k") {
        if (target?.closest(".monaco-editor")) return;
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }

      // Cmd+Shift+N -> Next actionable item in Attention Queue
      if (mod && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        jumpToNextAttention();
        return;
      }

      // Cmd+Shift+F -> Pin Live Feedback snapshot
      if (mod && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFeedbackOpen((v) => !v);
        return;
      }

      // Cmd+. -> Toggle Focus Mode
      if (mod && !e.shiftKey && e.key === ".") {
        e.preventDefault();
        setFocusMode((v) => !v);
        return;
      }

      // Cmd+B -> Toggle left sidebar rail
      if (mod && !e.shiftKey && e.key.toLowerCase() === "b") {
        if (target?.closest(".monaco-editor")) return;
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
        return;
      }

      // Ctrl+` -> Toggle bottom Terminal drawer
      if (e.ctrlKey && e.key === "`") {
        e.preventDefault();
        setTerminalOpen((v) => !v);
        return;
      }

      // Cmd+1..4 -> Direct View Hotkeys (Preview first, then deeper views)
      if (mod && !e.shiftKey && !e.altKey && !inEditable) {
        if (e.key === "1") {
          e.preventDefault();
          setActiveView("preview");
        } else if (e.key === "2") {
          e.preventDefault();
          setActiveView("source");
        } else if (e.key === "3") {
          e.preventDefault();
          setActiveView("diffs");
        } else if (e.key === "4") {
          e.preventDefault();
          setActiveView("swarm");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [api, jumpToNextAttention]);

  const value = useMemo<WorkbenchContextValue>(
    () => ({
      serverUrl,
      token,
      api,
      isAuthenticated: Boolean(api && me),
      isConnecting,
      authError,
      connect,
      disconnect,
      me,
      agentProfiles,
      runners,
      workspaces,
      swarms,
      threads,
      swarmMessagesBySwarmId,
      previewPortsByRunnerId,
      previewsByWorkspaceId,
      terminalStatusByPtyId,
      sseConnected,
      refreshAll,
      refreshMe,
      refreshRunners,
      refreshWorkspaces,
      refreshSwarms,
      refreshThreads,
      refreshSwarmDetail,
      refreshWorkspacePorts,
      activeView,
      setActiveView,
      activeWorkspaceId,
      setActiveWorkspaceId,
      activeWorkspace,
      activeSwarmId,
      setActiveSwarmId,
      activeSwarm,
      activeThreadId,
      setActiveThreadId,
      activeThread,
      selectedFilePath,
      setSelectedFilePath,
      selectedDiffPath,
      setSelectedDiffPath,
      selectedPreviewPort,
      setSelectedPreviewPort,
      openFileInSource,
      openFileInDiffs,
      openPortInPreview,
      inspectThread,
      theme,
      setTheme,
      toggleTheme,
      focusMode,
      toggleFocusMode,
      chimeEnabled,
      toggleChime,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      chatCollapsed,
      setChatCollapsed,
      toggleChat,
      terminalOpen,
      setTerminalOpen,
      toggleTerminal,
      commandPaletteOpen,
      setCommandPaletteOpen,
      feedbackOpen,
      setFeedbackOpen,
      runnerModalOpen,
      setRunnerModalOpen,
      runnerModalTab,
      openRunnerModal,
      linuxDesktopUrl,
      setLinuxDesktopUrl,
      attentionQueue,
      dismissAttentionItem,
      jumpToNextAttention,
      upNextByThreadId,
      addUpNext,
      updateUpNext,
      removeUpNext,
      reorderUpNext,
      pendingApprovalsByThreadId,
      setThreadPendingApprovals,
      ensurePendingApprovalsLoaded,
      resolveApproval,
      dispatchPrompt,
      lastDowngradeNotice,
      clearDowngradeNotice: () => setLastDowngradeNotice(null),
      toasts,
      pushToast,
      dismissToast,
    }),
    [
      serverUrl,
      token,
      api,
      me,
      agentProfiles,
      isConnecting,
      authError,
      connect,
      disconnect,
      runners,
      workspaces,
      swarms,
      threads,
      swarmMessagesBySwarmId,
      previewPortsByRunnerId,
      previewsByWorkspaceId,
      terminalStatusByPtyId,
      sseConnected,
      refreshAll,
      refreshMe,
      refreshRunners,
      refreshWorkspaces,
      refreshSwarms,
      refreshThreads,
      refreshSwarmDetail,
      refreshWorkspacePorts,
      activeView,
      activeWorkspaceId,
      activeWorkspace,
      activeSwarmId,
      activeSwarm,
      activeThreadId,
      activeThread,
      selectedFilePath,
      selectedDiffPath,
      selectedPreviewPort,
      openFileInSource,
      openFileInDiffs,
      openPortInPreview,
      inspectThread,
      theme,
      setTheme,
      toggleTheme,
      focusMode,
      toggleFocusMode,
      chimeEnabled,
      toggleChime,
      sidebarCollapsed,
      toggleSidebar,
      chatCollapsed,
      toggleChat,
      terminalOpen,
      toggleTerminal,
      commandPaletteOpen,
      feedbackOpen,
      runnerModalOpen,
      runnerModalTab,
      openRunnerModal,
      linuxDesktopUrl,
      setLinuxDesktopUrl,
      attentionQueue,
      dismissAttentionItem,
      jumpToNextAttention,
      upNextByThreadId,
      addUpNext,
      updateUpNext,
      removeUpNext,
      reorderUpNext,
      pendingApprovalsByThreadId,
      setThreadPendingApprovals,
      ensurePendingApprovalsLoaded,
      resolveApproval,
      dispatchPrompt,
      lastDowngradeNotice,
      toasts,
      pushToast,
      dismissToast,
    ],
  );

  return <WorkbenchContext.Provider value={value}>{children}</WorkbenchContext.Provider>;
};

export function useWorkbench(): WorkbenchContextValue {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) {
    throw new Error("useWorkbench must be used inside WorkbenchProvider");
  }
  return ctx;
}
