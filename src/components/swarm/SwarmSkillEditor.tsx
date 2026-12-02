import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpenCheck,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Save,
  Sparkles,
} from "lucide-react";
import { ApiError } from "../../lib/api";
import type { AgentSkill } from "../../lib/types";
import { useWorkbench } from "../../state/store";

const FALLBACK_PLANNER_SKILL: AgentSkill = {
  id: "swarm-topology-planner",
  name: "Swarm Topology & Complexity Evaluator",
  description:
    "Guides Lead agents on evaluating task complexity, choosing a commensurate non-deterministic agent topology, sizing atomic PRs, and reviewing/adjusting subagent code.",
  applies_to_roles: ["coordinator", "squad_lead"],
  version: 1,
  builtin: true,
  content_md: `## Skill: Adaptive Swarm Topology & Complexity Evaluation

Before spawning any subagents, evaluate the task honestly so swarm structure is **commensurate with complexity** — never force a fixed hierarchy when simpler execution is faster and cleaner.

### 1. Evaluate Task Complexity & Choose Topology
- **Scale A — Trivial / Focused (1–3 files, <150 LOC):** Solve directly yourself (0 subagents) or delegate 1 bounded function to \`fn_worker\` (\`qwen3.8-flash-next\`).
- **Scale B — Repetitive / Well-Spec'd Functions:** Define interfaces yourself, create single-function tickets, spawn 1 \`fn_worker\` (\`qwen3.8-flash-next\`), and feed tickets sequentially via \`dispatch_ticket\`.
- **Scale C — Parallel Feature Tracks (2–4 independent slices):** Spawn Flash-class \`squad_lead\` worktrees (\`deepseek-v4.1-flash\` / \`glm-5.3-flash\`) producing atomic PRs (<300 LOC).
- **Scale D — Complex Multi-Subsystem Epic:** Spawn **peer frontier sub-leads** (\`role="coordinator"\`, \`amazon-ergo\` / \`kimi-k3\`) in isolated worktrees that independently decompose their own domains.

### 2. Atomic PR Discipline & Active Review
- Target **<300 LOC per branch/PR**. Split oversized tracks early.
- Inspect every subagent diff via \`review_subagent_diff\`, request revisions or directly edit files yourself, and respect the swarm's merge policy (\`human_only\` vs \`lead_auto_merge\`).`,
};

