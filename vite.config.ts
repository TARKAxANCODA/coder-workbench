import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { defineConfig, type Plugin, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const backendTarget = process.env.VITE_DEV_PROXY_TARGET || "http://127.0.0.1:8080";
const feedbackDir = path.resolve(process.cwd(), ".dev-feedback");
const feedbackFile = path.join(feedbackDir, "log.jsonl");

function handleFeedbackMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  if (!req.url || !req.url.startsWith("/__dev/feedback")) {
    next();
    return;
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    try {
      const raw = fs.existsSync(feedbackFile) ? fs.readFileSync(feedbackFile, "utf8") : "";
      const items = raw
        .split("\n")
        .filter(Boolean)
        .slice(-50)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      res.statusCode = 200;
      res.end(JSON.stringify({ items }));
    } catch (err) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: String(err) }));
    }
    return;
  }

  if (req.method === "POST") {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= 256 * 1024) chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const entry = {
          id: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          captured_at: new Date().toISOString(),
          ...parsed,
        };
        fs.mkdirSync(feedbackDir, { recursive: true });
        fs.appendFileSync(feedbackFile, JSON.stringify(entry) + "\n", "utf8");
        res.statusCode = 201;
        res.end(JSON.stringify({ saved: true, id: entry.id, file: ".dev-feedback/log.jsonl" }));
      } catch (err) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
    return;
  }

  res.statusCode = 405;
  res.end(JSON.stringify({ error: "method not allowed" }));
}

function devFeedbackPlugin(): Plugin {
  return {
    name: "workbench-dev-feedback",
    configureServer(server) {
      server.middlewares.use(handleFeedbackMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handleFeedbackMiddleware);
    },
  };
}

function createCoderProxy(): Record<string, ProxyOptions> {
  return {
    // 1. PTY WebSocket proxy: lift ?access_token= into Authorization: Bearer on WS upgrade.
    "^/v1/workspaces/[^/]+/terminals/": {
      target: backendTarget,
      changeOrigin: false,
      ws: true,
      timeout: 0,
      proxyTimeout: 0,
      configure: (proxy) => {
        proxy.on("proxyReqWs", (proxyReq, req) => {
          try {
            const parsed = new URL(req.url || "/", "http://127.0.0.1");
            const token = parsed.searchParams.get("access_token");
            if (token) {
              proxyReq.setHeader("Authorization", `Bearer ${token}`);
              parsed.searchParams.delete("access_token");
              proxyReq.path = parsed.pathname + parsed.search;
            }
          } catch {
            // Leave request unmodified if URL cannot be parsed.
          }
        });
      },
    },
    // 2. Same-origin preview reverse proxy (HTTP + Vite/Next HMR WebSockets + HttpOnly cookie).
    "^/v1/workspaces/[^/]+/preview": {
      target: backendTarget,
      changeOrigin: false,
      ws: true,
    },
    // 3. All remaining REST, SSE, and runner WebSocket API routes.
    "/v1": {
      target: backendTarget,
      changeOrigin: false,
      ws: true,
      timeout: 0,
      proxyTimeout: 0,
    },
    "/healthz": {
      target: backendTarget,
      changeOrigin: false,
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), devFeedbackPlugin()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    allowedHosts: true,
    proxy: createCoderProxy(),
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    allowedHosts: true,
    proxy: createCoderProxy(),
  },
});
