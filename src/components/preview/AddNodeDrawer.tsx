import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Layers,
  Monitor,
  Server,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { useWorkbench } from "../../state/store";

export interface AddNodeDrawerProps {
  open: boolean;
  onClose: () => void;
  onSelectLinuxDesktop: () => void;
}

export const AddNodeDrawer: React.FC<AddNodeDrawerProps> = ({
  open,
  onClose,
  onSelectLinuxDesktop,
}) => {
  const { serverUrl, activeWorkspace, runners, linuxDesktopUrl, openRunnerModal, pushToast } = useWorkbench();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const onlineCount = runners.filter((r) => r.status === "online").length;
  const effectiveServer = (serverUrl || "http://127.0.0.1:8080").replace(/^http/, "ws");
  const rootHint = activeWorkspace?.root_path || "/path/to/repo";
  const runnerSnippet = `workspace-runner \\\n  -server ${effectiveServer}/v1/runners/connect \\\n  -token <runner_token> \\\n  -root ${rootHint}`;

  const handleCopy = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      pushToast({ kind: "success", title: `Copied ${label}` });
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1800);
    } catch {
      pushToast({
        kind: "error",
        title: "Clipboard unavailable",
        detail: "Copy the command manually from the snippet block.",
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Attach Execution and Preview Node"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="flex h-full w-[420px] max-w-full flex-col border-l border-white/[0.065] bg-[#0F1116] text-[#E8EAEF] shadow-[0_0_48px_rgba(0,0,0,0.75)] outline-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.065] px-4 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold tracking-tight text-[#E8EAEF]">
              Attach Execution &amp; Preview Node
            </h2>
            <p className="mt-0.5 text-[11.5px] text-[#9AA2B1]">
              Connect local machines, BYO servers, or containerized Linux desktop streams.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent text-[#9AA2B1] transition-colors hover:border-white/[0.08] hover:bg-[#161921] hover:text-[#E8EAEF]"
            title="Close (Esc)"
            aria-label="Close drawer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {/* 1. Remote workspace-runner Node */}
          <section className="rounded-lg border border-white/[0.065] bg-[#161921]/75 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#0B0D11] text-[#22C55E]">
                  <Server className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate text-[12.5px] font-medium text-[#E8EAEF]">
                    Remote <span className="font-mono">workspace-runner</span> Node
                  </h3>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#687082]">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        onlineCount > 0 ? "bg-[#22C55E]" : "bg-[#687082]"
                      }`}
                    />
                    <span>
                      {onlineCount} online / {runners.length} registered
                    </span>
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded border border-[#22C55E]/30 bg-[#22C55E]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#22C55E]">
                Available Now
              </span>
            </div>

            <p className="mt-2.5 text-[12px] leading-relaxed text-[#9AA2B1]">
              Dials an outbound persistent WebSocket tunnel to{" "}
              <span className="font-mono text-[#E8EAEF]">coder-server</span> with no inbound ports.
              Exposes isolated git worktrees, PTY terminals, and auto-discovered localhost dev-server
              previews with HMR proxying.
            </p>

            {/* CLI snippet */}
            <div className="mt-3 overflow-hidden rounded-md border border-white/[0.065] bg-[#0B0D11]">
              <div className="flex items-center justify-between border-b border-white/[0.065] px-2.5 py-1.5">
                <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-[#687082]">
                  <Terminal className="h-3 w-3" />
                  Launch runner CLI
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy("runner-cli", runnerSnippet, "runner CLI command")}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[#9AA2B1] transition-colors hover:bg-[#161921] hover:text-[#E8EAEF]"
                >
                  {copiedKey === "runner-cli" ? (
                    <>
                      <Check className="h-3 w-3 text-[#22C55E]" />
                      <span className="text-[#22C55E]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="overflow-x-auto px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
                {runnerSnippet}
              </pre>
            </div>

            <div className="mt-3">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openRunnerModal("runner");
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#3B82F6] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#2563EB]"
              >
                <Server className="h-3.5 w-3.5" />
                Register Runner &amp; Generate Token
              </button>
            </div>
          </section>

          {/* 2. Linux WebRTC Desktop Host */}
          <section className="rounded-lg border border-white/[0.065] bg-[#161921]/75 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#0B0D11] text-[#3B82F6]">
                  <Monitor className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate text-[12.5px] font-medium text-[#E8EAEF]">
                    Linux WebRTC Desktop Host
                  </h3>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-mono text-[#687082]">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        linuxDesktopUrl ? "bg-[#22C55E]" : "bg-[#687082]"
                      }`}
                    />
                    <span className="truncate">
                      {linuxDesktopUrl ? "Endpoint configured" : "Container seam ready"}
                    </span>
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded border border-[#3B82F6]/35 bg-[#3B82F6]/12 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#60A5FA]">
                Available via Container
              </span>
            </div>

            <p className="mt-2.5 text-[12px] leading-relaxed text-[#9AA2B1]">
              Run a <span className="font-mono text-[#E8EAEF]">Selkies-GStreamer</span> or{" "}
              <span className="font-mono text-[#E8EAEF]">Neko</span> WebRTC container alongside your{" "}
              <span className="font-mono text-[#E8EAEF]">workspace-runner</span> to stream full Linux
              GUI applications, Electron builds, or browser test sessions directly inside the preview
              stage.
            </p>

            <div className="mt-3">
              <button
                type="button"
                onClick={() => {
                  onSelectLinuxDesktop();
                  onClose();
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-white/[0.09] bg-[#0F1116] px-3 py-1.5 text-[12px] font-medium text-[#E8EAEF] transition-colors hover:border-white/[0.16] hover:bg-[#1C202A]"
              >
                <Monitor className="h-3.5 w-3.5 text-[#9AA2B1]" />
                {linuxDesktopUrl ? "Open Linux Desktop Stream" : "Configure in Linux Desktop Tab"}
              </button>
            </div>
          </section>

          {/* 3. Roadmap: macOS & Windows Previews */}
          <section className="rounded-lg border border-white/[0.065] bg-[#0B0D11] p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/[0.065] bg-[#141720] text-[#687082]">
                  <Layers className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[12.5px] font-medium text-[#E8EAEF]">
                    macOS &amp; Windows Desktop Previews
                  </h3>
                  <p className="mt-0.5 text-[11px] font-mono text-[#687082]">
                    Apple Silicon Tart Pool &middot; Windows KVM
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded border border-white/[0.09] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#9AA2B1]">
                Planned &mdash; v2
              </span>
            </div>

            <div className="mt-3 space-y-2 border-t border-white/[0.065] pt-2.5 text-[11.5px] leading-relaxed text-[#9AA2B1]">
              <div>
                <span className="font-mono text-[11px] text-[#E8EAEF]">macOS (v2):</span>{" "}
                Ephemeral Apple Silicon worker pool orchestrated via Tart VMs with low-latency
                WebRTC display streaming for Xcode, macOS native apps, and iOS Simulator runs.
              </div>
              <div>
                <span className="font-mono text-[11px] text-[#E8EAEF]">Windows (v2.5):</span>{" "}
                Hardware-accelerated KVM + Looking Glass WebRTC workers for Win32, MSIX, and
                Windows Electron verification.
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/[0.065] bg-[#0B0D11]/80 px-4 py-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-[#687082]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#22C55E]" />
            <span>Outbound-only runner auth</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-white/[0.08] bg-[#161921] px-3 py-1 text-[11.5px] font-medium text-[#E8EAEF] transition-colors hover:bg-[#1C202A]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
