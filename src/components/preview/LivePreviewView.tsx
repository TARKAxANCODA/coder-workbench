import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Crosshair,
  ExternalLink,
  GitBranch,
  Globe,
  Link2,
  Loader2,
  Lock,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Send,
  Smartphone,
  Square,
  Tablet,
  Terminal,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import { ApiError, type CoderApiClient } from "../../lib/api";
import { getPreferredDefaultTier } from "../../lib/format";
import type { PreviewPortInfo, PreviewTokenResp } from "../../lib/types";
import { useWorkbench } from "../../state/store";
import { AddNodeDrawer } from "./AddNodeDrawer";
import { LinuxDesktopView } from "./LinuxDesktopView";

type PreviewTarget = "browser" | "linux";
type ViewportMode = "desktop" | "tablet" | "mobile";
type ConsoleLevel = "error" | "warn" | "log" | "nav";
type ConsoleFilter = "all" | "error" | "warn" | "nav";

interface ConsoleEntry {
  id: string;
  level: ConsoleLevel;
  message: string;
  time: string;
}

interface ElementRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ComputedStyleSummary {
  display?: string;
  color?: string;
  backgroundColor?: string;
  fontSize?: string;
  padding?: string;
  borderRadius?: string;
}

interface HoveredElementInfo {
  label: string;
  componentName?: string;
  sourceHint?: string;
  rect: ElementRect;
}

interface SelectedTarget {
  kind: "dom" | "pin";
  label: string;
  tag?: string;
  selector: string;
  componentName?: string;
  sourceHint?: string;
  textSnippet?: string;
  rect: ElementRect;
  pinPercent?: { xPct: number; yPct: number };
  computedStyles?: ComputedStyleSummary;
}

interface PreviewSessionState {
  status: "idle" | "minting" | "ready" | "error";
  tokenResp: PreviewTokenResp | null;
  resolvedBaseUrl: string | null;
  error: string | null;
  lastRefreshedAt: number | null;
}

interface HookedIframeWindow extends Window {
  __workbenchConsoleHooked?: boolean;
  console: Console;
}

const VIEWPORT_WIDTHS: Record<ViewportMode, { label: string; widthPx: number | null }> = {
  desktop: { label: "Desktop (100%)", widthPx: null },
  tablet: { label: "Tablet (768px)", widthPx: 768 },
  mobile: { label: "Mobile (390px)", widthPx: 390 },
};

const QUICK_PORT_PRESETS = [5173, 3000, 4173, 8000];

function formatClock(date: Date): string {
  return date.toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function normalizeSubpath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function parsePortInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/^:/, "");
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  return n;
}

/**
 * Composes a full iframe or shareable URL preserving the minted `?pt=` token
 * while appending the requested sub-path, query string, and hash cleanly.
 */
function composePreviewUrl(basePreviewUrl: string, subpath: string): string {
  const isRelative = basePreviewUrl.startsWith("/");
  const baseObj = new URL(basePreviewUrl, window.location.origin);
  const subObj = new URL(normalizeSubpath(subpath), "http://preview.local");

  const basePath = baseObj.pathname.endsWith("/") ? baseObj.pathname : `${baseObj.pathname}/`;
  const relSubPath = subObj.pathname.replace(/^\/+/, "");
  const combinedPath = `${basePath}${relSubPath}`;

  const mergedParams = new URLSearchParams(subObj.search);
  const pt = baseObj.searchParams.get("pt");
  if (pt) {
    mergedParams.set("pt", pt);
  }

  const searchStr = mergedParams.toString() ? `?${mergedParams.toString()}` : "";
  const hashStr = subObj.hash || "";

  if (isRelative) {
    return `${combinedPath}${searchStr}${hashStr}`;
  }
  return `${baseObj.origin}${combinedPath}${searchStr}${hashStr}`;
}

function extractSubpathFromIframeLocation(
  loc: Location,
  workspaceId: string,
  port: number,
): string | null {
  const prefix = `/v1/workspaces/${encodeURIComponent(workspaceId)}/preview/${port}`;
  const rawPrefix = `/v1/workspaces/${workspaceId}/preview/${port}`;
  let tail = loc.pathname;
  if (tail.startsWith(prefix)) {
    tail = tail.slice(prefix.length);
  } else if (tail.startsWith(rawPrefix)) {
    tail = tail.slice(rawPrefix.length);
  } else {
    return null;
  }
  const params = new URLSearchParams(loc.search);
  params.delete("pt");
  const qs = params.toString() ? `?${params.toString()}` : "";
  const cleanPath = tail.startsWith("/") ? tail : `/${tail}`;
  return `${cleanPath}${qs}${loc.hash || ""}`;
}

function formatElementTagLabel(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const idPart = el.id ? `#${el.id}` : "";
  const classes =
    typeof el.className === "string"
      ? el.className
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
      : [];
  const clsPart = classes.length > 0 ? `.${classes.join(".")}` : "";
  return `<${tag}${idPart}${clsPart}>`;
}

function buildCssSelector(el: Element): string {
  const segments: string[] = [];
  let curr: Element | null = el;
  let depth = 0;

  while (curr && curr.nodeType === 1 && depth < 4) {
    const tag = curr.tagName.toLowerCase();
    if (tag === "html" || tag === "body") break;

    if (curr.id) {
      segments.unshift(`${tag}#${curr.id}`);
      break;
    }

    const testId = curr.getAttribute("data-testid");
    if (testId) {
      segments.unshift(`${tag}[data-testid="${testId}"]`);
      break;
    }

    const classes =
      typeof curr.className === "string"
        ? curr.className
            .trim()
            .split(/\s+/)
            .filter((c) => c && !c.includes(":") && !c.includes("["))
            .slice(0, 2)
        : [];
    let part = classes.length > 0 ? `${tag}.${classes.join(".")}` : tag;

    const parentEl: Element | null = curr.parentElement;
    if (parentEl && classes.length === 0) {
      const sameTagSiblings = Array.from(parentEl.children).filter(
        (child) => child.tagName === curr?.tagName,
      );
      if (sameTagSiblings.length > 1) {
        const idx = sameTagSiblings.indexOf(curr) + 1;
        part = `${part}:nth-of-type(${idx})`;
      }
    }

    segments.unshift(part);
    curr = parentEl;
    depth++;
  }

  return segments.join(" > ") || el.tagName.toLowerCase();
}

function extractReactFiberInfo(el: Element): { componentName?: string; sourceHint?: string } {
  const record = el as unknown as Record<string, unknown>;
  const fiberKey = Object.keys(record).find(
    (k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"),
  );
  if (!fiberKey) return {};

  let fiber = record[fiberKey] as Record<string, unknown> | null | undefined;
  let depth = 0;

  while (fiber && depth < 25) {
    const type = fiber.type as
      | string
      | {
          displayName?: string;
          name?: string;
          render?: { displayName?: string; name?: string };
        }
      | undefined;

    let name: string | undefined;
    if (typeof type === "function") {
      const fn = type as { displayName?: string; name?: string };
      name = fn.displayName || fn.name;
    } else if (type && typeof type === "object") {
      name = type.displayName || type.name || type.render?.displayName || type.render?.name;
    }

    if (name && !name.startsWith("_") && name !== "Fragment" && name !== "Suspense") {
      const debugSource = fiber._debugSource as
        | { fileName?: string; lineNumber?: number }
        | undefined;
      const sourceHint = debugSource?.fileName
        ? `${debugSource.fileName.replace(/^.*\/src\//, "src/")}${
            debugSource.lineNumber ? `:${debugSource.lineNumber}` : ""
          }`
        : undefined;
      return { componentName: name, sourceHint };
    }

    fiber = fiber.return as Record<string, unknown> | null | undefined;
    depth++;
  }

  return {};
}

function stringifyConsoleArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === "string") return arg;
      if (arg instanceof Error) return arg.message || String(arg);
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(" ")
    .slice(0, 400);
}

/**
 * Mints a signed `/preview-token` for `(workspaceId, port)` and automatically
 * rotates the token before its 15-minute expiry without interrupting the iframe.
 */
function usePreviewSession(
  api: CoderApiClient | null,
  workspaceId: string | null,
  port: number | null,
  reloadNonce: number,
  onEvent?: (level: ConsoleLevel, message: string) => void,
): PreviewSessionState {
  const [state, setState] = useState<PreviewSessionState>({
    status: "idle",
    tokenResp: null,
    resolvedBaseUrl: null,
    error: null,
    lastRefreshedAt: null,
  });

  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!api || !workspaceId || !port) {
      setState({
        status: "idle",
        tokenResp: null,
        resolvedBaseUrl: null,
        error: null,
        lastRefreshedAt: null,
      });
      return;
    }

    let cancelled = false;
    let refreshTimer: number | undefined;

    const scheduleRefresh = (expiresInSec: number) => {
      window.clearTimeout(refreshTimer);
      const delayMs = Math.max(30_000, (expiresInSec - 90) * 1000);
      refreshTimer = window.setTimeout(() => {
        void (async () => {
          try {
            const fresh = await api.createPreviewToken(workspaceId, port);
            if (cancelled) return;
            const resolved = api.resolvePreviewIframeUrl(fresh.preview_url);
            // Quietly refresh the path-scoped HttpOnly cookie when same-origin
            if (resolved.startsWith("/")) {
              void fetch(resolved, { method: "GET", credentials: "include" }).catch(() => {});
            }
            setState((prev) => ({
              ...prev,
              tokenResp: fresh,
              lastRefreshedAt: Date.now(),
            }));
            onEventRef.current?.(
              "nav",
              `Preview token rotated for :${port} (${Math.round(fresh.expires_in / 60)}m TTL)`,
            );
            scheduleRefresh(fresh.expires_in || 900);
          } catch {
            // Retry shortly on transient refresh errors
            if (!cancelled) {
              scheduleRefresh(120);
            }
          }
        })();
      }, delayMs);
    };

    const mint = async () => {
      setState({
        status: "minting",
        tokenResp: null,
        resolvedBaseUrl: null,
        error: null,
        lastRefreshedAt: null,
      });
      try {
        const res = await api.createPreviewToken(workspaceId, port);
        if (cancelled) return;
        const resolved = api.resolvePreviewIframeUrl(res.preview_url);
        setState({
          status: "ready",
          tokenResp: res,
          resolvedBaseUrl: resolved,
          error: null,
          lastRefreshedAt: Date.now(),
        });
        scheduleRefresh(res.expires_in || 900);
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof ApiError
            ? err.status === 503
              ? "Runner is offline — bring workspace-runner online to load preview."
              : `${err.status}: ${err.message}`
            : err instanceof Error
              ? err.message
              : "Failed to mint preview token";
        setState({
          status: "error",
          tokenResp: null,
          resolvedBaseUrl: null,
          error: msg,
          lastRefreshedAt: null,
        });
        onEventRef.current?.("error", `Preview token error for :${port}: ${msg}`);
      }
    };

    void mint();

    return () => {
      cancelled = true;
      window.clearTimeout(refreshTimer);
    };
  }, [api, workspaceId, port, reloadNonce]);

  return state;
}

