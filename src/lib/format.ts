import { MICROCENTS_PER_USD, type Tenant } from "./types";

/**
 * Formats microcents (1 USD = 100,000,000 microcents) into tenant currency (NPR or USD).
 */
export function formatCurrency(
  microcents: number,
  tenant?: Pick<Tenant, "billing_currency" | "fx_num" | "fx_den"> | null,
  overrideCurrency?: "NPR" | "USD",
): string {
  const currency = overrideCurrency || tenant?.billing_currency || "USD";
  const usd = microcents / MICROCENTS_PER_USD;

  if (currency === "NPR") {
    const fx = tenant && tenant.fx_den > 0 && tenant.fx_num > 0 ? tenant.fx_num / tenant.fx_den : 135;
    const npr = usd * fx;
    if (npr === 0) return "NPR 0";
    if (npr >= 1000) {
      return `NPR ${Math.round(npr).toLocaleString("en-US")}`;
    }
    if (npr >= 1) {
      return `NPR ${npr.toFixed(npr < 10 ? 2 : 0)}`;
    }
    return `NPR ${npr.toFixed(2)}`;
  }

  if (usd === 0) return "$0";
  if (usd >= 100) {
    return `$${usd.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  }
  if (usd >= 1) {
    return `$${usd.toFixed(2)}`;
  }
  return `$${usd.toFixed(3)}`;
}

/**
 * Converts a display currency amount (NPR or USD) into USD microcents for backend budget writes.
 */
export function displayAmountToMicrocents(
  amount: number,
  currency: string,
  tenant?: Pick<Tenant, "fx_num" | "fx_den"> | null,
): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (currency === "NPR") {
    const fx = tenant && tenant.fx_den > 0 && tenant.fx_num > 0 ? tenant.fx_num / tenant.fx_den : 135;
    return Math.round((amount / fx) * MICROCENTS_PER_USD);
  }
  return Math.round(amount * MICROCENTS_PER_USD);
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function formatDurationMs(ms?: number): string {
  if (!ms || ms < 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function isAdminRole(role?: string | null): boolean {
  return role === "tenant_admin" || role === "group_admin";
}
