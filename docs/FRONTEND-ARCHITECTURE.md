# Coder Workbench — Frontend Architecture & Interface Guide

> **Audience:** Frontend & Partner Engineering Teams (Ancoda)  
> **Scope:** `coder-ui` client architecture, state & real-time streaming model, design system, and external API integration boundary.  
> **Boundary Note:** The backend is treated strictly as an opaque **Control Plane API** exposed over four standard web protocols (REST JSON, SSE, WebSockets, and HTTP Preview Proxy). See also [contracts/fe-contract.md](../contracts/fe-contract.md).

---

## 1. Executive Summary & Tech Stack

`coder-ui` is a standalone, brand-neutral **Agentic Development Environment (ADE)** single-page application built for both web browsers and desktop webview wrappers (Electron / Tauri). Rather than forking a traditional text editor, the UI is designed natively around multi-agent specs, atomic worktree PRs, inline tool approvals, block-level diff review, and live preview feedback loops.

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **UI Framework** | React 19 + TypeScript 5.7 | Strict typing across API contracts, SSE frames, and UI state |
| **Build & Proxy** | Vite 6 + `@tailwindcss/vite` (v4) | Fast HMR + dev/preview reverse proxy for same-origin WS/Preview |
| **State Management** | React Context (`WorkbenchProvider`) | Zero external store boilerplate; direct SSE-to-state reconciliation |
| **Code Editor** | Monaco Editor (`@monaco-editor/react`) | Full syntax highlighting, multi-tab editing, and inline AI edit popovers |
| **Terminal** | xterm.js 5 (`FitAddon`, `WebLinksAddon`) | Native ANSI/VT100 emulation with persistent per-worktree tabs |
| **Icons & Styling** | `lucide-react` + Semantic CSS Tokens | Dual-theme design system (`Studio Paper` light & `Obsidian Dark`) |

---

## 2. High-Level Frontend Architecture & API Boundary

The frontend never talks directly to local filesystems, git repositories, container runtimes, or model providers. Every capability flows through a single typed client boundary ([src/lib/api.ts](../src/lib/api.ts), [src/lib/sse.ts](../src/lib/sse.ts), and [src/lib/types.ts](../src/lib/types.ts)) over an opaque Control Plane endpoint.

```mermaid
flowchart TB
    subgraph Browser["Browser / Desktop WebView (coder-ui)"]
        direction TB
        Shell["WorkbenchShell (3-Pane Layout, Focus Mode, Command Palette)"]

        subgraph Views["Feature Modules (src/components/*)"]
            Chat["AgentChatPanel (Persistent Thread Timeline, Composer, Approvals)"]
            Swarm["SwarmSuiteView (Board Kanban, Agents Fleet, Spec & Skill Editor)"]
            Source["SourceIdeView (FileTree, Monaco Editor, Inline AI Edit)"]
            Diffs["DiffsReviewView (BlockDiffReviewer, Hunk Actions, Provenance)"]
            Preview["LivePreviewView (Same-Origin Iframe, Click-to-Prompt, Crash Bridge)"]
            Term["TerminalDrawer (Multi-Tab xterm.js PTY)"]
            Admin["AdminConsoleView (RBAC Groups, Budgets, Tiers/BYOK, Memory)"]
        end

        subgraph State["Client State & Normalization (src/state & src/lib)"]
            Store["WorkbenchProvider (store.tsx — Entities, Active Selection, Attention Inbox)"]
            EvNorm["Event Normalizer (events.ts — Deltas, Tool Groups, Approvals)"]
            Theme["Design Tokens & Brand Config (tokens.css, brand.ts)"]
        end

        subgraph Transport["Transport Layer (src/lib/*)"]
            RestClient["CoderApiClient (api.ts — Typed Fetch + Idempotency-Key)"]
            SSEClient["Fetch SSE Client (sse.ts — Bearer Auth + ?after_seq= Replay)"]
            WSClient["PTY WebSocket Client (Binary I/O + JSON Resize Frames)"]
            IframeBridge["Preview Proxy & postMessage Bridge"]
        end

        Shell --> Views
        Views <--> Store
        Store <--> EvNorm
        Theme -.-> Shell
        Store --> RestClient
        Store --> SSEClient
        Chat --> SSEClient
        Term --> WSClient
        Preview --> IframeBridge
    end

    Proxy["Same-Origin Edge / Vite Proxy (CORS-Free Routing & WS Auth Header Lifting)"]

    RestClient --> Proxy
    SSEClient --> Proxy
    WSClient --> Proxy
    IframeBridge --> Proxy

    subgraph Boundary["Opaque Control Plane API Boundary"]
        API["REST JSON (/v1/*)"]
        SSE["SSE Streams (/v1/events/sidebar & /v1/threads/*/events/stream)"]
        PTY["PTY WebSocket (/v1/workspaces/*/terminals/*)"]
        PrevProxy["Authenticated Preview Proxy (/v1/workspaces/*/preview/*)"]
    end

    Proxy <--> API
    Proxy <--> SSE
    Proxy <--> PTY
    Proxy <--> PrevProxy
```

