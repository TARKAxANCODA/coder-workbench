import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal as XTerm, type ITheme } from "@xterm/xterm";
import {
  AlertTriangle,
  Eraser,
  Maximize2,
  Minimize2,
  Plus,
  RotateCw,
  Terminal as TerminalIcon,
  WifiOff,
  X,
} from "lucide-react";
import type { CoderApiClient } from "../../lib/api";
import type { TerminalStatusInfo } from "../../lib/types";
import { useWorkbench } from "../../state/store";

type ConnectionState = "connecting" | "connected" | "disconnected" | "error";

interface TerminalTab {
  id: string;
  ptyId: string;
  label: string;
  workspaceId: string;
  threadId?: string;
  branchLabel?: string;
  reconnectNonce: number;
  clearNonce: number;
}

interface TabConnectionMeta {
  state: ConnectionState;
  detail?: string;
}

const STUDIO_PAPER_TERM_THEME: ITheme = {
  background: "#FAF8F2",
  foreground: "#162052",
  cursor: "#1642F5",
  cursorAccent: "#FAF8F2",
  selectionBackground: "rgba(22, 66, 245, 0.18)",
  selectionForeground: "#162052",
  black: "#162052",
  red: "#DC2626",
  green: "#15803D",
  yellow: "#C2570A",
  blue: "#1642F5",
  magenta: "#7E22CE",
  cyan: "#0E7490",
  white: "#EDE9DE",
  brightBlack: "#697499",
  brightRed: "#EF4444",
  brightGreen: "#16A34A",
  brightYellow: "#EA580C",
  brightBlue: "#2563EB",
  brightMagenta: "#9333EA",
  brightCyan: "#0891B2",
  brightWhite: "#FFFFFF",
};

const GHOSTTY_OBSIDIAN_THEME: ITheme = {
  background: "#090A0D",
  foreground: "#E6E8EE",
  cursor: "#3B82F6",
  cursorAccent: "#090A0D",
  selectionBackground: "rgba(59, 130, 246, 0.28)",
  selectionForeground: "#F8FAFC",
  black: "#161921",
  red: "#EF4444",
  green: "#22C55E",
  yellow: "#F59E0B",
  blue: "#3B82F6",
  magenta: "#A78BFA",
  cyan: "#22D3EE",
  white: "#CBD5E1",
  brightBlack: "#687082",
  brightRed: "#F87171",
  brightGreen: "#4ADE80",
  brightYellow: "#FBBF24",
  brightBlue: "#60A5FA",
  brightCyan: "#67E8F9",
  brightMagenta: "#C4B5FD",
  brightWhite: "#F8FAFC",
};

function renderOscBadge(info?: TerminalStatusInfo): React.ReactNode {
  if (!info || info.state === "idle") return null;

  switch (info.state) {
    case "working":
      return (
        <span
          title={info.detail || "Command running"}
          className="inline-flex max-w-[110px] items-center gap-1 truncate rounded border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-1.5 py-0 font-mono text-[9.5px] leading-4 text-[var(--state-ok-text)]"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--state-ok)] animate-pulse-dot" />
          <span className="truncate">{info.detail || "working"}</span>
        </span>
      );
    case "blocked":
      return (
        <span
          title={info.detail || "Waiting for input"}
          className="inline-flex max-w-[110px] items-center gap-1 truncate rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0 font-mono text-[9.5px] leading-4 text-[var(--state-warn-text)]"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--state-warn)]" />
          <span className="truncate">{info.detail || "blocked"}</span>
        </span>
      );
    case "done":
      return (
        <span
          title={info.detail || "Completed"}
          className="inline-flex max-w-[110px] items-center gap-1 truncate rounded border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-1.5 py-0 font-mono text-[9.5px] leading-4 text-[var(--state-ok)]"
        >
          <span className="truncate">{info.detail || "done"}</span>
        </span>
      );
    case "error":
      return (
        <span
          title={info.detail || "Exited with error"}
          className="inline-flex max-w-[110px] items-center gap-1 truncate rounded border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-1.5 py-0 font-mono text-[9.5px] leading-4 text-[var(--state-err-text)]"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--state-err)]" />
          <span className="truncate">{info.detail || "error"}</span>
        </span>
      );
    default:
      return null;
  }
}

