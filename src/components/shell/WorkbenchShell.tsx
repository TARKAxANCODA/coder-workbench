import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Bug,
  CheckCircle2,
  Crosshair,
  FileCode2,
  GitBranch,
  GitCompare,
  Globe,
  Info,
  LogOut,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Server,
  Settings,
  Sun,
  Terminal,
  Volume2,
  VolumeX,
  Workflow,
  X,
  XCircle,
} from "lucide-react";
import { clamp, formatCurrency, formatRelativeTime, isAdminRole } from "../../lib/format";
import type { AttentionItem, PrimaryView } from "../../lib/types";
import { useWorkbench, type ToastMessage } from "../../state/store";
import { ResizeHandle } from "./ResizeHandle";
import { Sidebar } from "./Sidebar";

export interface WorkbenchShellProps {
  chatPane: React.ReactNode;
  mainStage: React.ReactNode;
  terminalDrawer: React.ReactNode;
  diffCount?: number;
  onLaunchSwarm?: () => void;
}

function getInitials(name?: string | null): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
}

function getAttentionKindMeta(kind: AttentionItem["kind"]): {
  label: string;
  dot: string;
  pill: string;
} {
  switch (kind) {
    case "approval":
      return {
        label: "Approval",
        dot: "bg-[var(--state-warn)]",
        pill: "bg-[var(--state-warn-bg)] text-[var(--state-warn-text)] border-[var(--state-warn-border)]",
      };
    case "question":
      return {
        label: "Input",
        dot: "bg-[var(--state-info)]",
        pill: "bg-[var(--state-info-bg)] text-[var(--state-info-text)] border-[var(--state-info-border)]",
      };
    default:
      return {
        label: "Ready",
        dot: "bg-[var(--state-ok)]",
        pill: "bg-[var(--state-ok-bg)] text-[var(--state-ok-text)] border-[var(--state-ok-border)]",
      };
  }
}

const RailTooltip: React.FC<{ label: string; shortcut?: string }> = ({ label, shortcut }) => (
  <span
    role="tooltip"
    className="pointer-events-none absolute left-[calc(100%+10px)] top-1/2 z-50 -translate-y-1/2 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] opacity-0 shadow-[var(--shadow-popover)] transition-opacity duration-150 group-hover:opacity-100 flex items-center gap-2"
  >
    <span>{label}</span>
    {shortcut && <span className="font-mono text-[10px] text-[var(--text-muted)]">{shortcut}</span>}
  </span>
);

