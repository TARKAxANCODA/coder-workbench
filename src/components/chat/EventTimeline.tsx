import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileDiff,
  FilePenLine,
  GitBranch,
  HelpCircle,
  ListChecks,
  Loader2,
  Search,
  Send,
  ShieldAlert,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { extractFileDiffData, parsePayload } from "../../lib/events";
import { formatDurationMs, formatRelativeTime, formatTokens } from "../../lib/format";
import type { FileDiffData, LiveEvent, PendingApproval, ThreadState } from "../../lib/types";
import { useWorkbench } from "../../state/store";
import { ApprovalHoldCard } from "./ApprovalHoldCard";

export interface StreamingAssistantBuffer {
  runId: string;
  content: string;
  reasoning: string;
  updatedAt: string;
}

export interface StreamingToolOutputBuffer {
  stdout: string;
  stderr: string;
}

export interface OptimisticUserMessage {
  id: string;
  prompt: string;
  delivery: "queue" | "steer";
  createdAt: string;
}

export interface EventTimelineProps {
  threadId: string;
  events: LiveEvent[];
  streamingAssistant: Record<string, StreamingAssistantBuffer>;
  streamingToolOutputs: Record<string, StreamingToolOutputBuffer>;
  optimisticMessages: OptimisticUserMessage[];
  pendingApprovals: PendingApproval[];
  pendingApprovalRunId: string;
  isLoadingHistory: boolean;
  threadState: ThreadState;
  onQuickReply: (answer: string) => Promise<void>;
  onApprovalAborted?: () => void;
}

