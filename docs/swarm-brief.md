# ADE Workbench UI — `/teamwork` Swarm Kickoff Brief

Target repository: **`/home/agents/src/coder-ui`** (`TARKAxANCODA/coder-workbench`) — brand-neutral React 19 + TypeScript + Vite + Tailwind CSS app (structured cleanly for Tauri/Electron desktop packaging later) wired live to `coder-server` (`http://127.0.0.1:8080`).

- **Authoritative API Contract:** [`contracts/fe-contract.md`](../contracts/fe-contract.md)
- **Brand Rule:** Product name is not finalized yet. Never hardcode a partner or temporary brand name across components. Put the display title in a single `src/config/brand.ts` (`VITE_APP_NAME`, defaulting to `Workbench` or the authenticated tenant name from `GET /v1/me`).

---

## Design Craft Direction (Herdr + Rex/Ghostty + Linear/Raycast Principles)

Do **NOT** build a generic bloated AI/SaaS dashboard with noisy gradient boxes, oversized padding, or fake metrics. Aim for the tactile precision of **Linear**, **Raycast**, **Ghostty**, and **Herdr**:

1. **Quiet, High-Contrast Surfaces (Dark-First):**
   - Deep neutral obsidian canvas (`#090A0D`), subtle elevated panes (`#0F1116`), interactive surface (`#161921`), hairline borders strictly `1px solid rgba(255,255,255,0.065)` — minimal drop shadows, zero neon glows or rainbow gradients.
   - Reserve saturated color purely for **semantic state**: emerald (`#22C55E`) for working/merged/online, amber (`#F59E0B`) for approval-needed, crimson (`#EF4444`) for error/budget-cap, crisp accent (`#3B82F6`) for active focus/selection.
   - Use crisp sans (`Inter`) for UI and monospace (`JetBrains Mono` / `ui-monospace`) with `tabular-nums` for all branch names, diff counters (`+28 -6`), ports (`:3000`), spend (`NPR 318`), and timestamps.