export const LivePreviewView: React.FC = () => {
  const {
    api,
    me,
    activeWorkspace,
    activeThread,
    runners,
    refreshRunners,
    refreshWorkspaces,
    previewPortsByRunnerId,
    previewsByWorkspaceId,
    refreshWorkspacePorts,
    selectedPreviewPort,
    setSelectedPreviewPort,
    linuxDesktopUrl,
    setTerminalOpen,
    openRunnerModal,
    dispatchPrompt,
    pushToast,
  } = useWorkbench();

  // Target & drawers
  const [target, setTarget] = useState<PreviewTarget>("browser");
  const [addNodeOpen, setAddNodeOpen] = useState(false);

  // Port discovery & manual ports
  const [fetchedPorts, setFetchedPorts] = useState<number[]>([]);
  const [manualPorts, setManualPorts] = useState<number[]>([]);
  const [isScanningPorts, setIsScanningPorts] = useState(false);
  const [isStartingPreview, setIsStartingPreview] = useState(false);
  const [isStoppingPreview, setIsStoppingPreview] = useState(false);
  const [portDropdownOpen, setPortDropdownOpen] = useState(false);
  const [manualPortInput, setManualPortInput] = useState("");
  const [manualPortError, setManualPortError] = useState<string | null>(null);
  const [activePort, setActivePort] = useState<number | null>(selectedPreviewPort);

  // Navigation history & URL bar
  const [history, setHistory] = useState<string[]>(["/"]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [pathInput, setPathInput] = useState("/");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [iframeLoading, setIframeLoading] = useState(false);
  const [iframeReadyTick, setIframeReadyTick] = useState(0);
  const [lastNavMeta, setLastNavMeta] = useState<{ status: string; durationMs: number } | null>(
    null,
  );
  const [copiedShareLink, setCopiedShareLink] = useState(false);

  // Viewport & Side-by-side compare
  const [viewport, setViewport] = useState<ViewportMode>("desktop");
  const [compareMode, setCompareMode] = useState(false);
  const [secondaryPort, setSecondaryPort] = useState<number | null>(null);
  const [secondaryManualInput, setSecondaryManualInput] = useState("");
  const [secondarySyncPath, setSecondarySyncPath] = useState(true);
  const [secondarySubpath, setSecondarySubpath] = useState("/");
  const [secondaryReloadNonce, setSecondaryReloadNonce] = useState(0);
  const [secondaryIframeLoading, setSecondaryIframeLoading] = useState(false);

  // Click-to-Prompt DOM Inspector
  const [clickToPrompt, setClickToPrompt] = useState(false);
  const [inspectorMode, setInspectorMode] = useState<"same-origin" | "cross-origin">("same-origin");
  const [sameOriginAccessible, setSameOriginAccessible] = useState<boolean | null>(null);
  const [hoveredTarget, setHoveredTarget] = useState<HoveredElementInfo | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<SelectedTarget | null>(null);
  const [popoverInstruction, setPopoverInstruction] = useState("");
  const [crossOriginSelector, setCrossOriginSelector] = useState("");
  const [crossOriginCursor, setCrossOriginCursor] = useState<{ x: number; y: number } | null>(null);
  const [isSendingPopover, setIsSendingPopover] = useState(false);

  // Console & status strip
  const [consoleEntries, setConsoleEntries] = useState<ConsoleEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleFilter, setConsoleFilter] = useState<ConsoleFilter>("all");

  // Quick-ask bar
  const [quickPrompt, setQuickPrompt] = useState("");
  const [isSendingQuick, setIsSendingQuick] = useState(false);

  const primaryIframeRef = useRef<HTMLIFrameElement | null>(null);
  const primaryFrameBoxRef = useRef<HTMLDivElement | null>(null);
  const portDropdownRef = useRef<HTMLDivElement | null>(null);
  const popoverTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const loadStartRef = useRef<number>(performance.now());
  const selectedTargetRef = useRef<SelectedTarget | null>(null);
  selectedTargetRef.current = selectedTarget;

  const currentSubpath = history[historyIdx] ?? "/";

  const runnerInfo = useMemo(
    () => runners.find((r) => r.id === activeWorkspace?.runner_id) ?? null,
    [runners, activeWorkspace?.runner_id],
  );
  const runnerStatus = runnerInfo?.status ?? activeWorkspace?.runner_status ?? "online";
  const isRunnerOffline = runnerStatus === "offline";

  const ownPort =
    typeof window !== "undefined" && window.location.port ? Number(window.location.port) : -1;

  const workspacePreviews = useMemo(
    () => (activeWorkspace ? (previewsByWorkspaceId[activeWorkspace.id] ?? []) : []),
    [activeWorkspace, previewsByWorkspaceId],
  );

  const previewByPort = useMemo(() => {
    const map = new Map<number, PreviewPortInfo>();
    for (const p of workspacePreviews) {
      map.set(p.port, p);
    }
    return map;
  }, [workspacePreviews]);

  const activeThreadPreview = useMemo(() => {
    if (!activeThread) return null;
    return workspacePreviews.find((p) => p.thread_id === activeThread.id) ?? null;
  }, [workspacePreviews, activeThread]);

  const activePortInfo = activePort ? (previewByPort.get(activePort) ?? null) : null;

  const ssePorts = useMemo(
    () => (activeWorkspace ? (previewPortsByRunnerId[activeWorkspace.runner_id] ?? []) : []),
    [activeWorkspace, previewPortsByRunnerId],
  );

  const discoveredPorts = useMemo(() => {
    const set = new Set<number>();
    const externalCwdPorts = new Set<number>();
    for (const p of workspacePreviews) {
      const belongsToWorkspace = Boolean(p.managed || p.thread_id || p.branch);
      if (p.cwd && !belongsToWorkspace) {
        // Listening process belongs to another directory on the host (e.g. coder-server :8080 or coder-ui :4173)
        externalCwdPorts.add(p.port);
        continue;
      }
      if (belongsToWorkspace || (p.port !== ownPort && p.port < 30000)) {
        set.add(p.port);
      }
    }
    for (const p of [...fetchedPorts, ...ssePorts]) {
      if (externalCwdPorts.has(p)) continue;
      if (p !== ownPort && p < 30000) {
        set.add(p);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [workspacePreviews, fetchedPorts, ssePorts, ownPort]);

  const allAvailablePorts = useMemo(() => {
    const set = new Set<number>([...discoveredPorts, ...manualPorts]);
    if (activePort) set.add(activePort);
    if (selectedPreviewPort) set.add(selectedPreviewPort);
    return Array.from(set).sort((a, b) => a - b);
  }, [discoveredPorts, manualPorts, activePort, selectedPreviewPort]);

  const appendConsoleEntry = useCallback((level: ConsoleLevel, message: string) => {
    const entry: ConsoleEntry = {
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      level,
      message,
      time: formatClock(new Date()),
    };
    setConsoleEntries((prev) => [...prev.slice(-149), entry]);
  }, []);

  // Fetch workspace ports + worktree ownership on mount / workspace change
  const scanWorkspacePorts = useCallback(
    async (silent = false) => {
      if (!api || !activeWorkspace) return;
      setIsScanningPorts(true);
      try {
        const previews = await refreshWorkspacePorts(activeWorkspace.id);
        const ports = previews.map((p) => p.port);
        setFetchedPorts(ports);
        if (!silent) {
          const visible = ports.filter((p) => p !== ownPort && p < 30000);
          pushToast({
            kind: "info",
            title:
              visible.length > 0
                ? `Found ${visible.length} active port${visible.length > 1 ? "s" : ""}`
                : "No listening ports found",
            detail: visible.length > 0 ? visible.map((p) => `:${p}`).join(", ") : undefined,
          });
        }
      } catch {
        if (!silent) {
          pushToast({
            kind: "warning",
            title: "Unable to scan workspace ports",
            detail: "Check that workspace-runner is online.",
          });
        }
      } finally {
        setIsScanningPorts(false);
      }
    },
    [api, activeWorkspace, ownPort, pushToast, refreshWorkspacePorts],
  );

  // Start a managed per-worktree (or workspace root) preview server
  const handleStartPreview = useCallback(
    async (forActiveThread = true) => {
      if (!api || !activeWorkspace || isStartingPreview) return;
      setIsStartingPreview(true);
      try {
        const res = await api.startWorkspacePreview(activeWorkspace.id, {
          threadId: forActiveThread ? activeThread?.id : undefined,
        });
        await refreshWorkspacePorts(activeWorkspace.id);
        setActivePort(res.port);
        setSelectedPreviewPort(res.port);
        setReloadNonce((n) => n + 1);
        setPortDropdownOpen(false);
        const targetLabel = res.branch || activeThread?.git_branch || "workspace";
        pushToast({
          kind: "success",
          title: res.reused
            ? `Connected to existing preview :${res.port}`
            : `Preview started on :${res.port}`,
          detail: `${targetLabel} · ${res.command}`,
        });
        appendConsoleEntry(
          "nav",
          `${res.reused ? "Reused" : "Started"} managed preview on :${res.port} (${targetLabel})`,
        );
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Failed to start managed preview server";
        pushToast({
          kind: "error",
          title: "Could not start preview server",
          detail: msg,
        });
        appendConsoleEntry("error", `Start preview failed: ${msg}`);
      } finally {
        setIsStartingPreview(false);
      }
    },
    [
      api,
      activeWorkspace,
      activeThread,
      isStartingPreview,
      refreshWorkspacePorts,
      setSelectedPreviewPort,
      pushToast,
      appendConsoleEntry,
    ],
  );

  // Stop the currently viewed managed preview server
  const handleStopPreview = useCallback(async () => {
    if (!api || !activeWorkspace || !activePort || isStoppingPreview) return;
    setIsStoppingPreview(true);
    const stoppedPort = activePort;
    const targetThreadId = activePortInfo?.thread_id || activeThread?.id;
    try {
      await api.stopWorkspacePreview(activeWorkspace.id, targetThreadId);
      const updated = await refreshWorkspacePorts(activeWorkspace.id);
      const remaining = updated.filter((p) => p.port !== stoppedPort && p.port !== ownPort && p.port < 30000);
      const nextPort = remaining[0]?.port ?? null;
      setActivePort(nextPort);
      setSelectedPreviewPort(nextPort);
      pushToast({
        kind: "info",
        title: `Stopped preview :${stoppedPort}`,
      });
      appendConsoleEntry("nav", `Stopped managed preview on :${stoppedPort}`);
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to stop preview",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsStoppingPreview(false);
    }
  }, [
    api,
    activeWorkspace,
    activePort,
    activePortInfo?.thread_id,
    activeThread?.id,
    isStoppingPreview,
    refreshWorkspacePorts,
    ownPort,
    setSelectedPreviewPort,
    pushToast,
    appendConsoleEntry,
  ]);

  const lastAutoThreadIdRef = useRef<string | null>(null);

  useEffect(() => {
    setFetchedPorts([]);
    setSelectedTarget(null);
    setHoveredTarget(null);
    setConsoleEntries([]);
    setLastNavMeta(null);
    lastAutoThreadIdRef.current = null;
    if (api && activeWorkspace) {
      void scanWorkspacePorts(true);
    }
  }, [api, activeWorkspace?.id, scanWorkspacePorts]);

  // Honor external openPortInPreview(port) calls from sidebar / swarm cards
  useEffect(() => {
    if (selectedPreviewPort && selectedPreviewPort !== activePort) {
      setActivePort(selectedPreviewPort);
      setTarget("browser");
    }
  }, [selectedPreviewPort, activePort]);

  // Auto-select the active thread's owned preview port when switching threads
  useEffect(() => {
    if (!activeThread) return;
    if (lastAutoThreadIdRef.current === activeThread.id) return;
    if (activeThreadPreview) {
      lastAutoThreadIdRef.current = activeThread.id;
      setActivePort(activeThreadPreview.port);
      setSelectedPreviewPort(activeThreadPreview.port);
    }
  }, [activeThread?.id, activeThreadPreview, setSelectedPreviewPort]);

  // Auto-select preferred discovered port if none selected yet
  useEffect(() => {
    if (!activePort && discoveredPorts.length > 0) {
      const preferred =
        activeThreadPreview?.port ??
        workspacePreviews.find(
          (p) => (p.managed || (p.port !== ownPort && p.port < 30000)) && Boolean(p.branch),
        )?.port ??
        discoveredPorts[0];
      setActivePort(preferred);
      setSelectedPreviewPort(preferred);
    }
  }, [activePort, discoveredPorts, activeThreadPreview, workspacePreviews, ownPort, setSelectedPreviewPort]);

  // Close port dropdown on outside click
  useEffect(() => {
    if (!portDropdownOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (portDropdownRef.current && !portDropdownRef.current.contains(e.target as Node)) {
        setPortDropdownOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [portDropdownOpen]);

  // Global Escape handler for Click-to-Prompt selection / mode
  useEffect(() => {
    if (!clickToPrompt && !selectedTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (selectedTarget) {
        e.preventDefault();
        setSelectedTarget(null);
        setPopoverInstruction("");
      } else if (clickToPrompt) {
        e.preventDefault();
        setClickToPrompt(false);
        setHoveredTarget(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clickToPrompt, selectedTarget]);

  // Primary & Secondary Preview Sessions
  const primarySession = usePreviewSession(
    api,
    activeWorkspace?.id ?? null,
    target === "browser" ? activePort : null,
    reloadNonce,
    appendConsoleEntry,
  );

  const effectiveSecondaryPort = compareMode ? secondaryPort : null;
  const secondarySession = usePreviewSession(
    api,
    activeWorkspace?.id ?? null,
    target === "browser" ? effectiveSecondaryPort : null,
    secondaryReloadNonce,
    appendConsoleEntry,
  );

  const primaryIframeUrl = useMemo(() => {
    if (!primarySession.resolvedBaseUrl) return null;
    return composePreviewUrl(primarySession.resolvedBaseUrl, currentSubpath);
  }, [primarySession.resolvedBaseUrl, currentSubpath]);

  const effectiveSecondaryPath = secondarySyncPath ? currentSubpath : secondarySubpath;
  const secondaryIframeUrl = useMemo(() => {
    if (!secondarySession.resolvedBaseUrl) return null;
    return composePreviewUrl(secondarySession.resolvedBaseUrl, effectiveSecondaryPath);
  }, [secondarySession.resolvedBaseUrl, effectiveSecondaryPath]);

  // Receive early runtime/module errors posted by the injected preview bridge script
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as
        | { type?: string; level?: ConsoleLevel; message?: string }
        | null
        | undefined;
      if (!data || data.type !== "__workbench_preview_console" || !data.message) return;
      const lvl: ConsoleLevel =
        data.level === "error" || data.level === "warn" || data.level === "nav" ? data.level : "log";
      setConsoleEntries((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.level === lvl && last.message === data.message) return prev;
        return [
          ...prev.slice(-149),
          {
            id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            level: lvl,
            message: data.message!,
            time: formatClock(new Date()),
          },
        ];
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Track iframe load start timestamp whenever primary URL or reload nonce changes
  useEffect(() => {
    if (primaryIframeUrl) {
      loadStartRef.current = performance.now();
      setIframeLoading(true);
      setConsoleEntries((prev) => prev.filter((e) => e.level === "nav"));
    } else {
      setIframeLoading(false);
    }
  }, [primaryIframeUrl, reloadNonce]);

  useEffect(() => {
    if (secondaryIframeUrl) {
      setSecondaryIframeLoading(true);
    } else {
      setSecondaryIframeLoading(false);
    }
  }, [secondaryIframeUrl, secondaryReloadNonce]);

  // Select port helper
  const selectPrimaryPort = useCallback(
    (port: number, isManual = false) => {
      if (isManual) {
        setManualPorts((prev) => (prev.includes(port) ? prev : [...prev, port]));
      }
      setActivePort(port);
      setSelectedPreviewPort(port);
      setLastNavMeta(null);
      setSameOriginAccessible(null);
      setSelectedTarget(null);
      setHoveredTarget(null);
      setPortDropdownOpen(false);
      setManualPortInput("");
      setManualPortError(null);
    },
    [setSelectedPreviewPort],
  );

  const handleManualPortSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parsePortInput(manualPortInput);
    if (!parsed) {
      setManualPortError("Enter a valid port (1-65535)");
      return;
    }
    selectPrimaryPort(parsed, true);
  };

  const handleSecondaryManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parsePortInput(secondaryManualInput);
    if (!parsed) return;
    setManualPorts((prev) => (prev.includes(parsed) ? prev : [...prev, parsed]));
    setSecondaryPort(parsed);
    setSecondaryManualInput("");
  };

  // Navigation helpers
  const navigateToPath = useCallback(
    (rawPath: string) => {
      const normalized = normalizeSubpath(rawPath);
      setPathInput(normalized);
      setSelectedTarget(null);
      setHoveredTarget(null);
      const sliced = history.slice(0, historyIdx + 1);
      if (sliced[sliced.length - 1] === normalized) {
        setReloadNonce((n) => n + 1);
        return;
      }
      const next = [...sliced, normalized];
      setHistory(next);
      setHistoryIdx(next.length - 1);
    },
    [history, historyIdx],
  );

  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx < history.length - 1;

  const handleBack = () => {
    if (!canGoBack) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setPathInput(history[nextIdx] ?? "/");
    setSelectedTarget(null);
  };

  const handleForward = () => {
    if (!canGoForward) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setPathInput(history[nextIdx] ?? "/");
    setSelectedTarget(null);
  };

  const handleReload = () => {
    setSelectedTarget(null);
    setHoveredTarget(null);
    setReloadNonce((n) => n + 1);
  };

  // Toggle Side-by-Side Compare
  const handleToggleCompare = () => {
    const next = !compareMode;
    setCompareMode(next);
    if (next && !secondaryPort) {
      const alternate = discoveredPorts.find((p) => p !== activePort) ?? activePort ?? 5174;
      setSecondaryPort(alternate);
    }
  };

  // Share Preview URL + Open in New Tab
  const buildAbsoluteShareUrl = useCallback(async (): Promise<string | null> => {
    if (!api || !activeWorkspace || !activePort) return null;
    try {
      const fresh = await api.createPreviewToken(activeWorkspace.id, activePort);
      const rawAbsolute =
        fresh.preview_url.startsWith("http://") || fresh.preview_url.startsWith("https://")
          ? fresh.preview_url
          : `${api.baseUrl}${fresh.preview_url}`;
      return composePreviewUrl(rawAbsolute, currentSubpath);
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to mint preview link",
        detail: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }, [api, activeWorkspace, activePort, currentSubpath, pushToast]);

  const handleSharePreviewUrl = async () => {
    const url = await buildAbsoluteShareUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedShareLink(true);
      pushToast({
        kind: "success",
        title: "Copied 15m preview link",
        detail: `:${activePort}${currentSubpath}`,
      });
      window.setTimeout(() => setCopiedShareLink(false), 1800);
    } catch {
      pushToast({
        kind: "warning",
        title: "Clipboard blocked",
        detail: url,
      });
    }
  };

  const handleOpenInNewTab = async () => {
    const url = await buildAbsoluteShareUrl();
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  // Primary iframe onLoad: record timing, hook same-origin console, sync path
  const handlePrimaryIframeLoad = useCallback(() => {
    const durationMs = Math.max(1, Math.round(performance.now() - loadStartRef.current));
    setIframeLoading(false);
    setIframeReadyTick((t) => t + 1);
    setLastNavMeta({ status: "200 OK", durationMs });
    if (activePort) {
      appendConsoleEntry("nav", `200 OK · Loaded :${activePort}${currentSubpath} (${durationMs}ms)`);
    }

    const iframe = primaryIframeRef.current;
    if (!iframe) return;

    try {
      const win = iframe.contentWindow as HookedIframeWindow | null;
      const doc = iframe.contentDocument;
      if (!win || !doc) {
        setSameOriginAccessible(false);
        return;
      }

      // Access location to assert same-origin cleanly
      if (activeWorkspace && activePort) {
        const synced = extractSubpathFromIframeLocation(win.location, activeWorkspace.id, activePort);
        if (synced && synced !== currentSubpath) {
          setPathInput(synced);
        }
      }

      setSameOriginAccessible(true);

      if (!win.__workbenchConsoleHooked && win.console) {
        win.__workbenchConsoleHooked = true;
        const origError = win.console.error.bind(win.console);
        const origWarn = win.console.warn.bind(win.console);
        const origLog = win.console.log.bind(win.console);

        win.console.error = (...args: unknown[]) => {
          appendConsoleEntry("error", stringifyConsoleArgs(args));
          origError(...args);
        };
        win.console.warn = (...args: unknown[]) => {
          appendConsoleEntry("warn", stringifyConsoleArgs(args));
          origWarn(...args);
        };
        win.console.log = (...args: unknown[]) => {
          appendConsoleEntry("log", stringifyConsoleArgs(args));
          origLog(...args);
        };

        win.addEventListener("error", (ev) => {
          appendConsoleEntry(
            "error",
            ev.message ? `${ev.message}${ev.filename ? ` (${ev.filename}:${ev.lineno})` : ""}` : "Uncaught error",
          );
        });
        win.addEventListener("unhandledrejection", (ev) => {
          appendConsoleEntry("error", `Unhandled rejection: ${stringifyConsoleArgs([ev.reason])}`);
        });
      }
    } catch {
      setSameOriginAccessible(false);
    }
  }, [activePort, activeWorkspace, appendConsoleEntry, currentSubpath]);

  // Attach same-origin DOM inspection listeners when Click-to-Prompt is active
  useEffect(() => {
    if (!clickToPrompt || target !== "browser" || !primaryIframeUrl) {
      setHoveredTarget(null);
      return;
    }

    const iframe = primaryIframeRef.current;
    if (!iframe) return;

    let doc: Document | null = null;
    let win: Window | null = null;

    try {
      doc = iframe.contentDocument;
      win = iframe.contentWindow;
      // Verify we can read documentElement without SecurityError
      if (!doc || !win || !doc.documentElement) {
        setInspectorMode("cross-origin");
        return;
      }
      // Touch location.href to guarantee same-origin access
      void win.location.href;
    } catch {
      setInspectorMode("cross-origin");
      return;
    }

    setInspectorMode("same-origin");
    const prevCursor = doc.documentElement.style.cursor;
    doc.documentElement.style.cursor = "crosshair";

    const onMouseMove = (e: MouseEvent) => {
      if (selectedTargetRef.current) return;
      const el = e.target as Element | null;
      if (!el || el.nodeType !== 1) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;

      const reactInfo = extractReactFiberInfo(el);
      setHoveredTarget({
        label: formatElementTagLabel(el),
        componentName: reactInfo.componentName,
        sourceHint: reactInfo.sourceHint,
        rect: {
          x: Math.round(r.left),
          y: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        },
      });
    };

    const onMouseLeave = () => {
      setHoveredTarget(null);
    };

    const blockPointer = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const onClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const el = e.target as Element | null;
      if (!el || el.nodeType !== 1 || !win) return;

      const r = el.getBoundingClientRect();
      const reactInfo = extractReactFiberInfo(el);
      const selector = buildCssSelector(el);
      const htmlEl = el as HTMLElement;
      const rawText = (htmlEl.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      const textSnippet = rawText ? rawText.slice(0, 140) : undefined;

      let computedStyles: ComputedStyleSummary | undefined;
      try {
        const cs = win.getComputedStyle(el);
        computedStyles = {
          display: cs.display,
          color: cs.color,
          backgroundColor: cs.backgroundColor,
          fontSize: cs.fontSize,
          padding: cs.padding,
          borderRadius: cs.borderRadius,
        };
      } catch {
        computedStyles = undefined;
      }

      setHoveredTarget(null);
      setSelectedTarget({
        kind: "dom",
        label: formatElementTagLabel(el),
        tag: el.tagName.toLowerCase(),
        selector,
        componentName: reactInfo.componentName,
        sourceHint: reactInfo.sourceHint,
        textSnippet,
        rect: {
          x: Math.round(r.left),
          y: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        },
        computedStyles,
      });
      setPopoverInstruction("");
      window.setTimeout(() => popoverTextareaRef.current?.focus(), 20);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (selectedTargetRef.current) {
          setSelectedTarget(null);
          setPopoverInstruction("");
        } else {
          setClickToPrompt(false);
          setHoveredTarget(null);
        }
      }
    };

    const onScroll = () => {
      setHoveredTarget(null);
    };

    doc.addEventListener("mousemove", onMouseMove, true);
    doc.addEventListener("mouseleave", onMouseLeave, true);
    doc.addEventListener("pointerdown", blockPointer, true);
    doc.addEventListener("mousedown", blockPointer, true);
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("keydown", onKeyDown, true);
    win.addEventListener("scroll", onScroll, true);

    return () => {
      try {
        if (doc && doc.documentElement) {
          doc.documentElement.style.cursor = prevCursor;
          doc.removeEventListener("mousemove", onMouseMove, true);
          doc.removeEventListener("mouseleave", onMouseLeave, true);
          doc.removeEventListener("pointerdown", blockPointer, true);
          doc.removeEventListener("mousedown", blockPointer, true);
          doc.removeEventListener("click", onClick, true);
          doc.removeEventListener("keydown", onKeyDown, true);
        }
        win?.removeEventListener("scroll", onScroll, true);
      } catch {
        // Iframe may have navigated away or unmounted
      }
    };
  }, [clickToPrompt, target, primaryIframeUrl, iframeReadyTick]);

  // Cross-origin overlay click handler
  const handleCrossOriginPinClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const box = primaryFrameBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const x = Math.round(e.clientX - rect.left);
    const y = Math.round(e.clientY - rect.top);
    const xPct = rect.width > 0 ? Math.round((x / rect.width) * 100) : 0;
    const yPct = rect.height > 0 ? Math.round((y / rect.height) * 100) : 0;

    setSelectedTarget({
      kind: "pin",
      label: `Pin (${x}px, ${y}px)`,
      selector: "",
      rect: { x: x - 14, y: y - 14, width: 28, height: 28 },
      pinPercent: { xPct, yPct },
    });
    setCrossOriginSelector("");
    setPopoverInstruction("");
    window.setTimeout(() => popoverTextareaRef.current?.focus(), 20);
  };

  // Dispatch Click-to-Prompt instruction to active thread
  const handleSendPopoverPrompt = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedTarget || !popoverInstruction.trim()) return;
    if (!activeThread) {
      pushToast({
        kind: "warning",
        title: "No active agent thread",
        detail: "Create or select a worktree thread to dispatch visual edits.",
      });
      return;
    }

    const lines: string[] = [
      "[Browser Live Preview — Click-to-Prompt]",
      `Route: :${activePort ?? "?"}${currentSubpath} (${VIEWPORT_WIDTHS[viewport].label})`,
    ];

    if (selectedTarget.kind === "dom") {
      const displayTarget = selectedTarget.componentName
        ? `<${selectedTarget.componentName} /> (${selectedTarget.label})`
        : selectedTarget.label;
      lines.push(`Element: ${displayTarget}`);
      lines.push(`CSS Selector: ${selectedTarget.selector}`);
      if (selectedTarget.sourceHint) {
        lines.push(`Source: ${selectedTarget.sourceHint}`);
      }
      if (selectedTarget.textSnippet) {
        lines.push(`Text: "${selectedTarget.textSnippet}"`);
      }
      lines.push(`Box: ${selectedTarget.rect.width}x${selectedTarget.rect.height}px`);
      if (selectedTarget.computedStyles) {
        const cs = selectedTarget.computedStyles;
        lines.push(
          `Styles: display=${cs.display}, font=${cs.fontSize}, padding=${cs.padding}, color=${cs.color}, bg=${cs.backgroundColor}`,
        );
      }
    } else {
      lines.push(
        `Pinned Viewport Position: (${selectedTarget.rect.x + 14}px, ${selectedTarget.rect.y + 14}px)` +
          (selectedTarget.pinPercent
            ? ` [${selectedTarget.pinPercent.xPct}%, ${selectedTarget.pinPercent.yPct}%]`
            : ""),
      );
      if (crossOriginSelector.trim()) {
        lines.push(`Target Selector / Component: ${crossOriginSelector.trim()}`);
      }
    }

    lines.push("", "Requested Change:", popoverInstruction.trim());

    setIsSendingPopover(true);
    try {
      const res = await dispatchPrompt(activeThread.id, lines.join("\n"), { delivery: "queue" });
      if (res) {
        pushToast({
          kind: "success",
          title: `Sent to ${activeThread.title}`,
          detail: selectedTarget.componentName
            ? `<${selectedTarget.componentName} />`
            : selectedTarget.selector || selectedTarget.label,
        });
        setSelectedTarget(null);
        setPopoverInstruction("");
        setCrossOriginSelector("");
      }
    } finally {
      setIsSendingPopover(false);
    }
  };

  // Bottom Quick-Ask submission
  const handleQuickAskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickPrompt.trim();
    if (!trimmed) return;
    if (!activeThread) {
      pushToast({
        kind: "warning",
        title: "No active thread selected",
        detail: "Select or create a thread first.",
      });
      return;
    }

    const prefix = activePort
      ? `[Browser Preview :${activePort}${currentSubpath}] `
      : "[Browser Preview] ";

    setIsSendingQuick(true);
    try {
      const res = await dispatchPrompt(activeThread.id, `${prefix}${trimmed}`, {
        delivery: "queue",
      });
      if (res) {
        setQuickPrompt("");
        pushToast({
          kind: "success",
          title: `Dispatched to ${activeThread.title}`,
        });
      }
    } finally {
      setIsSendingQuick(false);
    }
  };

  // Popover anchor calculation (keeps popover cleanly inside preview container)
  const popoverPosition = useMemo(() => {
    if (!selectedTarget) return { left: 16, top: 16 };
    const box = primaryFrameBoxRef.current;
    const containerW = box?.clientWidth ?? 800;
    const containerH = box?.clientHeight ?? 520;
    const popW = Math.min(352, Math.max(260, containerW - 24));
    const popH = selectedTarget.kind === "pin" ? 268 : 232;

    const targetCenterX = selectedTarget.rect.x + selectedTarget.rect.width / 2;
    let left = Math.round(targetCenterX - popW / 2);
    left = Math.max(12, Math.min(left, containerW - popW - 12));

    const belowTop = selectedTarget.rect.y + selectedTarget.rect.height + 12;
    const aboveTop = selectedTarget.rect.y - popH - 12;

    let top = belowTop;
    if (belowTop + popH > containerH - 12 && aboveTop >= 12) {
      top = aboveTop;
    } else if (belowTop + popH > containerH - 12) {
      top = Math.max(12, containerH - popH - 12);
    }

    return { left, top };
  }, [selectedTarget]);

  // Console stats & filtering
  const latestPreviewError = useMemo(() => {
    for (let i = consoleEntries.length - 1; i >= 0; i--) {
      if (consoleEntries[i].level === "error") return consoleEntries[i];
    }
    return null;
  }, [consoleEntries]);
  const [sendingPreviewFix, setSendingPreviewFix] = useState(false);

  const handleSendPreviewErrorsToAgent = useCallback(async () => {
    if (!activeThread || sendingPreviewFix) return;
    const errs = consoleEntries
      .filter((c) => c.level === "error")
      .slice(-5)
      .map((c) => `- [${c.time}] ${c.message}`);
    if (errs.length === 0) return;
    setSendingPreviewFix(true);
    try {
      const prompt = [
        `[Live Preview Runtime Error on :${activePort ?? "?"}${currentSubpath}]`,
        "The live preview threw the following browser runtime error(s):",
        ...errs,
        "",
        "Please diagnose and fix the root cause in this worktree, then verify the fix.",
      ].join("\n");
      const res = await dispatchPrompt(activeThread.id, prompt, { delivery: "queue" });
      if (res) {
        pushToast({
          kind: "success",
          title: `Sent runtime error to ${activeThread.title}`,
          detail: latestPreviewError?.message.slice(0, 90),
        });
      }
    } finally {
      setSendingPreviewFix(false);
    }
  }, [
    activeThread,
    sendingPreviewFix,
    consoleEntries,
    activePort,
    currentSubpath,
    dispatchPrompt,
    pushToast,
    latestPreviewError,
  ]);

  const errorCount = useMemo(
    () => consoleEntries.filter((c) => c.level === "error").length,
    [consoleEntries],
  );
  const warnCount = useMemo(
    () => consoleEntries.filter((c) => c.level === "warn").length,
    [consoleEntries],
  );
  const filteredConsole = useMemo(() => {
    if (consoleFilter === "all") return consoleEntries;
    return consoleEntries.filter((c) => c.level === consoleFilter);
  }, [consoleEntries, consoleFilter]);

  const activeTierDisplay = useMemo(() => {
    const slug =
      activeThread?.selected_tier_slug ||
      getPreferredDefaultTier(me?.tiers)?.slug ||
      "standard";
    const tierObj = me?.tiers.find((t) => t.slug === slug);
    const tierLabel = tierObj?.display_name || slug;
    const modelLabel = activeThread?.selected_model || tierObj?.default_model || "";
    return modelLabel ? `${tierLabel} · ${modelLabel}` : tierLabel;
  }, [activeThread, me?.tiers]);

  const hmrState = useMemo(() => {
    if (isRunnerOffline) {
      return { label: "Runner Offline", tone: "error" as const };
    }
    if (!activePort) {
      return { label: "Proxy Idle", tone: "muted" as const };
    }
    if (primarySession.status === "error") {
      return { label: "Proxy Error", tone: "error" as const };
    }
    if (primarySession.status === "minting" || iframeLoading) {
      return { label: "Connecting Proxy", tone: "warn" as const };
    }
    if (primarySession.status === "ready") {
      return { label: "HMR Proxy Ready", tone: "ok" as const };
    }
    return { label: "Proxy Idle", tone: "muted" as const };
  }, [isRunnerOffline, activePort, primarySession.status, iframeLoading]);

  const viewportFrameStyle = useMemo<React.CSSProperties>(() => {
    const w = VIEWPORT_WIDTHS[viewport].widthPx;
    if (!w) return { width: "100%", height: "100%" };
    return { width: "100%", maxWidth: `${w}px`, height: "100%" };
  }, [viewport]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Target Switcher Row (Honest targets: Browser | Linux Desktop | + Add Node) */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">
            {activeWorkspace ? activeWorkspace.name : "No Workspace"}
          </span>
          {activeThread?.git_branch && (
            <span className="hidden sm:inline-flex max-w-[180px] truncate items-center rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
              {activeThread.git_branch}
            </span>
          )}
          {activeWorkspace && (
            <span
              className={`hidden md:inline-flex items-center gap-1 font-mono text-[10.5px] ${
                isRunnerOffline ? "text-[var(--state-err)]" : "text-[var(--text-muted)]"
              }`}
              title={`Runner status: ${runnerStatus}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isRunnerOffline
                    ? "bg-[var(--state-err)]"
                    : runnerStatus === "online"
                      ? "bg-[var(--state-ok)]"
                      : "bg-[var(--state-warn)]"
                }`}
              />
              <span>{runnerInfo?.name || runnerStatus}</span>
            </span>
          )}
        </div>

        {/* Honest Target Switcher Pills */}
        <div className="flex shrink-0 items-center gap-1">
          <div className="flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-0.5">
            <button
              type="button"
              onClick={() => setTarget("browser")}
              className={`inline-flex h-6 items-center gap-1.5 rounded px-2.5 text-[11.5px] font-medium transition-colors ${
                target === "browser"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-inset ring-white/[0.08]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Globe className="h-3 w-3 text-[var(--state-accent-text)]" />
              <span>Browser</span>
              {activePort && !isRunnerOffline && (
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--state-ok)]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setTarget("linux")}
              className={`inline-flex h-6 items-center gap-1.5 rounded px-2.5 text-[11.5px] font-medium transition-colors ${
                target === "linux"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-inset ring-white/[0.08]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Monitor className="h-3 w-3 text-[var(--text-secondary)]" />
              <span>Linux Desktop</span>
              {linuxDesktopUrl.trim() && (
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--state-ok)]" />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setAddNodeOpen(true)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3 w-3 text-[var(--text-secondary)]" />
            <span>Add Node</span>
          </button>
        </div>
      </div>

      {/* Main Content Area: Linux Desktop vs Browser */}
      {target === "linux" ? (
        <LinuxDesktopView />
      ) : (
        <>
          {/* Browser Toolbar */}
          <div className="flex min-h-[42px] shrink-0 flex-wrap items-center gap-2 border-b-[1.5px] border-[var(--border-ink)] bg-[var(--bg-pane)] px-3 py-1.5">
            {/* Signature Studio Window Dots */}
            <div className="window-dots shrink-0 mr-1" aria-hidden="true">
              <span className="window-dot window-dot-coral" />
              <span className="window-dot window-dot-butter" />
              <span className="window-dot window-dot-lilac" />
            </div>

            {/* Back / Forward / Reload */}
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={handleBack}
                disabled={!canGoBack}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:hover:bg-transparent"
                title="Back"
                aria-label="Back"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleForward}
                disabled={!canGoForward}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:hover:bg-transparent"
                title="Forward"
                aria-label="Forward"
              >
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleReload}
                disabled={!activePort}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
                title="Reload preview"
                aria-label="Reload preview"
              >
                <RotateCw className={`h-3.5 w-3.5 ${iframeLoading ? "animate-spin" : ""}`} />
              </button>
            </div>

            {/* Port Switcher Dropdown + Manual Port Connect */}
            <div ref={portDropdownRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setPortDropdownOpen((v) => !v)}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
                title={
                  activePortInfo?.branch
                    ? `Port :${activePort} (${activePortInfo.branch}${activePortInfo.managed ? " · managed" : ""})`
                    : "Switch or enter preview port"
                }
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    activePort && discoveredPorts.includes(activePort)
                      ? "bg-[var(--state-ok)]"
                      : activePort
                        ? "bg-[var(--accent-cobalt)]"
                        : "bg-[var(--text-muted)]"
                  }`}
                />
                <span>{activePort ? `:${activePort}` : "Port"}</span>
                {activePortInfo?.branch && (
                  <span className="hidden md:inline max-w-[96px] truncate rounded bg-[var(--hover-wash)] px-1 py-0.5 text-[10px] text-[var(--text-secondary)]">
                    {activePortInfo.branch}
                  </span>
                )}
                <ChevronDown className="h-3 w-3 text-[var(--text-muted)]" />
              </button>

              {portDropdownOpen && (
                <div className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-pane)] p-2 shadow-[var(--shadow-popover)]">
                  <div className="mb-1.5 flex items-center justify-between px-1">
                    <span className="text-[10.5px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Workspace Ports
                    </span>
                    <button
                      type="button"
                      onClick={() => void scanWorkspacePorts(false)}
                      disabled={isScanningPorts || !activeWorkspace}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    >
                      <RefreshCw className={`h-2.5 w-2.5 ${isScanningPorts ? "animate-spin" : ""}`} />
                      Scan
                    </button>
                  </div>

                  {allAvailablePorts.length > 0 ? (
                    <div className="max-h-48 space-y-0.5 overflow-y-auto">
                      {allAvailablePorts.map((port) => {
                        const isLive = discoveredPorts.includes(port);
                        const isActive = port === activePort;
                        const info = previewByPort.get(port);
                        const isCurrentBranch = Boolean(
                          activeThread && info?.thread_id === activeThread.id,
                        );
                        return (
                          <button
                            key={port}
                            type="button"
                            onClick={() => selectPrimaryPort(port)}
                            className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 font-mono text-[11.5px] tabular-nums transition-colors ${
                              isActive
                                ? "bg-[var(--state-accent-bg)] text-[var(--text-primary)]"
                                : "text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  isLive ? "bg-[var(--state-ok)]" : "bg-[var(--accent-cobalt)]"
                                }`}
                              />
                              <span className="shrink-0">:{port}</span>
                              {info?.branch && (
                                <span
                                  className="truncate text-[10px] text-[var(--text-secondary)]"
                                  title={info.cwd || info.branch}
                                >
                                  · {info.branch}
                                </span>
                              )}
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                              {isCurrentBranch && (
                                <span className="rounded bg-[var(--state-accent-bg)] px-1 py-0.5 text-[9.5px] text-[var(--state-accent-text)]">
                                  active
                                </span>
                              )}
                              <span className="text-[10px] text-[var(--text-muted)]">
                                {info?.managed ? "managed" : isLive ? "listening" : "manual"}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="px-2 py-2 text-[11px] text-[var(--text-muted)]">
                      No auto-discovered ports yet.
                    </div>
                  )}

                  {activeWorkspace && !isRunnerOffline && (
                    <div className="mt-2 border-t border-[var(--border-hairline)] pt-2">
                      <button
                        type="button"
                        onClick={() => void handleStartPreview(true)}
                        disabled={isStartingPreview}
                        className="flex h-7 w-full items-center justify-center gap-1.5 rounded-md border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-2 text-[11px] font-medium text-[var(--state-ok-text)] transition-colors hover:bg-[var(--state-ok-bg)] disabled:opacity-45"
                      >
                        {isStartingPreview ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                        <span className="truncate">
                          {activeThread?.git_branch
                            ? `Start Preview (${activeThread.git_branch})`
                            : "Start Managed Preview"}
                        </span>
                      </button>
                    </div>
                  )}

                  <form
                    onSubmit={handleManualPortSubmit}
                    className="mt-2 border-t border-[var(--border-hairline)] pt-2"
                  >
                    <label className="block px-0.5 text-[10.5px] text-[var(--text-secondary)]">
                      Connect manual port
                    </label>
                    <div className="mt-1 flex items-center gap-1.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={manualPortInput}
                        onChange={(e) => {
                          setManualPortInput(e.target.value);
                          if (manualPortError) setManualPortError(null);
                        }}
                        placeholder="5173, 3000..."
                        className="h-7 min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--state-accent-border)] placeholder:text-[var(--text-faint)]"
                      />
                      <button
                        type="submit"
                        className="h-7 shrink-0 rounded-md bg-[var(--accent-cobalt)] px-2.5 text-[11px] font-medium text-white hover:bg-[var(--accent-cobalt-hover)]"
                      >
                        Connect
                      </button>
                    </div>
                    {manualPortError && (
                      <p className="mt-1 font-mono text-[10px] text-[var(--state-err)]">{manualPortError}</p>
                    )}
                  </form>
                </div>
              )}
            </div>

            {/* Managed Per-Worktree Start / Stop Preview Button */}
            {activeWorkspace && !isRunnerOffline && activePortInfo?.managed ? (
              <button
                type="button"
                onClick={() => void handleStopPreview()}
                disabled={isStoppingPreview}
                title={`Stop managed preview server on :${activePort}`}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-2 text-[11px] font-medium text-[var(--state-err-text)] transition-colors hover:bg-[var(--state-err-bg)] disabled:opacity-45"
              >
                {isStoppingPreview ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Square className="h-2.5 w-2.5 fill-current" />
                )}
                <span className="hidden xl:inline">Stop</span>
              </button>
            ) : activeWorkspace &&
              !isRunnerOffline &&
              (!activePort ||
                (activeThread?.worktree_mode === "worktree" && !activeThreadPreview)) ? (
              <button
                type="button"
                onClick={() => void handleStartPreview(true)}
                disabled={isStartingPreview}
                title={
                  activeThread?.git_branch
                    ? `Start isolated preview server for branch ${activeThread.git_branch}`
                    : "Start managed preview server"
                }
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-2 text-[11px] font-medium text-[var(--state-ok-text)] transition-colors hover:bg-[var(--state-ok-bg)] disabled:opacity-45"
              >
                {isStartingPreview ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
                <span className="hidden lg:inline">
                  {activeThread?.worktree_mode === "worktree" ? "Start Branch Preview" : "Start Preview"}
                </span>
              </button>
            ) : null}

            {/* Editable Sub-Path URL Bar + HMR Proxy Ready pill */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                navigateToPath(pathInput);
              }}
              className="flex h-7 min-w-[170px] flex-1 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-2 focus-within:border-[var(--state-accent-border)]"
            >
              <Lock className="h-3 w-3 shrink-0 text-[var(--state-ok)]" />
              <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                {activePort ? `:${activePort}` : ":—"}
              </span>
              <input
                type="text"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                disabled={!activePort}
                aria-label="Preview sub-path"
                placeholder="/"
                className="min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-faint)] disabled:opacity-50"
              />
              <span
                className={`hidden sm:inline-flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  hmrState.tone === "ok"
                    ? "bg-[var(--state-ok-bg)] text-[var(--state-ok)]"
                    : hmrState.tone === "warn"
                      ? "bg-[var(--state-warn-bg)] text-[var(--state-warn)]"
                      : hmrState.tone === "error"
                        ? "bg-[var(--state-err-bg)] text-[var(--state-err)]"
                        : "bg-[var(--hover-wash)] text-[var(--text-muted)]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    hmrState.tone === "ok"
                      ? "bg-[var(--state-ok)]"
                      : hmrState.tone === "warn"
                        ? "bg-[var(--state-warn)] animate-pulse-dot"
                        : hmrState.tone === "error"
                          ? "bg-[var(--state-err)]"
                          : "bg-[var(--text-muted)]"
                  }`}
                />
                <span>{hmrState.label}</span>
              </span>
            </form>

            {/* Viewport Width Switcher */}
            <div className="flex shrink-0 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-0.5">
              <button
                type="button"
                onClick={() => setViewport("desktop")}
                className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
                  viewport === "desktop"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
                title="Desktop (100%)"
                aria-label="Desktop viewport"
              >
                <Monitor className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport("tablet")}
                className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
                  viewport === "tablet"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
                title="Tablet (768px)"
                aria-label="Tablet viewport"
              >
                <Tablet className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport("mobile")}
                className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
                  viewport === "mobile"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
                title="Mobile (390px)"
                aria-label="Mobile viewport"
              >
                <Smartphone className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Side-by-Side Worktree Compare Toggle */}
            <button
              type="button"
              onClick={handleToggleCompare}
              disabled={!activePort}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11.5px] font-medium transition-colors disabled:opacity-40 ${
                compareMode
                  ? "border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] text-[var(--state-accent-text)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              }`}
              title="Side-by-side worktree port comparison"
            >
              <Columns2 className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Compare</span>
            </button>

            {/* Click-to-Prompt Toggle */}
            <button
              type="button"
              onClick={() => {
                const next = !clickToPrompt;
                setClickToPrompt(next);
                if (!next) {
                  setHoveredTarget(null);
                  setSelectedTarget(null);
                }
              }}
              disabled={!activePort || primarySession.status !== "ready"}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11.5px] font-medium transition-colors disabled:opacity-40 ${
                clickToPrompt
                  ? "border-[#60A5FA]/50 bg-[var(--accent-cobalt)] text-white"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
              }`}
              title="Inspect and click any element to prompt the active agent (Esc to exit)"
            >
              <Crosshair className="h-3.5 w-3.5" />
              <span>Click-to-Prompt</span>
            </button>

            {/* Share Preview URL + Open in New Tab */}
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => void handleSharePreviewUrl()}
                disabled={!activePort || isRunnerOffline}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[var(--text-secondary)] transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
                title="Copy 15-minute signed preview URL"
                aria-label="Share preview URL"
              >
                {copiedShareLink ? (
                  <Check className="h-3.5 w-3.5 text-[var(--state-ok)]" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleOpenInNewTab()}
                disabled={!activePort || isRunnerOffline}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[var(--text-secondary)] transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-35"
                title="Open preview in new browser tab"
                aria-label="Open in new tab"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Worktree Branch Ownership Rail (prevents confusing main's server with an isolated branch) */}
          {activeWorkspace &&
            !isRunnerOffline &&
            activeThread?.worktree_mode === "worktree" &&
            activePort &&
            !activeThreadPreview && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-3 py-1.5 text-[11.5px]">
                <div className="flex min-w-0 items-center gap-2 text-[var(--state-warn-text)]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--state-warn)]" />
                  <span className="truncate">
                    Viewing{" "}
                    <span className="font-mono font-semibold text-[var(--state-warn-text)]">
                      {activePortInfo?.branch || "workspace root"} (:{activePort})
                    </span>{" "}
                    — branch{" "}
                    <span className="font-mono font-semibold text-[var(--state-warn-text)]">
                      {activeThread.git_branch || "worktree"}
                    </span>{" "}
                    has no preview server yet. Edits here won&apos;t appear on :{activePort}.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleStartPreview(true)}
                  disabled={isStartingPreview}
                  className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded bg-[var(--state-warn)] px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#D97706] disabled:opacity-50"
                >
                  {isStartingPreview ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Play className="h-3 w-3" />
                  )}
                  <span>Start Branch Preview</span>
                </button>
              </div>
            )}

          {activeWorkspace &&
            !isRunnerOffline &&
            activeThread?.worktree_mode === "worktree" &&
            activeThreadPreview &&
            activePort !== activeThreadPreview.port && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] px-3 py-1.5 text-[11.5px]">
                <div className="flex min-w-0 items-center gap-2 text-[var(--state-accent-text)]">
                  <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--state-accent-text)]" />
                  <span className="truncate">
                    Viewing{" "}
                    <span className="font-mono text-[var(--text-primary)]">
                      {activePortInfo?.branch || `:${activePort}`}
                    </span>{" "}
                    — this worktree&apos;s preview is live on{" "}
                    <span className="font-mono font-semibold text-[var(--state-accent-text)]">
                      :{activeThreadPreview.port}
                    </span>
                    .
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => selectPrimaryPort(activeThreadPreview.port)}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded bg-[var(--accent-cobalt)] px-2.5 font-mono text-[11px] font-medium text-white transition-colors hover:bg-[var(--accent-cobalt-hover)]"
                >
                  Switch to :{activeThreadPreview.port}
                </button>
              </div>
            )}

          {/* Live Runtime Error Banner (catches early ES-module crashes & uncaught browser errors) */}
          {activeWorkspace && !isRunnerOffline && activePort && latestPreviewError && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-3 py-1.5 text-[11.5px]">
              <div className="flex min-w-0 items-center gap-2 text-[var(--state-err-text)]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--state-err)]" />
                <span className="shrink-0 font-semibold text-[var(--state-err-text)]">
                  Preview Crash ({errorCount}):
                </span>
                <span className="truncate font-mono text-[11px] text-[var(--state-err-text)]" title={latestPreviewError.message}>
                  {latestPreviewError.message}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConsoleFilter("error");
                    setConsoleOpen(true);
                  }}
                  className="inline-flex h-6 items-center rounded border border-[var(--state-err-border)] bg-[var(--bg-surface)] px-2 font-mono text-[10.5px] text-[var(--state-err-text)] hover:bg-[var(--state-err-bg)]"
                >
                  Console
                </button>
                {activeThread && (
                  <button
                    type="button"
                    disabled={sendingPreviewFix}
                    onClick={() => void handleSendPreviewErrorsToAgent()}
                    className="inline-flex h-6 items-center gap-1 rounded bg-[var(--state-err)] px-2.5 text-[11px] font-semibold text-white hover:bg-[#DC2626] disabled:opacity-45"
                  >
                    {sendingPreviewFix ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Send className="h-3 w-3" />
                    )}
                    <span>Fix with {activeThread.title}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Preview Canvas Stage */}
          <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[var(--bg-canvas)]">
            {!activeWorkspace ? (
              /* No Workspace State */
              <div className="flex flex-1 items-center justify-center p-6">
                <div className="w-full max-w-md rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-5 text-center">
                  <Globe className="mx-auto h-6 w-6 text-[var(--text-muted)]" />
                  <h3 className="mt-2.5 text-[13.5px] font-semibold text-[var(--text-primary)]">
                    No Workspace Selected
                  </h3>
                  <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                    Attach a workspace on an online runner to stream live dev servers.
                  </p>
                  <button
                    type="button"
                    onClick={() => openRunnerModal("workspace")}
                    className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-cobalt)] px-3.5 text-[12px] font-medium text-white hover:bg-[var(--accent-cobalt-hover)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Bind Workspace
                  </button>
                </div>
              </div>
            ) : isRunnerOffline ? (
              /* Runner Offline State */
              <div className="flex flex-1 items-center justify-center p-6">
                <div className="w-full max-w-md rounded-lg border border-[var(--state-err-border)] bg-[var(--bg-pane)] p-5">
                  <div className="flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] text-[var(--state-err)]">
                      <WifiOff className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Workspace Runner Offline
                      </h3>
                      <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                        Live preview reverse-proxies through{" "}
                        <span className="font-mono text-[var(--text-primary)]">
                          {runnerInfo?.name || activeWorkspace.runner_id}
                        </span>
                        . Start or reconnect the runner to inspect dev servers.
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void Promise.all([refreshRunners(), refreshWorkspaces()]).finally(() => {
                          void scanWorkspacePorts(false);
                        });
                      }}
                      className="studio-btn inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11.5px] cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => openRunnerModal("runner")}
                      className="studio-btn-cobalt inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[11.5px] cursor-pointer"
                    >
                      Manage Runners
                    </button>
                  </div>
                </div>
              </div>
            ) : !activePort ? (
              /* Empty State: No Dev Server Port Detected Yet */
              <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
                <div className="w-full max-w-lg rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)] p-5">
                  <div className="flex items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--state-accent-text)]">
                      <Globe className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                        No listening dev server detected
                      </h3>
                      <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                        Start a dev server in this workspace&apos;s terminal — listening localhost
                        ports appear automatically via SSE — or connect directly to a port below.
                      </p>
                    </div>
                  </div>

                  {/* Quick Command Hint */}
                  <div className="mt-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-3 py-2 font-mono text-[11.5px] text-[var(--text-secondary)]">
                    <span className="text-[var(--text-muted)]">$ </span>
                    <span className="text-[var(--text-primary)]">npm run dev -- --host 127.0.0.1 --port 5173</span>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleStartPreview(true)}
                      disabled={isStartingPreview}
                      className="studio-btn-orange inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12px] cursor-pointer disabled:opacity-50"
                    >
                      {isStartingPreview ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      {activeThread?.git_branch
                        ? `Start Preview (${activeThread.git_branch})`
                        : "Start Preview"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTerminalOpen(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      Open Terminal
                    </button>
                    <button
                      type="button"
                      onClick={() => void scanWorkspacePorts(false)}
                      disabled={isScanningPorts}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isScanningPorts ? "animate-spin" : ""}`} />
                      Scan Ports
                    </button>
                  </div>

                  {/* Manual Port Connect */}
                  <form
                    onSubmit={handleManualPortSubmit}
                    className="mt-4 border-t border-[var(--border-hairline)] pt-4"
                  >
                    <label
                      htmlFor="empty-manual-port"
                      className="block text-[11.5px] font-medium text-[var(--text-primary)]"
                    >
                      Connect to a port manually
                    </label>
                    <div className="mt-1.5 flex items-center gap-2">
                      <input
                        id="empty-manual-port"
                        type="text"
                        inputMode="numeric"
                        value={manualPortInput}
                        onChange={(e) => {
                          setManualPortInput(e.target.value);
                          if (manualPortError) setManualPortError(null);
                        }}
                        placeholder="e.g. 5173, 3000, 4173"
                        className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 font-mono text-[12px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--state-accent-border)] placeholder:text-[var(--text-faint)]"
                      />
                      <button
                        type="submit"
                        className="h-8 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        Connect
                      </button>
                    </div>
                    {manualPortError && (
                      <p className="mt-1 font-mono text-[11px] text-[var(--state-err)]">
                        {manualPortError}
                      </p>
                    )}

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[var(--text-muted)]">Common:</span>
                      {QUICK_PORT_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => selectPrimaryPort(p, true)}
                          className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                          :{p}
                        </button>
                      ))}
                    </div>
                  </form>
                </div>
              </div>
            ) : (
              /* Active Iframe Stage (Single or Side-by-Side Worktree Compare) */
              <div className="flex min-h-0 flex-1 divide-x divide-[var(--border-hairline)]">
                {/* Primary Preview Pane */}
                <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
                  {compareMode && (
                    <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-2.5 font-mono text-[11px]">
                      <span className="flex items-center gap-1.5 text-[var(--text-primary)]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--state-ok)]" />
                        <span>Primary</span>
                        <span className="text-[var(--text-muted)]">
                          :{activePort}
                          {currentSubpath}
                        </span>
                      </span>
                      {activeThread?.git_branch && (
                        <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                          {activeThread.git_branch}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Viewport Centering Container */}
                  <div
                    className={`relative flex min-h-0 flex-1 justify-center overflow-auto ${
                      viewport !== "desktop" ? "p-3" : ""
                    }`}
                  >
                    <div
                      className={`relative flex min-h-0 flex-col overflow-hidden ${
                        viewport !== "desktop"
                          ? "rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)]"
                          : "h-full w-full"
                      }`}
                      style={viewportFrameStyle}
                    >
                      {viewport !== "desktop" && (
                        <div className="flex h-6 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-2.5 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                          <span>{VIEWPORT_WIDTHS[viewport].label}</span>
                          <span>:{activePort}</span>
                        </div>
                      )}

                      {/* Tight wrapper around iframe so DOM rects map 1:1 */}
                      <div
                        ref={primaryFrameBoxRef}
                        className="relative min-h-0 flex-1 bg-white"
                      >
                        {primarySession.status === "error" ? (
                          <div className="flex h-full w-full items-center justify-center bg-[var(--bg-canvas)] p-6">
                            <div className="max-w-md rounded-lg border border-[var(--state-err-border)] bg-[var(--bg-pane)] p-4">
                              <div className="flex items-center gap-2 text-[var(--state-err)]">
                                <AlertCircle className="h-4 w-4 shrink-0" />
                                <span className="text-[12.5px] font-medium">
                                  Unable to load preview on :{activePort}
                                </span>
                              </div>
                              <p className="mt-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                                {primarySession.error}
                              </p>
                              <div className="mt-3 flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={handleReload}
                                  className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[var(--accent-cobalt)] px-2.5 text-[11.5px] font-medium text-white hover:bg-[var(--accent-cobalt-hover)]"
                                >
                                  <RotateCw className="h-3 w-3" />
                                  Retry
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setTerminalOpen(true)}
                                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                                >
                                  <Terminal className="h-3 w-3" />
                                  Open Terminal
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : primaryIframeUrl ? (
                          <iframe
                            ref={primaryIframeRef}
                            key={`primary_${activeWorkspace.id}_${activePort}_${reloadNonce}`}
                            src={primaryIframeUrl}
                            title={`Live Preview :${activePort}`}
                            onLoad={handlePrimaryIframeLoad}
                            className="h-full w-full border-0 bg-white"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-[var(--bg-canvas)]">
                            <div className="flex items-center gap-2 font-mono text-[12px] text-[var(--text-secondary)]">
                              <RotateCw className="h-3.5 w-3.5 animate-spin text-[var(--state-accent-text)]" />
                              <span>Minting signed preview token for :{activePort}...</span>
                            </div>
                          </div>
                        )}

                        {/* Same-Origin Hover Highlight Bounding Box */}
                        {clickToPrompt &&
                          inspectorMode === "same-origin" &&
                          hoveredTarget &&
                          !selectedTarget && (
                            <div
                              className="pointer-events-none absolute z-20 border-[1.5px] border-dashed border-[var(--accent-cobalt)] bg-[var(--state-accent-bg)]"
                              style={{
                                left: hoveredTarget.rect.x,
                                top: hoveredTarget.rect.y,
                                width: Math.max(4, hoveredTarget.rect.width),
                                height: Math.max(4, hoveredTarget.rect.height),
                              }}
                            >
                              <div
                                className="absolute left-0 flex max-w-[320px] items-center gap-1.5 truncate rounded bg-[var(--bg-pane)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] ring-1 ring-white/[0.14]"
                                style={{
                                  top: hoveredTarget.rect.y > 26 ? -24 : 4,
                                }}
                              >
                                <span className="text-[var(--state-accent-text)]">
                                  {hoveredTarget.componentName
                                    ? `<${hoveredTarget.componentName} />`
                                    : hoveredTarget.label}
                                </span>
                                {hoveredTarget.sourceHint && (
                                  <span className="truncate text-[var(--text-secondary)]">
                                    · {hoveredTarget.sourceHint}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                        {/* Cross-Origin Fallback Interactive Overlay */}
                        {clickToPrompt && inspectorMode === "cross-origin" && primaryIframeUrl && (
                          <div
                            onClick={handleCrossOriginPinClick}
                            onMouseMove={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setCrossOriginCursor({
                                x: Math.round(e.clientX - rect.left),
                                y: Math.round(e.clientY - rect.top),
                              });
                            }}
                            onMouseLeave={() => setCrossOriginCursor(null)}
                            className="absolute inset-0 z-20 cursor-crosshair bg-[var(--state-accent-bg)]"
                          >
                            <div className="pointer-events-none absolute left-1/2 top-2.5 -translate-x-1/2 rounded-md border border-[var(--state-accent-border)] bg-[var(--bg-pane)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-primary)] shadow-md">
                              Cross-origin preview · Click anywhere to drop a target pin
                              {crossOriginCursor && (
                                <span className="ml-2 tabular-nums text-[var(--state-accent-text)]">
                                  ({crossOriginCursor.x}, {crossOriginCursor.y})
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Locked Selection Bounding Box or Pin Marker */}
                        {selectedTarget && (
                          <div
                            className="pointer-events-none absolute z-30"
                            style={{
                              left: selectedTarget.rect.x,
                              top: selectedTarget.rect.y,
                              width: Math.max(12, selectedTarget.rect.width),
                              height: Math.max(12, selectedTarget.rect.height),
                            }}
                          >
                            {selectedTarget.kind === "dom" ? (
                              <div className="relative h-full w-full border-[1.5px] border-dashed border-[var(--accent-cobalt)] bg-[var(--state-accent-bg)]">
                                <span className="absolute -left-1 -top-1 h-2 w-2 rounded-[1px] bg-[var(--accent-cobalt)]" />
                                <span className="absolute -right-1 -top-1 h-2 w-2 rounded-[1px] bg-[var(--accent-cobalt)]" />
                                <span className="absolute -bottom-1 -left-1 h-2 w-2 rounded-[1px] bg-[var(--accent-cobalt)]" />
                                <span className="absolute -bottom-1 -right-1 h-2 w-2 rounded-[1px] bg-[var(--accent-cobalt)]" />
                                <div
                                  className="absolute left-0 flex max-w-[340px] items-center gap-1.5 truncate rounded bg-[var(--bg-pane)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] ring-1 ring-[#3B82F6]/50"
                                  style={{
                                    top: selectedTarget.rect.y > 26 ? -24 : 4,
                                  }}
                                >
                                  <span className="text-[var(--state-accent-text)]">
                                    {selectedTarget.componentName
                                      ? `<${selectedTarget.componentName} />`
                                      : selectedTarget.label}
                                  </span>
                                  {selectedTarget.sourceHint && (
                                    <span className="truncate text-[var(--text-secondary)]">
                                      · {selectedTarget.sourceHint}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-[var(--accent-cobalt)] bg-[var(--state-accent-bg)]">
                                <span className="h-2 w-2 rounded-full bg-[var(--accent-cobalt)]" />
                              </div>
                            )}
                          </div>
                        )}

                        {/* Floating Click-to-Prompt Popover */}
                        {selectedTarget && (
                          <form
                            onSubmit={(e) => void handleSendPopoverPrompt(e)}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            style={{
                              left: popoverPosition.left,
                              top: popoverPosition.top,
                            }}
                            className="absolute z-40 w-[352px] max-w-[calc(100%-24px)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-pane)] text-[var(--text-primary)] shadow-[0_16px_42px_rgba(0,0,0,0.72)]"
                          >
                            {/* Popover Header */}
                            <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] px-3 py-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 font-mono text-[11px]">
                                  <span className="text-[var(--text-muted)]">Selected:</span>
                                  <span className="truncate font-medium text-[var(--text-primary)]">
                                    {selectedTarget.componentName
                                      ? `<${selectedTarget.componentName} />`
                                      : selectedTarget.label}
                                  </span>
                                </div>
                                {selectedTarget.kind === "dom" && (
                                  <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--text-muted)]">
                                    {selectedTarget.selector}
                                    <span className="ml-1.5 tabular-nums text-[var(--text-faint)]">
                                      {selectedTarget.rect.width}&times;{selectedTarget.rect.height}
                                    </span>
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedTarget(null);
                                  setPopoverInstruction("");
                                }}
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                                title="Dismiss (Esc)"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            {/* Popover Body */}
                            <div className="space-y-2 p-3">
                              {selectedTarget.kind === "pin" && (
                                <input
                                  type="text"
                                  value={crossOriginSelector}
                                  onChange={(e) => setCrossOriginSelector(e.target.value)}
                                  placeholder="Optional CSS selector or component name..."
                                  className="h-7 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--state-accent-border)] placeholder:text-[var(--text-faint)]"
                                />
                              )}

                              {selectedTarget.textSnippet && (
                                <div className="truncate rounded border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-2 py-1 font-mono text-[10.5px] text-[var(--text-secondary)]">
                                  &ldquo;{selectedTarget.textSnippet}&rdquo;
                                </div>
                              )}

                              <textarea
                                ref={popoverTextareaRef}
                                rows={3}
                                value={popoverInstruction}
                                onChange={(e) => setPopoverInstruction(e.target.value)}
                                onKeyDown={(e) => {
                                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                    e.preventDefault();
                                    void handleSendPopoverPrompt();
                                  }
                                }}
                                placeholder="Describe the edit for this element (e.g. Increase button padding and show currency breakdown)..."
                                className="w-full resize-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-2 text-[12px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--state-accent-border)] placeholder:text-[var(--text-faint)]"
                              />

                              {/* Popover Footer */}
                              <div className="flex items-center justify-between gap-2 pt-0.5">
                                <span
                                  className="max-w-[165px] truncate rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]"
                                  title={
                                    activeThread
                                      ? `${activeThread.title}${
                                          activeThread.git_branch
                                            ? ` (${activeThread.git_branch})`
                                            : ""
                                        }`
                                      : "No active thread"
                                  }
                                >
                                  {activeThread?.git_branch ||
                                    activeThread?.title ||
                                    "no active thread"}
                                </span>

                                <button
                                  type="submit"
                                  disabled={
                                    isSendingPopover ||
                                    !popoverInstruction.trim() ||
                                    !activeThread
                                  }
                                  className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[var(--accent-cobalt)] px-2.5 text-[11.5px] font-medium text-white transition-colors hover:bg-[var(--accent-cobalt-hover)] disabled:opacity-45"
                                >
                                  <Send className="h-3 w-3" />
                                  <span>{isSendingPopover ? "Sending..." : "Send to Agent"}</span>
                                </button>
                              </div>
                            </div>
                          </form>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Secondary Side-by-Side Compare Pane */}
                {compareMode && (
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
                    {/* Secondary Compare Toolbar */}
                    <div className="flex h-8 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-2.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="text-[11px] font-medium text-[var(--text-secondary)]">Compare</span>
                        <select
                          value={secondaryPort ?? ""}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (val > 0) setSecondaryPort(val);
                          }}
                          aria-label="Secondary comparison port"
                          className="h-6 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 font-mono text-[11px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--state-accent-border)]"
                        >
                          {allAvailablePorts.map((p) => (
                            <option key={p} value={p}>
                              :{p}
                            </option>
                          ))}
                          {secondaryPort && !allAvailablePorts.includes(secondaryPort) && (
                            <option value={secondaryPort}>:{secondaryPort}</option>
                          )}
                        </select>

                        <form
                          onSubmit={handleSecondaryManualSubmit}
                          className="hidden sm:flex items-center gap-1"
                        >
                          <input
                            type="text"
                            inputMode="numeric"
                            value={secondaryManualInput}
                            onChange={(e) => setSecondaryManualInput(e.target.value)}
                            placeholder="Port..."
                            className="h-6 w-16 rounded border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-1.5 font-mono text-[10.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--state-accent-border)] placeholder:text-[var(--text-faint)]"
                          />
                        </form>

                        {!secondarySyncPath && (
                          <input
                            type="text"
                            value={secondarySubpath}
                            onChange={(e) => setSecondarySubpath(e.target.value)}
                            placeholder="/"
                            className="h-6 w-24 rounded border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-1.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--state-accent-border)]"
                          />
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSecondarySyncPath((v) => !v)}
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                            secondarySyncPath
                              ? "bg-[var(--state-accent-bg)] text-[var(--state-accent-text)]"
                              : "bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          }`}
                          title="Sync route path with primary preview"
                        >
                          {secondarySyncPath ? "Path Linked" : "Independent"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSecondaryReloadNonce((n) => n + 1)}
                          className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                          title="Reload comparison pane"
                        >
                          <RotateCw
                            className={`h-3 w-3 ${secondaryIframeLoading ? "animate-spin" : ""}`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => setCompareMode(false)}
                          className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                          title="Close side-by-side compare"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Secondary Iframe */}
                    <div
                      className={`relative flex min-h-0 flex-1 justify-center overflow-auto ${
                        viewport !== "desktop" ? "p-3" : ""
                      }`}
                    >
                      <div
                        className={`relative flex min-h-0 flex-col overflow-hidden ${
                          viewport !== "desktop"
                            ? "rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)]"
                            : "h-full w-full"
                        }`}
                        style={viewportFrameStyle}
                      >
                        {secondarySession.status === "error" ? (
                          <div className="flex h-full w-full items-center justify-center bg-[var(--bg-canvas)] p-4 text-center">
                            <div>
                              <p className="font-mono text-[11.5px] text-[var(--state-err)]">
                                Compare :{secondaryPort} failed
                              </p>
                              <p className="mt-1 font-mono text-[10.5px] text-[var(--text-muted)]">
                                {secondarySession.error}
                              </p>
                              <button
                                type="button"
                                onClick={() => setSecondaryReloadNonce((n) => n + 1)}
                                className="mt-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                              >
                                Retry
                              </button>
                            </div>
                          </div>
                        ) : secondaryIframeUrl ? (
                          <iframe
                            key={`secondary_${activeWorkspace.id}_${secondaryPort}_${secondaryReloadNonce}`}
                            src={secondaryIframeUrl}
                            title={`Compare Preview :${secondaryPort}`}
                            onLoad={() => setSecondaryIframeLoading(false)}
                            className="h-full w-full border-0 bg-white"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-[var(--bg-canvas)] font-mono text-[11.5px] text-[var(--text-muted)]">
                            Select a port to compare
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Collapsible Console / Events Drawer */}
          {consoleOpen && (
            <div className="flex h-40 shrink-0 flex-col border-t border-[var(--border-hairline)] bg-[var(--bg-inset)]">
              <div className="flex h-7 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-3">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { key: "all", label: `All (${consoleEntries.length})` },
                      { key: "error", label: `Errors (${errorCount})` },
                      { key: "warn", label: `Warnings (${warnCount})` },
                      { key: "nav", label: "Events" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setConsoleFilter(tab.key)}
                      className={`rounded px-2 py-0.5 font-mono text-[10.5px] transition-colors ${
                        consoleFilter === tab.key
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  {sameOriginAccessible === false && (
                    <span className="hidden sm:inline font-mono text-[10px] text-[var(--text-muted)]">
                      Cross-origin: proxy events only
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setConsoleEntries([])}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                    title="Clear console"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConsoleOpen(false)}
                    className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                    title="Collapse console"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto px-3 py-1.5 font-mono text-[11px] leading-relaxed">
                {filteredConsole.length === 0 ? (
                  <div className="py-3 text-[var(--text-faint)]">
                    {sameOriginAccessible === false
                      ? "Cross-origin iframe blocks JS console capture. Navigation and token refresh events appear here."
                      : "No console output captured yet."}
                  </div>
                ) : (
                  filteredConsole.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-baseline gap-2 border-b border-[var(--border-hairline)] py-0.5"
                    >
                      <span className="shrink-0 tabular-nums text-[var(--text-faint)]">{entry.time}</span>
                      <span
                        className={`shrink-0 rounded px-1 text-[9.5px] uppercase ${
                          entry.level === "error"
                            ? "bg-[var(--state-err-bg)] text-[var(--state-err)]"
                            : entry.level === "warn"
                              ? "bg-[var(--state-warn-bg)] text-[var(--state-warn)]"
                              : entry.level === "nav"
                                ? "bg-[var(--state-accent-bg)] text-[var(--state-accent-text)]"
                                : "bg-[var(--hover-wash)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {entry.level}
                      </span>
                      <span
                        className={`min-w-0 break-all ${
                          entry.level === "error"
                            ? "text-[var(--state-err-text)]"
                            : entry.level === "warn"
                              ? "text-[var(--state-warn-text)]"
                              : "text-[var(--text-primary)]"
                        }`}
                      >
                        {entry.message}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Bottom Compact Status Strip */}
          <button
            type="button"
            onClick={() => setConsoleOpen((v) => !v)}
            className="flex h-7 w-full shrink-0 items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-pane)] px-3 text-left font-mono text-[11px] tabular-nums text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)]"
            title="Toggle console and preview events"
          >
            <div className="flex min-w-0 items-center gap-2.5 overflow-hidden">
              <span className="flex shrink-0 items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    errorCount > 0
                      ? "bg-[var(--state-err)]"
                      : warnCount > 0
                        ? "bg-[var(--state-warn)]"
                        : "bg-[var(--state-ok)]"
                  }`}
                />
                <span className={errorCount > 0 ? "text-[var(--state-err-text)]" : "text-[var(--text-primary)]"}>
                  Console ({errorCount} {errorCount === 1 ? "error" : "errors"}
                  {warnCount > 0 ? ` · ${warnCount} warn` : ""})
                </span>
              </span>

              <span className="text-[var(--text-faint)]">&middot;</span>

              <span className="shrink-0 text-[var(--text-secondary)]">
                {iframeLoading
                  ? "Loading..."
                  : lastNavMeta
                    ? `${lastNavMeta.status} · ${lastNavMeta.durationMs}ms`
                    : "Idle"}
              </span>

              <span className="hidden md:inline text-[var(--text-faint)]">&middot;</span>

              <span
                className={`hidden md:inline truncate ${
                  hmrState.tone === "ok"
                    ? "text-[var(--state-ok)]"
                    : hmrState.tone === "warn"
                      ? "text-[var(--state-warn)]"
                      : hmrState.tone === "error"
                        ? "text-[var(--state-err)]"
                        : "text-[var(--text-muted)]"
                }`}
              >
                {hmrState.label}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2 text-[var(--text-muted)]">
              {activePort && <span className="text-[var(--text-secondary)]">:{activePort}</span>}
              {warnCount > 0 && <AlertTriangle className="h-3 w-3 text-[var(--state-warn)]" />}
              {consoleOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" />
              )}
            </div>
          </button>

          {/* Bottom Quick-Ask Bar */}
          <form
            onSubmit={(e) => void handleQuickAskSubmit(e)}
            className="flex shrink-0 items-center gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-pane)] px-3 py-2"
          >
            <input
              type="text"
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
              disabled={!activeThread || isSendingQuick}
              placeholder={
                activeThread
                  ? `Ask ${activeThread.title} or click any element in Browser Preview...`
                  : "Select or create a thread to iterate on Browser Preview..."
              }
              className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-3 text-[12px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--state-accent-border)] placeholder:text-[var(--text-muted)] disabled:opacity-50"
            />

            <span className="hidden lg:inline-flex h-8 shrink-0 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] text-[var(--text-secondary)]">
              {activeTierDisplay}
            </span>

            {activeThread ? (
              <button
                type="submit"
                disabled={isSendingQuick || !quickPrompt.trim()}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--accent-cobalt)] text-white transition-colors hover:bg-[var(--accent-cobalt-hover)] disabled:opacity-40"
                title="Send prompt to active agent"
                aria-label="Send prompt"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openRunnerModal("thread")}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-[var(--accent-cobalt)] px-2.5 text-[11.5px] font-medium text-white hover:bg-[var(--accent-cobalt-hover)]"
              >
                <Plus className="h-3.5 w-3.5" />
                New Thread
              </button>
            )}
          </form>
        </>
      )}

      {/* Honest Add Node Slide-Over Drawer */}
      <AddNodeDrawer
        open={addNodeOpen}
        onClose={() => setAddNodeOpen(false)}
        onSelectLinuxDesktop={() => setTarget("linux")}
      />
    </div>
  );
};