// ---- Lightweight XSS-Safe Markdown Renderer (Pure React Nodes) ----

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="my-2 overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)]">
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-2.5 py-1">
        <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
          {language || "text"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[var(--state-ok)]" />
              <span className="text-[var(--state-ok)]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[12px] leading-relaxed text-[var(--text-primary)]">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  // Tokenize inline code, links, bold, italic, strikethrough safely
  const tokenRegex =
    /(`[^`\n]+`)|(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(~~[^~\n]+~~)|(\*[^*\n]+\*)/g;

  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }

    const full = match[0];
    const key = `${keyPrefix}_${partIdx++}`;

    if (match[1]) {
      nodes.push(
        <code
          key={key}
          className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-[1px] font-mono text-[11.5px] text-[var(--text-primary)]"
        >
          {full.slice(1, -1)}
        </code>,
      );
    } else if (match[2] && match[3] && match[4]) {
      nodes.push(
        <a
          key={key}
          href={match[4]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--state-accent-text)] underline decoration-[#60A5FA]/40 underline-offset-2 transition-colors hover:text-[var(--state-accent-text)]"
        >
          {match[3]}
        </a>,
      );
    } else if (match[5] || match[6]) {
      nodes.push(
        <strong key={key} className="font-semibold text-[var(--text-primary)]">
          {full.slice(2, -2)}
        </strong>,
      );
    } else if (match[7]) {
      nodes.push(
        <del key={key} className="text-[var(--text-muted)]">
          {full.slice(2, -2)}
        </del>,
      );
    } else if (match[8]) {
      nodes.push(
        <em key={key} className="italic text-[var(--text-primary)]">
          {full.slice(1, -1)}
        </em>,
      );
    } else {
      nodes.push(full);
    }

    lastIdx = match.index + full.length;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }

  return nodes;
}

interface MarkdownSegment {
  kind: "text" | "code";
  language?: string;
  content: string;
}

function splitCodeFences(markdown: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  const lines = markdown.split("\n");
  let inCode = false;
  let codeLang = "";
  let buffer: string[] = [];

  for (const line of lines) {
    const fenceMatch = line.match(/^```([A-Za-z0-9_+-]*)\s*$/);
    if (!inCode && fenceMatch) {
      if (buffer.length > 0) {
        segments.push({ kind: "text", content: buffer.join("\n") });
        buffer = [];
      }
      inCode = true;
      codeLang = fenceMatch[1] || "";
      continue;
    }
    if (inCode && /^```\s*$/.test(line)) {
      segments.push({ kind: "code", language: codeLang, content: buffer.join("\n") });
      buffer = [];
      inCode = false;
      codeLang = "";
      continue;
    }
    buffer.push(line);
  }

  if (buffer.length > 0) {
    if (inCode) {
      segments.push({ kind: "code", language: codeLang, content: buffer.join("\n") });
    } else {
      segments.push({ kind: "text", content: buffer.join("\n") });
    }
  }

  return segments;
}

function renderTextSegment(text: string, segIdx: number): React.ReactNode[] {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const body = renderInlineMarkdown(headingMatch[2], `h_${segIdx}_${i}`);
      const cls =
        level === 1
          ? "mt-3 mb-1.5 text-sm font-semibold text-[var(--text-primary)]"
          : level === 2
            ? "mt-2.5 mb-1 text-[13px] font-semibold text-[var(--text-primary)]"
            : "mt-2 mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]";
      blocks.push(
        <div key={`h_${segIdx}_${i}`} className={cls}>
          {body}
        </div>,
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push(<hr key={`hr_${segIdx}_${i}`} className="my-2.5 border-[var(--border-subtle)]" />);
      i++;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      const start = i;
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote
          key={`bq_${segIdx}_${start}`}
          className="my-1.5 border-l-2 border-[var(--border-strong)] pl-2.5 text-xs text-[var(--text-secondary)]"
        >
          {quoteLines.map((ql, idx) => (
            <p key={idx} className="leading-relaxed">
              {renderInlineMarkdown(ql, `bq_${segIdx}_${start}_${idx}`)}
            </p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      const start = i;
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul_${segIdx}_${start}`} className="my-1.5 space-y-1 pl-4 text-[13px] text-[var(--text-primary)]">
          {items.map((item, idx) => (
            <li key={idx} className="list-disc leading-relaxed marker:text-[var(--text-muted)]">
              {renderInlineMarkdown(item, `ul_${segIdx}_${start}_${idx}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      const start = i;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol_${segIdx}_${start}`} className="my-1.5 space-y-1 pl-4 text-[13px] text-[var(--text-primary)]">
          {items.map((item, idx) => (
            <li key={idx} className="list-decimal leading-relaxed marker:font-mono marker:text-[11px] marker:text-[var(--text-muted)]">
              {renderInlineMarkdown(item, `ol_${segIdx}_${start}_${idx}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (coalesce contiguous plain lines)
    const paraLines: string[] = [];
    const start = i;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i++;
    }

    blocks.push(
      <p key={`p_${segIdx}_${start}`} className="my-1.5 leading-relaxed text-[13px] text-[var(--text-primary)]">
        {paraLines.map((pl, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInlineMarkdown(pl, `p_${segIdx}_${start}_${idx}`)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return blocks;
}

const LightweightMarkdown: React.FC<{ content: string; streaming?: boolean }> = React.memo(
  ({ content, streaming }) => {
    const segments = useMemo(() => splitCodeFences(content), [content]);

    return (
      <div className="min-w-0 break-words [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
        {segments.map((seg, idx) =>
          seg.kind === "code" ? (
            <CodeBlock key={`cb_${idx}`} language={seg.language || ""} code={seg.content} />
          ) : (
            <React.Fragment key={`txt_${idx}`}>{renderTextSegment(seg.content, idx)}</React.Fragment>
          ),
        )}
        {streaming && (
          <span
            className="ml-0.5 inline-block h-3.5 w-1.5 align-middle bg-[var(--accent-cobalt)] animate-pulse-dot"
            aria-hidden="true"
          />
        )}
      </div>
    );
  },
);
LightweightMarkdown.displayName = "LightweightMarkdown";

// ---- Collapsible Reasoning Accordion ----

const ReasoningAccordion: React.FC<{ reasoning: string; isStreaming?: boolean }> = ({
  reasoning,
  isStreaming,
}) => {
  const [open, setOpen] = useState(false);
  const charCount = reasoning.trim().length;

  if (charCount === 0) return null;

  return (
    <div className="mb-2 overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--bg-inset)]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"
      >
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
        )}
        <Brain className={`h-3 w-3 shrink-0 ${isStreaming ? "text-[var(--state-accent-text)]" : "text-[var(--text-muted)]"}`} />
        <span className="font-medium">
          {isStreaming ? "Reasoning..." : "Reasoning"}
        </span>
        <span className="ml-auto font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
          {charCount.toLocaleString()} chars
        </span>
      </button>
      {open && (
        <div className="max-h-60 overflow-y-auto border-t border-[var(--border-hairline)] px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-[var(--text-secondary)]">
          {reasoning}
        </div>
      )}
    </div>
  );
};

// ---- Tool Execution Card ----

type ToolCardStatus = "running" | "waiting_approval" | "ok" | "error" | "denied";

interface ToolExecutionModel {
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  status: ToolCardStatus;
  durationMs?: number;
  resultContent?: string;
  diffData?: FileDiffData | null;
  reason?: string;
  tainted?: boolean;
  createdAt: string;
}

function getToolIcon(toolName: string): React.ReactNode {
  const lower = toolName.toLowerCase();
  if (lower.includes("bash") || lower.includes("shell") || lower.includes("exec") || lower.includes("cmd")) {
    return <Terminal className="h-3.5 w-3.5 text-[var(--text-secondary)]" />;
  }
  if (lower.includes("write") || lower.includes("edit") || lower.includes("patch") || lower.includes("apply")) {
    return <FilePenLine className="h-3.5 w-3.5 text-[var(--text-secondary)]" />;
  }
  if (lower.includes("read") || lower.includes("file") || lower.includes("view")) {
    return <FileCode2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />;
  }
  if (lower.includes("grep") || lower.includes("glob") || lower.includes("search") || lower.includes("find")) {
    return <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />;
  }
  if (lower.includes("git")) {
    return <GitBranch className="h-3.5 w-3.5 text-[var(--text-secondary)]" />;
  }
  if (lower.includes("plan") || lower.includes("todo")) {
    return <ListChecks className="h-3.5 w-3.5 text-[var(--text-secondary)]" />;
  }
  return <Wrench className="h-3.5 w-3.5 text-[var(--text-secondary)]" />;
}

function summarizeToolArgs(args: Record<string, unknown>): string {
  const preferredKeys = [
    "command",
    "cmd",
    "path",
    "file_path",
    "file",
    "target",
    "pattern",
    "query",
    "url",
    "branch",
    "message",
  ];
  for (const key of preferredKeys) {
    const val = args[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim().replace(/\s+/g, " ");
    }
  }
  for (const val of Object.values(args)) {
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim().replace(/\s+/g, " ");
    }
  }
  const keys = Object.keys(args);
  if (keys.length === 0) return "";
  return keys.join(", ");
}

const MAX_RESULT_PREVIEW = 2400;

const ToolExecutionCard: React.FC<{
  item: ToolExecutionModel;
  liveOutput?: StreamingToolOutputBuffer;
  threadId: string;
}> = React.memo(({ item, liveOutput, threadId }) => {
  const { openFileInDiffs } = useWorkbench();
  const [expanded, setExpanded] = useState(false);
  const [showFullResult, setShowFullResult] = useState(false);

  const argSummary = useMemo(() => summarizeToolArgs(item.args), [item.args]);
  const hasLiveOutput = Boolean(liveOutput && (liveOutput.stdout.length > 0 || liveOutput.stderr.length > 0));
  const hasArgs = Object.keys(item.args).length > 0;

  const truncatedResult = useMemo(() => {
    const text = item.resultContent ?? "";
    if (!text) return { text: "", isTruncated: false };
    if (showFullResult || text.length <= MAX_RESULT_PREVIEW) {
      return { text, isTruncated: false };
    }
    return { text: text.slice(0, MAX_RESULT_PREVIEW), isTruncated: true };
  }, [item.resultContent, showFullResult]);

  const badge = useMemo(() => {
    switch (item.status) {
      case "ok":
        return (
          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--state-ok)]">
            ok
          </span>
        );
      case "denied":
        return (
          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--state-err)]">
            denied
          </span>
        );
      case "error":
        return (
          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--state-err)]">
            error
          </span>
        );
      case "waiting_approval":
        return (
          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--state-warn)]">
            <ShieldAlert className="h-2.5 w-2.5" />
            hold
          </span>
        );
      case "running":
      default:
        return (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[var(--state-accent-border)] bg-[var(--state-accent-bg)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--state-accent-text)]">
            <span className="animate-pulse-dot h-1.5 w-1.5 rounded-full bg-[var(--accent-cobalt)]" />
            running
          </span>
        );
    }
  }, [item.status]);

  return (
    <div className="overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--bg-pane)]">
      {/* Compact single-line header */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]/60"
      >
        <span className="shrink-0 text-[var(--text-muted)]">
          {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        </span>

        <span className="shrink-0">{getToolIcon(item.tool)}</span>

        <span className="shrink-0 font-mono text-[11.5px] font-medium text-[var(--text-primary)]">
          {item.tool}
        </span>

        {argSummary && (
          <span
            className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-secondary)]"
            title={argSummary}
          >
            {argSummary}
          </span>
        )}
        {!argSummary && <span className="flex-1" />}

        {hasLiveOutput && item.status === "running" && (
          <span className="hidden shrink-0 rounded bg-[var(--hover-wash)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] sm:inline">
            logs
          </span>
        )}

        {item.durationMs !== undefined && item.durationMs > 0 && (
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
            {formatDurationMs(item.durationMs)}
          </span>
        )}

        {badge}
      </button>

      {/* Clickable Diff Chip (always visible when tool produced a FileDiffData) */}
      {item.diffData && (
        <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-inset)] px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => openFileInDiffs(item.diffData!.path, threadId)}
            className="group inline-flex max-w-full items-center gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-left transition-colors hover:border-[var(--state-accent-border)] hover:bg-[var(--bg-surface-hover)]"
            title={`Inspect diff for ${item.diffData.path}`}
          >
            <FileDiff className="h-3.5 w-3.5 shrink-0 text-[var(--state-accent-text)]" />
            <span className="min-w-0 truncate font-mono text-[11px] text-[var(--text-primary)] group-hover:text-white">
              {item.diffData.path}
            </span>
            <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums">
              <span className="text-[var(--state-ok)]">+{item.diffData.added}</span>
              <span className="text-[var(--state-err)]">-{item.diffData.removed}</span>
            </span>
          </button>
        </div>
      )}

      {/* Expandable body: arguments, live stdout/stderr, and truncated result */}
      {expanded && (
        <div className="space-y-2 border-t border-[var(--border-hairline)] bg-[var(--bg-inset)] p-2.5 text-xs">
          {item.reason && (
            <div className="rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2 py-1 text-[11px] text-[var(--state-warn-text)]">
              {item.reason}
            </div>
          )}

          {hasArgs && (
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Arguments
              </div>
              <pre className="max-h-44 overflow-auto rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 font-mono text-[11px] leading-relaxed text-[var(--text-primary)]">
                {JSON.stringify(item.args, null, 2)}
              </pre>
            </div>
          )}

          {hasLiveOutput && liveOutput && (
            <div>
              <div className="mb-1 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                <span>Live Output</span>
                {item.status === "running" && (
                  <span className="font-mono text-[10px] lowercase text-[var(--state-accent-text)]">streaming</span>
                )}
              </div>
              <div className="max-h-56 overflow-auto rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 font-mono text-[11px] leading-relaxed">
                {liveOutput.stdout && (
                  <pre className="whitespace-pre-wrap break-all text-[var(--text-primary)]">
                    {liveOutput.stdout}
                  </pre>
                )}
                {liveOutput.stderr && (
                  <pre className="mt-1 whitespace-pre-wrap break-all text-[var(--state-err-text)]">
                    {liveOutput.stderr}
                  </pre>
                )}
              </div>
            </div>
          )}

          {item.resultContent && (
            <div>
              <div className="mb-1 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                <span>Result</span>
                <span className="font-mono text-[10px] tabular-nums text-[var(--text-faint)]">
                  {item.resultContent.length.toLocaleString()} chars
                </span>
              </div>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 font-mono text-[11px] leading-relaxed text-[var(--text-primary)]">
                {truncatedResult.text}
                {truncatedResult.isTruncated ? "\n…" : ""}
              </pre>
              {truncatedResult.isTruncated && (
                <button
                  type="button"
                  onClick={() => setShowFullResult(true)}
                  className="mt-1 text-[11px] font-medium text-[var(--state-accent-text)] hover:text-[var(--state-accent-text)]"
                >
                  Show full output ({item.resultContent.length.toLocaleString()} chars)
                </button>
              )}
            </div>
          )}

          {!hasArgs && !hasLiveOutput && !item.resultContent && (
            <div className="font-mono text-[11px] text-[var(--text-muted)]">No output recorded yet.</div>
          )}
        </div>
      )}
    </div>
  );
});
ToolExecutionCard.displayName = "ToolExecutionCard";

// ---- Question Asked Card ----

const QuestionAskedCard: React.FC<{
  question: string;
  answered: boolean;
  createdAt: string;
  onQuickReply: (answer: string) => Promise<void>;
}> = ({ question, answered, createdAt, onQuickReply }) => {
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = reply.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await onQuickReply(trimmed);
      setReply("");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--state-info-border)] bg-[var(--state-info-bg)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--state-info-border)] bg-[var(--state-info-bg)] px-3 py-2">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-4 w-4 shrink-0 text-[var(--state-info-text)]" />
          <span className="text-xs font-semibold text-[var(--state-info-text)]">Agent Question</span>
        </div>
        <div className="flex items-center gap-2">
          {createdAt && (
            <span className="font-mono text-[10px] tabular-nums text-[var(--state-info-text)]">
              {formatRelativeTime(createdAt)}
            </span>
          )}
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
              answered
                ? "border-[var(--state-ok-border)] bg-[var(--state-ok-bg)] text-[var(--state-ok)]"
                : "border-[var(--state-info-border)] bg-[var(--state-info-bg)] text-[var(--state-info-text)]"
            }`}
          >
            {answered ? "answered" : "awaiting reply"}
          </span>
        </div>
      </div>

      <div className="space-y-2.5 p-3">
        <div className="text-[13px] text-[var(--text-primary)]">
          <LightweightMarkdown content={question} />
        </div>

        {!answered && (
          <form onSubmit={(e) => void handleSend(e)} className="flex items-center gap-1.5 pt-0.5">
            <input
              type="text"
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder="Type your answer and press Enter..."
              className="min-w-0 flex-1 rounded-md border border-[var(--state-info-border)] bg-[var(--bg-inset)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--state-info)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !reply.trim()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#6366F1] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#4F46E5] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3 w-3" />
              )}
              Reply
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

// ---- Run Finished Divider ----

interface RunFinishedPayload {
  status?: string;
  reason?: string | null;
  text?: string;
  usage?: {
    input_tokens?: number;
    cached_input_tokens?: number;
    output_tokens?: number;
    reasoning_tokens?: number;
    model_calls?: number;
    tool_calls?: number;
  };
  timing?: {
    wall_ms?: number;
    active_ms?: number;
    ttft_ms?: number;
  };
  error?: {
    class?: string;
    message?: string;
    request_id?: string;
  };
}

const RunFinishedDivider: React.FC<{ payload: RunFinishedPayload }> = ({ payload }) => {
  const status = payload.status || "completed";
  const isError = status === "failed" || status === "limit_reached";
  const isWaitingApproval = status === "waiting_approval";
  const isWaitingUser = status === "waiting_user";

  const statusMeta = isError
    ? {
        icon: <XCircle className="h-3 w-3 text-[var(--state-err)]" />,
        label: status === "limit_reached" ? "Limit reached" : "Run failed",
        tone: "text-[var(--state-err-text)] border-[var(--state-err-border)] bg-[var(--state-err-bg)]",
      }
    : isWaitingApproval
      ? {
          icon: <ShieldAlert className="h-3 w-3 text-[var(--state-warn)]" />,
          label: "Paused for approval",
          tone: "text-[var(--state-warn-text)] border-[var(--state-warn-border)] bg-[var(--state-warn-bg)]",
        }
      : isWaitingUser
        ? {
            icon: <HelpCircle className="h-3 w-3 text-[var(--state-info-text)]" />,
            label: "Waiting for user",
            tone: "text-[var(--state-info-text)] border-[var(--state-info-border)] bg-[var(--state-info-bg)]",
          }
        : {
            icon: <CheckCircle2 className="h-3.5 w-3.5 text-[#86EFAC]" />,
            label: "Completed",
            tone: "studio-pill-navy",
            isNavy: true,
          };

  const summaryParts: string[] = [];
  if (payload.usage) {
    const inTok = payload.usage.input_tokens ?? 0;
    const outTok = payload.usage.output_tokens ?? 0;
    if (inTok > 0 || outTok > 0) {
      summaryParts.push(`${formatTokens(inTok)} in / ${formatTokens(outTok)} out`);
    }
  }
  const duration = payload.timing?.active_ms || payload.timing?.wall_ms;
  if (duration && duration > 0) {
    summaryParts.push(formatDurationMs(duration));
  }

  const errorText = isError
    ? payload.error?.message || payload.reason || null
    : null;

  const isNavy = "isNavy" in statusMeta && statusMeta.isNavy;

  return (
    <div className="my-2.5 space-y-1.5">
      <div className="flex items-center gap-2">
        <div className="h-px flex-1 bg-[var(--border-hairline)]" />
        <div
          className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] ${statusMeta.tone}`}
        >
          {statusMeta.icon}
          <span className="font-semibold">{statusMeta.label}</span>
          {summaryParts.length > 0 && (
            <>
              <span className={isNavy ? "text-white/40" : "opacity-40"}>·</span>
              <span
                className={`truncate font-mono text-[10px] tabular-nums ${
                  isNavy ? "text-white/80" : "text-[var(--text-muted)]"
                }`}
              >
                {summaryParts.join(" · ")}
              </span>
            </>
          )}
        </div>
        <div className="h-px flex-1 bg-[var(--border-hairline)]" />
      </div>

      {errorText && (
        <div className="flex items-start gap-2 rounded-md border border-[var(--state-err-border)] bg-[var(--state-err-bg)] px-2.5 py-1.5 text-xs text-[var(--state-err-text)]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--state-err)]" />
          <span className="min-w-0 flex-1 break-words font-mono text-[11px]">{errorText}</span>
        </div>
      )}
    </div>
  );
};

// ---- Timeline Normalization ----

type TimelineNode =
  | {
      type: "user";
      key: string;
      text: string;
      delivery?: string;
      createdAt: string;
      optimistic?: boolean;
    }
  | {
      type: "assistant";
      key: string;
      content: string;
      reasoning: string;
      createdAt: string;
      streaming?: boolean;
    }
  | {
      type: "tool";
      key: string;
      tool: ToolExecutionModel;
    }
  | {
      type: "question";
      key: string;
      callId?: string;
      question: string;
      createdAt: string;
      answered: boolean;
    }
  | {
      type: "notice";
      key: string;
      text: string;
    }
  | {
      type: "run_finished";
      key: string;
      payload: RunFinishedPayload;
    };

interface InputPartPayload {
  type?: string;
  text?: string;
  blob_ref?: string;
}

function extractPartsText(parts?: InputPartPayload[]): string {
  if (!Array.isArray(parts)) return "";
  const chunks: string[] = [];
  for (const p of parts) {
    if ((p.type === "text" || p.type === "answer") && typeof p.text === "string" && p.text.trim()) {
      chunks.push(p.text.trim());
    } else if (p.type === "image" && p.blob_ref) {
      chunks.push(`[image: ${p.blob_ref}]`);
    }
  }
  return chunks.join("\n");
}

function buildTimelineNodes(
  events: LiveEvent[],
  streamingAssistant: Record<string, StreamingAssistantBuffer>,
  optimisticMessages: OptimisticUserMessage[],
): TimelineNode[] {
  const nodes: TimelineNode[] = [];
  const userByInputId = new Map<string, Extract<TimelineNode, { type: "user" }>>();
  const toolByCallId = new Map<string, ToolExecutionModel>();
  const questionCallIds = new Set<string>();
  const durableUserTextCounts = new Map<string, number>();

  // First pass: identify question_asked call_ids so we suppress duplicate internal ask_user tool noise
  for (const ev of events) {
    if (ev.kind === "question_asked") {
      const p = parsePayload<{ call_id?: string }>(ev.payload);
      if (p?.call_id) {
        questionCallIds.add(p.call_id);
      }
    }
  }

  for (let idx = 0; idx < events.length; idx++) {
    const ev = events[idx];
    const baseKey = ev.seq ? `seq_${ev.seq}` : `idx_${idx}_${ev.kind}`;

    if (ev.kind === "input_received") {
      const p = parsePayload<{
        input_id?: string;
        parts?: InputPartPayload[];
      }>(ev.payload);
      const text = extractPartsText(p?.parts);
      if (!text) continue;

      const inputId = p?.input_id;
      if (inputId && userByInputId.has(inputId)) continue;

      const node: Extract<TimelineNode, { type: "user" }> = {
        type: "user",
        key: inputId ? `usr_${inputId}` : baseKey,
        text,
        createdAt: ev.created_at,
      };
      if (inputId) userByInputId.set(inputId, node);
      durableUserTextCounts.set(text, (durableUserTextCounts.get(text) ?? 0) + 1);
      nodes.push(node);
      continue;
    }

    if (ev.kind === "input_admitted") {
      const p = parsePayload<{
        inputs?: Array<{
          id?: string;
          delivery?: string;
          parts?: InputPartPayload[];
        }>;
      }>(ev.payload);
      if (!Array.isArray(p?.inputs)) continue;
      for (let i = 0; i < p.inputs.length; i++) {
        const inp = p.inputs[i];
        const text = extractPartsText(inp.parts);
        if (!text) continue;
        if (inp.id && userByInputId.has(inp.id)) {
          const existing = userByInputId.get(inp.id)!;
          if (inp.delivery) existing.delivery = inp.delivery;
          continue;
        }
        const node: Extract<TimelineNode, { type: "user" }> = {
          type: "user",
          key: inp.id ? `usr_${inp.id}` : `${baseKey}_${i}`,
          text,
          delivery: inp.delivery,
          createdAt: ev.created_at,
        };
        if (inp.id) userByInputId.set(inp.id, node);
        durableUserTextCounts.set(text, (durableUserTextCounts.get(text) ?? 0) + 1);
        nodes.push(node);
      }
      continue;
    }

    if (ev.kind === "assistant_message") {
      const p = parsePayload<{ content?: string; reasoning?: string }>(ev.payload);
      const content = typeof p?.content === "string" ? p.content : "";
      const reasoning = typeof p?.reasoning === "string" ? p.reasoning : "";
      if (!content.trim() && !reasoning.trim()) continue;
      nodes.push({
        type: "assistant",
        key: baseKey,
        content,
        reasoning,
        createdAt: ev.created_at,
      });
      continue;
    }

    if (ev.kind === "tool_intent") {
      const p = parsePayload<{
        call_id?: string;
        tool?: string;
        args?: unknown;
        decision?: string;
        reason?: string;
        tainted?: boolean;
      }>(ev.payload);
      const callId = p?.call_id || ev.call_id;
      const toolName = p?.tool || "tool";
      if (!callId) continue;
      if (toolName === "ask_user" && questionCallIds.has(callId)) continue;

      const parsedArgs = parsePayload<Record<string, unknown>>(p?.args) ?? {};
      const status: ToolCardStatus =
        p?.decision === "ask"
          ? "waiting_approval"
          : p?.decision === "deny"
            ? "denied"
            : p?.decision === "invalid"
              ? "error"
              : "running";

      const existing = toolByCallId.get(callId);
      if (existing) {
        existing.tool = toolName;
        existing.args = parsedArgs;
        if (existing.status === "running") existing.status = status;
        if (p?.reason) existing.reason = p.reason;
        if (p?.tainted) existing.tainted = true;
      } else {
        const model: ToolExecutionModel = {
          callId,
          tool: toolName,
          args: parsedArgs,
          status,
          reason: p?.reason,
          tainted: p?.tainted,
          createdAt: ev.created_at,
        };
        toolByCallId.set(callId, model);
        nodes.push({ type: "tool", key: `tool_${callId}`, tool: model });
      }
      continue;
    }

    if (ev.kind === "tool_started") {
      const p = parsePayload<{ call_id?: string; args?: unknown }>(ev.payload);
      const callId = p?.call_id || ev.call_id;
      if (!callId || questionCallIds.has(callId)) continue;

      const parsedArgs = parsePayload<Record<string, unknown>>(p?.args);
      const existing = toolByCallId.get(callId);
      if (existing) {
        if (parsedArgs) existing.args = parsedArgs;
        if (existing.status === "waiting_approval") existing.status = "running";
      } else {
        const model: ToolExecutionModel = {
          callId,
          tool: "tool",
          args: parsedArgs ?? {},
          status: "running",
          createdAt: ev.created_at,
        };
        toolByCallId.set(callId, model);
        nodes.push({ type: "tool", key: `tool_${callId}`, tool: model });
      }
      continue;
    }

    if (ev.kind === "approval_resolved") {
      const p = parsePayload<{
        call_id?: string;
        decision?: string;
        args?: unknown;
        reason?: string;
      }>(ev.payload);
      if (!p?.call_id) continue;
      const existing = toolByCallId.get(p.call_id);
      if (existing) {
        if (p.decision === "deny" || p.decision === "expire") {
          existing.status = "denied";
          if (p.reason) existing.reason = p.reason;
        } else if (p.decision === "approve" || p.decision === "edit") {
          if (existing.status === "waiting_approval") existing.status = "running";
          const edited = parsePayload<Record<string, unknown>>(p.args);
          if (edited) existing.args = edited;
        }
      }
      continue;
    }

    if (ev.kind === "tool_result") {
      const p = parsePayload<{
        call_id?: string;
        tool?: string;
        status?: string;
        content?: string;
        duration_ms?: number;
        refusal?: string;
      }>(ev.payload);
      const callId = p?.call_id || ev.call_id;
      if (!callId) continue;
      if ((p?.tool === "ask_user" || questionCallIds.has(callId)) && questionCallIds.has(callId)) {
        continue;
      }

      const diffData = extractFileDiffData(ev.payload);
      const mappedStatus: ToolCardStatus =
        p?.status === "ok"
          ? "ok"
          : p?.status === "denied"
            ? "denied"
            : "error";

      const existing = toolByCallId.get(callId);
      if (existing) {
        if (p?.tool) existing.tool = p.tool;
        existing.status = mappedStatus;
        existing.durationMs = p?.duration_ms;
        existing.resultContent = p?.content;
        existing.diffData = diffData;
        if (p?.refusal) existing.reason = p.refusal;
      } else {
        const model: ToolExecutionModel = {
          callId,
          tool: p?.tool || "tool",
          args: {},
          status: mappedStatus,
          durationMs: p?.duration_ms,
          resultContent: p?.content,
          diffData,
          reason: p?.refusal,
          createdAt: ev.created_at,
        };
        toolByCallId.set(callId, model);
        nodes.push({ type: "tool", key: `tool_${callId}`, tool: model });
      }
      continue;
    }

    if (ev.kind === "question_asked") {
      const p = parsePayload<{ call_id?: string; question?: string }>(ev.payload);
      const q = p?.question?.trim();
      if (!q) continue;
      nodes.push({
        type: "question",
        key: baseKey,
        callId: p?.call_id,
        question: q,
        createdAt: ev.created_at,
        answered: false,
      });
      continue;
    }

    if (ev.kind === "notice") {
      const p = parsePayload<{ text?: string }>(ev.payload);
      if (p?.text?.trim()) {
        nodes.push({ type: "notice", key: baseKey, text: p.text.trim() });
      }
      continue;
    }

    if (ev.kind === "run_finished") {
      const p = parsePayload<RunFinishedPayload>(ev.payload) ?? {};
      nodes.push({ type: "run_finished", key: baseKey, payload: p });
    }
  }

  // Mark any question_asked as answered if a user turn arrived after it
  let seenLaterUser = false;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.type === "user") {
      seenLaterUser = true;
    } else if (n.type === "question" && seenLaterUser) {
      n.answered = true;
    }
  }

  // Append unresolved optimistic user messages (skipping ones already echoed durably)
  const remainingCounts = new Map(durableUserTextCounts);
  for (const opt of optimisticMessages) {
    const trimmed = opt.prompt.trim();
    const count = remainingCounts.get(trimmed) ?? 0;
    if (count > 0) {
      remainingCounts.set(trimmed, count - 1);
      continue;
    }
    nodes.push({
      type: "user",
      key: `opt_${opt.id}`,
      text: trimmed,
      delivery: opt.delivery,
      createdAt: opt.createdAt,
      optimistic: true,
    });
  }

  // Append active ephemeral streaming assistant buffers
  const activeStreams = Object.values(streamingAssistant).filter(
    (buf) => buf.content.length > 0 || buf.reasoning.length > 0,
  );
  for (const buf of activeStreams) {
    nodes.push({
      type: "assistant",
      key: `stream_${buf.runId}`,
      content: buf.content,
      reasoning: buf.reasoning,
      createdAt: buf.updatedAt,
      streaming: true,
    });
  }

  return nodes;
}

// ---- Grouped Agent Activity Card (Collapses noisy tool chains into 1 calm studio card) ----

type RenderTimelineNode =
  | TimelineNode
  | {
      type: "tool_group";
      key: string;
      tools: ToolExecutionModel[];
      approvalPauses: number;
    };

function groupTimelineNodes(nodes: TimelineNode[]): RenderTimelineNode[] {
  const out: RenderTimelineNode[] = [];
  let i = 0;

  while (i < nodes.length) {
    const cur = nodes[i];
    const isResolvedApprovalPause = (n: TimelineNode, idx: number) =>
      n.type === "run_finished" &&
      n.payload.status === "waiting_approval" &&
      idx < nodes.length - 1;

    if (cur.type === "tool" || isResolvedApprovalPause(cur, i)) {
      const tools: ToolExecutionModel[] = [];
      let approvalPauses = 0;
      const startKey = cur.key;
      let j = i;
      while (j < nodes.length) {
        const next = nodes[j];
        if (next.type === "tool") {
          tools.push(next.tool);
          j++;
        } else if (isResolvedApprovalPause(next, j)) {
          approvalPauses++;
          j++;
        } else {
          break;
        }
      }

      if (tools.length >= 2) {
        out.push({
          type: "tool_group",
          key: `group_${startKey}_${tools.length}`,
          tools,
          approvalPauses,
        });
        i = j;
        continue;
      }
      if (tools.length === 1) {
        out.push({ type: "tool", key: `tool_${tools[0].callId}`, tool: tools[0] });
        i = j;
        continue;
      }
    }

    out.push(cur);
    i++;
  }

  return out;
}

const ToolActivityGroupCard: React.FC<{
  tools: ToolExecutionModel[];
  approvalPauses: number;
  streamingToolOutputs: Record<string, StreamingToolOutputBuffer>;
  threadId: string;
}> = ({ tools, approvalPauses, streamingToolOutputs, threadId }) => {
  const [expanded, setExpanded] = useState(false);

  const activeTool = useMemo(
    () => tools.find((t) => t.status === "running" || t.status === "waiting_approval") ?? null,
    [tools],
  );
  const doneCount = useMemo(
    () => tools.filter((t) => t.status === "ok" || t.status === "error" || t.status === "denied").length,
    [tools],
  );
  const errorCount = useMemo(
    () => tools.filter((t) => t.status === "error" || t.status === "denied").length,
    [tools],
  );
  const totalDurationMs = useMemo(
    () => tools.reduce((acc, t) => acc + (t.durationMs ?? 0), 0),
    [tools],
  );
  const toolCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tools) {
      counts.set(t.tool, (counts.get(t.tool) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
  }, [tools]);
  const editedFiles = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const t of tools) {
      if (t.diffData?.path && !seen.has(t.diffData.path)) {
        seen.add(t.diffData.path);
        list.push(t.diffData.path);
      }
    }
    return list;
  }, [tools]);

  const progressPct = Math.min(96, Math.max(18, Math.round((doneCount / Math.max(tools.length, 1)) * 100)));

  return (
    <div className="studio-card overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-[var(--hover-wash)] cursor-pointer"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          )}
          {activeTool ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-orange)]" />
          ) : errorCount > 0 ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--state-warn)]" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--state-ok)]" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="truncate text-[12px] font-bold text-[var(--text-primary)]">
                {activeTool
                  ? `On it! Running ${activeTool.tool}...`
                  : `Completed ${tools.length} actions`}
              </span>
              <span className="studio-pill-lilac shrink-0 px-1.5 py-0 font-mono text-[9.5px] leading-4">
                {activeTool ? `${doneCount}/${tools.length}` : `${tools.length} steps`}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-[var(--text-muted)]">
              {toolCounts.map(([name, count]) => (
                <span key={name}>
                  {name} ×{count}
                </span>
              ))}
              {approvalPauses > 0 && (
                <span>
                  · {approvalPauses} {approvalPauses === 1 ? "approval" : "approvals"}
                </span>
              )}
              {totalDurationMs > 0 && <span>· {formatDurationMs(totalDurationMs)}</span>}
            </div>
          </div>
        </div>
        <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--state-accent-text)]">
          {expanded ? "Hide" : "Details"}
        </span>
      </button>

      {activeTool && (
        <div className="px-3 pb-2.5">
          <div className="studio-progress-track">
            <div className="studio-progress-bar" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      )}

      {!expanded && editedFiles.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 border-t border-[var(--border-hairline)] bg-[var(--bg-pane)] px-3 py-1.5">
          {editedFiles.slice(0, 4).map((fp) => (
            <span
              key={fp}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]"
              title={fp}
            >
              <FilePenLine className="h-2.5 w-2.5 text-[var(--accent-cobalt)]" />
              <span className="max-w-[150px] truncate">{fp.split("/").pop() || fp}</span>
            </span>
          ))}
          {editedFiles.length > 4 && (
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              +{editedFiles.length - 4} more
            </span>
          )}
        </div>
      )}

      {expanded && (
        <div className="space-y-1.5 border-t border-[var(--border-hairline)] bg-[var(--bg-pane)] p-2">
          {tools.map((tool) => (
            <ToolExecutionCard
              key={tool.callId}
              item={tool}
              liveOutput={streamingToolOutputs[tool.callId]}
              threadId={threadId}
            />
          ))}
        </div>
      )}
    </div>
  );
};

// ---- Main EventTimeline Component ----

export const EventTimeline: React.FC<EventTimelineProps> = ({
  threadId,
  events,
  streamingAssistant,
  streamingToolOutputs,
  optimisticMessages,
  pendingApprovals,
  pendingApprovalRunId,
  isLoadingHistory,
  threadState,
  onQuickReply,
  onApprovalAborted,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const [showJumpPill, setShowJumpPill] = useState(false);

  const nodes = useMemo(
    () => buildTimelineNodes(events, streamingAssistant, optimisticMessages),
    [events, streamingAssistant, optimisticMessages],
  );

  const renderNodes = useMemo(() => groupTimelineNodes(nodes), [nodes]);

  // Compute a lightweight fingerprint for auto-scroll triggers during live streaming
  const streamScrollKey = useMemo(() => {
    let assistantLen = 0;
    for (const s of Object.values(streamingAssistant)) {
      assistantLen += s.content.length + s.reasoning.length;
    }
    let toolLen = 0;
    for (const t of Object.values(streamingToolOutputs)) {
      toolLen += t.stdout.length + t.stderr.length;
    }
    return `${nodes.length}:${assistantLen}:${toolLen}:${pendingApprovals.length}`;
  }, [nodes.length, streamingAssistant, streamingToolOutputs, pendingApprovals.length]);

  // Reset sticky follow on thread switch
  useEffect(() => {
    stickToBottomRef.current = true;
    setShowJumpPill(false);
  }, [threadId]);

  // Smart auto-scroll when pinned to bottom
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [threadId, streamScrollKey]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom <= 48;
    stickToBottomRef.current = atBottom;
    setShowJumpPill(!atBottom);
  };

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setShowJumpPill(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const hasContent = nodes.length > 0 || pendingApprovals.length > 0;

  return (
    <div className="relative min-h-0 flex-1 bg-[var(--bg-canvas)]">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="h-full overflow-y-auto px-3 py-3"
      >
        {isLoadingHistory && !hasContent ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--state-accent-text)]" />
            <span>Replaying thread timeline...</span>
          </div>
        ) : !hasContent ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-pane)]">
              <Terminal className="h-4 w-4 text-[var(--text-muted)]" />
            </div>
            <div className="text-xs font-medium text-[var(--text-primary)]">Ready for instructions</div>
            <p className="mt-1 max-w-[260px] text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              Describe a task below, drop files or screenshots onto the composer, or press{" "}
              <kbd className="kbd">⌘↵</kbd> to steer mid-flight.
            </p>
          </div>
        ) : (
          <div className="space-y-3 pb-2">
            {renderNodes.map((node) => {
              if (node.type === "user") {
                return (
                  <div key={node.key} className="flex justify-end">
                    <div
                      className={`max-w-[92%] rounded-2xl rounded-tr-sm border-[1.5px] border-[var(--border-ink)] bg-[var(--accent-cobalt)] px-3.5 py-2.5 text-white shadow-[0_2.5px_0_var(--border-ink)] ${
                        node.optimistic ? "opacity-80" : ""
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-white/80">
                            You
                          </span>
                          {node.delivery === "steer" && (
                            <span className="rounded-full border border-white/35 bg-white/15 px-1.5 py-[1px] font-mono text-[9.5px] text-white">
                              steer
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[10px] tabular-nums text-white/75">
                          {node.optimistic ? "sending..." : formatRelativeTime(node.createdAt)}
                        </span>
                      </div>
                      <div className="whitespace-pre-wrap break-words text-[13px] font-medium leading-relaxed text-white">
                        {node.text}
                      </div>
                    </div>
                  </div>
                );
              }

              if (node.type === "assistant") {
                return (
                  <div
                    key={node.key}
                    className="rounded-2xl rounded-tl-sm border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 shadow-[0_2px_0_var(--border-hairline)]"
                  >
                    <ReasoningAccordion reasoning={node.reasoning} isStreaming={node.streaming} />
                    {node.content.trim().length > 0 ? (
                      <LightweightMarkdown content={node.content} streaming={node.streaming} />
                    ) : node.streaming ? (
                      <div className="space-y-2 py-0.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                          <span className="animate-pulse-dot h-2 w-2 rounded-full bg-[var(--accent-orange)]" />
                          <span>On it! Thinking through the next step...</span>
                        </div>
                        <div className="studio-progress-track">
                          <div className="studio-progress-bar w-2/3" />
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              }

              if (node.type === "tool_group") {
                return (
                  <ToolActivityGroupCard
                    key={node.key}
                    tools={node.tools}
                    approvalPauses={node.approvalPauses}
                    streamingToolOutputs={streamingToolOutputs}
                    threadId={threadId}
                  />
                );
              }

              if (node.type === "tool") {
                return (
                  <ToolExecutionCard
                    key={node.key}
                    item={node.tool}
                    liveOutput={streamingToolOutputs[node.tool.callId]}
                    threadId={threadId}
                  />
                );
              }

              if (node.type === "question") {
                return (
                  <QuestionAskedCard
                    key={node.key}
                    question={node.question}
                    answered={node.answered}
                    createdAt={node.createdAt}
                    onQuickReply={onQuickReply}
                  />
                );
              }

              if (node.type === "notice") {
                return (
                  <div
                    key={node.key}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11.5px] text-[var(--text-secondary)]"
                  >
                    {node.text}
                  </div>
                );
              }

              return <RunFinishedDivider key={node.key} payload={node.payload} />;
            })}

            {/* Studio Working Card with Tangerine Progress Bar */}
            {threadState === "working" &&
              Object.keys(streamingAssistant).length === 0 &&
              pendingApprovals.length === 0 && (
                <div className="studio-card px-3 py-2.5 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                    <span className="animate-pulse-dot h-2 w-2 rounded-full bg-[var(--accent-orange)]" />
                    <span>On it! Working on your task...</span>
                  </div>
                  <div className="studio-progress-track">
                    <div className="studio-progress-bar w-3/5" />
                  </div>
                </div>
              )}

            {/* Inline Pending Approval Hold Cards */}
            {pendingApprovals.length > 0 && (
              <ApprovalHoldCard
                threadId={threadId}
                runId={pendingApprovalRunId}
                approvals={pendingApprovals}
                onAborted={onApprovalAborted}
              />
            )}
          </div>
        )}
      </div>

      {/* Crisp floating Jump to latest pill when user scrolls up */}
      {showJumpPill && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 text-[11px] font-medium text-[var(--text-primary)] shadow-md backdrop-blur-sm transition-colors hover:border-[var(--state-accent-border)] hover:bg-[var(--bg-surface-hover)]"
        >
          <ArrowDown className="h-3 w-3 text-[var(--state-accent-text)]" />
          <span>Jump to latest</span>
        </button>
      )}
    </div>
  );
};