export const SwarmSkillEditor: React.FC = () => {
  const { api, pushToast } = useWorkbench();
  const [skills, setSkills] = useState<AgentSkill[]>([]);
  const [selectedId, setSelectedId] = useState("swarm-topology-planner");
  const [draftContent, setDraftContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [backendUnavailable, setBackendUnavailable] = useState(false);

  const loadSkills = useCallback(async () => {
    if (!api) return;
    setLoading(true);
    setBackendUnavailable(false);
    try {
      const list = await api.listSkills();
      const effective = list.length > 0 ? list : [FALLBACK_PLANNER_SKILL];
      setSkills(effective);
      const target =
        effective.find((s) => s.id === selectedId) ??
        effective.find((s) => s.id === "swarm-topology-planner") ??
        effective[0];
      if (target) {
        setSelectedId(target.id);
        setDraftContent(target.content_md);
      }
    } catch {
      setBackendUnavailable(true);
      setSkills([FALLBACK_PLANNER_SKILL]);
      setSelectedId(FALLBACK_PLANNER_SKILL.id);
      setDraftContent(FALLBACK_PLANNER_SKILL.content_md);
    } finally {
      setLoading(false);
    }
  }, [api, selectedId]);

  useEffect(() => {
    void loadSkills();
  }, [loadSkills]);

  const activeSkill =
    skills.find((s) => s.id === selectedId) ?? skills[0] ?? FALLBACK_PLANNER_SKILL;
  const isDirty = draftContent !== activeSkill.content_md;

  const handleSelectSkill = (id: string) => {
    setSelectedId(id);
    const found = skills.find((s) => s.id === id);
    if (found) setDraftContent(found.content_md);
  };

  const handleSave = async () => {
    if (!api || saving || !draftContent.trim()) return;
    setSaving(true);
    try {
      const saved = await api.upsertSkill({
        id: activeSkill.id,
        name: activeSkill.name,
        description: activeSkill.description,
        applies_to_roles: activeSkill.applies_to_roles,
        content_md: draftContent,
      });
      setSkills((prev) => prev.map((s) => (s.id === saved.id ? saved : s)));
      setDraftContent(saved.content_md);
      setBackendUnavailable(false);
      pushToast({
        kind: "success",
        title: `Saved ${saved.id} (v${saved.version})`,
        detail: "New swarm runs will immediately use this refined evaluation rubric.",
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save skill";
      pushToast({
        kind: "error",
        title: "Could not save evaluation skill",
        detail: msg,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="studio-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-pane)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="studio-kicker">02 · Refinable Swarm Evaluation Skill</span>
          <span className="studio-pill-lilac inline-flex items-center gap-1 px-2 py-0 font-mono text-[10px] leading-4">
            <Sparkles className="h-2.5 w-2.5" />
            <span>
              v{activeSkill.version} · {activeSkill.builtin ? "Built-in" : "Custom"}
            </span>
          </span>
          {activeSkill.applies_to_roles.length > 0 && (
            <span className="hidden md:inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0 font-mono text-[9.5px] text-[var(--text-secondary)] leading-4">
              roles: {activeSkill.applies_to_roles.join(", ")}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {skills.length > 1 && (
            <select
              value={activeSkill.id}
              onChange={(e) => handleSelectSkill(e.target.value)}
              className="h-7 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] text-[var(--text-primary)]"
            >
              {skills.map((sk) => (
                <option key={sk.id} value={sk.id}>
                  {sk.id} (v{sk.version})
                </option>
              ))}
            </select>
          )}

          {isDirty && (
            <button
              type="button"
              onClick={() => setDraftContent(activeSkill.content_md)}
              className="studio-btn h-7 px-2.5 rounded-full text-[11px] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Revert</span>
            </button>
          )}

          <button
            type="button"
            disabled={saving || loading || !isDirty}
            onClick={() => void handleSave()}
            className="studio-btn-cobalt h-7 px-3 rounded-full text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            {saving ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : isDirty ? (
              <Save className="h-3 w-3" />
            ) : (
              <CheckCircle2 className="h-3 w-3" />
            )}
            <span>{isDirty ? "Save Refinement" : "Saved"}</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[var(--text-primary)]">
              <BookOpenCheck className="h-3.5 w-3.5 text-[var(--accent-cobalt)]" />
              <span>{activeSkill.name}</span>
              <code className="rounded bg-[var(--bg-inset)] border border-[var(--border-hairline)] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[var(--text-secondary)]">
                {activeSkill.id}
              </code>
            </div>
            <p className="text-[11.5px] text-[var(--text-secondary)]">
              {activeSkill.description} Edit this Markdown rubric over time to tune when the Lead
              solves directly, spawns sequential Qwen 3.8 workers, runs Flash squads, or spins up
              peer frontier sub-leads.
            </p>
          </div>
        </div>

        {backendUnavailable && (
          <div className="rounded-lg border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-3 py-2 flex items-center gap-2 text-[11.5px] text-[var(--state-warn-text)]">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--state-warn)]" />
            <span>
              Showing built-in preview — restart <code className="font-mono">coder-server</code> to
              enable live <code className="font-mono">/v1/skills</code> persistence.
            </span>
          </div>
        )}

        {loading ? (
          <div className="h-44 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-inset)] flex items-center justify-center gap-2 text-[12px] text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading evaluation skill…</span>
          </div>
        ) : (
          <textarea
            value={draftContent}
            onChange={(e) => setDraftContent(e.target.value)}
            rows={13}
            spellCheck={false}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5 font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-cobalt)] resize-y"
          />
        )}
      </div>
    </section>
  );
};
