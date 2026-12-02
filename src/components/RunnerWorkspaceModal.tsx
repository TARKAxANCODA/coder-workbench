import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  FolderGit2,
  GitBranch,
  Layers,
  Loader2,
  Server,
  Shield,
  Terminal,
  X,
} from "lucide-react";
import { ApiError } from "../lib/api";
import { isAdminRole } from "../lib/format";
import type { Runner, RunnerMode } from "../lib/types";
import { getPreferredDefaultTier } from "../lib/format";
import { useWorkbench } from "../state/store";

type ModalTab = "workspace" | "runner" | "thread";

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export const RunnerWorkspaceModal: React.FC = () => {
  const {
    api,
    serverUrl,
    me,
    runners,
    workspaces,
    activeWorkspace,
    runnerModalOpen,
    setRunnerModalOpen,
    runnerModalTab,
    refreshRunners,
    refreshWorkspaces,
    refreshThreads,
    setActiveWorkspaceId,
    setActiveThreadId,
    dispatchPrompt,
    pushToast,
  } = useWorkbench();

  const [activeTab, setActiveTab] = useState<ModalTab>(runnerModalTab);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Tab 1: Bind Space (Workspace)
  const [wsName, setWsName] = useState("");
  const [wsRunnerId, setWsRunnerId] = useState("");
  const [wsRootPath, setWsRootPath] = useState("");
  const [wsDefaultBranch, setWsDefaultBranch] = useState("main");
  const [wsGitRemote, setWsGitRemote] = useState("");

  // Tab 2: Register Runner
  const [runnerName, setRunnerName] = useState("");
  const [runnerMode, setRunnerMode] = useState<RunnerMode>("local");
  const [networkIsolated, setNetworkIsolated] = useState(false);
  const [sandboxIsolated, setSandboxIsolated] = useState(false);
  const [createdRunner, setCreatedRunner] = useState<{
    runner: Runner;
    runner_token: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<"token" | "cmd" | null>(null);

  // Tab 3: New Worktree Agent (Thread)
  const [threadTitle, setThreadTitle] = useState("");
  const [threadWorkspaceId, setThreadWorkspaceId] = useState("");
  const [threadMode, setThreadMode] = useState<"worktree" | "shared">("worktree");
  const [threadBranch, setThreadBranch] = useState("");
  const [threadTierSlug, setThreadTierSlug] = useState("");
  const [threadPrompt, setThreadPrompt] = useState("");

  const admin = isAdminRole(me?.user.role);

  // Reset transient modal state only when opening or when caller changes requested tab
  useEffect(() => {
    if (!runnerModalOpen) return;
    setActiveTab(runnerModalTab);
    setErrorMsg(null);
    setCreatedRunner(null);
    setCopiedField(null);
    if (!admin) {
      setRunnerMode("local");
    }
  }, [runnerModalOpen, runnerModalTab, admin]);

  // Seed default runner selection when runners load or current choice disappears
  useEffect(() => {
    if (!runnerModalOpen || runners.length === 0) return;
    setWsRunnerId((curr) => {
      if (curr && runners.some((r) => r.id === curr)) return curr;
      const online = runners.find((r) => r.status === "online") ?? runners[0];
      return online?.id ?? "";
    });
  }, [runnerModalOpen, runners]);

  // Seed default workspace selection for New Worktree Agent
  useEffect(() => {
    if (!runnerModalOpen) return;
    setThreadWorkspaceId((curr) => {
      if (curr && workspaces.some((w) => w.id === curr)) return curr;
      return activeWorkspace?.id ?? workspaces[0]?.id ?? "";
    });
  }, [runnerModalOpen, activeWorkspace, workspaces]);

  // Seed default model tier selection
  useEffect(() => {
    if (!runnerModalOpen || !me?.tiers.length) return;
    setThreadTierSlug((curr) => {
      if (curr && me.tiers.some((t) => t.slug === curr)) return curr;
      return getPreferredDefaultTier(me.tiers)?.slug ?? "";
    });
  }, [runnerModalOpen, me]);

  useEffect(() => {
    if (!runnerModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setRunnerModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [runnerModalOpen, setRunnerModalOpen]);

  const runnerConnectCommand = useMemo(() => {
    if (!createdRunner) return "";
    const wsUrl = `${serverUrl.replace(/^http/i, "ws").replace(/\/+$/, "")}/v1/runners/connect`;
    return `workspace-runner -server ${wsUrl} -token ${createdRunner.runner_token} -root /path/to/repo`;
  }, [createdRunner, serverUrl]);

  if (!runnerModalOpen) return null;

  const extractErr = (err: unknown): string => {
    if (err instanceof ApiError) return `${err.status}: ${err.message}`;
    if (err instanceof Error) return err.message;
    return "Request failed";
  };

  const handleCopy = async (kind: "token" | "cmd", value: string) => {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopiedField(kind);
      window.setTimeout(() => setCopiedField(null), 1800);
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    if (!wsName.trim() || !wsRunnerId || !wsRootPath.trim()) {
      setErrorMsg("Space name, runner, and root path are required.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const selectedRunner = runners.find((r) => r.id === wsRunnerId);
      const created = await api.createWorkspace({
        name: wsName.trim(),
        runner_id: wsRunnerId,
        runtime_mode: selectedRunner?.mode,
        root_path: wsRootPath.trim(),
        default_branch: wsDefaultBranch.trim() || "main",
        git_remote_url: wsGitRemote.trim() || undefined,
      });
      await refreshWorkspaces();
      setActiveWorkspaceId(created.id);
      await refreshThreads(created.id);
      pushToast({ kind: "success", title: "Space bound", detail: created.name });
      setWsName("");
      setWsRootPath("");
      setWsGitRemote("");
      setRunnerModalOpen(false);
    } catch (err) {
      setErrorMsg(extractErr(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateRunner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    if (!runnerName.trim()) {
      setErrorMsg("Runner name is required.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await api.createRunner({
        name: runnerName.trim(),
        mode: admin ? runnerMode : "local",
        network_isolated: networkIsolated,
        sandbox_isolated: sandboxIsolated,
      });
      await refreshRunners();
      setCreatedRunner(result);
      setWsRunnerId(result.runner.id);
      setRunnerName("");
      pushToast({
        kind: "success",
        title: "Runner registered",
        detail: "Copy your one-time runner token to connect.",
      });
    } catch (err) {
      setErrorMsg(extractErr(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api) return;
    if (!threadTitle.trim() || !threadWorkspaceId) {
      setErrorMsg("Thread title and target space are required.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await api.createThread(threadWorkspaceId, {
        title: threadTitle.trim(),
        worktree_mode: threadMode,
        branch:
          threadMode === "worktree" && threadBranch.trim() ? threadBranch.trim() : undefined,
        selected_tier_slug: threadTierSlug || undefined,
      });
      await refreshThreads(threadWorkspaceId);
      setActiveWorkspaceId(threadWorkspaceId);
      setActiveThreadId(created.id);

      const prompt = threadPrompt.trim();
      if (prompt) {
        await dispatchPrompt(created.id, prompt, {
          tierSlug: threadTierSlug || undefined,
        });
      }

      pushToast({
        kind: "success",
        title: prompt ? "Worktree agent started" : "Worktree agent created",
        detail: created.title,
      });
      setThreadTitle("");
      setThreadBranch("");
      setThreadPrompt("");
      setRunnerModalOpen(false);
    } catch (err) {
      setErrorMsg(extractErr(err));
    } finally {
      setSubmitting(false);
    }
  };

  const tabs: Array<{ id: ModalTab; label: string; icon: React.ReactNode }> = [
    { id: "workspace", label: "Bind Space", icon: <Layers className="w-3.5 h-3.5" /> },
    { id: "runner", label: "Register Runner", icon: <Server className="w-3.5 h-3.5" /> },
    { id: "thread", label: "New Worktree Agent", icon: <FolderGit2 className="w-3.5 h-3.5" /> },
  ];

  const runnerModes: Array<{
    value: RunnerMode;
    label: string;
    desc: string;
    adminOnly?: boolean;
  }> = [
    { value: "local", label: "Local", desc: "Your machine" },
    { value: "byo_server", label: "BYO Server", desc: "Shared host", adminOnly: true },
    { value: "hosted", label: "Hosted", desc: "Managed pool", adminOnly: true },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Spaces, Runners, and Worktree Agents"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setRunnerModalOpen(false);
      }}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[560px] rounded-xl bg-[var(--bg-pane)] border border-[var(--border-subtle)] shadow-[var(--shadow-popover)] overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              Workspace & Agent Control
            </h2>
            <p className="text-[11.5px] text-[var(--text-muted)]">
              Bind repositories, register runners, or spawn isolated worktree agents.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRunnerModalOpen(false)}
            aria-label="Close modal"
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3 Clean Tabs */}
        <div className="px-5 pt-3 pb-0 border-b border-[var(--border-hairline)] bg-[var(--bg-inset)]">
          <div className="grid grid-cols-3 gap-1">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    setErrorMsg(null);
                  }}
                  className={`pb-2.5 pt-1.5 px-2 text-[12px] font-medium flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                    isActive
                      ? "border-[var(--accent-cobalt)] text-[var(--text-primary)]"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                  }`}
                >
                  {tab.icon}
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto">
          {errorMsg && (
            <div
              role="alert"
              className="mb-4 rounded-lg bg-[var(--state-err-bg)] border border-[var(--state-err-border)] px-3 py-2 flex items-start gap-2 text-[12px] text-[var(--state-err-text)]"
            >
              <AlertCircle className="w-4 h-4 text-[var(--state-err)] shrink-0 mt-0.5" />
              <span className="min-w-0 break-words">{errorMsg}</span>
            </div>
          )}

          {/* TAB 1: BIND SPACE */}
          {activeTab === "workspace" && (
            <form onSubmit={handleCreateWorkspace} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                  Space Name
                </label>
                <input
                  type="text"
                  required
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                  placeholder="core-api"
                  className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">Runner</label>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("runner");
                      setErrorMsg(null);
                    }}
                    className="text-[11px] text-[var(--state-accent-text)] hover:text-[var(--state-accent-text)]"
                  >
                    + Register new runner
                  </button>
                </div>
                {runners.length === 0 ? (
                  <div className="rounded-lg bg-[var(--bg-inset)] border border-dashed border-[var(--border-subtle)] px-3 py-2.5 text-[12px] text-[var(--text-secondary)] flex items-center justify-between gap-2">
                    <span>No runners registered yet.</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab("runner")}
                      className="text-[var(--state-accent-text)] hover:text-[var(--state-accent-text)] font-medium"
                    >
                      Register Runner →
                    </button>
                  </div>
                ) : (
                  <select
                    required
                    value={wsRunnerId}
                    onChange={(e) => setWsRunnerId(e.target.value)}
                    className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)]"
                  >
                    {runners.map((r) => (
                      <option key={r.id} value={r.id} className="bg-[var(--bg-pane)]">
                        {r.name} · {r.mode} ({r.status})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                    Root Path
                  </label>
                  <input
                    type="text"
                    required
                    spellCheck={false}
                    value={wsRootPath}
                    onChange={(e) => setWsRootPath(e.target.value)}
                    placeholder="/path/to/repo"
                    className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                    Default Branch
                  </label>
                  <input
                    type="text"
                    spellCheck={false}
                    value={wsDefaultBranch}
                    onChange={(e) => setWsDefaultBranch(e.target.value)}
                    placeholder="main"
                    className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                  Git Remote URL <span className="text-[var(--text-faint)] font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  spellCheck={false}
                  value={wsGitRemote}
                  onChange={(e) => setWsGitRemote(e.target.value)}
                  placeholder="https://github.com/org/repo.git"
                  className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => setRunnerModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || runners.length === 0}
                  className="px-4 py-2 rounded-lg bg-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt-hover)] disabled:opacity-45 disabled:cursor-not-allowed text-white text-[12.5px] font-medium flex items-center gap-1.5 transition-colors"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Bind Space</span>
                </button>
              </div>
            </form>
          )}

          {/* TAB 2: REGISTER RUNNER */}
          {activeTab === "runner" && (
            <>
              {createdRunner ? (
                <div className="space-y-4">
                  <div className="rounded-lg bg-[var(--state-warn-bg)] border border-[var(--state-warn-border)] px-3.5 py-2.5 flex items-start gap-2.5">
                    <Shield className="w-4 h-4 text-[var(--state-warn)] shrink-0 mt-0.5" />
                    <div className="text-[12px] text-[var(--state-warn-text)] leading-snug">
                      Runner <span className="font-semibold">{createdRunner.runner.name}</span>{" "}
                      registered. Copy the one-time token below — it will not be shown again.
                    </div>
                  </div>

                  {/* One-time runner token */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        One-Time Runner Token
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleCopy("token", createdRunner.runner_token)}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--state-accent-text)] hover:text-[var(--state-accent-text)] font-medium"
                      >
                        {copiedField === "token" ? (
                          <>
                            <Check className="w-3 h-3 text-[var(--state-ok)]" />
                            <span className="text-[var(--state-ok)]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy Token</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 font-mono text-[11.5px] text-[var(--text-primary)] break-all select-all">
                      {createdRunner.runner_token}
                    </div>
                  </div>

                  {/* CLI Command */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        <Terminal className="w-3 h-3" />
                        <span>Connect Command</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleCopy("cmd", runnerConnectCommand)}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--state-accent-text)] hover:text-[var(--state-accent-text)] font-medium"
                      >
                        {copiedField === "cmd" ? (
                          <>
                            <Check className="w-3 h-3 text-[var(--state-ok)]" />
                            <span className="text-[var(--state-ok)]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy Command</span>
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2.5 font-mono text-[11px] text-[var(--state-accent-text)] whitespace-pre-wrap break-all select-all">
                      {runnerConnectCommand}
                    </pre>
                  </div>

                  <div className="pt-2 flex items-center justify-between gap-2 border-t border-[var(--border-hairline)]">
                    <button
                      type="button"
                      onClick={() => {
                        setWsRunnerId(createdRunner.runner.id);
                        setCreatedRunner(null);
                        setActiveTab("workspace");
                      }}
                      className="px-3.5 py-2 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-primary)] transition-colors"
                    >
                      Bind a Space with this Runner →
                    </button>
                    <button
                      type="button"
                      onClick={() => setRunnerModalOpen(false)}
                      className="px-4 py-2 rounded-lg bg-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt-hover)] text-white text-[12.5px] font-medium transition-colors"
                    >
                      Done
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleCreateRunner} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                      Runner Name
                    </label>
                    <input
                      type="text"
                      required
                      value={runnerName}
                      onChange={(e) => setRunnerName(e.target.value)}
                      placeholder="dev-workstation"
                      className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                      Runtime Mode
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {runnerModes.map((m) => {
                        const disabled = Boolean(m.adminOnly && !admin);
                        const selected = runnerMode === m.value;
                        return (
                          <button
                            key={m.value}
                            type="button"
                            disabled={disabled}
                            onClick={() => setRunnerMode(m.value)}
                            className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                              selected
                                ? "bg-[var(--state-accent-bg)] border-[var(--state-accent-border)] text-[var(--text-primary)]"
                                : disabled
                                  ? "bg-[var(--bg-inset)] border-[var(--border-hairline)] text-[var(--text-faint)] cursor-not-allowed"
                                  : "bg-[var(--bg-inset)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[12px] font-medium">{m.label}</span>
                              {disabled && (
                                <span className="text-[9px] uppercase font-mono text-[var(--text-muted)]">
                                  Admin
                                </span>
                              )}
                            </div>
                            <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5">{m.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    <label className="flex items-start gap-2.5 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-hairline)] px-3 py-2.5 cursor-pointer hover:border-[var(--border-subtle)] transition-colors">
                      <input
                        type="checkbox"
                        checked={networkIsolated}
                        onChange={(e) => setNetworkIsolated(e.target.checked)}
                        className="mt-0.5 accent-[#3B82F6]"
                      />
                      <div>
                        <div className="text-[12px] font-medium text-[var(--text-primary)]">
                          Network Isolated
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Mark runner as restricted from direct outbound internet access.
                        </div>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-hairline)] px-3 py-2.5 cursor-pointer hover:border-[var(--border-subtle)] transition-colors">
                      <input
                        type="checkbox"
                        checked={sandboxIsolated}
                        onChange={(e) => setSandboxIsolated(e.target.checked)}
                        className="mt-0.5 accent-[#3B82F6]"
                      />
                      <div>
                        <div className="text-[12px] font-medium text-[var(--text-primary)]">
                          Sandbox Isolated
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Run workspace tool execution inside OS/container sandbox boundaries.
                        </div>
                      </div>
                    </label>
                  </div>

                  <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--border-hairline)]">
                    <button
                      type="button"
                      onClick={() => setRunnerModalOpen(false)}
                      className="px-3.5 py-2 rounded-lg text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-4 py-2 rounded-lg bg-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt-hover)] disabled:opacity-45 disabled:cursor-not-allowed text-white text-[12.5px] font-medium flex items-center gap-1.5 transition-colors"
                    >
                      {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Register Runner</span>
                    </button>
                  </div>
                </form>
              )}
            </>
          )}

          {/* TAB 3: NEW WORKTREE AGENT (THREAD) */}
          {activeTab === "thread" && (
            <form onSubmit={handleCreateThread} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                  Agent Task Title
                </label>
                <input
                  type="text"
                  required
                  value={threadTitle}
                  onChange={(e) => setThreadTitle(e.target.value)}
                  placeholder="Refactor auth middleware"
                  className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">Space</label>
                  {workspaces.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab("workspace")}
                      className="w-full rounded-lg bg-[var(--bg-inset)] border border-dashed border-[var(--border-subtle)] px-3 py-2 text-[12px] text-[var(--state-accent-text)] text-left"
                    >
                      + Bind a Space first →
                    </button>
                  ) : (
                    <select
                      required
                      value={threadWorkspaceId}
                      onChange={(e) => setThreadWorkspaceId(e.target.value)}
                      className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)]"
                    >
                      {workspaces.map((ws) => (
                        <option key={ws.id} value={ws.id} className="bg-[var(--bg-pane)]">
                          {ws.name} ({ws.default_branch})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                    Model Tier
                  </label>
                  <select
                    value={threadTierSlug}
                    onChange={(e) => setThreadTierSlug(e.target.value)}
                    className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--state-accent-border)]"
                  >
                    {(me?.tiers ?? []).map((tier) => (
                      <option key={tier.slug} value={tier.slug} className="bg-[var(--bg-pane)]">
                        {tier.display_name} · {tier.default_model}
                      </option>
                    ))}
                    {(!me?.tiers || me.tiers.length === 0) && (
                      <option value="standard" className="bg-[var(--bg-pane)]">
                        Standard Tier
                      </option>
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                    Workspace Mode
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setThreadMode("worktree")}
                      className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        threadMode === "worktree"
                          ? "bg-[var(--state-accent-bg)] border-[var(--state-accent-border)] text-[var(--text-primary)]"
                          : "bg-[var(--bg-inset)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <div className="text-[11.5px] font-medium">Worktree</div>
                      <div className="text-[10px] text-[var(--text-muted)]">Isolated branch</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setThreadMode("shared")}
                      className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        threadMode === "shared"
                          ? "bg-[var(--state-accent-bg)] border-[var(--state-accent-border)] text-[var(--text-primary)]"
                          : "bg-[var(--bg-inset)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <div className="text-[11.5px] font-medium">Shared</div>
                      <div className="text-[10px] text-[var(--text-muted)]">Direct repo root</div>
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
                    <GitBranch className="w-3 h-3 text-[var(--text-muted)]" />
                    <span>Branch Name</span>
                    <span className="text-[var(--text-faint)] font-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    spellCheck={false}
                    disabled={threadMode !== "worktree"}
                    value={threadBranch}
                    onChange={(e) => setThreadBranch(e.target.value)}
                    placeholder={threadMode === "worktree" ? "feat/auth-refactor" : "Uses current HEAD"}
                    className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)] disabled:opacity-45"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                  Initial Prompt <span className="text-[var(--text-faint)] font-normal">(optional)</span>
                </label>
                <textarea
                  rows={3}
                  value={threadPrompt}
                  onChange={(e) => setThreadPrompt(e.target.value)}
                  placeholder="Optional: give this agent an opening task to start running right away..."
                  className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)] resize-none"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => setRunnerModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--hover-wash)] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || workspaces.length === 0}
                  className="px-4 py-2 rounded-lg bg-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt-hover)] disabled:opacity-45 disabled:cursor-not-allowed text-white text-[12.5px] font-medium flex items-center gap-1.5 transition-colors"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{threadPrompt.trim() ? "Spawn & Run" : "Create Worktree Agent"}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
