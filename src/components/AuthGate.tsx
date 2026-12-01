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
    <div className="min-h-screen w-screen bg-[#090A0D] text-[#E8EAEF] flex flex-col items-center justify-center px-4 py-8">
      <div className="w-full max-w-[404px] rounded-xl bg-[#0F1116] border border-white/[0.075] shadow-[0_24px_64px_rgba(0,0,0,0.55)] overflow-hidden">
        {/* Header */}
        <div className="px-6 pt-6 pb-5 border-b border-white/[0.065]">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-[#161921] border border-white/[0.09] flex items-center justify-center shrink-0">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="text-[#E8EAEF]"
              >
                <path
                  d="M12 3.5L19.5 7.75V16.25L12 20.5L4.5 16.25V7.75L12 3.5Z"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                <path
                  d="M12 12V20.5M12 12L19.5 7.75M12 12L4.5 7.75"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <h1 className="text-[16px] font-semibold tracking-[-0.02em] text-[#E8EAEF] truncate">
                {brandName}
              </h1>
              <p className="text-[12px] text-[#9AA2B1]">Connect to coder-server</p>
            </div>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="auth-server-url"
              className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#9AA2B1]"
            >
              <Server className="w-3.5 h-3.5 text-[#687082]" />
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
              className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.08] px-3 py-2 font-mono text-[12.5px] text-[#E8EAEF] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60 transition-colors disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="auth-bearer-token"
              className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#9AA2B1]"
            >
              <Lock className="w-3.5 h-3.5 text-[#687082]" />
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
                className="w-full rounded-lg bg-[#0B0D11] border border-white/[0.08] pl-3 pr-9 py-2 font-mono text-[12.5px] text-[#E8EAEF] placeholder:text-[#4B5263] focus:outline-none focus:border-[#3B82F6]/60 transition-colors disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                aria-label={showToken ? "Hide bearer token" : "Show bearer token"}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-[#687082] hover:text-[#E8EAEF] transition-colors"
              >
                {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {authError && (
            <div
              role="alert"
              className="rounded-lg bg-[#EF4444]/[0.11] border border-[#EF4444]/30 px-3 py-2.5 flex items-start gap-2 text-[12px] text-[#FCA5A5]"
            >
              <AlertCircle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />
              <span className="min-w-0 break-words leading-snug">{authError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isConnecting || !urlInput.trim() || !tokenInput.trim()}
            className="w-full rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] active:bg-[#1D4ED8] disabled:opacity-45 disabled:cursor-not-allowed text-white font-medium text-[13px] py-2.5 px-4 flex items-center justify-center gap-2 transition-colors"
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
          <div className="rounded-lg bg-[#0B0D11] border border-white/[0.065] px-3 py-2.5 space-y-1.5">
            <div className="text-[11px] font-medium text-[#9AA2B1]">
              Local bootstrap
            </div>
            <div className="text-[11px] text-[#687082] leading-relaxed">
              Launch a local instance with demo credentials via:
            </div>
            <code className="block rounded bg-[#0F1116] border border-white/[0.065] px-2.5 py-1.5 font-mono text-[11px] text-[#E8EAEF] select-all">
              coder-server -bootstrap-demo
            </code>
          </div>
        </div>
      </div>

      <p className="mt-4 text-[11px] text-[#4B5263]">
        {BRAND_CONFIG.tagline}
      </p>
    </div>
  );
};