---

## 3. Application Shell & Module Map

### 3.1 Layout Topology
The root [src/App.tsx](../src/App.tsx) mounts `WorkbenchProvider` and gates access with [src/components/AuthGate.tsx](../src/components/AuthGate.tsx) (Server URL + Bearer token persisted in `localStorage`). Once authenticated, [src/components/shell/WorkbenchShell.tsx](../src/components/shell/WorkbenchShell.tsx) renders a clean progressive-disclosure layout (slim left icon rail + Chat + Live Preview by default, with deeper engineering views and drawers on demand):

1. **Slim Left Navigation Rail & On-Demand Drawer (`WorkbenchShell.tsx`, `Sidebar.tsx`)**: A 54px icon rail providing 1-click switching across `Live Preview` (`⌘1`, default), `Source Code` (`⌘2`), `Diffs` (`⌘3`, with live changed-file badge), and `Swarms & Configs` (`⌘4`, with live activity/approval dot), plus Chat/Terminal toggles, Attention Queue popover, Command Palette (`⌘K`), theme toggle, Admin, and Account/Preferences popover. Clicking the top drawer icon (`⌘B`) slides out the full `Sidebar` (workspaces, runner status, active swarms, threads, and budget meter).
2. **Persistent Agent Chat Pane (`AgentChatPanel.tsx`)**: Stays visible alongside any main stage view with an inline Project & Conversation switcher in its header and a quick Diffs pill whenever files have changed.
3. **Swappable Main Stage**: Driven by `activeView` (`"preview" | "source" | "diffs" | "swarm" | "admin"`), defaulting to **Live Preview**:
   - **Live Preview (`components/preview/`)**: Single 44px browser toolbar centered around **Point-to-Prompt** DOM selection, unified `:port` + path bar, responsive viewport toggles, early boot-crash banner with 1-click *"Fix with Agent"*, and an overflow tools menu (`⋯`) for managed dev server start/stop, Console logs, side-by-side compare, shareable links, and WebRTC desktop streams (`LinuxDesktopView.tsx` / `AddNodeDrawer.tsx`).
   - **Source IDE (`components/editor/`)**: Workspace/worktree file tree (`FileTree.tsx`), multi-tab Monaco editor (`SourceIdeView.tsx`), and `Cmd/Ctrl+K` inline AI edit popover (`InlineAiEditPopover.tsx`).
   - **Diffs Review (`components/diffs/`)**: Unified and block-level diff reviewer (`BlockDiffReviewer.tsx`) with per-hunk actions (`stage`, `unstage`, `revert`, `accept_to_target`) and edit provenance attributions (`GET .../git/provenance`).
   - **Swarm Suite (`components/swarm/`)**: Organized into three focused sub-tabs:
     - **Board (`SwarmTicketBoard.tsx`)**: 4-column Kanban (`Queued`, `In Progress`, `In Review (PR)`, `Ready / Merged`) with intelligence/model badges, nested single-function checklists, live atomic PR line-count guardrails (`<300 LOC` green / `300–500` amber / `>500` red), per-swarm **Merge Policy** toggle (`Human Merges` vs `Lead Auto-Merge`), and 1-click `Diff` / `Merge PR` actions.
     - **Agents (`AgentWorktreeCard.tsx` + `SwarmBoard.tsx`)**: Live worktree hierarchy cards (with inline approvals, diff stats, and 1-click Diffs/Preview/Terminal/`vscode://` handoff) alongside the real-time Swarm Activity Board.
     - **Spec & Planning (`TaskDependencyGraph.tsx` + `SwarmSkillEditor.tsx`)**: Swarm goal/acceptance criteria, SVG task dependency graph, File-Collision Radar, and a live Markdown editor for refining agent planning skills (`GET/POST /v1/skills`).
     - **Sticky Bottom Bar (`SwarmCommandBar.tsx`)**: Broadcast instructions to all swarm agents or `@AgentName` to steer a single worktree thread (`queue` or `steer` delivery).
   - **Admin Console (`components/admin/`)**: Role-gated (`tenant_admin` / `group_admin`) panels for groups/policies, budgets, model tiers/BYOK providers, and org memory notes.
