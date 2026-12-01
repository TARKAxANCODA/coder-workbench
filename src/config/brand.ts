function resolveDefaultServerUrl(): string {
  const explicit = (import.meta.env.VITE_DEFAULT_SERVER_URL ?? "").trim().replace(/\/+$/, "");
  if (explicit) return explicit;
  // When served behind a same-origin proxy (e.g. Tailscale Serve / Funnel),
  // default to the current origin so REST, SSE, Live Preview, and PTY WS need zero CORS.
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host !== "127.0.0.1" && host !== "localhost") {
      return window.location.origin.replace(/\/+$/, "");
    }
  }
  return "http://127.0.0.1:8080";
}

export const BRAND_CONFIG = {
  envName: (import.meta.env.VITE_APP_NAME ?? "").trim(),
  defaultName: "Workbench",
  tagline: "Agentic Development Environment",
  defaultServerUrl: resolveDefaultServerUrl(),
  devProxyTarget: (import.meta.env.VITE_DEV_PROXY_TARGET ?? "http://127.0.0.1:8080")
    .trim()
    .replace(/\/+$/, ""),
  linuxDesktopWebRtcUrl: (import.meta.env.VITE_LINUX_DESKTOP_WEBRTC_URL ?? "").trim(),
} as const;

/**
 * Resolves the display title from configuration (VITE_APP_NAME) or the authenticated
 * tenant name, falling back to the neutral default ("Workbench").
 */
export function getBrandName(tenantName?: string | null): string {
  if (BRAND_CONFIG.envName && BRAND_CONFIG.envName !== BRAND_CONFIG.defaultName) {
    return BRAND_CONFIG.envName;
  }
  if (tenantName && tenantName.trim().length > 0) {
    return tenantName.trim();
  }
  return BRAND_CONFIG.envName || BRAND_CONFIG.defaultName;
}