interface TerminalSessionPaneProps {
  api: CoderApiClient | null;
  tab: TerminalTab;
  isActive: boolean;
  isRunnerOffline: boolean;
  maximized: boolean;
  theme: "light" | "dark";
  onStatusChange: (tabId: string, meta: TabConnectionMeta) => void;
}

const TerminalSessionPane: React.FC<TerminalSessionPaneProps> = ({
  api,
  tab,
  isActive,
  isRunnerOffline,
  maximized,
  theme,
  onStatusChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const lastSentSizeRef = useRef<{ cols: number; rows: number } | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const sendResizeFrame = useCallback((cols: number, rows: number, force = false) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (cols < 2 || rows < 1) return;
    const prev = lastSentSizeRef.current;
    if (!force && prev && prev.cols === cols && prev.rows === rows) return;
    lastSentSizeRef.current = { cols, rows };
    ws.send(JSON.stringify({ resize: { cols, rows } }));
  }, []);

  const fitTerminal = useCallback(
    (forceResizeFrame = false) => {
      const container = containerRef.current;
      const fit = fitRef.current;
      const term = termRef.current;
      if (!container || !fit || !term) return;
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      try {
        fit.fit();
        sendResizeFrame(term.cols, term.rows, forceResizeFrame);
      } catch {
        // Ignore transient layout measurements
      }
    },
    [sendResizeFrame],
  );

  // 1. Mount xterm.js once per tab lifecycle so switching tabs preserves scrollback & PTY state
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: "bar",
      fontFamily:
        '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      fontSize: 12.5,
      lineHeight: 1.38,
      letterSpacing: 0,
      scrollback: 5000,
      convertEol: false,
      theme: theme === "dark" ? GHOSTTY_OBSIDIAN_THEME : STUDIO_PAPER_TERM_THEME,
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon((_event, uri) => {
      window.open(uri, "_blank", "noopener,noreferrer");
    });

    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);
    term.open(container);

    termRef.current = term;
    fitRef.current = fitAddon;

    const encoder = new TextEncoder();

    const dataDisposable = term.onData((data) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(encoder.encode(data));
      }
    });

    const resizeDisposable = term.onResize(({ cols, rows }) => {
      sendResizeFrame(cols, rows);
    });

    let rafId = 0;
    const scheduleFit = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        fitTerminal(false);
      });
    };

    const resizeObserver = new ResizeObserver(scheduleFit);
    resizeObserver.observe(container);
    scheduleFit();

    let fontsDisposed = false;
    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(() => {
        if (!fontsDisposed) {
          scheduleFit();
        }
      });
    }

    return () => {
      fontsDisposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      lastSentSizeRef.current = null;
    };
  }, [fitTerminal, sendResizeFrame]);

  // 2. Connect / reconnect WebSocket to workspace PTY
  useEffect(() => {
    if (!api) {
      onStatusChangeRef.current(tab.id, { state: "disconnected", detail: "Not authenticated" });
      return;
    }

    if (isRunnerOffline) {
      onStatusChangeRef.current(tab.id, { state: "disconnected", detail: "Runner offline" });
      return;
    }

    let disposed = false;
    let wasConnected = false;

    const wsUrl = api.resolveTerminalWsUrl(tab.workspaceId, tab.ptyId, tab.threadId);
    onStatusChangeRef.current(tab.id, { state: "connecting" });

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      onStatusChangeRef.current(tab.id, {
        state: "error",
        detail: err instanceof Error ? err.message : "WebSocket creation failed",
      });
      return;
    }

    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = () => {
      if (disposed) {
        ws.close();
        return;
      }
      wasConnected = true;
      lastSentSizeRef.current = null;

      // On explicit reconnect, reset screen cleanly before 128 KB scrollback replay arrives
      if (tab.reconnectNonce > 0) {
        termRef.current?.reset();
      }

      onStatusChangeRef.current(tab.id, { state: "connected" });

      window.requestAnimationFrame(() => {
        if (disposed) return;
        fitTerminal(true);
        const term = termRef.current;
        if (term) {
          sendResizeFrame(term.cols, term.rows, true);
        }
      });
    };

    ws.onmessage = (event: MessageEvent) => {
      if (disposed) return;
      const term = termRef.current;
      if (!term) return;

      if (event.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(event.data));
      } else if (typeof event.data === "string") {
        term.write(event.data);
      } else if (event.data instanceof Blob) {
        void event.data.arrayBuffer().then((buf) => {
          if (!disposed) {
            termRef.current?.write(new Uint8Array(buf));
          }
        });
      }
    };

    ws.onerror = () => {
      if (disposed) return;
      onStatusChangeRef.current(tab.id, {
        state: "error",
        detail: "Connection error — check runner or proxy status",
      });
    };

    ws.onclose = (ev) => {
      if (disposed) return;
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      const detail = ev.reason || (ev.code === 1006 ? "Connection closed unexpectedly" : undefined);
      onStatusChangeRef.current(tab.id, {
        state: "disconnected",
        detail,
      });
      if (wasConnected) {
        termRef.current?.write(
          "\r\n\x1b[38;5;242m[session disconnected — click Reconnect to resume]\x1b[0m\r\n",
        );
      }
    };

    return () => {
      disposed = true;
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    };
  }, [
    api,
    tab.id,
    tab.workspaceId,
    tab.ptyId,
    tab.threadId,
    tab.reconnectNonce,
    isRunnerOffline,
    fitTerminal,
    sendResizeFrame,
  ]);

  // 3. Clear buffer when Clear button is pressed
  useEffect(() => {
    if (tab.clearNonce > 0) {
      termRef.current?.clear();
      termRef.current?.focus();
    }
  }, [tab.clearNonce]);

  // 3b. Keep xterm palette synced with active Studio Paper / Obsidian Dark theme
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme =
        theme === "dark" ? GHOSTTY_OBSIDIAN_THEME : STUDIO_PAPER_TERM_THEME;
    }
  }, [theme]);

  // 4. Re-fit & focus when switching active tab or toggling maximize
  useEffect(() => {
    if (!isActive) return;
    const raf = window.requestAnimationFrame(() => {
      fitTerminal(false);
      termRef.current?.focus();
    });
    const timer = window.setTimeout(() => {
      fitTerminal(false);
    }, 65);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [isActive, maximized, fitTerminal]);

  return (
    <div
      onMouseDown={() => termRef.current?.focus()}
      className={`absolute inset-0 bg-[var(--bg-canvas)] ${
        isActive ? "z-10 opacity-100 pointer-events-auto" : "z-0 opacity-0 pointer-events-none invisible"
      }`}
    >
      <div ref={containerRef} className="h-full w-full overflow-hidden" />
    </div>
  );
};