4. **Bottom Terminal Drawer (`TerminalDrawer.tsx`)**: Collapsible multi-tab xterm.js drawer bound to either the shared workspace root or an active agent's git worktree, displaying live OSC command-state pills (`working`, `blocked`, `done`).

### 3.2 Directory Structure
```text
src/
├── App.tsx                  # Root shell composition, modals, keyboard shortcuts
├── main.tsx                 # React 19 entry point + CSS imports
├── config/brand.ts          # White-label title, proxy target & default URL resolution
├── styles/
│   ├── tokens.css           # Semantic CSS custom properties (Studio Paper & Obsidian Dark)
│   └── global.css           # Unified tactile controls (.studio-card, .studio-btn*, pills)
├── state/store.tsx          # WorkbenchProvider (global entities, SSE wiring, inbox, toasts)
├── lib/
│   ├── types.ts             # Shared TypeScript interfaces matching the v1 API contract
│   ├── api.ts               # CoderApiClient (all REST methods + proxy URL resolvers)
│   ├── sse.ts               # Reconnectable fetch-based SSE client with Bearer auth & replay
│   ├── events.ts            # Stream event reducer (deltas, tool calls, pending approvals)
│   ├── monaco.ts            # Monaco theme registration synced with UI color theme
│   ├── format.ts            # Currency, relative time, tier sorting & RBAC helpers
│   ├── chime.ts             # Optional Web Audio notification chime on attention events
│   └── devTelemetry.ts      # Dev-mode error/feedback ring buffer
└── components/
    ├── shell/               # WorkbenchShell, Sidebar, ResizeHandle
    ├── chat/                # AgentChatPanel, EventTimeline, Composer, ApprovalHoldCard, PlanProgressBar
    ├── swarm/               # SwarmSuiteView, SwarmTicketBoard, SwarmSkillEditor, AgentWorktreeCard, ...
    ├── editor/              # SourceIdeView, FileTree, InlineAiEditPopover
    ├── diffs/               # DiffsReviewView, BlockDiffReviewer
    ├── preview/             # LivePreviewView, AddNodeDrawer, LinuxDesktopView
    ├── terminal/            # TerminalDrawer (xterm.js + PTY WS)
    └── admin/               # AdminConsoleView, BudgetsPanel, GroupsPolicyPanel, TiersByokPanel, RulesMemoryPanel
```

---

## 4. State Management & Real-Time Streaming Lifecycle

All cross-view state lives in `WorkbenchProvider` ([src/state/store.tsx](../src/state/store.tsx)). Upon login (`connect()`), the client performs a parallel bootstrap fetch (`GET /v1/me`, `/v1/agent-profiles`, `/v1/runners`, `/v1/workspaces`, `/v1/swarms`, per-workspace threads, and preview ports), then hands live updates over to **two independent SSE connections**:

1. **Global Cluster & Sidebar Stream (`GET /v1/events/sidebar`)** — Owned by `store.tsx`:
   - Receives an initial `event: snapshot` frame to sync threads, swarms, and runners.
   - Receives incremental `event: state` frames for runner online/offline transitions, preview port discovery, terminal OSC status badges, new Swarm Board messages, and thread state changes (`idle`, `working`, `waiting_approval`, `completed`, `failed`, `budget_blocked`).
   - Automatically hydrates pending approval details, computes the top-bar **Attention Inbox**, and triggers optional audio chimes when a thread needs human input.
2. **Active Thread Event Stream (`GET /v1/threads/{id}/events/stream?after_seq=N`)** — Owned by `AgentChatPanel.tsx`:
   - Uses a custom `fetch`-based SSE parser ([src/lib/sse.ts](../src/lib/sse.ts)) rather than browser `EventSource` so it can send `Authorization: Bearer <token>` headers cleanly.
   - Tracks the highest durable `seq` ID and passes `?after_seq=<lastSeq>` automatically on reconnect with exponential backoff (800 ms → cap), ensuring zero missed events across network drops.

```mermaid
sequenceDiagram
    actor User
    participant UI as AgentChatPanel / Store
    participant API as Control Plane REST (/v1/*)
    participant SSE as Control Plane SSE Streams

    User->>UI: Send prompt (or steer running agent)
    UI->>API: POST /v1/threads/{id}/runs (Idempotency-Key + Bearer)
    API-->>UI: 202 Accepted { run_id, session_id }

    par Active Thread Stream
        SSE-->>UI: assistant_delta (ephemeral streaming tokens)
        SSE-->>UI: tool_intent / tool_started / tool_output
        SSE-->>UI: approval_requested (durable seq=42)
    and Global Sidebar Stream
        SSE-->>UI: state { thread_id, state: "waiting_approval", pending_approval_count: 1 }
    end

    UI->>User: Render ApprovalHoldCard + Inbox badge
    User->>UI: Click Approve / Allow Always / Deny
    UI->>API: POST /v1/runs/{run_id}/approvals (Idempotency-Key)
    API-->>UI: 200 OK { saved_rules? }

    SSE-->>UI: approval_resolved -> tool_result -> run_finished (seq=49)
    SSE-->>UI: state { thread_id, state: "completed" }
    UI->>API: GET /v1/workspaces/{ws}/git/diff-stat?thread_id={id}
    API-->>UI: { files, total_added, total_removed }
    UI->>User: Update Kanban Atomic PR badge & enable 1-click Merge PR
```

---

## 5. External Backend Interface Contract (4 Channels)

The frontend interacts with the backend exclusively through the four protocol contracts below. No backend implementation assumptions leak into the UI.

### 5.1 Interface A — Authenticated REST JSON (`/v1/*`)
Every request carries `Authorization: Bearer <token>` and expects JSON responses with `Cache-Control: no-store`. Mutating actions that could be retried (`startThreadRun`, `submitApprovals`) include an `Idempotency-Key` header.

| Domain | Endpoints Consumed by `CoderApiClient` | Notes & Error Semantics |
| :--- | :--- | :--- |
| **Identity & Catalog** | `GET /v1/me` · `GET /v1/agent-profiles` · `GET/POST /v1/skills` | Returns user, role, tenant, allowed model tiers, budget usage, portable agent profiles, and versioned planning skills |
| **Runners & Workspaces** | `GET/POST /v1/runners` · `GET/POST /v1/workspaces` | `503` signals offline runner; UI disables live git/terminal/preview actions gracefully |
| **Files & Uploads** | `GET/PUT /v1/workspaces/{ws}/files` · `POST /v1/workspaces/{ws}/uploads` | Optional `?thread_id=` scopes file reads/writes to an agent's isolated git worktree |
| **Git, Hunks & Merge** | `GET .../git/status`, `diff`, `diff-stat`, `provenance` · `POST .../git/hunk` · `POST .../threads/{id}/merge` | `409 Conflict` is explicitly allowed (`allowStatuses: [409]`) and rendered inline with conflicting file paths |
| **Threads, Runs & Approvals** | `GET/POST /v1/workspaces/{ws}/threads` · `POST /v1/threads/{id}/runs` · `GET /v1/threads/{id}/events` · `POST /v1/runs/{id}/approvals` · `POST /v1/runs/{id}/abort` · `GET/DELETE /v1/approval-rules` | `402` triggers budget-blocked UI state; `403` displays policy/tier restriction; `delivery: "queue" \| "steer"` |
| **Swarms** | `GET/POST /v1/swarms` · `GET/PATCH /v1/swarms/{id}` · `GET .../collisions` · `POST .../agents`, `broadcast`, `messages` | Manages tickets, PR statuses, `merge_policy` (`human_only \| lead_auto_merge`), file-collision radar, and board feed |
| **Live Preview Control** | `GET .../ports` · `POST .../preview-token` · `POST .../(threads/{id}/)preview/start\|stop` | Discovers active dev ports, starts/stops per-worktree preview processes, and mints short-lived preview tokens |
| **Admin Governance** | `GET/PATCH /v1/admin/tenant` · `GET/POST /v1/admin/groups` · `GET/POST /v1/admin/tiers` · `GET/POST /v1/admin/budgets` · `GET/POST /v1/admin/byok-providers` · `GET /v1/admin/usage/summary` · `GET/POST /v1/admin/memory` | Visible only when `me.user.role` is `tenant_admin` or `group_admin` |

