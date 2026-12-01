import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Maximize2,
  Minimize2,
  Monitor,
  Pencil,
  RotateCw,
  Terminal,
  Unplug,
  X,
} from "lucide-react";
import { useWorkbench } from "../../state/store";

type ContainerPreset = "selkies" | "neko";

function normalizeWebRtcUrl(raw: string): { url: string | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { url: null, error: "Enter a container WebRTC URL (e.g. http://127.0.0.1:8085)." };
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { url: null, error: "Only http:// and https:// endpoints are supported." };
    }
    return { url: parsed.toString() };
  } catch {
    return { url: null, error: "Invalid URL format. Example: http://127.0.0.1:8085" };
  }
}

export const LinuxDesktopView: React.FC = () => {
  const { linuxDesktopUrl, setLinuxDesktopUrl, activeWorkspace, pushToast } = useWorkbench();

  const [inputUrl, setInputUrl] = useState(linuxDesktopUrl || "");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [editingUrl, setEditingUrl] = useState(false);
  const [preset, setPreset] = useState<ContainerPreset>("selkies");
  const [copiedPreset, setCopiedPreset] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const viewerContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setInputUrl(linuxDesktopUrl || "");
    setIframeLoaded(false);
  }, [linuxDesktopUrl]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const mountPath = activeWorkspace?.root_path || "/path/to/workspace";

  const dockerSnippets: Record<ContainerPreset, { label: string; portHint: string; command: string }> = {
    selkies: {
      label: "Selkies-GStreamer",
      portHint: "http://127.0.0.1:8085",
      command: `docker run -d --name workbench-linux-desktop \\\n  -p 127.0.0.1:8085:8080 \\\n  -v "${mountPath}:/workspace" \\\n  -e SELKIES_ENCODER=x264enc \\\n  -e DISPLAY_SIZEW=1440 -e DISPLAY_SIZEH=900 \\\n  ghcr.io/selkies-project/selkies-gstreamer/gst-web:latest`,
    },
    neko: {
      label: "Neko (XFCE / Browser)",
      portHint: "http://127.0.0.1:8086",
      command: `docker run -d --name workbench-neko-desktop \\\n  -p 127.0.0.1:8086:8080 \\\n  -p 52000-52100:52000-52100/udp \\\n  -v "${mountPath}:/workspace" \\\n  -e NEKO_SCREEN=1440x900@30 \\\n  -e NEKO_EPR=52000-52100 \\\n  m1k1o/neko:chromium`,
    },
  };

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    const res = normalizeWebRtcUrl(inputUrl);
    if (!res.url) {
      setUrlError(res.error || "Invalid URL");
      return;
    }
    setUrlError(null);
    setLinuxDesktopUrl(res.url);
    setEditingUrl(false);
    setIframeLoaded(false);
    setReloadNonce((n) => n + 1);
    pushToast({
      kind: "success",
      title: "Linux Desktop endpoint saved",
      detail: res.url,
    });
  };

  const handleDisconnect = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    setLinuxDesktopUrl("");
    setEditingUrl(false);
    setIframeLoaded(false);
    pushToast({ kind: "info", title: "Disconnected Linux Desktop stream" });
  };

  const handleToggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (viewerContainerRef.current) {
        await viewerContainerRef.current.requestFullscreen();
      }
    } catch {
      pushToast({
        kind: "warning",
        title: "Fullscreen unavailable",
        detail: "Use Open in New Tab to expand the desktop stream.",
      });
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(dockerSnippets[preset].command);
      setCopiedPreset(true);
      pushToast({ kind: "success", title: `Copied ${dockerSnippets[preset].label} command` });
      window.setTimeout(() => setCopiedPreset(false), 1800);
    } catch {
      pushToast({ kind: "error", title: "Clipboard unavailable" });
    }
  };

  // Connected live WebRTC viewer
  if (linuxDesktopUrl.trim()) {
    return (
      <div
        ref={viewerContainerRef}
        className="flex h-full min-h-0 flex-1 flex-col bg-[#090A0D]"
      >
        {/* Viewer Toolbar */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.065] bg-[#0F1116] px-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[#22C55E]/30 bg-[#22C55E]/10 px-2 py-0.5 font-mono text-[10.5px] text-[#22C55E]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
              WebRTC
            </span>

            {editingUrl ? (
              <form
                onSubmit={handleConnect}
                className="flex min-w-0 flex-1 max-w-lg items-center gap-1.5"
              >
                <input
                  type="text"
                  value={inputUrl}
                  onChange={(e) => {
                    setInputUrl(e.target.value);
                    if (urlError) setUrlError(null);
                  }}
                  placeholder="http://127.0.0.1:8085"
                  autoFocus
                  className="h-7 min-w-0 flex-1 rounded-md border border-[#3B82F6]/50 bg-[#0B0D11] px-2 font-mono text-[11.5px] text-[#E8EAEF] outline-none placeholder:text-[#4B5263]"
                />
                <button
                  type="submit"
                  className="h-7 shrink-0 rounded-md bg-[#3B82F6] px-2.5 text-[11.5px] font-medium text-white transition-colors hover:bg-[#2563EB]"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingUrl(false);
                    setInputUrl(linuxDesktopUrl);
                    setUrlError(null);
                  }}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#161921] text-[#9AA2B1] hover:text-[#E8EAEF]"
                  title="Cancel"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </form>
            ) : (
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="truncate font-mono text-[11.5px] text-[#CBD5E1]"
                  title={linuxDesktopUrl}
                >
                  {linuxDesktopUrl}
                </span>
                {!iframeLoaded && (
                  <span className="shrink-0 font-mono text-[10.5px] text-[#F59E0B]">
                    connecting...
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setIframeLoaded(false);
                setReloadNonce((n) => n + 1);
              }}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[#9AA2B1] transition-colors hover:border-white/[0.08] hover:bg-[#161921] hover:text-[#E8EAEF]"
              title="Reload stream"
              aria-label="Reload stream"
            >
              <RotateCw className={`h-3.5 w-3.5 ${!iframeLoaded ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => {
                setInputUrl(linuxDesktopUrl);
                setEditingUrl((v) => !v);
                setUrlError(null);
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161921] px-2 text-[11.5px] font-medium text-[#E8EAEF] transition-colors hover:bg-[#1C202A]"
              title="Change endpoint URL"
            >
              <Pencil className="h-3 w-3 text-[#9AA2B1]" />
              <span className="hidden sm:inline">Change URL</span>
            </button>

            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[#9AA2B1] transition-colors hover:border-white/[0.08] hover:bg-[#161921] hover:text-[#E8EAEF]"
              title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            <a
              href={linuxDesktopUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[#9AA2B1] transition-colors hover:border-white/[0.08] hover:bg-[#161921] hover:text-[#E8EAEF]"
              title="Open in new tab"
              aria-label="Open in new tab"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>

            <button
              type="button"
              onClick={handleDisconnect}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 px-2 text-[11.5px] font-medium text-[#FCA5A5] transition-colors hover:bg-[#EF4444]/20"
              title="Disconnect Linux Desktop stream"
            >
              <Unplug className="h-3 w-3" />
              <span className="hidden sm:inline">Disconnect</span>
            </button>
          </div>
        </div>

        {urlError && (
          <div className="border-b border-[#EF4444]/25 bg-[#EF4444]/10 px-3 py-1.5 font-mono text-[11px] text-[#FCA5A5]">
            {urlError}
          </div>
        )}

        {/* Live WebRTC Iframe */}
        <div className="relative min-h-0 flex-1 bg-[#090A0D]">
          <iframe
            key={`${linuxDesktopUrl}_${reloadNonce}`}
            src={linuxDesktopUrl}
            title="Linux Desktop WebRTC Stream"
            onLoad={() => setIframeLoaded(true)}
            allow="autoplay; clipboard-read; clipboard-write; fullscreen; microphone; camera"
            className="h-full w-full border-0 bg-[#090A0D]"
          />
        </div>
      </div>
    );
  }

  // Honest, zero-hype obsidian setup card when unconfigured
  return (
    <div className="flex h-full min-h-0 flex-1 items-center justify-center overflow-y-auto bg-[#090A0D] p-6">
      <div className="w-full max-w-2xl rounded-lg border border-white/[0.065] bg-[#0F1116]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.065] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-[#161921] text-[#3B82F6]">
              <Monitor className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold tracking-tight text-[#E8EAEF]">
                Linux Desktop Preview
              </h2>
              <p className="mt-0.5 text-[12px] text-[#9AA2B1]">
                Attach a Selkies-GStreamer or Neko WebRTC container alongside{" "}
                <span className="font-mono text-[#CBD5E1]">workspace-runner</span> to inspect GUI
                apps, desktop Electron builds, or visual browser runs.
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded border border-white/[0.09] bg-[#161921] px-2 py-0.5 font-mono text-[10.5px] text-[#9AA2B1]">
            WebRTC Seam
          </span>
        </div>

        {/* Connect Endpoint Form */}
        <form onSubmit={handleConnect} className="border-b border-white/[0.065] px-5 py-4">
          <label
            htmlFor="linux-webrtc-url"
            className="block text-[11.5px] font-medium text-[#CBD5E1]"
          >
            WebRTC Container Endpoint URL
          </label>
          <div className="mt-2 flex items-center gap-2">
            <div className="relative flex flex-1 items-center">
              <Link2 className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#687082]" />
              <input
                id="linux-webrtc-url"
                type="text"
                value={inputUrl}
                onChange={(e) => {
                  setInputUrl(e.target.value);
                  if (urlError) setUrlError(null);
                }}
                placeholder={dockerSnippets[preset].portHint}
                className="h-8 w-full rounded-md border border-white/[0.08] bg-[#0B0D11] pl-8 pr-3 font-mono text-[12px] text-[#E8EAEF] outline-none transition-colors focus:border-[#3B82F6]/60 placeholder:text-[#4B5263]"
              />
            </div>
            <button
              type="submit"
              className="h-8 shrink-0 rounded-md bg-[#3B82F6] px-3.5 text-[12px] font-medium text-white transition-colors hover:bg-[#2563EB]"
            >
              Connect Stream
            </button>
          </div>
          {urlError && (
            <p className="mt-1.5 font-mono text-[11px] text-[#EF4444]">{urlError}</p>
          )}
          <p className="mt-2 text-[11px] text-[#687082]">
            Saved locally in browser storage. Works with any WebRTC viewer serving over HTTP/HTTPS
            (or exposed through a local tunnel).
          </p>
        </form>

        {/* Copyable Docker Setup Snippet */}
        <div className="px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#CBD5E1]">
              <Terminal className="h-3.5 w-3.5 text-[#687082]" />
              <span>Quick Container Launch</span>
            </div>

            <div className="flex items-center rounded-md border border-white/[0.065] bg-[#0B0D11] p-0.5">
              {(["selkies", "neko"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPreset(key)}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    preset === key
                      ? "bg-[#161921] text-[#E8EAEF]"
                      : "text-[#687082] hover:text-[#9AA2B1]"
                  }`}
                >
                  {dockerSnippets[key].label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2.5 overflow-hidden rounded-md border border-white/[0.065] bg-[#0B0D11]">
            <div className="flex items-center justify-between border-b border-white/[0.065] px-3 py-1.5">
              <span className="font-mono text-[10.5px] text-[#687082]">
                Mounts {activeWorkspace ? activeWorkspace.name : "workspace"} &rarr; /workspace
              </span>
              <button
                type="button"
                onClick={() => void handleCopySnippet()}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[#9AA2B1] transition-colors hover:bg-[#161921] hover:text-[#E8EAEF]"
              >
                {copiedPreset ? (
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
            <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
              {dockerSnippets[preset].command}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
