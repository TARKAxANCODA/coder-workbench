import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Crosshair,
  FileCode2,
  FolderGit2,
  GitBranch,
  GitCompare,
  Globe,
  Layers,
  LogOut,
  MessageSquare,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings,
  Terminal,
  Workflow,
} from "lucide-react";
import { isAdminRole } from "../lib/format";
import type { ThreadState } from "../lib/types";
import { useWorkbench } from "../state/store";

type PaletteGroup =
  | "Pending Approvals"
  | "Quick Actions"
  | "Views"
  | "Spaces"
  | "Swarms"
  | "Worktree Threads";

interface PaletteItem {
  id: string;
  group: PaletteGroup;
  label: string;
  subtitle?: string;
  meta?: string;
  shortcut?: string;
  keywords?: string;
  accent?: "amber" | "emerald" | "crimson" | "indigo" | "default";
  icon: React.ReactNode;
  onSelect: () => void;
}

const GROUP_ORDER: PaletteGroup[] = [
  "Pending Approvals",
  "Quick Actions",
  "Views",
  "Spaces",
  "Swarms",
  "Worktree Threads",
];

function fuzzyScore(query: string, candidate: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const text = candidate.toLowerCase();

  const exactIdx = text.indexOf(q);
  if (exactIdx === 0) return 1000 - text.length * 0.1;
  if (exactIdx > 0) return 700 - exactIdx * 2 - text.length * 0.1;

  // Subsequence fuzzy scoring
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < text.length && qi < q.length; ti++) {
    if (text[ti] === q[qi]) {
      consecutive += 1;
      const isBoundary =
        ti === 0 || text[ti - 1] === " " || text[ti - 1] === "/" || text[ti - 1] === "-";
      score += 12 + consecutive * 6 + (isBoundary ? 10 : 0);
      qi += 1;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : 0;
}

function threadStateDot(state: ThreadState): string {
  switch (state) {
    case "working":
      return "bg-[var(--state-ok)] animate-pulse-dot";
    case "waiting_approval":
      return "bg-[var(--state-warn)] animate-pulse-dot";
    case "waiting_user":
      return "bg-[var(--state-info)]";
    case "completed":
      return "bg-[var(--state-ok)]";
    case "failed":
    case "budget_blocked":
      return "bg-[var(--state-err)]";
    default:
      return "bg-[var(--text-faint)]";
  }
}

export const CommandPalette: React.FC<{ onLaunchSwarm?: () => void }> = ({ onLaunchSwarm }) => {
  const {
    me,
    workspaces,
    swarms,
    threads,
    pendingApprovalsByThreadId,
    commandPaletteOpen,
    setCommandPaletteOpen,
    setActiveView,
    activeWorkspaceId,
    setActiveWorkspaceId,
    setActiveSwarmId,
    inspectThread,
    openRunnerModal,
    toggleTerminal,
    toggleFocusMode,
    toggleSidebar,
    toggleChat,
    jumpToNextAttention,
    refreshAll,
    disconnect,
    focusMode,
    terminalOpen,
    sidebarCollapsed,
    chatCollapsed,
    pushToast,
  } = useWorkbench();

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const admin = isAdminRole(me?.user.role);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery("");
      setSelectedIndex(0);
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [commandPaletteOpen]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];

    // 1. Pending Approvals
    const approvalThreadIds = new Set<string>();
    for (const [tid, entry] of Object.entries(pendingApprovalsByThreadId)) {
      if (entry.approvals.length > 0) approvalThreadIds.add(tid);
    }
    for (const th of threads) {
      if (th.state === "waiting_approval") approvalThreadIds.add(th.id);
    }
    for (const tid of approvalThreadIds) {
      const th = threads.find((t) => t.id === tid);
      const entry = pendingApprovalsByThreadId[tid];
      const toolName = entry?.approvals[0]?.tool;
      items.push({
        id: `approval:${tid}`,
        group: "Pending Approvals",
        label: th?.title || "Pending Approval",
        subtitle: toolName
          ? `Waiting approval · ${toolName}`
          : th?.activity || "Waiting for tool approval",
        meta: th?.git_branch,
        accent: "amber",
        keywords: `approve deny approval ${toolName ?? ""} ${th?.git_branch ?? ""}`,
        icon: <AlertTriangle className="w-3.5 h-3.5 text-[var(--state-warn)]" />,
        onSelect: () => inspectThread(tid),
      });
    }

    // 2. Quick Actions
    items.push({
      id: "action:new-thread",
      group: "Quick Actions",
      label: "New Worktree Agent",
      subtitle: "Spawn an isolated git worktree or shared agent thread",
      keywords: "create spawn thread worktree agent new",
      icon: <Plus className="w-3.5 h-3.5 text-[var(--state-accent-text)]" />,
      onSelect: () => openRunnerModal("thread"),
    });

    items.push({
      id: "action:launch-swarm",
      group: "Quick Actions",
      label: "Launch Swarm",
      subtitle: "Orchestrate multiple parallel worktree agents",
      keywords: "swarm launch multi agent orchestrate",
      icon: <Workflow className="w-3.5 h-3.5 text-[var(--state-ok)]" />,
      onSelect: () => {
        if (onLaunchSwarm) {
          onLaunchSwarm();
        } else {
          setActiveView("swarm");
        }
      },
    });

    items.push({
      id: "action:register-space",
      group: "Quick Actions",
      label: "Register Runner / Bind Space",
      subtitle: "Attach a local or remote runner and bind a repository",
      keywords: "runner workspace space bind register add",
      icon: <Server className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
      onSelect: () => openRunnerModal("workspace"),
    });

    items.push({
      id: "action:next-attention",
      group: "Quick Actions",
      label: "Next Attention Item",
      subtitle: "Jump to highest-priority approval, question, or completed diff",
      shortcut: "⌘⇧N",
      keywords: "attention queue inbox next approval jump",
      icon: <Bell className="w-3.5 h-3.5 text-[var(--state-warn)]" />,
      onSelect: () => jumpToNextAttention(),
    });

    items.push({
      id: "action:toggle-focus",
      group: "Quick Actions",
      label: focusMode ? "Disable Focus Mode" : "Enable Focus Mode",
      subtitle: "Dim inactive worktrees and quiet non-critical toasts",
      shortcut: "⌘.",
      keywords: "focus mode calm dim quiet",
      icon: <Crosshair className="w-3.5 h-3.5 text-[var(--state-accent-text)]" />,
      onSelect: () => toggleFocusMode(),
    });

    items.push({
      id: "action:toggle-terminal",
      group: "Quick Actions",
      label: terminalOpen ? "Hide Terminal Drawer" : "Show Terminal Drawer",
      subtitle: "Toggle bottom interactive PTY drawer",
      shortcut: "Ctrl+`",
      keywords: "terminal pty shell bash drawer",
      icon: <Terminal className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
      onSelect: () => toggleTerminal(),
    });

    items.push({
      id: "action:toggle-sidebar",
      group: "Quick Actions",
      label: sidebarCollapsed ? "Show Sidebar" : "Hide Sidebar",
      subtitle: "Toggle left navigation rail",
      shortcut: "⌘B",
      keywords: "sidebar rail panel toggle",
      icon: <PanelLeft className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
      onSelect: () => toggleSidebar(),
    });

    items.push({
      id: "action:toggle-chat",
      group: "Quick Actions",
      label: chatCollapsed ? "Show Chat Column" : "Hide Chat Column",
      subtitle: "Toggle side-by-side Agent Chat pane",
      keywords: "chat column pane agent conversation toggle",
      icon: <MessageSquare className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
      onSelect: () => toggleChat(),
    });

    items.push({
      id: "action:refresh",
      group: "Quick Actions",
      label: "Refresh Workspace State",
      subtitle: "Reload runners, spaces, swarms, threads, and budgets",
      keywords: "refresh sync reload fetch",
      icon: <RefreshCw className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
      onSelect: () => {
        void refreshAll().then(() => {
          pushToast({ kind: "info", title: "Workspace state synced" });
        });
      },
    });

    items.push({
      id: "action:disconnect",
      group: "Quick Actions",
      label: "Disconnect",
      subtitle: "Clear stored bearer token and return to connection gate",
      keywords: "logout sign out disconnect auth token",
      accent: "crimson",
      icon: <LogOut className="w-3.5 h-3.5 text-[var(--state-err)]" />,
      onSelect: () => disconnect(),
    });

    // 3. Views
    items.push({
      id: "view:preview",
      group: "Views",
      label: "Live Preview",
      subtitle: "Interactive live app preview and Point-to-Prompt",
      shortcut: "⌘1",
      keywords: "preview live localhost port browser iframe point prompt",
      icon: <Globe className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
      onSelect: () => setActiveView("preview"),
    });

    items.push({
      id: "view:source",
      group: "Views",
      label: "Source Files",
      subtitle: "Worktree file explorer and Monaco editor",
      shortcut: "⌘2",
      keywords: "source code files editor monaco",
      icon: <FileCode2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
      onSelect: () => setActiveView("source"),
    });

    items.push({
      id: "view:diffs",
      group: "Views",
      label: "Diffs Review",
      subtitle: "Inspect git diff hunks and merge worktree branches",
      shortcut: "⌘3",
      keywords: "diff review git merge changes",
      icon: <GitCompare className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
      onSelect: () => setActiveView("diffs"),
    });

    items.push({
      id: "view:swarm",
      group: "Views",
      label: "Swarms & Agent Configs",
      subtitle: "Multi-agent board, worktree fleet, skills, and merge policy",
      shortcut: "⌘4",
      keywords: "swarm suite dashboard agents overview skills config",
      icon: <Workflow className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
      onSelect: () => setActiveView("swarm"),
    });

    if (admin) {
      items.push({
        id: "view:admin",
        group: "Views",
        label: "Admin & Budgets",
        subtitle: "Tenant governance, tiers, BYOK providers, budgets, and org memory",
        keywords: "admin budgets tiers governance byok memory settings",
        icon: <Settings className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
        onSelect: () => setActiveView("admin"),
      });
    }

    // 4. Workspaces (Spaces)
    for (const ws of workspaces) {
      items.push({
        id: `ws:${ws.id}`,
        group: "Spaces",
        label: ws.name,
        subtitle: ws.root_path,
        meta: ws.id === activeWorkspaceId ? "Active" : ws.default_branch,
        keywords: `workspace space repo ${ws.root_path} ${ws.default_branch}`,
        icon: <Layers className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
        onSelect: () => {
          setActiveWorkspaceId(ws.id);
          pushToast({ kind: "info", title: `Switched space to ${ws.name}` });
        },
      });
    }

    // 5. Swarms
    for (const sw of swarms) {
      items.push({
        id: `swarm:${sw.id}`,
        group: "Swarms",
        label: sw.title,
        subtitle: sw.goal || `Target branch: ${sw.target_branch}`,
        meta: sw.status,
        keywords: `swarm ${sw.target_branch} ${sw.goal ?? ""}`,
        icon: <Workflow className="w-3.5 h-3.5 text-[var(--text-secondary)]" />,
        onSelect: () => {
          setActiveWorkspaceId(sw.workspace_id);
          setActiveSwarmId(sw.id);
          setActiveView("swarm");
        },
      });
    }

    // 6. Worktree Threads
    for (const th of threads) {
      items.push({
        id: `thread:${th.id}`,
        group: "Worktree Threads",
        label: th.title,
        subtitle: th.activity || th.selected_tier_slug,
        meta: th.git_branch || th.worktree_mode,
        keywords: `thread agent worktree ${th.git_branch ?? ""} ${th.state} ${th.selected_tier_slug}`,
        icon: (
          <span className="flex items-center justify-center w-3.5 h-3.5">
            <span className={`h-2 w-2 rounded-full ${threadStateDot(th.state)}`} />
          </span>
        ),
        onSelect: () => inspectThread(th.id),
      });
    }

    return items;
  }, [
    pendingApprovalsByThreadId,
    threads,
    workspaces,
    swarms,
    activeWorkspaceId,
    admin,
    focusMode,
    terminalOpen,
    sidebarCollapsed,
    chatCollapsed,
    inspectThread,
    openRunnerModal,
    onLaunchSwarm,
    setActiveView,
    jumpToNextAttention,
    toggleFocusMode,
    toggleTerminal,
    toggleSidebar,
    toggleChat,
    refreshAll,
    disconnect,
    setActiveWorkspaceId,
    setActiveSwarmId,
    pushToast,
  ]);

  const filteredItems = useMemo(() => {
    const q = query.trim();
    if (!q) return allItems;

    const scored: Array<{ item: PaletteItem; score: number }> = [];
    for (const item of allItems) {
      const sLabel = fuzzyScore(q, item.label) * 1.4;
      const sSub = item.subtitle ? fuzzyScore(q, item.subtitle) * 0.9 : 0;
      const sMeta = item.meta ? fuzzyScore(q, item.meta) * 0.85 : 0;
      const sKw = item.keywords ? fuzzyScore(q, item.keywords) * 0.75 : 0;
      const best = Math.max(sLabel, sSub, sMeta, sKw);
      if (best > 0) {
        scored.push({ item, score: best });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return GROUP_ORDER.indexOf(a.item.group) - GROUP_ORDER.indexOf(b.item.group);
    });
    return scored.map((s) => s.item);
  }, [allItems, query]);

  const groupedSections = useMemo(() => {
    const map = new Map<PaletteGroup, Array<{ item: PaletteItem; flatIndex: number }>>();
    filteredItems.forEach((item, idx) => {
      const existing = map.get(item.group);
      if (existing) {
        existing.push({ item, flatIndex: idx });
      } else {
        map.set(item.group, [{ item, flatIndex: idx }]);
      }
    });

    return GROUP_ORDER.filter((g) => map.has(g)).map((group) => ({
      group,
      entries: map.get(group)!,
    }));
  }, [filteredItems]);

  const safeSelectedIndex =
    filteredItems.length > 0 ? Math.min(selectedIndex, filteredItems.length - 1) : 0;

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${safeSelectedIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [safeSelectedIndex, commandPaletteOpen]);

  const executeItem = (item?: PaletteItem) => {
    if (!item) return;
    setCommandPaletteOpen(false);
    item.onSelect();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setCommandPaletteOpen(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setSelectedIndex((i) => (i + 1) % filteredItems.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setSelectedIndex((i) => (i - 1 + filteredItems.length) % filteredItems.length);
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      executeItem(filteredItems[safeSelectedIndex]);
    }
  };

  if (!commandPaletteOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setCommandPaletteOpen(false);
      }}
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-start justify-center pt-[11vh] px-4"
    >
      <div className="w-full max-w-[580px] rounded-xl bg-[var(--bg-pane)] border border-[var(--border-subtle)] shadow-[var(--shadow-popover)] overflow-hidden flex flex-col">
        {/* Search Input Row */}
        <div className="px-3.5 py-3 border-b border-[var(--border-hairline)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands, approvals, threads, swarms, or spaces..."
            spellCheck={false}
            className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(false)}
            className="kbd cursor-pointer hover:text-[var(--text-primary)]"
          >
            ESC
          </button>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-[410px] overflow-y-auto py-1.5">
          {filteredItems.length === 0 ? (
            <div className="px-4 py-10 text-center space-y-1">
              <div className="flex justify-center text-[var(--text-faint)]">
                <FolderGit2 className="w-5 h-5" />
              </div>
              <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">No matching commands</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Try searching for a branch name, space, swarm, or view.
              </div>
            </div>
          ) : (
            groupedSections.map((section) => (
              <div key={section.group} className="mb-1 last:mb-0">
                <div className="px-3.5 pt-2 pb-1 text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  {section.group}
                </div>
                <div className="px-1.5 space-y-0.5">
                  {section.entries.map(({ item, flatIndex }) => {
                    const isSelected = flatIndex === safeSelectedIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-index={flatIndex}
                        onMouseEnter={() => setSelectedIndex(flatIndex)}
                        onClick={() => executeItem(item)}
                        className={`w-full rounded-lg px-2.5 py-2 flex items-center gap-2.5 text-left transition-colors ${
                          isSelected
                            ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                            : "text-[var(--text-primary)] border border-transparent hover:bg-[var(--bg-surface)]"
                        }`}
                      >
                        <span className="shrink-0">{item.icon}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`text-[12.5px] font-medium truncate ${
                                item.accent === "amber"
                                  ? "text-[var(--state-warn-text)]"
                                  : item.accent === "crimson"
                                    ? "text-[var(--state-err-text)]"
                                    : "text-[var(--text-primary)]"
                              }`}
                            >
                              {item.label}
                            </span>
                            {item.meta && (
                              <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-inset)] border border-[var(--border-hairline)] px-1.5 py-0 font-mono text-[10px] text-[var(--text-secondary)] shrink-0 max-w-[140px] truncate">
                                {item.group === "Worktree Threads" && (
                                  <GitBranch className="w-2.5 h-2.5 text-[var(--text-muted)] shrink-0" />
                                )}
                                <span className="truncate">{item.meta}</span>
                              </span>
                            )}
                          </div>
                          {item.subtitle && (
                            <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                        {item.shortcut && <span className="kbd shrink-0">{item.shortcut}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-3.5 py-2 border-t border-[var(--border-hairline)] bg-[var(--bg-inset)] flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="kbd">↑</span>
              <span className="kbd">↓</span>
              <span>Navigate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="kbd">↵</span>
              <span>Select</span>
            </span>
          </div>
          <span className="font-mono tabular-nums text-[var(--text-faint)]">
            {filteredItems.length} {filteredItems.length === 1 ? "result" : "results"}
          </span>
        </div>
      </div>
    </div>
  );
};
