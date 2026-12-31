# Code map

Moved out of the repo's [AGENTS.md](../AGENTS.md) so agents do not load it on every
session. Update it when a file listed here is added, renamed, removed or changes its job.

```
packages/                  npm workspaces (see packages/core/IPC_API_MAP.md)
├── core/src/              ALL business logic; no electron / react / next (test/core-boundary)
│   ├── service.ts         createCore(): THE handler table (channel → fn) every transport exposes;
│   │                      validates input, takes task ids only, builds agent commands itself
│   ├── client.ts          createBridge(transport): the frontend API (window.vibeflow) — types-only imports
│   ├── ws-transport.ts    BridgeTransport over the WebSocket protocol (browser + TUI) — types-only
│   ├── local-transport.ts BridgeTransport calling the handler table in-process (TUI as host)
│   ├── web-server.ts      HTTP static + WebSocket; loopback, token→cookie, Origin/Host checks
│   ├── lock.ts            <userData>/core.lock (pid, port, token; 0600): one host per machine
│   ├── launch.ts          agent launch-command assembly (was renderer/lib/claude.ts) — types-only
│   ├── effort.ts          effort levels + per-model allowed/clamp rules — no imports (renderer-safe)
│   ├── agent-models.ts    model catalog: claude-models.ts / codex-models.ts handshakes, cached in memory
│   ├── session-backend.ts SessionBackend interface; sessions.ts picks tmux or pty
│   ├── pty.ts / tmux-backend.ts  PtyBackend (node-pty, dies with core) / TmuxBackend (-L vibeflow, outlives it)
│   ├── events.ts          EventSink + EventBus (every event fans out to every frontend)
│   ├── platform.ts        PlatformServices: userData dir, source root, CLI entry, open, folder dialog (folder-dialog.ts)
│   ├── json-store.ts      JsonStore: electron-store-compatible JSON file, atomic writes
│   ├── store.ts           VibeFlowState, Task, board mutators (LAZY init)
│   ├── tasks.ts           create / update a card (UI and CLI share it)
│   ├── git.ts             git via child_process: info / worktree / diff / commit+push
│   ├── commit-diff.ts     diff by commit: a running card's base..HEAD, a done card's commits (base, then gh)
│   ├── library-builtins.ts shipped skills → every user's library (sync at host start, restore)
│   ├── github.ts          Issues & PRs view: account-wide GitHub search via `gh`, card ↔ Issue/PR links
│   ├── progress.ts        pure reducers: agent transcript lines → todos, token usage, activity (incl. usage limits), notifications
│   ├── status-keys.ts / status-tags.ts  reserved status tags (`status:<key>`) and the one status writer
│   ├── heartbeat.ts / quota-probe.ts  per-card usage-limit timers and the provider probe
│   ├── release.ts / report.ts  release slots and order; batch reports (table, narrative, retention)
│   ├── progress-tracker.ts finds and tails each running card's transcripts + hook events
│   ├── canvas.ts / canvas-engine.ts / canvas-store.ts  the factory (工廠): types and rules, the step engine, its own state file
│   ├── canvas-roles.ts / roles.ts / canvas-stages.ts  who does what in the factory: role settings, their texts, a large order's roles and batches
│   ├── cloud-session.ts   opens and tells Claude / Codex cloud sessions, picks an environment, finds the PR
│   ├── remote/            手機遠端, the computer's side: gateway.ts (the only commands a phone has), snapshot.ts (the only fields it sees), session / relay-client / store; phone.ts and protocol.ts are the phone's side and renderer-safe
│   └── artifacts.ts, decisions.ts, recent-projects.ts, library.ts, subagents.ts, …
├── core/builtin-roles/    role and method texts of the factory, adapted from an MIT project (LICENSE-BMAD, SOURCES.md)
├── core/builtin-skills/   skills VibeFlow ships (copied to dist/builtin-skills by build:npm)
├── agent-server/src/     the Agent Server: goals, chats, schedules, memory (own handler table; core never imports it)
├── cli/src/               `vibeflow` command: main.ts (dispatch), host.ts (lock+core+server),
│                          agent-host.ts (Agent Server ↔ core), agent-phone.ts, agent-command.ts,
│                          autostart.ts, remote.ts (client of a running host), doctor.ts, task-command.ts
├── tui/src/index.ts       Ink board; Enter = tmux attach, or pty passthrough (Ctrl+] back)
│   └── task-form.ts       n / e: the new-task and edit-task forms (Web UI fields; description in $EDITOR)
├── mobile/                the phone's PWA (own build: scripts/build-mobile.mjs)
├── relay/                 Cloudflare Worker + Durable Objects joining a computer and its phones; reads no content
└── web/                   placeholder — the Web UI is still /renderer

renderer/                  Next.js app (Pages Router)
├── pages/
│   ├── _app.tsx           imports xterm CSS + globals.css; installs the WebSocket bridge
│   └── home.tsx           container: loads state, owns dialogs, wires the board
├── components/
│   ├── kanban-board.tsx   the board page and the workspace page (both stay mounted; `view` picks one)
│   ├── task-terminal.tsx  xterm terminal (dynamic import, client-only)
│   ├── new-task-dialog.tsx popup create dialog: per-task project picker + git detect + create
│   ├── task-form-layout.tsx create/edit frame: content column + property sidebar (fits half height)
│   ├── github-view.tsx    Issues & PRs view (top pane): cards, detail drawer, convert to Backlog
│   ├── project-folder-picker.tsx recent-projects select + typed path; flags lost paths
│   ├── task-workspace-panel.tsx  a running card's workspace: terminal + task/artifacts/diff
│   ├── done-task-sheet.tsx a done card's sheet from the board: description + outcome, usage, Git diff by commit
│   ├── diff-file.tsx      shared diff pieces: file viewer, modal, layout toggles, entry row
│   ├── commit-diff.tsx    the Git diff tab grouped by commit (running) and a done card's commit view
│   ├── workspace-task-rail.tsx   the workspace page's foldable list: running cards, then Backlog (drag up to start)
│   ├── resume-summary.tsx        one line above a running card's terminal: its state and the reason behind it
│   ├── backlog-task-pane.tsx     a Backlog card picked in the workspace: its content, 編輯 and 開始
│   ├── canvas/                   the factory page: task box, lists, the one task drawer, flow settings
│   ├── habitat/                  the Agent 棲地 page (experimental): rooms and agents, the open conversation, the scene
│   └── ui/button.tsx      shadcn button
├── lib/
│   ├── types.ts           re-exports domain types FROM core (single source of truth)
│   ├── api.ts             bridge-safe wrappers over window.vibeflow
│   ├── web-bridge.ts      window.vibeflow over a WebSocket to the core that served the page
│   ├── claude.ts          re-export of core's launch.ts (pure display helpers)
│   ├── card-state.ts      a running card's state (running / background / stuck / quota / stopped); the one place UI reads activity
│   ├── seen-stops.ts      per-viewer record of which stops the person has looked at (unread)
│   └── utils.ts           cn()
├── styles/globals.css     Tailwind v4 + shadcn design tokens (dark theme)
└── preload.d.ts           declares window.vibeflow (core's VibeFlowApi)

e2e/web.e2e.mjs            Playwright: the Web UI's main flow against a real host
e2e/mobile.e2e.mjs         Playwright: a phone, the relay in workerd and a real host together
test/                      node --test suites (test/README.md maps each suite to its target)

docs/                      everything that is not code (index: docs/README.md)
├── DESIGN.md              design-system reference the renderer tokens come from
├── plans/                 past feature plans/specs, kept as decision records
└── features/<slug>/       spec.md + plan.md for feature work
```
