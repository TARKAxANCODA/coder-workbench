# Product Roadmap — ADE Workbench

Live Kanban tracking lives on the GitHub Project board: **[ADE Workbench Roadmap](https://github.com/orgs/TARKAxANCODA/projects/1)**.

---

## v1 — Core ADE Workbench + Flow-State UX *(Current Focus)*

Ship a genuinely fast, keyboard-first, multi-agent workbench running against `coder-server` + local/remote `workspace-runner` daemons — zero cloud VM dependencies required day 1.

- **Workbench Shell & Design System:** Obsidian low-chrome aesthetic (Herdr / Ghostty / Linear craft), resizable split panes, dense SSE worktree sidebar (`preview_ports` + `OSC 7501` status dots), personal budget meter, pinned **Live Approval Alert**, and global **`Cmd+K` Command Palette** + `Cmd+1..4` view hotkeys.
- **Swarm Management Suite:** Active swarm header, parallel isolated `git worktree` agent cards with live `+N -M` diff stats, inline approval actions, interactive **Task Dependency Graph**, live **Swarm Board**, and `@agent` / broadcast command bar.
- **Agent Chat, Plan & Approvals:** Streaming SSE tokens with reconnect replay, collapsible reasoning, streaming `tool_output` cards, sticky `update_plan` checklist, `args_hash`-verified **Approval Hold Cards**, drag-and-drop uploads, and `Economy / Standard / Premium` tier selector with soft-cap downgrade notices.
- **Hand-Editable Source IDE & Diffs Reviewer:** Multi-tab **Monaco Editor** (`Cmd+S` save, inline `Cmd+K` AI edit popover, 1-click `"Open in VS Code"`), plus side-by-side **Monaco DiffEditor** with changed-file stats and conflict-safe 1-click **`Merge Worktree`**.
- **Browser Live Preview + Click-to-Prompt + Terminal:** Signed-cookie proxied `<iframe>` with Vite/Next HMR WebSockets, Desktop/Tablet/Mobile widths, side-by-side branch comparison, **Click-to-Prompt** DOM inspector, compact Console/Network/HMR strip, extensible `Browser | Linux Desktop | + Add Node` switcher, and persistent **`xterm.js`** terminal drawer.
- **Flow-State UX Layer (Solving the 20s–3m Wait Valley):**
  - `Cmd+Shift+N` **Attention Queue** pill cycling straight to the next approval, question, or finished diff.
  - **Never-locked composer** with editable **"Up Next" Queue** (`delivery: "queue"`) + mid-flight **Steer** (`delivery: "steer"`).
  - **Two-speed calm progress** (sticky macro plan bar + collapsible raw firehose), **`Cmd+.` Focus Mode** (batches non-urgent interrupts), and optional subtle audio chime.
- **Tenant Admin & Budgets Console:** Org/Group `AGENTS.md` rules, monotonic Approval Policy Ceilings, Model Tiers & Markups, Monthly NPR/USD Budgets (hard + soft Economy fallback), write-only BYOK Provider Vault, Org Memory curation + Promote, and Dual-Ledger Usage Summary.

---

## v1.5 — Monorepo Multiplayer & Agentic Kanban

Turn the workbench from a single-developer cockpit into a multiplayer engineering surface for teams sharing a monorepo.

- **Live File-Collision Radar:** Backend tracks active edited file paths per repository across teammates and worktrees, pushing early overlap badges (`"Sarah's Auth agent edited payment.ts 2m ago"`) *before* merge conflicts happen.
- **Shareable Live Previews + Click-to-Prompt Pins:** Share a tenant-scoped preview URL with PMs/designers/teammates so they can click elements on your live branch and drop pinned feedback directly into your agent's suggested-prompt queue.
- **Agentic Kanban Board (`Board` Tab):** Feature/bug tickets organized in swimlanes (by epic/area or assignee). Picking up a card automatically hydrates full context (spec, linked files, accepted upstream contracts) into the main stage and launches a worktree agent or swarm. Optional 2-way sync plugin for GitHub Issues / Linear later.
- **Multiplayer Swarm Rooms & Approval Escalation:** Spectate/comment on teammates' swarms (while preserving strict local-runner execution security), share Swarm Board handoffs, and escalate sensitive tool approvals (`git_push`, migrations) to team leads.
- **Desktop Packaging & Windows Runner:** Package workbench via Tauri/Electron for macOS + Windows, and complete Windows native support in `workspace-runner`.

---

## v2 — Cross-Swarm Upstream Contracts & Streamed OS Previews

Category-defining differentiation for multi-squad agencies and enterprises building cross-platform software.

- **Async Cross-Swarm Messaging & Upstream Contract Handshake:**
  - When Team A's swarm hits a blocker outside its directory purview (`CODEOWNERS` / group ownership boundary), it files a structured **Upstream Contract Request** aimed at Team B's group/swarm with a proposed schema/interface.
  - Team B's **Triage Agent** runs a bounded, read-only feasibility check on Team B's codebase and drafts a reply before Team B's human lead even checks notifications.
  - Once both human leads click **Agree on Contract**, both swarms automatically unblock in parallel — Team B implements the real upstream change while Team A builds immediately against the locked mock contract.
- **Streamed Linux Desktop Preview:** Docker + open-source WebRTC desktop streaming (**Selkies-GStreamer / Neko**) wired into the `Linux Desktop` tab alongside `workspace-runner`.
- **Streamed macOS Desktop Preview (Mac mini + Tart Pool):** Partitioned Apple Silicon Mac minis running open-source **Tart** (2 EULA-compliant isolated macOS VMs per Mac, ~2–3s APFS copy-on-write cloning) streaming native macOS desktops over WebRTC directly into the `macOS` preview tab.

---

## v2.5 — Windows OS Previews & Enterprise Scale

- **Streamed Windows Desktop Preview:** KVM bare-metal nodes + Microsoft SPLA licensing + WebRTC streaming into the `Windows` preview tab.
- **Language Server (LSP) Bridge:** Optional WebSocket bridge (`gopls`, `pyright`, `rust-analyzer`) for full cross-file go-to-definition inside `Source Files`.
- **Enterprise Auth & Merge Queue:** Hosted SSO/OIDC realm login, sequential rebase-and-test Merge Queue into `main`, and GitHub App integration for customer orgs.