export const TerminalDrawer: React.FC = () => {
  const {
    api,
    activeWorkspace,
    activeThread,
    runners,
    terminalStatusByPtyId,
    setTerminalOpen,
    openRunnerModal,
    theme,
  } = useWorkbench();

  const [tabsByWorkspace, setTabsByWorkspace] = useState<Record<string, TerminalTab[]>>({});
  const [activeTabByWorkspace, setActiveTabByWorkspace] = useState<Record<string, string>>({});
  const [connStatusByTabId, setConnStatusByTabId] = useState<Record<string, TabConnectionMeta>>({});
  const [maximized, setMaximized] = useState(false);

  const nextNumByWorkspaceRef = useRef<Record<string, number>>({});

  const workspaceId = activeWorkspace?.id ?? null;

  const runnerInfo = useMemo(
    () => runners.find((r) => r.id === activeWorkspace?.runner_id) ?? null,
    [runners, activeWorkspace?.runner_id],
  );
  const runnerStatus = runnerInfo?.status ?? activeWorkspace?.runner_status ?? "online";
  const isRunnerOffline = Boolean(activeWorkspace) && runnerStatus === "offline";

  // Ensure active workspace always has a default `shell-1` tab
  useEffect(() => {
    if (!workspaceId) return;
    setTabsByWorkspace((prev) => {
      if (prev[workspaceId] && prev[workspaceId].length > 0) return prev;
      const scopedThread =
        activeThread && activeThread.workspace_id === workspaceId ? activeThread : null;
      const initialTab: TerminalTab = {
        id: `${workspaceId}:shell-1`,
        ptyId: "shell-1",
        label: "shell-1",
        workspaceId,
        threadId: scopedThread?.id,
        branchLabel: scopedThread?.git_branch,
        reconnectNonce: 0,
        clearNonce: 0,
      };
      nextNumByWorkspaceRef.current[workspaceId] = 2;
      return { ...prev, [workspaceId]: [initialTab] };
    });
  }, [workspaceId, activeThread]);

  // Escape exits maximized state cleanly without swallowing terminal keys in normal mode
  useEffect(() => {
    if (!maximized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && e.shiftKey) {
        e.preventDefault();
        setMaximized(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [maximized]);

  const workspaceTabs = useMemo(
    () => (workspaceId ? (tabsByWorkspace[workspaceId] ?? []) : []),
    [tabsByWorkspace, workspaceId],
  );

  const activeTabId = useMemo(() => {
    if (!workspaceId || workspaceTabs.length === 0) return null;
    const saved = activeTabByWorkspace[workspaceId];
    if (saved && workspaceTabs.some((t) => t.id === saved)) return saved;
    return workspaceTabs[0].id;
  }, [workspaceId, workspaceTabs, activeTabByWorkspace]);

  const activeTab = useMemo(
    () => workspaceTabs.find((t) => t.id === activeTabId) ?? null,
    [workspaceTabs, activeTabId],
  );

  const handleStatusChange = useCallback((tabId: string, meta: TabConnectionMeta) => {
    setConnStatusByTabId((prev) => {
      const existing = prev[tabId];
      if (existing && existing.state === meta.state && existing.detail === meta.detail) {
        return prev;
      }
      return { ...prev, [tabId]: meta };
    });
  }, []);

  const handleAddTab = () => {
    if (!workspaceId) return;
    const nextNum = nextNumByWorkspaceRef.current[workspaceId] ?? workspaceTabs.length + 1;
    nextNumByWorkspaceRef.current[workspaceId] = nextNum + 1;
    const ptyId = `shell-${nextNum}`;
    const scopedThread =
      activeThread && activeThread.workspace_id === workspaceId ? activeThread : null;

    const newTab: TerminalTab = {
      id: `${workspaceId}:${ptyId}`,
      ptyId,
      label: ptyId,
      workspaceId,
      threadId: scopedThread?.id,
      branchLabel: scopedThread?.git_branch,
      reconnectNonce: 0,
      clearNonce: 0,
    };

    setTabsByWorkspace((prev) => ({
      ...prev,
      [workspaceId]: [...(prev[workspaceId] ?? []), newTab],
    }));
    setActiveTabByWorkspace((prev) => ({
      ...prev,
      [workspaceId]: newTab.id,
    }));
  };

  const handleCloseTab = (tabId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!workspaceId) return;
    if (workspaceTabs.length <= 1) return;
    const idx = workspaceTabs.findIndex((t) => t.id === tabId);
    const nextList = workspaceTabs.filter((t) => t.id !== tabId);

    setTabsByWorkspace((prev) => ({
      ...prev,
      [workspaceId]: (prev[workspaceId] ?? []).filter((t) => t.id !== tabId),
    }));

    if (activeTabId === tabId && nextList.length > 0) {
      const fallback = nextList[Math.max(0, idx - 1)] ?? nextList[0];
      setActiveTabByWorkspace((curr) => ({ ...curr, [workspaceId]: fallback.id }));
    }

    setConnStatusByTabId((prev) => {
      if (!prev[tabId]) return prev;
      const copy = { ...prev };
      delete copy[tabId];
      return copy;
    });
  };

  const handleReconnectActive = () => {
    if (!workspaceId || !activeTab) return;
    setTabsByWorkspace((prev) => ({
      ...prev,
      [workspaceId]: (prev[workspaceId] ?? []).map((t) =>
        t.id === activeTab.id ? { ...t, reconnectNonce: t.reconnectNonce + 1 } : t,
      ),
    }));
  };

  const handleClearActive = () => {
    if (!workspaceId || !activeTab) return;
    setTabsByWorkspace((prev) => ({
      ...prev,
      [workspaceId]: (prev[workspaceId] ?? []).map((t) =>
        t.id === activeTab.id ? { ...t, clearNonce: t.clearNonce + 1 } : t,
      ),
    }));
  };

  const activeConnMeta: TabConnectionMeta = activeTab
    ? (connStatusByTabId[activeTab.id] ?? { state: "connecting" })
    : { state: "disconnected" };

  const showDisconnectedBanner =
    Boolean(activeWorkspace) &&
    (isRunnerOffline ||
      activeConnMeta.state === "disconnected" ||
      activeConnMeta.state === "error");

  return (
    <div
      className={
        maximized
          ? "fixed inset-x-0 bottom-0 top-11 z-40 flex flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-[0_-16px_48px_rgba(0,0,0,0.75)]"
          : "flex h-full min-h-0 w-full flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      }
    >
      {/* Tab Bar */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-2 select-none">
        {/* Left: Shell Tabs + New Terminal */}
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          <div className="mr-1 flex shrink-0 items-center gap-1.5 pl-1 text-[var(--text-muted)]">
            <TerminalIcon className="h-3.5 w-3.5" />
          </div>

          {workspaceTabs.map((tab) => {
            const isSelected = tab.id === activeTabId;
            const conn = connStatusByTabId[tab.id]?.state ?? "connecting";
            const oscInfo = terminalStatusByPtyId[tab.ptyId];

            const statusDotClass = isRunnerOffline
              ? "bg-[var(--state-err)]"
              : conn === "connected"
                ? "bg-[var(--state-ok)]"
                : conn === "connecting"
                  ? "bg-[var(--state-warn)] animate-pulse-dot"
                  : "bg-[var(--state-err)]";

            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isSelected}
                tabIndex={0}
                onClick={() => {
                  if (workspaceId) {
                    setActiveTabByWorkspace((prev) => ({ ...prev, [workspaceId]: tab.id }));
                  }
                }}
                onKeyDown={(e) => {
                  if ((e.key === "Enter" || e.key === " ") && workspaceId) {
                    e.preventDefault();
                    setActiveTabByWorkspace((prev) => ({ ...prev, [workspaceId]: tab.id }));
                  }
                }}
                title={
                  tab.branchLabel
                    ? `${tab.label} · branch ${tab.branchLabel}`
                    : `${tab.label} · ${activeWorkspace?.name ?? "workspace"}`
                }
                className={`group flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded px-2 font-mono text-[11px] transition-colors ${
                  isSelected
                    ? "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "border border-transparent text-[var(--text-secondary)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass}`} />
                <span>{tab.label}</span>
                {renderOscBadge(oscInfo)}
                {workspaceTabs.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => handleCloseTab(tab.id, e)}
                    aria-label={`Close ${tab.label}`}
                    className="ml-0.5 flex h-4 w-4 items-center justify-center rounded text-[var(--text-muted)] opacity-70 transition-colors hover:bg-[var(--hover-wash-strong)] hover:text-[var(--text-primary)] group-hover:opacity-100"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={handleAddTab}
            disabled={!activeWorkspace}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
            title="New Terminal Tab"
          >
            <Plus className="h-3 w-3" />
            <span className="hidden sm:inline">New Terminal</span>
          </button>
        </div>

        {/* Right: Scope Badge + Reconnect / Clear / Maximize / Close */}
        <div className="flex shrink-0 items-center gap-1">
          {activeWorkspace && (
            <span className="hidden md:inline-flex max-w-[160px] truncate items-center rounded border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
              {activeTab?.branchLabel || activeWorkspace.name}
            </span>
          )}

          <button
            type="button"
            onClick={handleReconnectActive}
            disabled={!activeTab}
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
            title="Reconnect PTY session"
            aria-label="Reconnect terminal"
          >
            <RotateCw
              className={`h-3 w-3 ${
                activeConnMeta.state === "connecting" && !isRunnerOffline ? "animate-spin" : ""
              }`}
            />
          </button>

          <button
            type="button"
            onClick={handleClearActive}
            disabled={!activeTab}
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
            title="Clear terminal screen"
            aria-label="Clear terminal"
          >
            <Eraser className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={() => setMaximized((v) => !v)}
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            title={maximized ? "Restore terminal height" : "Maximize terminal"}
            aria-label={maximized ? "Restore terminal" : "Maximize terminal"}
          >
            {maximized ? (
              <Minimize2 className="h-3 w-3" />
            ) : (
              <Maximize2 className="h-3 w-3" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setMaximized(false);
              setTerminalOpen(false);
            }}
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            title="Close Terminal Drawer (Ctrl+`)"
            aria-label="Close terminal drawer"
          >
            <span className="hidden lg:inline font-mono text-[9.5px] text-[var(--text-muted)]">Ctrl+`</span>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Offline Runner / Disconnected Banner */}
      {showDisconnectedBanner && (
        <div
          className={`flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-[11.5px] ${
            isRunnerOffline
              ? "border-[var(--state-err-border)] bg-[var(--state-err-bg)] text-[var(--state-err-text)]"
              : "border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn-text)]"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            {isRunnerOffline ? (
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-[var(--state-err)]" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--state-warn)]" />
            )}
            <span className="truncate font-mono text-[11px]">
              {isRunnerOffline
                ? `Runner "${runnerInfo?.name || activeWorkspace?.runner_id}" is offline — start workspace-runner to open interactive shells.`
                : `Session ${activeTab?.label ?? ""} disconnected${
                    activeConnMeta.detail ? ` · ${activeConnMeta.detail}` : ""
                  }`}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isRunnerOffline && (
              <button
                type="button"
                onClick={() => openRunnerModal("runner")}
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Manage Runners
              </button>
            )}
            <button
              type="button"
              onClick={handleReconnectActive}
              className="inline-flex items-center gap-1 rounded bg-[var(--accent-cobalt)] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[var(--accent-cobalt-hover)]"
            >
              <RotateCw className="h-3 w-3" />
              Reconnect
            </button>
          </div>
        </div>
      )}

      {/* Persistent Multi-Tab xterm.js Stage */}
      <div className="relative min-h-0 flex-1 bg-[var(--bg-canvas)]">
        {!activeWorkspace ? (
          <div className="flex h-full items-center justify-center p-4 font-mono text-[12px] text-[var(--text-muted)]">
            Select or create a workspace to launch an interactive terminal.
          </div>
        ) : (
          workspaceTabs.map((tab) => (
            <TerminalSessionPane
              key={tab.id}
              api={api}
              tab={tab}
              isActive={tab.id === activeTabId}
              isRunnerOffline={isRunnerOffline}
              maximized={maximized}
              theme={theme}
              onStatusChange={handleStatusChange}
            />
          ))
        )}
      </div>
    </div>
  );
};
