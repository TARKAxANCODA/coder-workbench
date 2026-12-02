import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bug,
  CheckCircle2,
  ChevronDown,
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
  Settings,
  Sun,
  Terminal,
  Volume2,
  VolumeX,
  Workflow,
  X,
  XCircle,
} from "lucide-react";
import { clamp, formatRelativeTime, isAdminRole } from "../../lib/format";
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

function getAttentionDotClass(items: AttentionItem[]): string {
  if (items.some((i) => i.kind === "approval")) return "bg-[var(--state-warn)] animate-pulse-dot";
  if (items.some((i) => i.kind === "question")) return "bg-[var(--state-info)]";
  if (items.length > 0) return "bg-[var(--state-ok)]";
  return "bg-[var(--text-faint)]";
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
        <div className="text-[12px] font-medium text-[var(--text-primary)] leading-snug">{toast.title}</div>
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
    attentionQueue,
    jumpToNextAttention,
    dismissAttentionItem,
    inspectThread,
    disconnect,
    toasts,
    dismissToast,
  } = useWorkbench();

  const [sidebarWidth, setSidebarWidth] = useState(252);
  const [chatWidth, setChatWidth] = useState(360);
  const [terminalHeight, setTerminalHeight] = useState(240);
  const [attentionOpen, setAttentionOpen] = useState(false);

  const attentionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!attentionOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (attentionRef.current && !attentionRef.current.contains(e.target as Node)) {
        setAttentionOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAttentionOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [attentionOpen]);

  const showAdminTab = activeView === "admin" || isAdminRole(me?.user.role);

  const viewTabs: Array<{
    id: PrimaryView;
    label: string;
    shortcut?: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: "swarm", label: "Swarm", shortcut: "⌘1", icon: <Workflow className="w-3.5 h-3.5" /> },
    { id: "source", label: "Source", shortcut: "⌘2", icon: <FileCode2 className="w-3.5 h-3.5" /> },
    {
      id: "diffs",
      label: "Diffs",
      shortcut: "⌘3",
      icon: <GitCompare className="w-3.5 h-3.5" />,
      badge: diffCount,
    },
    { id: "preview", label: "Live Preview", shortcut: "⌘4", icon: <Globe className="w-3.5 h-3.5" /> },
  ];

  const hasApprovals = attentionQueue.some((i) => i.kind === "approval");

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Resizable Left Sidebar */}
      {!sidebarCollapsed && (
        <>
          <aside
            style={{ width: sidebarWidth }}
            className="shrink-0 h-full overflow-hidden flex flex-col"
          >
            <Sidebar onLaunchSwarm={onLaunchSwarm} />
          </aside>
          <ResizeHandle
            orientation="vertical"
            onDelta={(dx) => setSidebarWidth((w) => clamp(w + dx, 200, 360))}
          />
        </>
      )}

      {/* Right Main Area */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[var(--bg-canvas)]">
        {/* Top Bar (48px) */}
        <header className="h-12 shrink-0 bg-[var(--bg-pane)] border-b border-[var(--border-subtle)] px-3 flex items-center justify-between gap-2 select-none">
          {/* Left: Sidebar Toggle + Main View Tabs */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? "Show Sidebar (⌘B)" : "Hide Sidebar (⌘B)"}
              aria-label="Toggle Sidebar"
              className={`h-8 w-8 rounded-lg flex items-center justify-center border transition-colors shrink-0 cursor-pointer ${
                sidebarCollapsed
                  ? "bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)]"
                  : "bg-transparent border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--hover-wash)]"
              }`}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-3.5 h-3.5" />
              ) : (
                <PanelLeftClose className="w-3.5 h-3.5" />
              )}
            </button>

            <div className="h-4 w-px bg-[var(--border-hairline)] shrink-0" />

            <nav
              aria-label="Primary Views"
              className="flex items-center gap-1 rounded-xl bg-[var(--bg-inset)] border border-[var(--border-subtle)] p-0.5 min-w-0"
            >
              {viewTabs.map((tab) => {
                const isActive = activeView === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveView(tab.id)}
                    title={tab.shortcut ? `${tab.label} (${tab.shortcut})` : tab.label}
                    className={`h-7 px-3 rounded-[9px] text-[12px] font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                      isActive
                        ? "bg-[var(--accent-cobalt)] text-white"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--hover-wash)]"
                    }`}
                  >
                    <span className={isActive ? "text-white" : "text-[var(--text-muted)]"}>
                      {tab.icon}
                    </span>
                    <span>{tab.label}</span>
                    {typeof tab.badge === "number" && tab.badge > 0 && (
                      <span
                        className={`font-mono tabular-nums text-[10px] px-1.5 py-0 rounded-full leading-4 font-bold ${
                          isActive
                            ? "bg-white/20 text-white"
                            : "bg-[var(--accent-lilac-bg)] text-[var(--accent-lilac-text)] border border-[var(--accent-lilac-border)]"
                        }`}
                      >
                        {tab.badge}
                      </span>
                    )}
                    {tab.shortcut && (
                      <span
                        className={`hidden 2xl:inline font-mono text-[10px] ml-0.5 ${
                          isActive ? "text-white/70" : "text-[var(--text-faint)]"
                        }`}
                      >
                        {tab.shortcut}
                      </span>
                    )}
                  </button>
                );
              })}

              {showAdminTab && (
                <button
                  type="button"
                  onClick={() => setActiveView("admin")}
                  title="Admin & Budgets"
                  className={`h-7 px-3 rounded-[9px] text-[12px] font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                    activeView === "admin"
                      ? "bg-[var(--accent-cobalt)] text-white"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--hover-wash)]"
                  }`}
                >
                  <Settings
                    className={`w-3.5 h-3.5 ${
                      activeView === "admin" ? "text-white" : "text-[var(--text-muted)]"
                    }`}
                  />
                  <span>Admin</span>
                </button>
              )}
            </nav>
          </div>

          {/* Right: Flow-State Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Attention Queue Split Pill + Popover */}
            <div className="relative" ref={attentionRef}>
              <div
                className={`h-7 rounded-md border flex items-center overflow-hidden transition-colors ${
                  hasApprovals
                    ? "bg-[var(--state-warn-bg)] border-[var(--state-warn-border)] text-[var(--state-warn-text)]"
                    : attentionQueue.length > 0
                      ? "bg-[var(--state-ok-bg)] border-[var(--state-ok-border)] text-[var(--state-ok-text)]"
                      : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (attentionQueue.length === 0) {
                      setAttentionOpen((v) => !v);
                    } else {
                      jumpToNextAttention();
                    }
                  }}
                  title="Jump to next actionable item (⌘⇧N)"
                  className="h-full pl-2.5 pr-1.5 flex items-center gap-1.5 text-[11.5px] font-medium hover:bg-[var(--hover-wash)] transition-colors"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${getAttentionDotClass(
                      attentionQueue,
                    )}`}
                  />
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    {attentionQueue.length > 0 ? `${attentionQueue.length} ready` : "Inbox zero"}
                  </span>
                  <span className="hidden 2xl:inline font-mono text-[9.5px] opacity-60 ml-0.5">
                    ⌘⇧N
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setAttentionOpen((v) => !v)}
                  aria-label="Open Attention Queue"
                  aria-expanded={attentionOpen}
                  className="h-full px-1.5 border-l border-[var(--border-subtle)] hover:bg-[var(--hover-wash)] flex items-center justify-center transition-colors"
                >
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${attentionOpen ? "rotate-180" : ""}`}
                  />
                </button>
              </div>

              {attentionOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-40 w-[336px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-[var(--shadow-popover)] overflow-hidden">
                  <div className="px-3 py-2 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 bg-[var(--bg-pane)]">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11.5px] font-semibold text-[var(--text-primary)]">
                        Attention Queue
                      </span>
                      <span className="font-mono tabular-nums text-[10px] px-1.5 py-0 rounded bg-[var(--hover-wash)] text-[var(--text-secondary)]">
                        {attentionQueue.length}
                      </span>
                    </div>
                    <span className="kbd">⌘⇧N</span>
                  </div>

                  {attentionQueue.length === 0 ? (
                    <div className="px-4 py-6 text-center space-y-1">
                      <div className="text-[12px] font-medium text-[var(--text-primary)]">Inbox zero</div>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Approvals, agent questions, and completed diffs appear here in priority
                        order.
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
                              className="min-w-0 flex-1 text-left"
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

            {/* Focus Mode Toggle (Cmd+.) */}
            <button
              type="button"
              onClick={toggleFocusMode}
              title="Toggle Focus Mode (⌘.) — dim inactive worktrees"
              className={`h-7 px-2 rounded-md border text-[11.5px] font-medium flex items-center gap-1.5 transition-colors ${
                focusMode
                  ? "bg-[var(--state-accent-bg)] border-[var(--state-accent-border)] text-[var(--state-accent-text)]"
                  : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-subtle)]"
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Focus</span>
            </button>

            {/* Opt-in Audio Chime Toggle */}
            <button
              type="button"
              onClick={toggleChime}
              title={
                chimeEnabled
                  ? "Audio chime enabled — click to mute"
                  : "Audio chime muted — click to enable"
              }
              aria-label="Toggle Audio Chime"
              className={`h-7 w-7 rounded-md border flex items-center justify-center transition-colors ${
                chimeEnabled
                  ? "bg-[var(--state-ok-bg)] border-[var(--state-ok-border)] text-[var(--state-ok)]"
                  : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {chimeEnabled ? (
                <Volume2 className="w-3.5 h-3.5" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" />
              )}
            </button>

            {/* Chat Column Toggle (hidden on Admin view) */}
            {activeView !== "admin" && (
              <button
                type="button"
                onClick={toggleChat}
                title={chatCollapsed ? "Show Agent Chat column" : "Hide Agent Chat column"}
                aria-label="Toggle Agent Chat column"
                className={`h-7 w-7 rounded-md border flex items-center justify-center transition-colors ${
                  !chatCollapsed
                    ? "bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)]"
                    : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Terminal Drawer Toggle (Ctrl+`) */}
            <button
              type="button"
              onClick={toggleTerminal}
              title="Toggle Terminal Drawer (Ctrl+`)"
              aria-label="Toggle Terminal Drawer"
              className={`h-7 w-7 rounded-md border flex items-center justify-center transition-colors ${
                terminalOpen
                  ? "bg-[var(--state-accent-bg)] border-[var(--state-accent-border)] text-[var(--state-accent-text)]"
                  : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
            </button>

            {/* Pin Live Feedback Trigger */}
            <button
              type="button"
              onClick={() => setFeedbackOpen(true)}
              title="Pin Live Feedback Snapshot (⌘⇧F)"
              aria-label="Pin Live Feedback"
              className="h-7 w-7 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--state-accent-text)] flex items-center justify-center transition-colors"
            >
              <Bug className="w-3.5 h-3.5" />
            </button>

            {/* Theme Toggle (Studio Paper / Obsidian Dark) */}
            <button
              type="button"
              onClick={toggleTheme}
              title={
                theme === "light"
                  ? "Switch to Obsidian Dark theme"
                  : "Switch to Studio Paper light theme"
              }
              aria-label="Toggle Color Theme"
              className="h-7 w-7 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer"
            >
              {theme === "light" ? (
                <Moon className="w-3.5 h-3.5" />
              ) : (
                <Sun className="w-3.5 h-3.5 text-[var(--state-warn)]" />
              )}
            </button>

            {/* Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              title="Command Palette (⌘K)"
              className="h-7 px-2 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1.5 transition-colors"
            >
              <Search className="w-3 h-3" />
              <span className="font-mono text-[10px]">⌘K</span>
            </button>

            <div className="h-4 w-px bg-[var(--border-hairline)]" />

            {/* User Identity Pill + Disconnect */}
            <div className="h-7 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] pl-1.5 pr-1 flex items-center gap-1.5">
              <div
                className="h-[18px] w-[18px] rounded bg-[var(--bg-surface-active)] border border-[var(--border-subtle)] flex items-center justify-center font-mono text-[9.5px] font-semibold text-[var(--text-primary)] shrink-0"
                title={me ? `${me.user.display_name} · ${me.user.email} (${me.user.role})` : ""}
              >
                {getInitials(me?.user.display_name)}
              </div>
              <span className="hidden md:inline max-w-[104px] truncate text-[11.5px] font-medium text-[var(--text-primary)]">
                {me?.user.display_name || "User"}
              </span>
              <button
                type="button"
                onClick={disconnect}
                title="Disconnect from server"
                aria-label="Disconnect"
                className="h-5 w-5 rounded hover:bg-[var(--state-err-bg)] text-[var(--text-muted)] hover:text-[var(--state-err-text)] flex items-center justify-center transition-colors"
              >
                <LogOut className="w-3 h-3" />
              </button>
            </div>
          </div>
        </header>

        {/* Body: Main Split + Collapsible Terminal Drawer */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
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
                      onDelta={(dx) => setChatWidth((w) => clamp(w + dx, 280, 560))}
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
