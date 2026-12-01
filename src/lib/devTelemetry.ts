/**
 * Lightweight in-memory ring buffer capturing recent console errors, uncaught errors,
 * and UI breadcrumbs so the 1-click Feedback Capture modal (Cmd+Shift+F) attaches exact
 * diagnostic context to .dev-feedback/log.jsonl.
 */

export interface TelemetryEntry {
  ts: string;
  kind: "console_error" | "page_error" | "api_error" | "action";
  message: string;
}

const MAX_ENTRIES = 30;
const buffer: TelemetryEntry[] = [];
let installed = false;

export function recordTelemetry(kind: TelemetryEntry["kind"], message: string): void {
  buffer.push({
    ts: new Date().toISOString(),
    kind,
    message: message.slice(0, 600),
  });
  if (buffer.length > MAX_ENTRIES) {
    buffer.splice(0, buffer.length - MAX_ENTRIES);
  }
}

export function getRecentTelemetry(): TelemetryEntry[] {
  return [...buffer];
}

export function installDevTelemetry(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const text = args
        .map((a) => (typeof a === "string" ? a : a instanceof Error ? a.message : JSON.stringify(a)))
        .join(" ");
      recordTelemetry("console_error", text);
    } catch {
      // Ignore serialization errors
    }
    origError(...args);
  };

  window.addEventListener("error", (ev) => {
    recordTelemetry("page_error", ev.message || String(ev.error));
  });

  window.addEventListener("unhandledrejection", (ev) => {
    const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason);
    recordTelemetry("page_error", `Unhandled rejection: ${msg}`);
  });
}
