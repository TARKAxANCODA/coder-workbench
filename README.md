# ADE Workbench (`coder-workbench`)

Shared frontend, desktop shell, API contract, visual design specs, and product roadmap for our joint-venture **Agentic Development Environment (ADE)** workbench.

> **Naming Note:** The final product brand name is intentionally kept in configuration (`src/config/brand.ts` / `VITE_APP_NAME`) so we can rebrand in one line without refactoring repos, APIs, or packages.

---

## What Lives in This Repo

- **`src/`** *(coming in v1)* — Brand-neutral React + TypeScript + Vite + Tailwind ADE Workbench (web-first, structured cleanly for Tauri/Electron desktop packaging).
- **[`contracts/fe-contract.md`](contracts/fe-contract.md)** — Authoritative Frontend ↔ Backend HTTP/SSE/WebSocket contract and TypeScript schemas.
- **[`docs/ROADMAP.md`](docs/ROADMAP.md)** — Milestone plan across `v1` (Core ADE + Flow-State UX), `v1.5` (Multiplayer Collision Radar + Agentic Kanban), and `v2` (Cross-Swarm Upstream Contracts + Streamed Linux/macOS/Windows Previews).
- **[`docs/JV-WORKFLOW.md`](docs/JV-WORKFLOW.md)** — Contract-first collaboration guide between Frontend/Product and the private Backend/Platform teams.
- **[`docs/swarm-brief.md`](docs/swarm-brief.md)** — Sharded engineering spec & design craft manifesto for building v1.
- **[`docs/mockups/`](docs/mockups/)** — Reference visual mockups for all 6 workbench views.

---

## Visual Reference Mockups

| View | Mockup |
| :--- | :--- |
| Swarm Management Suite | [`01-swarm-suite.jpg`](docs/mockups/01-swarm-suite.jpg) |
| Source Files (Hand-Editable Monaco IDE) | [`02-source-files-ide.jpg`](docs/mockups/02-source-files-ide.jpg) |
| Diffs Review & Worktree Merge | [`03-diffs-review.jpg`](docs/mockups/03-diffs-review.jpg) |
| Browser Live Preview & Click-to-Prompt | [`04-browser-live-preview.jpg`](docs/mockups/04-browser-live-preview.jpg) |
| Streamed macOS Desktop Preview (v2 Vision) | [`05-macos-desktop-preview-v2.jpg`](docs/mockups/05-macos-desktop-preview-v2.jpg) |
| Admin & Budgets Console | [`06-admin-budgets.jpg`](docs/mockups/06-admin-budgets.jpg) |

---

## Local Frontend Development (No Backend Source Access Needed)

Frontend contributors talk to either:
1. A **staging `coder-server` URL** paired with the pre-built `workspace-runner` binary on your laptop, or
2. A **local `coder-server` dev container** running with `-bootstrap-demo`.

See [`docs/JV-WORKFLOW.md`](docs/JV-WORKFLOW.md) for the exact setup steps.
