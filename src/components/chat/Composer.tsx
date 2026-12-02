import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  File as FileIcon,
  Image as ImageIcon,
  ListPlus,
  Loader2,
  Paperclip,
  Send,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { getPreferredDefaultTier } from "../../lib/format";
import type { StartRunResult, Thread, UpNextItem } from "../../lib/types";
import { useWorkbench } from "../../state/store";
import type { OptimisticUserMessage } from "./EventTimeline";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MiB

interface UploadedAttachment {
  id: string;
  name: string;
  path: string;
  bytes: number;
  isImage: boolean;
}

export interface ComposerProps {
  thread: Thread;
  onOptimisticSend?: (msg: OptimisticUserMessage) => void;
  onRunStarted?: (result: StartRunResult) => void;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const comma = res.indexOf(",");
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${bytes} B`;
}

// ---- Editable Up Next Queue Row ----

interface UpNextRowProps {
  index: number;
  total: number;
  item: UpNextItem;
  onUpdate: (prompt: string) => void;
  onRemove: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onSteerNow: () => void;
}

const UpNextRow: React.FC<UpNextRowProps> = ({
  index,
  total,
  item,
  onUpdate,
  onRemove,
  onMoveUp,
  onMoveDown,
  onSteerNow,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.prompt);

  useEffect(() => {
    if (!editing) setDraft(item.prompt);
  }, [item.prompt, editing]);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== item.prompt) {
      onUpdate(trimmed);
    } else {
      setDraft(item.prompt);
    }
    setEditing(false);
  };

  return (
    <div className="group flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs transition-colors hover:border-[var(--border-subtle)]">
      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[var(--bg-inset)] font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
        {index + 1}
      </span>

      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setDraft(item.prompt);
                setEditing(false);
              }
            }}
            autoFocus
            className="w-full rounded border border-[var(--state-accent-border)] bg-[var(--bg-inset)] px-1.5 py-0.5 text-xs text-[var(--text-primary)] focus:outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            title="Click to edit queued prompt"
            className="block w-full truncate text-left text-xs text-[var(--text-primary)] hover:text-white"
          >
            {item.prompt}
          </button>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={onMoveUp}
          disabled={index === 0}
          title="Move up"
          className="rounded p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronUp className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={onMoveDown}
          disabled={index === total - 1}
          title="Move down"
          className="rounded p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronDown className="h-3 w-3" />
        </button>

        <button
          type="button"
          onClick={onSteerNow}
          title="Steer agent immediately with this prompt"
          className="ml-0.5 inline-flex items-center gap-1 rounded border border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--state-accent-text)] transition-colors hover:bg-[var(--state-accent-bg)] hover:text-[var(--state-accent-text)]"
        >
          <Zap className="h-2.5 w-2.5" />
          <span>Steer Now</span>
        </button>

        <button
          type="button"
          onClick={onRemove}
          title="Remove from queue"
          className="ml-0.5 rounded p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--state-err-bg)] hover:text-[var(--state-err-text)]"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
};

// ---- Main Composer Component ----

export const Composer: React.FC<ComposerProps> = ({
  thread,
  onOptimisticSend,
  onRunStarted,
}) => {
  const {
    api,
    me,
    upNextByThreadId,
    addUpNext,
    updateUpNext,
    removeUpNext,
    reorderUpNext,
    dispatchPrompt,
    pushToast,
  } = useWorkbench();

  const [draft, setDraft] = useState("");
  const [uploads, setUploads] = useState<UploadedAttachment[]>([]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isSending, setIsSending] = useState(false);

  const tiers = useMemo(() => {
    const raw = me?.tiers ?? [];
    const rank = (slug: string) =>
      slug === "standard" ? 0 : slug === "economy" ? 1 : slug === "premium" ? 2 : 3;
    return [...raw].sort((a, b) => rank(a.slug) - rank(b.slug) || a.slug.localeCompare(b.slug));
  }, [me?.tiers]);

  const preferredDefaultTier = useMemo(() => getPreferredDefaultTier(tiers), [tiers]);

  const [selectedTierSlug, setSelectedTierSlug] = useState<string>(
    () => thread.selected_tier_slug || preferredDefaultTier?.slug || "standard",
  );
  const [selectedModel, setSelectedModel] = useState<string>(() => thread.selected_model || "");

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  // Sync tier/model selection and clear thread-scoped uploads when switching threads
  useEffect(() => {
    const nextTier =
      thread.selected_tier_slug ||
      preferredDefaultTier?.slug ||
      "standard";
    setSelectedTierSlug(nextTier);
    setSelectedModel(thread.selected_model || "");
    setUploads([]);
  }, [thread.id, thread.selected_tier_slug, thread.selected_model, preferredDefaultTier]);

  const activeTierObj = useMemo(
    () => tiers.find((t) => t.slug === selectedTierSlug) ?? preferredDefaultTier ?? null,
    [tiers, selectedTierSlug, preferredDefaultTier],
  );

  const allowedModels = useMemo(
    () => activeTierObj?.allowed_models ?? [],
    [activeTierObj],
  );

  const economyTier = useMemo(
    () =>
      tiers.find(
        (t) =>
          t.slug.toLowerCase() === "economy" ||
          t.display_name.toLowerCase().includes("economy"),
      ) ?? null,
    [tiers],
  );

  // Auto-resize textarea smoothly while keeping it responsive
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), 156)}px`;
  }, [draft]);

  const handleTierChange = (nextSlug: string) => {
    setSelectedTierSlug(nextSlug);
    const tierDef = tiers.find((t) => t.slug === nextSlug);
    if (selectedModel && (!tierDef || !tierDef.allowed_models.includes(selectedModel))) {
      setSelectedModel("");
    }
  };

  const uploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (!api) return;
      const files = Array.from(fileList);
      if (files.length === 0) return;

      for (const file of files) {
        if (file.size > MAX_UPLOAD_BYTES) {
          pushToast({
            kind: "error",
            title: "File exceeds 4 MiB limit",
            detail: `${file.name} (${formatBytes(file.size)}) is too large to upload.`,
          });
          continue;
        }
        setUploadingCount((c) => c + 1);
        try {
          const base64 = await readFileAsBase64(file);
          const resp = await api.uploadWorkspaceFile(
            thread.workspace_id,
            file.name,
            base64,
            thread.id,
          );
          const attachment: UploadedAttachment = {
            id: `up_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            path: resp.path,
            bytes: resp.bytes,
            isImage: file.type.startsWith("image/"),
          };
          setUploads((prev) => [...prev, attachment]);
        } catch (err) {
          pushToast({
            kind: "error",
            title: `Upload failed: ${file.name}`,
            detail: err instanceof Error ? err.message : String(err),
          });
        } finally {
          setUploadingCount((c) => Math.max(0, c - 1));
        }
      }
    },
    [api, pushToast, thread.workspace_id, thread.id],
  );

  const composePromptWithUploads = useCallback(
    (rawText: string, attached: UploadedAttachment[]): string => {
      const trimmed = rawText.trim();
      if (attached.length === 0) return trimmed;
      const refs = attached.map((a) => `- ${a.path}`).join("\n");
      if (!trimmed) {
        return `Inspect the uploaded workspace file(s):\n${refs}`;
      }
      return `${trimmed}\n\nAttached workspace files:\n${refs}`;
    },
    [],
  );

  const executeDispatch = useCallback(
    async (
      promptText: string,
      delivery: "queue" | "steer",
      tierSlug?: string,
      modelId?: string,
    ): Promise<StartRunResult | null> => {
      const trimmed = promptText.trim();
      if (!trimmed) return null;

      onOptimisticSend?.({
        id: `opt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        prompt: trimmed,
        delivery,
        createdAt: new Date().toISOString(),
      });

      setIsSending(true);
      try {
        const res = await dispatchPrompt(thread.id, trimmed, {
          delivery,
          tierSlug: tierSlug || undefined,
          modelId: modelId || undefined,
        });
        if (res) {
          onRunStarted?.(res);
        }
        return res;
      } finally {
        setIsSending(false);
      }
    },
    [dispatchPrompt, onOptimisticSend, onRunStarted, thread.id],
  );

  const isWorking = thread.state === "working";
  const hasPayload = draft.trim().length > 0 || uploads.length > 0;

  const handleQueueUpNext = useCallback(() => {
    const fullPrompt = composePromptWithUploads(draft, uploads);
    if (!fullPrompt) return;
    addUpNext(thread.id, {
      prompt: fullPrompt,
      delivery: "queue",
      tier_slug: selectedTierSlug || undefined,
      model_id: selectedModel || undefined,
    });
    setDraft("");
    setUploads([]);
  }, [addUpNext, composePromptWithUploads, draft, selectedModel, selectedTierSlug, thread.id, uploads]);

  const handleSendImmediate = useCallback(
    (delivery: "queue" | "steer") => {
      const fullPrompt = composePromptWithUploads(draft, uploads);
      if (!fullPrompt) return;
      const savedDraft = draft;
      const savedUploads = uploads;
      setDraft("");
      setUploads([]);
      void executeDispatch(fullPrompt, delivery, selectedTierSlug, selectedModel).then((res) => {
        if (!res) {
          // Restore only if user hasn't started composing a new message
          setDraft((curr) => (curr.length === 0 ? savedDraft : curr));
          setUploads((curr) => (curr.length === 0 ? savedUploads : curr));
        }
      });
    },
    [composePromptWithUploads, draft, executeDispatch, selectedModel, selectedTierSlug, uploads],
  );

  const handleSteerQueuedItem = useCallback(
    (item: UpNextItem) => {
      removeUpNext(thread.id, item.id);
      void executeDispatch(
        item.prompt,
        "steer",
        item.tier_slug || selectedTierSlug,
        item.model_id || selectedModel,
      );
    },
    [executeDispatch, removeUpNext, selectedModel, selectedTierSlug, thread.id],
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;

    // Cmd+Enter / Ctrl+Enter -> Steer mid-flight immediately
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      if (hasPayload) {
        handleSendImmediate("steer");
      }
      return;
    }

    // Enter (without Shift)
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!hasPayload) return;
      if (isWorking) {
        handleQueueUpNext();
      } else {
        handleSendImmediate("queue");
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      e.preventDefault();
      void uploadFiles(files);
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void uploadFiles(e.dataTransfer.files);
    }
  };

  const upNextQueue = upNextByThreadId[thread.id] ?? [];

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className="relative shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-pane)] p-2.5"
    >
      {/* Drag-and-drop overlay */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-1.5 z-20 flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--accent-cobalt)] bg-[var(--bg-inset)] text-xs font-medium text-[var(--state-accent-text)]">
          <Upload className="h-4 w-4 text-[var(--state-accent-text)]" />
          <span>Drop files or screenshots to upload (≤ 4 MiB)</span>
        </div>
      )}

      {/* Hard budget cap callout */}
      {thread.state === "budget_blocked" && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-2.5 py-2 text-xs">
          <div className="flex min-w-0 items-start gap-2">
            <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--state-err)]" />
            <div className="min-w-0">
              <div className="font-medium text-[var(--state-err-text)]">Hard budget cap reached</div>
              <div className="text-[11px] text-[var(--state-err-text)]">
                Further runs on this tier are blocked. Switch to a lower-cost tier or adjust budget limits.
              </div>
            </div>
          </div>
          {economyTier && selectedTierSlug !== economyTier.slug && (
            <button
              type="button"
              onClick={() => handleTierChange(economyTier.slug)}
              className="shrink-0 rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2 py-1 text-[11px] font-medium text-[var(--state-warn-text)] transition-colors hover:bg-[var(--state-warn-bg)]"
            >
              Switch to {economyTier.display_name}
            </button>
          )}
        </div>
      )}

      {/* Editable "Up Next" Queue Panel */}
      {upNextQueue.length > 0 && (
        <div className="mb-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-2">
          <div className="mb-1.5 flex items-center justify-between px-0.5">
            <div className="flex items-center gap-1.5">
              <ListPlus className="h-3.5 w-3.5 text-[var(--state-accent-text)]" />
              <span className="text-[11px] font-medium text-[var(--text-primary)]">Up Next</span>
              <span className="rounded bg-[var(--bg-surface)] px-1.5 py-[1px] font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                {upNextQueue.length}
              </span>
            </div>
            <span className="text-[10.5px] text-[var(--text-muted)]">
              Click to edit · auto-runs when idle
            </span>
          </div>

          <div className="max-h-36 space-y-1 overflow-y-auto">
            {upNextQueue.map((item, idx) => (
              <UpNextRow
                key={item.id}
                index={idx}
                total={upNextQueue.length}
                item={item}
                onUpdate={(nextPrompt) => updateUpNext(thread.id, item.id, nextPrompt)}
                onRemove={() => removeUpNext(thread.id, item.id)}
                onMoveUp={() => reorderUpNext(thread.id, idx, idx - 1)}
                onMoveDown={() => reorderUpNext(thread.id, idx, idx + 1)}
                onSteerNow={() => handleSteerQueuedItem(item)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Composer Box — NEVER locked while agent is working */}
      <div className="studio-card overflow-hidden focus-within:border-[var(--accent-cobalt)]">
        {/* Uploaded file pills */}
        {(uploads.length > 0 || uploadingCount > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] px-2.5 py-1.5">
            {uploads.map((up) => (
              <span
                key={up.id}
                className="inline-flex max-w-full items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                title={up.path}
              >
                {up.isImage ? (
                  <ImageIcon className="h-3 w-3 shrink-0 text-[var(--state-accent-text)]" />
                ) : (
                  <FileIcon className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                )}
                <span className="max-w-[180px] truncate font-mono text-[10.5px] text-[var(--text-primary)]">
                  {up.path}
                </span>
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                  {formatBytes(up.bytes)}
                </span>
                <button
                  type="button"
                  onClick={() => setUploads((prev) => prev.filter((u) => u.id !== up.id))}
                  className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  title="Remove attachment"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}

            {uploadingCount > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded border border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] px-2 py-0.5 text-[11px] text-[var(--state-accent-text)]">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Uploading {uploadingCount}...</span>
              </span>
            )}
          </div>
        )}

        {/* Textarea (strictly never disabled) */}
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          rows={2}
          placeholder={
            isWorking
              ? "Queue next instruction (Enter) or steer mid-flight (⌘↵)..."
              : thread.state === "waiting_user"
                ? "Reply to agent question (Enter)..."
                : "Instruct the agent... (Enter to send, Shift+Enter for newline)"
          }
          className="block w-full resize-none bg-transparent px-2.5 pt-2 pb-1.5 text-[13px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-faint)] focus:outline-none"
        />

        {/* Hidden file picker */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void uploadFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />

        {/* Bottom control bar */}
        <div className="flex items-center justify-between gap-1.5 border-t border-[var(--border-hairline)] px-2 py-1.5">
          {/* Left: upload + tier & model selectors */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Upload file or screenshot to workspace (≤ 4 MiB)"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Paperclip className="h-3.5 w-3.5" />
            </button>

            {/* Tier dropdown */}
            <select
              aria-label="Model tier"
              value={selectedTierSlug}
              onChange={(e) => handleTierChange(e.target.value)}
              className="h-7 max-w-[96px] shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] focus:border-[var(--accent-cobalt)] focus:outline-none cursor-pointer"
            >
              {tiers.length > 0 ? (
                tiers.map((tier) => (
                  <option key={tier.slug} value={tier.slug} className="bg-[var(--bg-pane)] text-[var(--text-primary)]">
                    {tier.display_name || tier.slug}
                  </option>
                ))
              ) : (
                <option value={selectedTierSlug} className="bg-[var(--bg-pane)] text-[var(--text-primary)]">
                  {selectedTierSlug}
                </option>
              )}
            </select>

            {/* Cross-tier model selector (shows amazon-ergo & all tier models in 1 click) */}
            {(tiers.length > 0 || allowedModels.length > 0) && (
              <select
                aria-label="Specific model"
                value={selectedModel ? `${selectedTierSlug}::${selectedModel}` : ""}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    setSelectedModel("");
                    return;
                  }
                  const sep = val.indexOf("::");
                  if (sep > 0) {
                    const nextTier = val.slice(0, sep);
                    const nextModel = val.slice(sep + 2);
                    if (nextTier !== selectedTierSlug) {
                      setSelectedTierSlug(nextTier);
                    }
                    setSelectedModel(nextModel);
                  } else {
                    setSelectedModel(val);
                  }
                }}
                className="h-7 min-w-0 flex-1 max-w-[152px] truncate rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[10.5px] text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] focus:border-[var(--accent-cobalt)] focus:outline-none cursor-pointer"
                title={selectedModel || `Default (${activeTierObj?.default_model || "auto"})`}
              >
                <option value="" className="bg-[var(--bg-pane)] text-[var(--text-secondary)]">
                  Auto ({activeTierObj?.default_model || "tier default"})
                </option>
                {tiers.map((tier) => (
                  <optgroup
                    key={tier.slug}
                    label={tier.display_name || tier.slug}
                    className="bg-[var(--bg-pane)] text-[var(--text-secondary)]"
                  >
                    {(tier.allowed_models ?? []).map((modelId) => (
                      <option
                        key={`${tier.slug}::${modelId}`}
                        value={`${tier.slug}::${modelId}`}
                        className="bg-[var(--bg-pane)] text-[var(--text-primary)]"
                      >
                        {modelId}
                        {modelId === tier.default_model ? " ★" : ""}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
          </div>

          {/* Right: explicit action buttons */}
          <div className="flex shrink-0 items-center gap-1.5">
            {isWorking ? (
              <>
                <button
                  type="button"
                  disabled={!hasPayload}
                  onClick={handleQueueUpNext}
                  className="studio-btn inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                  title="Add to Up Next queue (Enter)"
                >
                  <ListPlus className="h-3 w-3 text-[var(--text-secondary)]" />
                  <span>Queue</span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">↵</span>
                </button>
                <button
                  type="button"
                  disabled={!hasPayload || isSending}
                  onClick={() => handleSendImmediate("steer")}
                  className="studio-btn-cobalt inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                  title="Steer agent mid-flight immediately (⌘↵ / Ctrl+↵)"
                >
                  {isSending ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Zap className="h-3 w-3" />
                  )}
                  <span>Steer</span>
                  <span className="font-mono text-[10px] text-white/75">⌘↵</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={!hasPayload || isSending}
                onClick={() => handleSendImmediate("queue")}
                className="studio-btn-orange inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[11.5px] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                title="Send prompt (Enter) or Steer (⌘↵)"
              >
                {isSending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
                <span>Send</span>
                <CornerDownLeft className="h-2.5 w-2.5 text-white/80" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