const ToastItem: React.FC<{ toast: ToastMessage; onDismiss: (id: string) => void }> = ({
  toast,
  onDismiss,
}) => {
  const style = useMemo(() => {
    switch (toast.kind) {
      case "success":
        return {
          border: "border-[var(--state-ok-border)]",
          icon: <CheckCircle2 className="w-4 h-4 text-[var(--state-ok)] shrink-0 mt-0.5" />,
        };
      case "warning":
        return {
          border: "border-[var(--state-warn-border)]",
          icon: <AlertTriangle className="w-4 h-4 text-[var(--state-warn)] shrink-0 mt-0.5" />,
        };
      case "error":
        return {
          border: "border-[var(--state-err-border)]",
          icon: <XCircle className="w-4 h-4 text-[var(--state-err)] shrink-0 mt-0.5" />,
        };
      default:
        return {
          border: "border-[var(--state-accent-border)]",
          icon: <Info className="w-4 h-4 text-[var(--state-accent-text)] shrink-0 mt-0.5" />,
        };
    }
  }, [toast.kind]);

  return (
    <div
      role="status"
      className={`pointer-events-auto studio-card ${style.border} px-3.5 py-2.5 flex items-start gap-2.5`}
    >
      {style.icon}
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-[var(--text-primary)] leading-snug">
          {toast.title}
        </div>
        {toast.detail && (
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)] leading-snug break-words">
            {toast.detail}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export const WorkbenchShell: React.FC<WorkbenchShellProps> = ({
  chatPane,
  mainStage,
  terminalDrawer,
  diffCount,
  onLaunchSwarm,
}) => {
  const {
    me,
    threads,
    activeWorkspace,
    runners,
    sseConnected,
    activeView,
    setActiveView,
    sidebarCollapsed,
    toggleSidebar,
    chatCollapsed,
    toggleChat,
    terminalOpen,
    toggleTerminal,
    theme,
    toggleTheme,
    focusMode,
    toggleFocusMode,
    chimeEnabled,
    toggleChime,
    setCommandPaletteOpen,
    setFeedbackOpen,
    openRunnerModal,
    attentionQueue,
    jumpToNextAttention,
    dismissAttentionItem,
    inspectThread,
    disconnect,
    toasts,
    dismissToast,
  } = useWorkbench();

  const [sidebarWidth, setSidebarWidth] = useState(264);
  const [chatWidth, setChatWidth] = useState(376);
  const [terminalHeight, setTerminalHeight] = useState(240);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  const attentionRef = useRef<HTMLDivElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!attentionOpen && !accountOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (attentionOpen && attentionRef.current && !attentionRef.current.contains(target)) {
        setAttentionOpen(false);
      }
      if (accountOpen && accountRef.current && !accountRef.current.contains(target)) {
        setAccountOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAttentionOpen(false);
        setAccountOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [attentionOpen, accountOpen]);

  const showAdminItem = activeView === "admin" || isAdminRole(me?.user.role);

  const swarmStatus = useMemo(() => {
    const scoped = activeWorkspace
      ? threads.filter((t) => t.workspace_id === activeWorkspace.id && t.swarm_id)
      : threads.filter((t) => Boolean(t.swarm_id));
    if (scoped.some((t) => t.state === "waiting_approval")) return "approval" as const;
    if (scoped.some((t) => t.state === "working")) return "working" as const;
    return "idle" as const;
  }, [threads, activeWorkspace]);

  const workspaceRunnerOnline = useMemo(() => {
    if (!activeWorkspace) return sseConnected;
    const found = runners.find((r) => r.id === activeWorkspace.runner_id);
    const status = found?.status ?? activeWorkspace.runner_status;
    return status === "online";
  }, [activeWorkspace, runners, sseConnected]);

  const budgetSummary = useMemo(() => {
    if (!me?.budgets || me.budgets.length === 0) return null;
    const b =
      me.budgets.find((item) => item.scope_type === "user" && item.scope_id === me.user.id) ??
      me.budgets.find((item) => item.scope_type === "user") ??
      me.budgets[0];
    if (!b) return null;
    const pct =
      b.hard_limit_microcents > 0
        ? Math.min(100, Math.max(0, (b.spent_microcents / b.hard_limit_microcents) * 100))
        : 0;
    return {
      spent: formatCurrency(b.spent_microcents, me.tenant),
      limit: b.hard_limit_microcents > 0 ? formatCurrency(b.hard_limit_microcents, me.tenant) : "∞",
      pct,
      barColor:
        pct >= 90
          ? "bg-[var(--state-err)]"
          : pct >= 75
            ? "bg-[var(--state-warn)]"
            : "bg-[var(--state-ok)]",
    };
  }, [me]);

  const navItems: Array<{
    id: PrimaryView;
    label: string;
    shortcut: string;
    icon: React.ReactNode;
    badge?: number;
    dot?: "approval" | "working" | null;
  }> = [
    { id: "preview", label: "Live Preview", shortcut: "⌘1", icon: <Globe className="w-[18px] h-[18px]" /> },
    { id: "source", label: "Source Code", shortcut: "⌘2", icon: <FileCode2 className="w-[18px] h-[18px]" /> },
    {
      id: "diffs",
      label: "Diffs & Review",
      shortcut: "⌘3",
      icon: <GitCompare className="w-[18px] h-[18px]" />,
      badge: diffCount,
    },
    {
      id: "swarm",
      label: "Swarms & Configs",
      shortcut: "⌘4",
      icon: <Workflow className="w-[18px] h-[18px]" />,
      dot: swarmStatus === "idle" ? null : swarmStatus,
    },
  ];

  const hasApprovals = attentionQueue.some((i) => i.kind === "approval");

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Slim Left Navigation Rail (54px) */}
      <nav
        aria-label="Workbench Navigation"
        className="relative z-30 flex h-full w-[54px] shrink-0 flex-col items-center border-r border-[var(--border-subtle)] bg-[var(--bg-pane)] py-2 select-none"
      >
        {/* Top: Workspaces & Threads Slide-Out Drawer Toggle */}
        <div className="group relative">
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? "Open Workspaces & Threads" : "Close Workspaces & Threads"}
            aria-expanded={!sidebarCollapsed}
            className={`relative flex h-9 w-9 items-center justify-center rounded-xl border transition-all cursor-pointer ${
              !sidebarCollapsed
                ? "border-[var(--border-strong)] bg-[var(--bg-surface-active)] text-[var(--accent-cobalt)]"
                : "border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
            }`}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-[18px] h-[18px]" />
            ) : (
              <PanelLeftClose className="w-[18px] h-[18px]" />
            )}
            <span
              className={`absolute bottom-1.5 right-1.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-pane)] ${
                workspaceRunnerOnline ? "bg-[var(--state-ok)]" : "bg-[var(--state-warn)]"
              }`}
            />
          </button>
          <RailTooltip
            label={sidebarCollapsed ? "Workspaces & Threads" : "Hide Sidebar"}
            shortcut="⌘B"
          />
        </div>

        <div className="my-2 h-px w-6 bg-[var(--border-hairline)]" />

        {/* Primary Stage Views: Preview (baseline) -> Code -> Diffs -> Swarms & Configs */}
        <div className="flex flex-col items-center gap-1.5">
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <div key={item.id} className="group relative">
                <button
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  aria-label={item.label}
                  aria-current={isActive ? "page" : undefined}
                  className={`relative flex h-9 w-9 items-center justify-center rounded-xl transition-all cursor-pointer ${
                    isActive
                      ? "bg-[var(--accent-cobalt)] text-white shadow-[var(--shadow-cta)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {item.icon}
                  {typeof item.badge === "number" && item.badge > 0 && (
                    <span
                      className={`absolute -right-1 -top-1 min-w-[16px] h-[16px] px-1 rounded-full font-mono text-[9.5px] font-bold tabular-nums leading-[16px] text-center ${
                        isActive
                          ? "bg-[var(--accent-orange)] text-white"
                          : "bg-[var(--accent-cobalt)] text-white"
                      }`}
                    >
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  )}
                  {item.dot && (
                    <span
                      className={`absolute right-1 top-1 h-2 w-2 rounded-full ring-2 ${
                        isActive ? "ring-[var(--accent-cobalt)]" : "ring-[var(--bg-pane)]"
                      } ${
                        item.dot === "approval"
                          ? "bg-[var(--state-warn)] animate-pulse-dot"
                          : "bg-[var(--state-ok)] animate-pulse-dot"
                      }`}
                    />
                  )}
                </button>
                <RailTooltip label={item.label} shortcut={item.shortcut} />
              </div>
            );
          })}
        </div>

        <div className="my-2 h-px w-6 bg-[var(--border-hairline)]" />

        {/* Contextual Workspace Toggles: Chat, Terminal, Attention */}
        <div className="flex flex-col items-center gap-1.5">
          {activeView !== "admin" && (
            <div className="group relative">
              <button
                type="button"
                onClick={toggleChat}
                aria-label={chatCollapsed ? "Show Agent Chat" : "Hide Agent Chat"}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-all cursor-pointer ${
                  !chatCollapsed
                    ? "bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
                }`}
              >
                <MessageSquare className="w-[17px] h-[17px]" />
              </button>
              <RailTooltip label={chatCollapsed ? "Show Agent Chat" : "Hide Agent Chat"} />
            </div>
          )}

          <div className="group relative">
            <button
              type="button"
              onClick={toggleTerminal}
              aria-label="Toggle Terminal"
              className={`flex h-9 w-9 items-center justify-center rounded-xl transition-all cursor-pointer ${
                terminalOpen
                  ? "bg-[var(--state-accent-bg)] border border-[var(--state-accent-border)] text-[var(--state-accent-text)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Terminal className="w-[17px] h-[17px]" />
            </button>
            <RailTooltip label="Terminal" shortcut="Ctrl+`" />
          </div>

          {/* Attention Inbox (calm when empty, highlighted when approvals/diffs need action) */}
          <div ref={attentionRef} className="group relative">
            <button
              type="button"
              onClick={() => {
                setAccountOpen(false);
                setAttentionOpen((v) => !v);
              }}
              aria-label="Attention Queue"
              aria-expanded={attentionOpen}
              className={`relative flex h-9 w-9 items-center justify-center rounded-xl border transition-all cursor-pointer ${
                hasApprovals
                  ? "border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn-text)]"
                  : attentionQueue.length > 0
                    ? "border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] text-[var(--state-ok-text)]"
                    : "border-transparent text-[var(--text-muted)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Bell className="w-[17px] h-[17px]" />
              {attentionQueue.length > 0 && (
                <span
                  className={`absolute -right-1 -top-1 min-w-[16px] h-[16px] px-1 rounded-full font-mono text-[9.5px] font-bold tabular-nums leading-[16px] text-center text-white ${
                    hasApprovals ? "bg-[var(--state-warn)]" : "bg-[var(--state-ok)]"
                  }`}
                >
                  {attentionQueue.length}
                </span>
              )}
            </button>
            {!attentionOpen && (
              <RailTooltip
                label={
                  attentionQueue.length > 0
                    ? `${attentionQueue.length} item${attentionQueue.length === 1 ? "" : "s"} need attention`
                    : "Attention Inbox"
                }
                shortcut="⌘⇧N"
              />
            )}

            {attentionOpen && (
              <div className="absolute left-[calc(100%+10px)] top-0 z-50 w-[336px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-[var(--shadow-popover)] overflow-hidden">
                <div className="px-3 py-2 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 bg-[var(--bg-pane)]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11.5px] font-semibold text-[var(--text-primary)]">
                      Attention Queue
                    </span>
                    <span className="font-mono tabular-nums text-[10px] px-1.5 py-0 rounded bg-[var(--hover-wash)] text-[var(--text-secondary)]">
                      {attentionQueue.length}
                    </span>
                  </div>
                  {attentionQueue.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        jumpToNextAttention();
                        setAttentionOpen(false);
                      }}
                      className="text-[10.5px] font-medium text-[var(--accent-cobalt)] hover:underline cursor-pointer"
                    >
                      Jump next (⌘⇧N)
                    </button>
                  ) : (
                    <span className="kbd">⌘⇧N</span>
                  )}
                </div>

                {attentionQueue.length === 0 ? (
                  <div className="px-4 py-6 text-center space-y-1">
                    <div className="text-[12px] font-medium text-[var(--text-primary)]">
                      All clear
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Tool approvals, agent questions, and completed diffs appear here.
                    </p>
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-hairline)]">
                    {attentionQueue.map((item) => {
                      const meta = getAttentionKindMeta(item.kind);
                      return (
                        <div
                          key={item.id}
                          className="px-3 py-2.5 hover:bg-[var(--hover-wash)] flex items-start gap-2.5 transition-colors"
                        >
                          <span className={`h-2 w-2 rounded-full shrink-0 mt-1.5 ${meta.dot}`} />
                          <button
                            type="button"
                            onClick={() => {
                              inspectThread(
                                item.threadId,
                                item.kind === "completed" ? "diffs" : undefined,
                              );
                              setAttentionOpen(false);
                            }}
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                                {item.title}
                              </span>
                              <span
                                className={`shrink-0 text-[9.5px] font-medium px-1.5 py-0 rounded border ${meta.pill}`}
                              >
                                {meta.label}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-[var(--text-secondary)] truncate">
                              {item.detail}
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-[10px] font-mono text-[var(--text-muted)]">
                              {item.branch && (
                                <span className="inline-flex items-center gap-1 truncate max-w-[140px]">
                                  <GitBranch className="w-2.5 h-2.5 shrink-0" />
                                  <span className="truncate">{item.branch}</span>
                                </span>
                              )}
                              <span className="tabular-nums shrink-0">
                                {formatRelativeTime(item.updatedAt)}
                              </span>
                            </div>
                          </button>

                          {item.kind === "completed" && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                dismissAttentionItem(item.threadId);
                              }}
                              title="Dismiss from queue"
                              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--hover-wash)] shrink-0 transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex-1" />

        {/* Bottom Utility Stack */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="group relative">
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label="Command Palette"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <Search className="w-[17px] h-[17px]" />
            </button>
            <RailTooltip label="Command Palette" shortcut="⌘K" />
          </div>

          <div className="group relative">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle Color Theme"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              {theme === "light" ? (
                <Moon className="w-[17px] h-[17px]" />
              ) : (
                <Sun className="w-[17px] h-[17px] text-[var(--state-warn)]" />
              )}
            </button>
            <RailTooltip
              label={theme === "light" ? "Dark Theme" : "Light Theme"}
            />
          </div>

          {showAdminItem && (
            <div className="group relative">
              <button
                type="button"
                onClick={() => setActiveView("admin")}
                aria-label="Admin Console"
                aria-current={activeView === "admin" ? "page" : undefined}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-all cursor-pointer ${
                  activeView === "admin"
                    ? "bg-[var(--accent-cobalt)] text-white shadow-[var(--shadow-cta)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Settings className="w-[17px] h-[17px]" />
              </button>
              <RailTooltip label="Admin & Budgets" />
            </div>
          )}

          {/* Account & Preferences Popover (absorbs Focus, Chime, Feedback, Runners, Disconnect) */}
          <div ref={accountRef} className="group relative pt-1">
            <button
              type="button"
              onClick={() => {
                setAttentionOpen(false);
                setAccountOpen((v) => !v);
              }}
              aria-label="Account and Preferences"
              aria-expanded={accountOpen}
              className={`flex h-9 w-9 items-center justify-center rounded-xl border font-mono text-[11px] font-bold transition-all cursor-pointer ${
                accountOpen
                  ? "border-[var(--border-strong)] bg-[var(--bg-surface-active)] text-[var(--accent-cobalt)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {getInitials(me?.user.display_name)}
            </button>
            {!accountOpen && (
              <RailTooltip label={me?.user.display_name || "Account & Settings"} />
            )}

            {accountOpen && (
              <div className="absolute bottom-0 left-[calc(100%+10px)] z-50 w-[264px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-[var(--shadow-popover)] overflow-hidden">
                <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
                        {me?.user.display_name || "User"}
                      </div>
                      <div className="truncate text-[11px] text-[var(--text-muted)]">
                        {me?.user.email || me?.tenant.name}
                      </div>
                    </div>
                    {me?.user.role && (
                      <span className="shrink-0 rounded bg-[var(--hover-wash)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--text-secondary)]">
                        {me.user.role}
                      </span>
                    )}
                  </div>

                  {budgetSummary && (
                    <div className="mt-2.5">
                      <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums text-[var(--text-secondary)]">
                        <span>Budget</span>
                        <span>
                          {budgetSummary.spent} / {budgetSummary.limit}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-inset)]">
                        <div
                          className={`h-full rounded-full ${budgetSummary.barColor}`}
                          style={{ width: `${budgetSummary.pct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="p-1.5 space-y-0.5 text-[12px]">
                  <button
                    type="button"
                    onClick={() => toggleFocusMode()}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Crosshair className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      <span>Focus Mode</span>
                    </span>
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                        focusMode
                          ? "bg-[var(--state-accent-bg)] text-[var(--state-accent-text)]"
                          : "text-[var(--text-muted)]"
                      }`}
                    >
                      {focusMode ? "ON" : "OFF"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleChime()}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      {chimeEnabled ? (
                        <Volume2 className="w-3.5 h-3.5 text-[var(--state-ok)]" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      )}
                      <span>Notification Chime</span>
                    </span>
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                        chimeEnabled
                          ? "bg-[var(--state-ok-bg)] text-[var(--state-ok-text)]"
                          : "text-[var(--text-muted)]"
                      }`}
                    >
                      {chimeEnabled ? "ON" : "OFF"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAccountOpen(false);
                      openRunnerModal("workspace");
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors cursor-pointer"
                  >
                    <Server className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>Workspaces & Runners</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAccountOpen(false);
                      setFeedbackOpen(true);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Bug className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      <span>Pin Feedback</span>
                    </span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">⌘⇧F</span>
                  </button>

                  <div className="my-1 h-px bg-[var(--border-hairline)]" />

                  <button
                    type="button"
                    onClick={() => {
                      setAccountOpen(false);
                      disconnect();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--state-err-text)] hover:bg-[var(--state-err-bg)] transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Disconnect</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </nav>

      {/* On-Demand Expandable Workspaces & Threads Drawer */}
      {!sidebarCollapsed && (
        <>
          <aside
            style={{ width: sidebarWidth }}
            className="shrink-0 h-full overflow-hidden flex flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-pane)]"
          >
            <Sidebar onLaunchSwarm={onLaunchSwarm} />
          </aside>
          <ResizeHandle
            orientation="vertical"
            onDelta={(dx) => setSidebarWidth((w) => clamp(w + dx, 220, 360))}
          />
        </>
      )}

      {/* Main Content Area: Chat + Swappable Main Stage + Optional Terminal Drawer */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[var(--bg-canvas)]">
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {activeView === "admin" ? (
            <main className="flex-1 min-w-0 h-full overflow-hidden flex flex-col bg-[var(--bg-canvas)]">
              {mainStage}
            </main>
          ) : (
            <>
              {!chatCollapsed && (
                <>
                  <section
                    style={{ width: chatWidth }}
                    className="shrink-0 h-full overflow-hidden flex flex-col bg-[var(--bg-inset)]"
                  >
                    {chatPane}
                  </section>
                  <ResizeHandle
                    orientation="vertical"
                    onDelta={(dx) => setChatWidth((w) => clamp(w + dx, 290, 560))}
                  />
                </>
              )}
              <main className="flex-1 min-w-0 h-full overflow-hidden flex flex-col bg-[var(--bg-canvas)]">
                {mainStage}
              </main>
            </>
          )}
        </div>

        {terminalOpen && (
          <>
            <ResizeHandle
              orientation="horizontal"
              onDelta={(dy) => setTerminalHeight((h) => clamp(h - dy, 140, 520))}
            />
            <section
              style={{ height: terminalHeight }}
              className="shrink-0 w-full overflow-hidden flex flex-col bg-[var(--bg-inset)]"
            >
              {terminalDrawer}
            </section>
          </>
        )}
      </div>

      {/* Floating Non-Intrusive Toast Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[320px] max-w-[calc(100vw-2rem)] pointer-events-none"
        >
          {toasts.map((toast) => (
            <ToastItem key={toast.id} toast={toast} onDismiss={dismissToast} />
          ))}
        </div>
      )}
    </div>
  );
};