### 5.2 Interface B — Server-Sent Events (SSE)
- **Endpoints:**
  - `GET /v1/events/sidebar` (cluster-wide state + swarm board updates)
  - `GET /v1/threads/{thread_id}/events/stream?after_seq=<n>` (per-thread streaming transcript)
- **Client Expectations:**
  - Server emits standard `event:`, `id:`, and `data:` SSE lines plus `: keepalive` comment frames.
  - Durable events include monotonic numeric `seq` values (mirrored in `id:`); ephemeral streaming chunks (`assistant_delta`, `tool_output`) omit `seq` so reconnect replay never duplicates partial streams.

### 5.3 Interface C — Interactive Terminal WebSocket (PTY)
- **Endpoint:** `WS /v1/workspaces/{ws}/terminals/{pty_id}?thread_id=<optional>`
- **Framing Contract:**
  - **Server → Client:** Raw binary (`ArrayBuffer`) or UTF-8 terminal output written directly to xterm.js (including initial scrollback replay on reconnect).
  - **Client → Server (Input):** UTF-8 encoded keystrokes sent as binary frames (`Uint8Array`).
  - **Client → Server (Control):** JSON text frame for terminal resize: `{"resize":{"cols":120,"rows":36}}`.
- **Auth Handling:** Because browser `WebSocket` APIs cannot attach custom `Authorization` headers directly, when running through the Vite/edge same-origin proxy (`shouldUseLocalProxy()`), the client appends `?access_token=<token>` and the proxy lifts it into an `Authorization: Bearer <token>` header during the WS upgrade handshake.

### 5.4 Interface D — Same-Origin Live Preview Proxy & Runtime Bridge
Live Preview enables **Click-to-Prompt DOM inspection** and **instant runtime crash capture** inside an `<iframe>` without cross-origin restrictions:

```mermaid
flowchart LR
    UI["LivePreviewView (Parent Frame)"]
    Mint["1. POST /v1/workspaces/{ws}/preview-token"]
    Proxy["2. Same-Origin Proxy (/v1/workspaces/{ws}/preview/{port}/?pt=...)"]
    App["3. Target App inside Iframe (Same Origin + HMR WS)"]
    Bridge["4. Runtime Console & Crash Bridge"]

    UI -->|"Bearer Auth"| Mint
    Mint -->|"Returns short-lived preview_url + ?pt= token"| UI
    UI -->|"Sets iframe src (exchanges ?pt= for HttpOnly cookie)"| Proxy
    Proxy <-->|"HTTP + Dev HMR WebSocket"| App
    App -->|"DOM hover/click inspection (same-origin)"| UI
    App -->|"window.postMessage(__workbench_preview_console)"| Bridge
    Bridge -->|"Console Drawer + Crash Banner -> Fix with Agent"| UI
```

