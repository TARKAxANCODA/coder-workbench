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
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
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
  if (items.some((i) => i.kind === "approval")) return "bg-[#F59E0B] animate-pulse-dot";
  if (items.some((i) => i.kind === "question")) return "bg-[#818CF8]";
  if (items.length > 0) return "bg-[#22C55E]";
  return "bg-[#4B5263]";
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
        dot: "bg-[#F59E0B]",
        pill: "bg-[#F59E0B]/12 text-[#FCD34D] border-[#F59E0B]/30",
      };
    case "question":
      return {
        label: "Input",
        dot: "bg-[#818CF8]",
        pill: "bg-[#818CF8]/12 text-[#C7D2FE] border-[#818CF8]/30",
      };
    default:
      return {
        label: "Ready",
        dot: "bg-[#22C55E]",
        pill: "bg-[#22C55E]/12 text-[#86EFAC] border-[#22C55E]/30",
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
          border: "border-[#22C55E]/30",
          icon: <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />,
        };
      case "warning":
        return {
          border: "border-[#F59E0B]/35",
          icon: <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />,
        };
      case "error":
        return {
          border: "border-[#EF4444]/35",
          icon: <XCircle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />,
        };
      default:
        return {
          border: "border-[#3B82F6]/30",
          icon: <Info className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5" />,
        };
    }
  }, [toast.kind]);

  return (
    <div
      role="status"
      className={`pointer-events-auto rounded-lg bg-[#141720]/95 backdrop-blur-md border ${style.border} shadow-[0_12px_32px_rgba(0,0,0,0.55)] px-3 py-2.5 flex items-start gap-2.5`}
    >
      {style.icon}
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-[#E8EAEF] leading-snug">{toast.title}</div>
        {toast.detail && (
          <div className="mt-0.5 text-[11px] text-[#9AA2B1] leading-snug break-words">
            {toast.detail}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        className="p-0.5 rounded text-[#687082] hover:text-[#E8EAEF] hover:bg-white/[0.06] transition-colors shrink-0"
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
    <div className="h-screen w-screen flex overflow-hidden bg-[#090A0D] text-[#E8EAEF]">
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
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[#090A0D]">
        {/* Top Bar (44px) */}
        <header className="h-11 shrink-0 bg-[#0F1116] border-b border-white/[0.065] px-2.5 flex items-center justify-between gap-2 select-none">
          {/* Left: Sidebar Toggle + Main View Tabs */}
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? "Show Sidebar (⌘B)" : "Hide Sidebar (⌘B)"}
              aria-label="Toggle Sidebar"
              className={`h-7 w-7 rounded-md flex items-center justify-center border transition-colors shrink-0 ${
                sidebarCollapsed
                  ? "bg-[#161921] border-white/[0.09] text-[#E8EAEF]"
                  : "bg-transparent border-transparent text-[#9AA2B1] hover:text-[#E8EAEF] hover:bg-white/[0.05]"
              }`}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-3.5 h-3.5" />
              ) : (
                <PanelLeftClose className="w-3.5 h-3.5" />
              )}
            </button>

            <div className="h-4 w-px bg-white/[0.065] shrink-0" />

            <nav
              aria-label="Primary Views"
              className="flex items-center gap-0.5 rounded-lg bg-[#0B0D11] border border-white/[0.065] p-0.5 min-w-0"
            >
              {viewTabs.map((tab) => {
                const isActive = activeView === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveView(tab.id)}
                    title={tab.shortcut ? `${tab.label} (${tab.shortcut})` : tab.label}
                    className={`h-[26px] px-2.5 rounded-[5px] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      isActive
                        ? "bg-[#161921] text-[#E8EAEF] border border-white/[0.09]"
                        : "text-[#9AA2B1] hover:text-[#E8EAEF] border border-transparent hover:bg-white/[0.03]"
                    }`}
                  >
                    <span className={isActive ? "text-[#E8EAEF]" : "text-[#687082]"}>
                      {tab.icon}
                    </span>
                    <span>{tab.label}</span>
                    {typeof tab.badge === "number" && tab.badge > 0 && (
                      <span className="font-mono tabular-nums text-[10px] px-1.5 py-0 rounded bg-[#3B82F6]/15 text-[#93C5FD] border border-[#3B82F6]/30 leading-4">
                        {tab.badge}
                      </span>
                    )}
                    {tab.shortcut && (
                      <span className="hidden 2xl:inline font-mono text-[10px] text-[#4B5263] ml-0.5">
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
                  className={`h-[26px] px-2.5 rounded-[5px] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    activeView === "admin"
                      ? "bg-[#161921] text-[#E8EAEF] border border-white/[0.09]"
                      : "text-[#9AA2B1] hover:text-[#E8EAEF] border border-transparent hover:bg-white/[0.03]"
                  }`}
                >
                  <Settings
                    className={`w-3.5 h-3.5 ${
                      activeView === "admin" ? "text-[#E8EAEF]" : "text-[#687082]"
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
                    ? "bg-[#F59E0B]/[0.1] border-[#F59E0B]/35 text-[#FCD34D]"
                    : attentionQueue.length > 0
                      ? "bg-[#22C55E]/[0.09] border-[#22C55E]/30 text-[#86EFAC]"
                      : "bg-[#161921]/70 border-white/[0.065] text-[#9AA2B1]"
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
                  className="h-full pl-2.5 pr-1.5 flex items-center gap-1.5 text-[11.5px] font-medium hover:bg-white/[0.04] transition-colors"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${getAttentionDotClass(
                      attentionQueue,
                    )}`}
                  />
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    {attentionQueue.length > 0 ? `${attentionQueue.length} ready` : "Inbox zero"}
                  </span>
                  <span className="hidden xl:inline font-mono text-[9.5px] opacity-60 ml-0.5">
                    ⌘⇧N
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setAttentionOpen((v) => !v)}
                  aria-label="Open Attention Queue"
                  aria-expanded={attentionOpen}
                  className="h-full px-1.5 border-l border-white/[0.08] hover:bg-white/[0.06] flex items-center justify-center transition-colors"
                >
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${attentionOpen ? "rotate-180" : ""}`}
                  />
                </button>
              </div>

              {attentionOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-40 w-[336px] rounded-xl bg-[#141720] border border-white/[0.1] shadow-[0_20px_50px_rgba(0,0,0,0.65)] overflow-hidden">
                  <div className="px-3 py-2 border-b border-white/[0.065] flex items-center justify-between gap-2 bg-[#0F1116]">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11.5px] font-semibold text-[#E8EAEF]">
                        Attention Queue
                      </span>
                      <span className="font-mono tabular-nums text-[10px] px-1.5 py-0 rounded bg-white/[0.06] text-[#9AA2B1]">
                        {attentionQueue.length}
                      </span>
                    </div>
                    <span className="kbd">⌘⇧N</span>
                  </div>

                  {attentionQueue.length === 0 ? (
                    <div className="px-4 py-6 text-center space-y-1">
                      <div className="text-[12px] font-medium text-[#E8EAEF]">Inbox zero</div>
                      <p className="text-[11px] text-[#687082]">
                        Approvals, agent questions, and completed diffs appear here in priority
                        order.
                      </p>
                    </div>
                  ) : (
                    <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.05]">
                      {attentionQueue.map((item) => {
                        const meta = getAttentionKindMeta(item.kind);
                        return (
                          <div
                            key={item.id}
                            className="px-3 py-2.5 hover:bg-white/[0.03] flex items-start gap-2.5 transition-colors"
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
                                <span className="text-[12px] font-medium text-[#E8EAEF] truncate">
                                  {item.title}
                                </span>
                                <span
                                  className={`shrink-0 text-[9.5px] font-medium px-1.5 py-0 rounded border ${meta.pill}`}
                                >
                                  {meta.label}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11px] text-[#9AA2B1] truncate">
                                {item.detail}
                              </div>
                              <div className="mt-1 flex items-center gap-2 text-[10px] font-mono text-[#687082]">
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
                                className="p-1 rounded text-[#687082] hover:text-[#E8EAEF] hover:bg-white/[0.06] shrink-0 transition-colors"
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
                  ? "bg-[#3B82F6]/15 border-[#3B82F6]/45 text-[#93C5FD]"
                  : "bg-[#161921]/70 border-white/[0.065] text-[#9AA2B1] hover:text-[#E8EAEF] hover:border-white/[0.12]"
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
                  ? "bg-[#22C55E]/12 border-[#22C55E]/30 text-[#22C55E]"
                  : "bg-[#161921]/70 border-white/[0.065] text-[#687082] hover:text-[#E8EAEF]"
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
                    ? "bg-[#161921] border-white/[0.11] text-[#E8EAEF]"
                    : "bg-[#161921]/50 border-white/[0.065] text-[#687082] hover:text-[#E8EAEF]"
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
                  ? "bg-[#3B82F6]/15 border-[#3B82F6]/40 text-[#93C5FD]"
                  : "bg-[#161921]/70 border-white/[0.065] text-[#687082] hover:text-[#E8EAEF]"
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
              className="h-7 w-7 rounded-md bg-[#161921]/70 hover:bg-[#1C202A] border border-white/[0.065] text-[#687082] hover:text-[#93C5FD] flex items-center justify-center transition-colors"
            >
              <Bug className="w-3.5 h-3.5" />
            </button>

            {/* Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              title="Command Palette (⌘K)"
              className="h-7 px-2 rounded-md bg-[#161921]/70 hover:bg-[#1C202A] border border-white/[0.065] text-[#9AA2B1] hover:text-[#E8EAEF] flex items-center gap-1.5 transition-colors"
            >
              <Search className="w-3 h-3" />
              <span className="font-mono text-[10px]">⌘K</span>
            </button>

            <div className="h-4 w-px bg-white/[0.065]" />

            {/* User Identity Pill + Disconnect */}
            <div className="h-7 rounded-md bg-[#161921]/70 border border-white/[0.065] pl-1.5 pr-1 flex items-center gap-1.5">
              <div
                className="h-[18px] w-[18px] rounded bg-[#212633] border border-white/[0.09] flex items-center justify-center font-mono text-[9.5px] font-semibold text-[#E8EAEF] shrink-0"
                title={me ? `${me.user.display_name} · ${me.user.email} (${me.user.role})` : ""}
              >
                {getInitials(me?.user.display_name)}
              </div>
              <span className="hidden md:inline max-w-[104px] truncate text-[11.5px] font-medium text-[#D4D8E1]">
                {me?.user.display_name || "User"}
              </span>
              <button
                type="button"
                onClick={disconnect}
                title="Disconnect from server"
                aria-label="Disconnect"
                className="h-5 w-5 rounded hover:bg-[#EF4444]/15 text-[#687082] hover:text-[#FCA5A5] flex items-center justify-center transition-colors"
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
              <main className="flex-1 min-w-0 h-full overflow-hidden flex flex-col bg-[#090A0D]">
                {mainStage}
              </main>
            ) : (
              <>
                {!chatCollapsed && (
                  <>
                    <section
                      style={{ width: chatWidth }}
                      className="shrink-0 h-full overflow-hidden flex flex-col bg-[#0B0D11]"
                    >
                      {chatPane}
                    </section>
                    <ResizeHandle
                      orientation="vertical"
                      onDelta={(dx) => setChatWidth((w) => clamp(w + dx, 280, 560))}
                    />
                  </>
                )}
                <main className="flex-1 min-w-0 h-full overflow-hidden flex flex-col bg-[#090A0D]">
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
                className="shrink-0 w-full overflow-hidden flex flex-col bg-[#0B0D11]"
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
