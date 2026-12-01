/**
 * Reconnectable fetch-based SSE client supporting Authorization: Bearer headers,
 * Last-Event-ID / ?after_seq= replay, exponential backoff, and clean cancellation.
 */

export interface SSEMessage {
  id?: string;
  event: string;
  data: string;
}

export interface SSEOptions {
  url: string;
  token: string;
  getUrl?: (lastSeq: number) => string;
  initialSeq?: number;
  onMessage: (msg: SSEMessage) => void;
  onOpen?: () => void;
  onError?: (err: Error, retryInMs: number) => void;
  signal?: AbortSignal;
}

export function connectSSE(opts: SSEOptions): () => void {
  const controller = new AbortController();
  const externalSignal = opts.signal;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  let closed = false;
  let lastSeq = opts.initialSeq ?? 0;
  let backoffMs = 800;

  const pump = async () => {
    while (!closed && !controller.signal.aborted) {
      const targetUrl = opts.getUrl ? opts.getUrl(lastSeq) : opts.url;
      try {
        const resp = await fetch(targetUrl, {
          method: "GET",
          cache: "no-store",
          headers: {
            Authorization: `Bearer ${opts.token}`,
            Accept: "text/event-stream",
          },
          signal: controller.signal,
        });

        if (!resp.ok) {
          const text = await resp.text().catch(() => resp.statusText);
          throw new Error(`SSE ${resp.status}: ${text}`);
        }
        if (!resp.body) {
          throw new Error("SSE response body missing");
        }

        backoffMs = 800;
        opts.onOpen?.();

        const reader = resp.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let currentEvent = "message";
        let currentId: string | undefined;
        let dataLines: string[] = [];

        const flushFrame = () => {
          if (dataLines.length === 0) {
            currentEvent = "message";
            currentId = undefined;
            return;
          }
          const data = dataLines.join("\n");
          if (currentId) {
            const parsed = Number.parseInt(currentId, 10);
            if (!Number.isNaN(parsed) && parsed > lastSeq) {
              lastSeq = parsed;
            }
          }
          opts.onMessage({ id: currentId, event: currentEvent, data });
          currentEvent = "message";
          currentId = undefined;
          dataLines = [];
        };

        while (!closed && !controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let nlIdx: number;
          while ((nlIdx = buffer.indexOf("\n")) !== -1) {
            let line = buffer.slice(0, nlIdx);
            buffer = buffer.slice(nlIdx + 1);
            if (line.endsWith("\r")) {
              line = line.slice(0, -1);
            }
            if (line === "") {
              flushFrame();
              continue;
            }
            if (line.startsWith(":")) {
              continue; // SSE comment / keepalive
            }
            const colon = line.indexOf(":");
            const field = colon === -1 ? line : line.slice(0, colon);
            let valueStr = colon === -1 ? "" : line.slice(colon + 1);
            if (valueStr.startsWith(" ")) {
              valueStr = valueStr.slice(1);
            }
            if (field === "event") {
              currentEvent = valueStr || "message";
            } else if (field === "data") {
              dataLines.push(valueStr);
            } else if (field === "id") {
              currentId = valueStr;
            }
          }
        }
      } catch (err) {
        if (closed || controller.signal.aborted) {
          break;
        }
        const error = err instanceof Error ? err : new Error(String(err));
        const wait = backoffMs;
        backoffMs = Math.min(backoffMs * 2, 12_000);
        opts.onError?.(error, wait);
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, wait);
          controller.signal.addEventListener(
            "abort",
            () => {
              window.clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
      }
    }
  };

  void pump();

  return () => {
    closed = true;
    controller.abort();
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  };
}