2. **Keyboard-First ADE Ergonomics (Herdr / Rex Influence):**
   - **Global `Cmd+K` / `Ctrl+K` Command Palette:** Instant jump to any workspace, swarm, worktree thread, file, pending approval, or action (`New Worktree Agent`, `Launch Swarm`, `Toggle Terminal`, `Toggle Focus Mode`, `Open Admin`).
   - **Direct View Hotkeys:** `Cmd+1` Swarm, `Cmd+2` Source, `Cmd+3` Diffs, `Cmd+4` Preview, ``Ctrl+` `` toggle bottom Terminal drawer, `Cmd+B` collapse/expand left rail, `Cmd+Shift+N` jump to next actionable item in Attention Queue, `Cmd+.` toggle Focus Mode.
   - **Resizable Split Panes:** Smooth drag handles between left rail, Agent Chat column, and main stage (`Source | Diffs | Live Preview`), plus collapsible drawers so code and previews maximize screen real estate.
   - **Dense, Scannable Worktree Rail:** Every thread shows a 1-line title, git branch chip, live status dot (`working` pulse / `waiting_approval` amber / `done` check), live `OSC 7501` terminal badge, and clickable live port pill (`:5173`).

3. **Flow-State UX Layer (Solving the 20s–3m Wait Valley):**
   - **Inbox-Zero Attention Queue (`Cmd+Shift+N`):** Compact top-bar pill (`2 ready`) cycling developers directly to the highest-priority decision: `waiting_approval` → `waiting_user` → `completed` diffs ready to review/merge.
   - **Never-Locked Prompt Composer:** Never disable the input while an agent is working. Let devs stack follow-up prompts into an editable **"Up Next" Queue** (`delivery: "queue"`) or hit `Cmd+Enter` to **Steer** mid-flight (`delivery: "steer"`).
   - **Two-Speed Calm Progress:** Sticky compact `update_plan` progress bar + current phase stays visible at the top of the thread, while raw streaming tokens and verbose bash logs stay calmly collapsible.
   - **Focus Mode (`Cmd+.`) & Opt-in Audio Chime:** Focus Mode dims non-active sidebar churn and batches low-priority notifications while editing/reviewing; opt-in subtle WebAudio chime plays only on `waiting_approval` or `completed`.

4. **Honest Preview Targets (Browser & Linux First — No Macs Required Yet):**
   - Primary active preview is **Browser** (live proxied `<iframe>` with HMR WebSockets + **Click-to-Prompt** DOM inspector + Desktop/Tablet/Mobile widths + side-by-side branch comparison).
   - Keep the OS target switcher clean and honest: **`Browser`** (live day 1) | **`Linux Desktop`** (WebRTC container stream seam — connects if configured, otherwise shows clean setup guide) | **`+ Add Node`** (drawer explaining how to attach a remote `workspace-runner`, Linux WebRTC host, or future Mac mini Tart / Windows KVM pool — never broken fake tabs).

5. **Visual Reference Mockups (Layout Inspiration — Elevate the Craft Even Further):**
   - Swarm Suite: [`docs/mockups/01-swarm-suite.jpg`](mockups/01-swarm-suite.jpg)
   - Source Files IDE: [`docs/mockups/02-source-files-ide.jpg`](mockups/02-source-files-ide.jpg)
   - Diffs Review: [`docs/mockups/03-diffs-review.jpg`](mockups/03-diffs-review.jpg)
   - Browser Live Preview: [`docs/mockups/04-browser-live-preview.jpg`](mockups/04-browser-live-preview.jpg)
   - Admin & Budgets: [`docs/mockups/06-admin-budgets.jpg`](mockups/06-admin-budgets.jpg)

---

## Architecture & Sharded Workstreams (6 Workers)

**Stage 0 (Coordinator first, ~5 min):** Initialize Vite + React + TypeScript + Tailwind v4 inside `/home/agents/src/coder-ui` (preserving `contracts/`, `docs/`, `README.md`), create `src/config/brand.ts`, shared `src/lib/types.ts` + `src/lib/api.ts` matching `contracts/fe-contract.md`, `src/lib/sse.ts` reconnectable SSE helper, `src/state/store.tsx`, and `src/styles/tokens.css` so all 6 workers build in parallel with zero merge conflicts.

1. **Worker 1 (`design-shell`) — Design System, Resizable Shell, Dense Sidebar, Flow-State Bar & `Cmd+K` Palette**
   - Owns: `src/styles/*`, `src/components/shell/*`, `src/components/CommandPalette.tsx`, `src/components/AuthGate.tsx`, `src/components/RunnerWorkspaceModal.tsx`.
   - Clean connection screen (`http://127.0.0.1:8080` default + bearer token + session persistence).
   - Resizable workbench shell with top tab bar (`Swarm` | `Source` | `Diffs` | `Live Preview`), **`Cmd+Shift+N` Attention Queue pill**, **`Cmd+.` Focus Mode toggle**, opt-in WebAudio notification chime, collapsible Agent Chat column, and collapsible bottom Terminal drawer.
   - Dense left rail: Space switcher, live runner status (`GET /v1/runners`), Swarms & Worktree Threads driven live by `GET /v1/events/workspace-state`, personal budget progress pill from `GET /v1/me` `budgets[]`, and pinned **Live Approval Alert** footer card.

2. **Worker 2 (`swarm-suite`) — Full Agent / Swarm Management Suite**
   - Owns: `src/components/swarm/*`.
   - Wired live to `GET/POST /v1/swarms`, `GET/PATCH /v1/swarms/{id}`, `POST /v1/swarms/{id}/agents`, `POST /v1/swarms/{id}/broadcast`, `POST /v1/swarms/{id}/messages`, and `GET /v1/workspaces/{id}/git/diff-stat`.
   - Clean header (Swarm title, active agent count, target branch chip, `+ Spawn Agent`, `Pause / Resume`, `Merge Ready`), slim single-line telemetry strip, responsive grid of **Worktree Agent Cards** (real `+added -removed` diff stats, inline Approve/Deny strip, 1-click `Inspect` / `Diffs` / `Preview` / `Merge`), interactive SVG **Task Dependency Graph**, live **Swarm Board** timeline, and `@agent` / broadcast command bar.

3. **Worker 3 (`agent-chat`) — Agent Conversation Stream, Two-Speed Progress, "Up Next" Queue & Approvals**
   - Owns: `src/components/chat/*`.
   - Connects to `GET /v1/threads/{id}/stream?after_seq=N` with automatic reconnect replay.
   - Two-speed calm progress: sticky `update_plan` progress header + collapsible reasoning & streaming `tool_output` cards (with clickable `FileDiffData` links jumping to Diffs).
   - High-contrast **Approval Hold Card** showing exact tool + command/args, `wrote[]` tainted files list, `args_hash` echo, and `Approve / Edit / Deny` (`POST /v1/runs/{id}/approvals`) + `Abort` (`POST /v1/runs/{id}/abort`).
   - **Never-locked composer** supporting `"Up Next"` queued prompts (`delivery: "queue"`) + `Cmd+Enter` mid-flight Steer (`delivery: "steer"`), drag-and-drop uploads (`POST /v1/workspaces/{id}/uploads`), and Model Tier selector (`Economy / Standard / Premium`) surfacing soft-cap downgrade callouts cleanly.

4. **Worker 4 (`code-diffs`) — Hand-Editable Monaco IDE & Worktree Diff Reviewer**
   - Owns: `src/components/editor/*`, `src/components/diffs/*`.
   - **Source Files (`@monaco-editor/react`):** Lazy-loaded file tree with git status badges (`M`/`A`/`?`/`D`), multi-tab buffers, dirty dots, `Cmd+S` save to `PUT /v1/workspaces/{id}/files?thread_id=...`, inline **`Cmd+K` AI Edit Popover** on selected code, and 1-click `"Open in VS Code"` (`vscode://file/<path>`).
   - **Diffs Tab (`DiffEditor`):** Changed-file sidebar fed by `GET /v1/workspaces/{id}/git/diff-stat?thread_id=...`, side-by-side / unified toggle fed by `GET /v1/workspaces/{id}/git/diff`, and conflict-safe 1-click **`Merge Worktree`** (`POST /v1/workspaces/{id}/threads/{thread_id}/merge`) displaying merged SHA or `409` conflict file list with a 1-click `"Ask agent to resolve conflicts"` action.

5. **Worker 5 (`preview-term`) — Browser Live Preview (Click-to-Prompt) & `xterm.js` Terminal**
   - Owns: `src/components/preview/*`, `src/components/terminal/*`.
   - **Browser Live Preview:** Auto-populated port switcher (`GET /v1/workspaces/{id}/ports` + live SSE `preview_ports`), signed `/preview-token` `<iframe>` loader with Back/Forward/Reload, Desktop/Tablet/Mobile widths, **Side-by-Side Worktree Compare** toggle, Share Preview URL copy button, clean `Browser | Linux Desktop | + Add Node` switcher, **Click-to-Prompt** DOM inspector popover sending targeted edits directly to the active worktree agent, and compact Console/Network/HMR status strip.
   - **Interactive Terminal (`xterm.js` + `@xterm/addon-fit`):** Persistent multi-tab terminal wired to `WS /v1/workspaces/{id}/terminals/{pty_id}?thread_id=...` with binary streaming, 128 KB scrollback replay, and automatic resize JSON frames.

6. **Worker 6 (`admin-qa`) — Tenant Governance Console + Live Design/E2E Verification**
   - Owns: `src/components/admin/*` and live E2E verification.
   - Admin & Budgets view (`tenant_admin` / `group_admin`): Organization Rules (`AGENTS.md`), Groups & Monotonic Approval Policy Ceilings matrix, Model Tiers & Markups, Monthly NPR/USD Budgets (hard + soft Economy fallback), write-only BYOK Provider Vault, Org Memory curation + `Promote to Clean`, and Dual-Ledger Usage Summary (`GET /v1/admin/usage/summary`).
   - **Mandatory Live QA & Visual Polish Pass:**
     1. `npm run typecheck && npm run build` passes with zero errors.
     2. Boot real `coder-server -bootstrap-demo` + `workspace-runner` + a sample Vite dev server, verify every view end-to-end in a real browser, and polish spacing, alignment, and contrast before reporting done.

---

## Definition of Done
- `npm run typecheck && npm run build` passes cleanly in `/home/agents/src/coder-ui`.
- Zero hardcoded temporary/partner branding anywhere in `src/`.
- All 5 primary views (**Swarm Suite**, **Source Files Monaco IDE**, **Diffs Reviewer + Merge**, **Browser Live Preview + Click-to-Prompt**, **Admin & Budgets**), **Flow-State controls** (`Cmd+Shift+N`, `Cmd+.`, Up Next Queue), **Agent Chat Stream**, and **`xterm.js` Terminal** verified live against `coder-server -bootstrap-demo` + `workspace-runner`.