- **Same-Origin Routing (`shouldUseLocalProxy()`):** Automatically routes preview iframes and PTY WebSockets through the frontend's own origin when deployed behind a reverse proxy or running locally via Vite ([vite.config.ts](../vite.config.ts)).
- **Crash & Console Protocol:** The preview iframe communicates early boot/runtime errors to the parent window via `window.postMessage({ type: "__workbench_preview_console", level: "error" | "warn" | "log" | "nav", message: "..." })`. Errors surface immediately in both the console drawer and a top **Preview Crash Banner** offering a 1-click **"Fix with \<agent\>"** prompt action.

---

## 6. Design System, Theming & White-Labeling

### 6.1 Dual-Theme Token Architecture
All 35+ frontend components consume semantic CSS custom properties defined in [src/styles/tokens.css](../src/styles/tokens.css) and tactile primitives in [src/styles/global.css](../src/styles/global.css):
- **Studio Paper (Light — Default):** Warm cream canvas (`--bg-canvas`), deep cobalt ink borders (`--border-ink`), periwinkle tactile offset shadows on `.studio-card` / `.studio-btn*`, electric cobalt active states, tangerine primary CTAs, and lilac frontier-tier badges.
- **Obsidian Dark (`[data-theme="dark"]`):** High-contrast dark palette toggled live from the top bar and persisted in `localStorage` (`workbench.theme`).
- **Third-Party Sync:** Theme toggles dynamically synchronize both **Monaco Editor** (`workbench-paper` ↔ `workbench-obsidian` in [src/lib/monaco.ts](../src/lib/monaco.ts)) and **xterm.js** (`STUDIO_PAPER_TERM_THEME` ↔ `GHOSTTY_OBSIDIAN_THEME` in [src/components/terminal/TerminalDrawer.tsx](../src/components/terminal/TerminalDrawer.tsx)).

### 6.2 White-Labeling & Environment Configuration
The frontend codebase contains zero hardcoded vendor names. Branding and endpoints are configured strictly via environment variables (see [.env.example](../.env.example) and [src/config/brand.ts](../src/config/brand.ts)):

| Variable | Purpose | Default Behavior |
| :--- | :--- | :--- |
| `VITE_APP_NAME` | Custom product name override | Falls back to authenticated `tenant.name`, then `"Workbench"` |
| `VITE_DEFAULT_SERVER_URL` | Pre-filled API URL in AuthGate | Same-origin when deployed remotely; `http://127.0.0.1:8080` on localhost |
| `VITE_DEV_PROXY_TARGET` | Upstream target for Vite dev/preview proxy | `http://127.0.0.1:8080` |
| `VITE_LINUX_DESKTOP_WEBRTC_URL` | Optional WebRTC stream URL for Linux Desktop tab | Hidden / unconfigured if empty |

---

## 7. Partner Development & Extension Guidelines

### 7.1 Local Setup & Verification
```bash
cd coder-ui
npm install

# Point proxy at any compatible Control Plane API instance
VITE_DEV_PROXY_TARGET=http://127.0.0.1:8080 npm run dev

# Verification checks before opening a PR
npm run typecheck   # tsc --noEmit
npm run build       # tsc -b && vite build
```

### 7.2 Clean Extension Seams for Ancoda Engineers
1. **Adding New API Capabilities:** Define strict request/response interfaces in [src/lib/types.ts](../src/lib/types.ts), add a typed method on `CoderApiClient` ([src/lib/api.ts](../src/lib/api.ts)), and consume via `useWorkbench().api`. Avoid raw `fetch()` calls inside components so Bearer auth, error normalization (`ApiError`), and proxy resolution stay consistent.
2. **Adding New Feature Views or Swarm Sub-Tabs:** Register a new `PrimaryView` key in `types.ts`, add its nav trigger in `WorkbenchShell.tsx`, and mount the view in `App.tsx`. Reuse `.studio-card`, `.studio-btn*`, and semantic `var(--*)` tokens so both Light and Dark themes work out of the box.
3. **Desktop Embedding (Electron / Tauri):** Because all state relies only on standard `fetch`, WebSockets, and `localStorage` — and because `CoderApiClient` cleanly supports either direct remote URLs or same-origin local proxies — the compiled `dist/` bundle drops directly into a desktop webview without code changes.
