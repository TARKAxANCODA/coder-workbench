import React, { useState } from "react";
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, Server } from "lucide-react";
import { BRAND_CONFIG, getBrandName } from "../config/brand";
import { useWorkbench } from "../state/store";

export const AuthGate: React.FC = () => {
  const { serverUrl, token, isConnecting, authError, connect } = useWorkbench();
  const [urlInput, setUrlInput] = useState(serverUrl || BRAND_CONFIG.defaultServerUrl);
  const [tokenInput, setTokenInput] = useState(token || "");
  const [showToken, setShowToken] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await connect(urlInput, tokenInput);
  };

  const brandName = getBrandName();

  return (
    <div className="min-h-screen w-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col items-center justify-center px-4 py-8">
      <div className="studio-window w-full max-w-[432px] overflow-hidden">
        {/* Window Chrome Bar */}
        <div className="px-4 py-2.5 border-b-[1.5px] border-[var(--border-ink)] bg-[var(--bg-pane)] flex items-center justify-between gap-3">
          <div className="window-dots" aria-hidden="true">
            <span className="window-dot window-dot-coral" />
            <span className="window-dot window-dot-butter" />
            <span className="window-dot window-dot-lilac" />
          </div>
          <span className="studio-kicker truncate">01 · WORKBENCH SESSION</span>
          <span className="studio-pill-lilac px-2 py-0.5 font-mono text-[10px]">Ready</span>
        </div>

        {/* Header */}
        <div className="px-6 pt-6 pb-5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-[var(--accent-cobalt)] border-[1.5px] border-[var(--border-ink)] shadow-[var(--shadow-cta)] flex items-center justify-center shrink-0">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="text-white"
              >
                <path
                  d="M12 3.5L19.5 7.75V16.25L12 20.5L4.5 16.25V7.75L12 3.5Z"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinejoin="round"
                />
                <path
                  d="M12 12V20.5M12 12L19.5 7.75M12 12L4.5 7.75"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <h1 className="text-[19px] font-extrabold tracking-[-0.03em] text-[var(--text-primary)] truncate">
                {brandName}
              </h1>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Spec, swarm, verify, and ship in one studio.
              </p>
            </div>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="auth-server-url"
              className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]"
            >
              <Server className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              Server URL
            </label>
            <input
              id="auth-server-url"
              type="url"
              required
              autoComplete="url"
              spellCheck={false}
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="http://127.0.0.1:8080"
              disabled={isConnecting}
              className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] px-3 py-2 font-mono text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)] transition-colors disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="auth-bearer-token"
              className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]"
            >
              <Lock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              Bearer Token
            </label>
            <div className="relative">
              <input
                id="auth-bearer-token"
                type={showToken ? "text" : "password"}
                required
                autoFocus
                autoComplete="off"
                spellCheck={false}
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste session or admin bearer token"
                disabled={isConnecting}
                className="w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-subtle)] pl-3 pr-9 py-2 font-mono text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--state-accent-border)] transition-colors disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                aria-label={showToken ? "Hide bearer token" : "Show bearer token"}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {authError && (
            <div
              role="alert"
              className="rounded-lg bg-[var(--state-err-bg)] border border-[var(--state-err-border)] px-3 py-2.5 flex items-start gap-2 text-[12px] text-[var(--state-err-text)]"
            >
              <AlertCircle className="w-4 h-4 text-[var(--state-err)] shrink-0 mt-0.5" />
              <span className="min-w-0 break-words leading-snug">{authError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isConnecting || !urlInput.trim() || !tokenInput.trim()}
            className="studio-btn-orange w-full rounded-full disabled:opacity-45 disabled:cursor-not-allowed text-[13px] py-2.5 px-4 flex items-center justify-center gap-2 cursor-pointer"
          >
            {isConnecting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Connecting...</span>
              </>
            ) : (
              <>
                <span>Connect</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </form>

        {/* Subtle local bootstrap hint */}
        <div className="px-6 pb-5">
          <div className="rounded-lg bg-[var(--bg-inset)] border border-[var(--border-hairline)] px-3 py-2.5 space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">
              Local bootstrap
            </div>
            <div className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              Launch a local instance with demo credentials via:
            </div>
            <code className="block rounded bg-[var(--bg-pane)] border border-[var(--border-hairline)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] select-all">
              coder-server -bootstrap-demo
            </code>
          </div>
        </div>
      </div>

      <p className="mt-4 text-[11px] text-[var(--text-faint)]">
        {BRAND_CONFIG.tagline}
      </p>
    </div>
  );
};
