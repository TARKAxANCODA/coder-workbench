# JV Engineering & Collaboration Workflow

This repository (`TARKAxANCODA/coder-workbench`) is the **shared frontend, design, API contract, and product roadmap workspace** for the joint venture.

---

## 1. Repository & Ownership Boundary

| Layer | Repository | Access |
| :--- | :--- | :--- |
| **Workbench UI, Desktop Packaging, UX Mockups, Product Roadmap, Published Contract** | `TARKAxANCODA/coder-workbench` *(this repo)* | Shared JV team |
| **Control Plane API, Inference Routing, Billing Ledger, Runner Source & Platform Infra** | Private backend/platform repos | Backend / Platform team |

This repo must **never** contain backend source code, internal pricing configs, or platform infrastructure credentials. Everything across the boundary flows strictly through [`contracts/fe-contract.md`](../contracts/fe-contract.md).

---

## 2. Contract-First Feature Workflow

When a UI or product feature requires a new API endpoint, event field, or capability:

1. **Open a `[Contract RFC]` / `[Backend Request]` issue** in this repo describing the UX need and proposed JSON/SSE payload.
2. **Agree on the contract update** via a small PR updating [`contracts/fe-contract.md`](../contracts/fe-contract.md) (and TypeScript types in `src/lib/types.ts`).
3. **Build in parallel:**
   - Frontend builds immediately against the locked TypeScript types (with a mock toggle if needed).
   - Backend implements the endpoint, deploys to staging (or publishes an updated dev container tag), and comments on the issue when live.
4. **Verify end-to-end** against the live staging server + `workspace-runner` before moving the card to **Done**.

---

## 3. Running Locally (Without Backend Source Access)

Frontend engineers can run against the real backend in two ways:

### Option A — Shared Staging API + Local `workspace-runner` Binary *(Fastest)*
1. Download the pre-built `workspace-runner` binary for your OS (`darwin/arm64`, `darwin/amd64`, or `linux/amd64`) from the team release channel.
2. Start the runner pointing at any local test repository:
   ```bash
   ./workspace-runner \
     -server wss://<staging-host>/v1/runners/connect \
     -token <your-runner-token> \
     -root /path/to/your/test-repo
   ```
3. Run the workbench UI locally (`npm run dev`), enter `https://<staging-host>` + your dev bearer token in the connection screen, and you have live file editing, diffs, `xterm.js` terminals, and proxied Browser Previews running directly against your local repo.

### Option B — Local Dev Container
Run the published `coder-server:dev` container image with `-bootstrap-demo` on `http://127.0.0.1:8080`, then start `workspace-runner` against `ws://127.0.0.1:8080/v1/runners/connect`.

---

## 4. Board Conventions

- **Project Board:** [ADE Workbench Roadmap](https://github.com/orgs/TARKAxANCODA/projects/1)
- **Columns:** `Backlog` → `Ready` → `In progress` → `In review` → `Done`
- **Labels:**
  - Release phase: `v1`, `v1.5`, `v2`, `v2.5`
  - Area: `ui-shell`, `swarm-suite`, `ide-diffs`, `live-preview`, `flow-state`, `multiplayer`, `admin`, `design`, `backend-contract`
