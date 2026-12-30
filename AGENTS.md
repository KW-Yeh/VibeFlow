# AGENTS.md — VibeFlow

Project-specific playbook. Extends the global autonomous workflow with this repo's
stack, commands, conventions, and Definition of Done.

VibeFlow is a local-first, intent-driven **kanban** for coding agents: it pairs the
Claude Code / Codex CLI with **Git worktree** isolation so each card runs in its own
branch + worktree, with a live terminal. One UI-free core (`packages/core`) serves
two frontends: the local **Web UI** (`vibeflow`, distributed via npm) and the
**TUI** (`vibeflow tui`). The former Electron desktop app has been removed; core
still reads its data directory and store file, so existing boards carry over. The board can host **multiple projects at once** —
the project folder is chosen **per task** at creation time (there is no global
"current project").

---

## Tech stack

- **Core**: `packages/core` — plain Node, runs from source with `--experimental-strip-types`
- **Host**: `vibeflow` CLI (`packages/cli`: instance lock + HTTP/WebSocket server via `ws`)
- **TUI**: Ink 7 (`packages/tui`), no JSX — `React.createElement`
- **Sessions**: tmux (`tmux -L vibeflow`, sessions outlive core) or `node-pty` (Windows / no tmux)
- **Renderer**: Next.js 16 (Pages Router) + React 19 + TypeScript, static export (`output: 'export'`)
- **Styling**: Tailwind CSS v4 + shadcn/ui foundation (`cn`, `Button`, design tokens, `components.json`)
- **Kanban DnD**: native HTML5 drag from the card's grip (`renderer/lib/board-moves.ts` holds the allowed moves); `@hello-pangea/dnd` is an unused leftover in `package.json`
- **Terminal**: `@xterm/xterm` + `@xterm/addon-fit` (renderer) ↔ WebSocket ↔ core (`node-pty`, native)
- **Persistence**: core's own `JsonStore` (`packages/core/src/json-store.ts`) — same `vibeflow-state.json` the former Electron app's electron-store wrote
- **Diff viewer**: `react-diff-viewer-continued`
- **Diagrams**: `mermaid` — lazy-loaded, `mermaid` markdown fences only
- **Icons**: `lucide-react`
- **Package manager**: npm

---

## Commands

| Task | Command | Notes |
|---|---|---|
| One-click start | `./start.command` / `start.cmd` | macOS/Linux / Windows; a double-click works for both. Same steps: `npm ci` only when `package-lock.json` is newer than the last install, then `npm run build:web` and `npm start` (extra args pass through). |
| Web UI from source | `npm start` | Builds `app/` once if missing, then runs the `vibeflow` CLI from source (`npm start -- tui`, `npm start -- --profile dev --no-open`). |
| Any CLI command | `npm run vibeflow -- <command>` | `status`, `stop`, `shutdown`, `open <path>`, `doctor`, `update`, `tui`, `task …`, `tag …`, `release …`, `report …`, `agent …`, `autostart …` — see `vibeflow --help` |
| Build Web UI | `npm run build:web` | Static export of the renderer into `app/` (what `vibeflow` serves). `-- --webpack` on restricted runners. |
| Build npm package | `npm run build:npm` | esbuild bundle of core+cli+tui + the Web UI into `dist-npm/`; then `npm pack ./dist-npm`. Never `npm publish` locally — CI publishes with provenance. |
| E2E | `npm run test:e2e` | One file at a time, so slow runners do not start every browser at once. Playwright (playwright-core, the installed Edge/Chrome) drives the Web UI against a real host with a fake agent. Needs `npm run build:web` first. |
| Phone app (手機遠端) | `npm run build:mobile`; `npm run relay:setup` / `npm run relay:deploy` | The app the relay serves, into `dist-mobile/`; the other two deploy it and the relay to the user's own Cloudflare account, so only on the user's word (`docs/features/mobile-remote/setup.md`). `-- --dry-run` checks without deploying |
| Doctor | `npm run doctor` | Environment checks; `-- --skip agents` where no agent CLI is installed |
| Update npm install | `vibeflow update` | Only from the globally installed npm package; installs its `@latest` release and asks the user to restart a running host. Source, npx, and local installs are refused. |
| Create task via CLI | `npm run vibeflow -- task create --project <path> --title <text> --prompt <text> --profile dev` | Creates a board card plus git branch/worktree; use `--profile dev` for the dev store and omit it for the default store. `--help` lists every option |
| Typecheck (core) | `npx tsc --noEmit -p tsconfig.json` | Checks `packages/*/src/**/*.ts` |
| Typecheck (renderer) | `npx tsc --noEmit -p renderer/tsconfig.json` | Delete stale `renderer/.next` first if you see duplicate-type errors |
| Tests | `npm test` | `scripts/run-tests.mjs`: `node --test` over `test/**/*.test.mjs` with TS type-stripping (set through NODE_OPTIONS so Windows cmd works too), so tests import `packages/*/src/*.ts` directly. Headless — no browser, no host. |
| One test file | `node scripts/run-tests.mjs ./test/git.test.mjs` | Same harness, single file — use while iterating |
| Renderer build only | `cd renderer && NODE_ENV=production npx next build` | Same output as `npm run build:web` (`../app`). Uses the default Turbopack compiler for local development. |
| Renderer build only (restricted runner) | `npm run build:renderer:webpack` | Same renderer build but forces `next build --webpack`; use this in Codex sandbox, Docker, or CI when Turbopack IPC / port binding is blocked. |

There is **no linter configured** (no ESLint/Biome/Prettier). Do not invent one unless
asked. "Lint" in the global playbook maps to **typecheck** here.

There **is** a test runner: `npm test` drives Node's built-in `node --test` (no
Jest/Vitest). Run it for any change under `packages/core/` — that is where the existing
coverage lives. See "Runtime verification" below for what belongs in a test versus what
has to be checked in the live app.

### Board CLI, night shift, masters and launches

Details live in [docs/cli-reference.md](docs/cli-reference.md) (CLI flags, tags, status
tags and the night shift, master cards, `task send` / mailbox, artifacts, what a launch
sends, the launch environment). The invariants to keep when changing that code:

- Values read from a `JsonStore` are shared and frozen; copy before changing them. The store
  watcher skips a revision already broadcast, so a write that emits nothing still reaches every frontend.
- Every board write goes through `writeBoard` / `setBoard`, never `store.set('board', …)`
  (it strips tags from Done).
- A `backlog` card is provisioned at first launch (`ensureProvisioned`), never at creation;
  `--status in_progress|done` provisions at creation and does not auto-launch.
- `task update` edits text, column and master only — never branch, worktree or project path.
- Status tags: code reads the id `status:<key>`, never the name; `setTaskStatus` is the only writer.
  `settings.autonomous` is read through `resolveAutonomousSettings` only.
- **Every git operation checks `isMasterTask` first** (`gitWorktree()` in `service.ts`).
- `start` / `list` / `show` / `send` / `dispatch` need the running host (`HOST_NOT_RUNNING` otherwise);
  `create` / `update` / `tag` / `status` / `report` write the store directly.
- **Everything handed to an agent goes through `mailbox.ts`**, a person's keys included; a
  message is never sent along with an unsent draft.
- The launch environment (`boardEnv` in `launch.ts`) exports `VIBEFLOW_TASK_ID`,
  `VIBEFLOW_STORE_DIR`, `VIBEFLOW_CLI` / `VIBEFLOW_CLI_LOADER`, `VIBEFLOW_ARTIFACTS_DIR`, …;
  `VIBEFLOW_CLI` absent = the board is read-only, and card-writing code must degrade.
- Library skills reach cards as a session-only plugin (`--plugin-dir`), except those the
  user's own `~/.claude/skills` already holds (`SKILL_CONTRACTS` in `library.ts`); Codex gets
  `CODEX_HOME=<library>/codex-home` and also reads `~/.agents/skills` by itself, which
  likewise keeps a same-name Library copy out. Artifact instructions are never injected.

## Project structure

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

---

## Docs

- **The repo root holds only entry points**: `README.md` (users), `AGENTS.md` /
  `CLAUDE.md` (agents), `LICENSE`. Every other document goes under `docs/` —
  do not add `*_PLAN.md` or spec files at the root.
- **New feature work**: `docs/features/<slug>/spec.md` and `plan.md`, one
  directory per feature. Keep updating the same directory while the feature
  evolves.
- **`docs/plans/` is history.** Those plans predate `docs/features/` and several
  describe the Electron app; the status note at the top of each says what is
  still true. The code and this file win when they disagree.
- **`docs/feature-map.md` is live**: every user-facing path (entry → action →
  expected) in the Web UI, TUI and CLI, with its spec and components. Before
  designing or changing a screen, find its paths there and walk them in the dev
  Web UI first. A change that adds, renames or moves an entry point updates the
  map in the same change.
- **`docs/DESIGN.md` is live**: `renderer/styles/globals.css` derives its tokens
  from it and `test/ui-consistency.test.mjs` enforces its radius ladder.
- Docs that sit next to code stay there: `packages/core/IPC_API_MAP.md` (update it
  with the handler table) and `test/README.md` (update it when adding a suite).
- Add every new document to `docs/README.md`.

---

## Architecture & conventions

- **Frontends reach core only through the handler table.** Add a feature in this order:
  1. Logic in `packages/core/src/*.ts` (anything host-specific goes through `PlatformServices`).
  2. A `'ns:action'` entry in the handler table in `service.ts`. Validate every
     argument (`requireTask`, `str`, `obj`, …) — the same table is reachable over
     the WebSocket. Take task ids, never paths or commands; a path is acceptable
     only where no task exists yet (project picking).
  3. Method on the object in `client.ts` (typed). The browser and the TUI both
     get it from there.
  4. Wrapper in `renderer/lib/api.ts` (must no-op / return null when the bridge is absent).
  5. Use it from a component via `lib/api`.
  Host-only channels (`host:shutdown`, `host:info`) live in
  `packages/cli/src/host.ts`. Update `packages/core/IPC_API_MAP.md` when the table changes.
- **Events go on the bus.** Emit with `bus.emit(channel, payload)` (or `bus.sink()`
  for helpers written against a single `EventSink`); every connected frontend gets it.
- **Core never builds a UI concept or reads one**: no selected tab, no expanded card.
  The frontend sends intents (`pty:start` with `launch: { resume, includeTaskPrompt }`),
  and core resolves cwd and command from the task.
- **Single source of truth for types**: domain types live in `packages/core/src/*.ts`;
  `renderer/lib/types.ts` re-exports them with `export type` (erased at build).
  The renderer imports core at runtime only from the types-only modules
  (`launch.ts`, `client.ts`, `ws-transport.ts`, `effort.ts`, …); `test/core-boundary` enforces it.
  Don't duplicate type definitions.
- **Erasable TypeScript only in `packages/`**: Node runs it with
  `--experimental-strip-types`, so no enums, namespaces or constructor parameter
  properties (`test/core-boundary` enforces it).
- **The store must be constructed lazily** (`getStore()` in `store.ts`), never
  at import time — it binds to `PlatformServices.userDataDir()`, which the host
  registers at startup from `--profile` / `--store-path`. Eager construction binds
  the wrong path. (This was a real bug.)
- **Provisioning at launch**: a card's branch + worktree are created by
  `ensureProvisioned` in `service.ts` when `pty:start` carries a launch intent, or
  when an In Progress card opens an extra terminal without a worktree — never
  at creation (except non-backlog CLI cards), so the branch starts from the base
  as it is when work starts. Both
  paths stamp `provisionedAt`; use it, not `launchedAt` (= the agent ran, which
  drives auto-resume), to ask whether a card ever had a branch. A failed
  attempt puts the card back in Backlog with `launchedAt` cleared and the reason
  in `launchError`. A shell `pty:start` on an unprovisioned card is refused rather
  than falling back to the project checkout. Attachments of an unprovisioned card
  live in `<workspace>/.attachments/<taskId>/` (`taskAttachmentStagingPath`).
  npm dependencies are installed from the worktree's own lockfile (`worktree-deps.ts`), never copied
  from the main checkout; `dependencies: { status: 'pending' }` on the card or factory task keeps every
  session waiting and survives a host that ended mid-install. Remove a worktree only after `cancelInstall`.
  An `inPlace` card runs in the user's own folder: `gitWorktree()` returns nothing
  for it, and nothing that tears a card down may remove or rewrite that folder.
- **Column names shown to people come from `column-labels.ts`** (待辦 / 進行中 /
  已完成), in the Web UI, TUI, reports and messages alike; column ids stay English in
  data, the CLI's JSON and its flags. Jira's own column names are external data and stay as Jira has them.
- **The store is v7** (`STATE_VERSION`): `release`, `batches`, `reports` are added
  by field in `migrateStore`, and a board that still has an `inventory` column (v5,
  or rewritten by a v5 binary) has its cards moved to the head of Backlog —
  準備開工 kept, the inventory statuses and limit waits dropped, the person's inventory
  context appended to the description. v7 removed the Agent page (`retireAgentCrew`):
  members, pipelines, retros, skin cards and `<store>/agents|skins|skin-cards|pipeline/`
  go; a card a member or pipeline was running stays with a line saying so. Read a board
  through `normalizeBoard` and iterate `COLUMN_IDS`, never a hard-coded column list.
- **Appearance**: see [architecture notes](docs/architecture-notes.md); `settings.appearance` is written only by `appearance:*` handlers.
- **Only Backlog cards are editable** (`vibeflow:updateTask` refuses others; the
  CLI's `task update` is the exception). Editing a Backlog card's project, base or
  branch only rewrites the store; one that already has a clean worktree gives it
  (and its local branch) up, one with changes is refused.
- **The factory (工廠, `canvas` in code) is the page VibeFlow opens on; the board and the
  workspace are kept as fallbacks** until the conditions in `docs/features/factory-first/spec.md`
  are met, so new work goes into the factory and the board only gets fixes.
- **The factory is not the board** (specs: `docs/features/agent-canvas/`,
  `docs/features/factory-autopilot/`, `docs/features/factory-first/`; the last one wins).
  How its sessions end, come back and are told things: [architecture notes](docs/architecture-notes.md). Its state is
  `<userData>/canvas-state.json` + `<userData>/canvas/` (`canvas-store.ts`), driven by
  `canvas-engine.ts`; the board's store never reads it, and canvas tasks never appear on the
  board, in the workspace or in the board's attention list (the renderer builds the canvas's
  decision bar itself in `lib/canvas-view.ts`). Sessions are keyed `canvas_r_<id>` (`_<n>` for
  a large order's later roles: ask `researchSessionKey(research)`, never build it) /
  `canvas_n_<taskId>_<seq>` and started by core; the renderer only attaches
  (`TaskTerminal attach`), and must never `pty:kill` them. One `TaskDrawer` serves plans and tasks and stays mounted, so
  closing it, switching tabs or widening it never remounts a terminal. `canvas.ts`,
  `canvas-adjust.ts` and `canvas-night.ts` are renderer-safe. Changing `builtinNodes` needs a
  higher `BUILTIN_REVISION`.
- **Factory orders are sized first** (`Research.route`; none = standard): `quick`, `standard`,
  `large`, `clarify`. A large order is planned role by role, each in a new session, then split
  into batches; a story is one task, one branch, one Draft PR. Roles are job titles with working
  rules, no personas, and the name of the method they come from stays out of the UI and commands
  ([spec](docs/features/factory-roles/spec.md)). A role text change keeps `SOURCES.md` true.
- **The Agent Server** (`packages/agent-server`, `vibeflow agent`, page: Agent 棲地) is neither board nor factory: goals run to a verified result and survive a restart, code changes go to the factory as orders. In a room it is first decided who answers (`routing.ts`), and one speaks at a time. State is changed only through `engine.commit` ([spec](docs/features/agent-server/spec.md), [notes](docs/architecture-notes.md)).
  The habitat (experimental) is its page plus themes; three.js loads only through the dynamic import in `habitat-scene.tsx` ([spec](docs/features/agent-habitat/spec.md)).
- **Terminal layouts**: see [architecture notes](docs/architecture-notes.md). Moving a pane must never remount a terminal.
- **Each Task carries its own `projectPath`/`projectName`.** Anything touching a
  worktree (cleanup, delete, diff, terminal cwd) resolves it from the task, not a global.
- **Terminal**: `task-terminal.tsx` dynamically imports xterm inside `useEffect`
  (xterm touches the DOM; never import at module top). PTY lifecycle is tied to mount —
  pages switch with `hidden`, never by unmounting. A running card's workspace stays
  mounted once opened; any other card's only while selected, so deselecting it kills
  its shell.
  The terminal scrollbar (`TerminalScrollbar`) reads tmux history (`pty:scroll-state`),
  so Claude launches carry `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` in their session
  settings (`buildClaudeSettings`): fullscreen draws on the alternate screen and leaves
  no history. The cost is that the input box follows the content height instead of
  being pinned to the bottom of the pane. `settings.claudeFullscreen` (Settings ›
  模型與 Agent, off by default) swaps that for `tui: "fullscreen"` and gives up the
  scrollbar's history (spec: `docs/features/claude-fullscreen/`).
- **Branch/worktree naming**: `generateBranchName` turns a card's or factory task's title into
  `feature/<slug>` / `fix/<slug>` (a ticket code wins; a Chinese title is translated), falling
  back to `vf-<id>`; `resolveBranchName` adds `-<id>` when the name is in use locally or on
  origin. The worktree folder is the branch with `/` as `-`, under the project's workspace. `ensureGitignore` adds `.vibeflow/` to
  the target project's `.gitignore`.
- **Dark theme**: the app wraps content in `<div className="dark">`; style with the
  shadcn token classes (`bg-background`, `text-muted-foreground`, etc.), not raw colors.
- **Progress & usage, model lists, Issues & PRs, diff by commit, Markdown/mermaid**: see [architecture notes](docs/architecture-notes.md). Progress comes from the agent's transcript, model lists from the signed-in CLIs (never an API key), GitHub from the user's `gh`; mermaid stays dynamically imported with `securityLevel: 'strict'`.
## Definition of Done

A change is done only when, on the affected scope:

1. `npx tsc --noEmit -p tsconfig.json` — clean (if `packages/` touched).
2. `npx tsc --noEmit -p renderer/tsconfig.json` — clean (if `renderer/` touched).
3. `npm test` — green. Add cases for new `packages/core/` behaviour; the `ui-consistency`
   suite also guards renderer class conventions, so renderer changes can trip it.
4. `npm run build:web` — succeeds for local renderer changes (`npm run build:web -- --webpack` in Docker, sandbox, or CI-like restricted runners).
5. `npm run test:e2e` — green for changes to the Web UI flow, the transport or the handler table.
6. For behavioral changes, a **runtime check** in the live Web UI (see below).

If you staged the npm package (`npm run build:npm`), install the `npm pack` tarball into a temp prefix and run `vibeflow doctor`.

---

## Runtime verification (how this repo is tested)

Two layers: `npm test` covers core, the CLI and the WebSocket server headlessly;
the Web UI is driven in a browser against a real host.

- **`packages/core/src/*` logic** belongs in `test/<helper>.test.mjs` (`node:test` +
  `node:assert/strict`). The harness strips types, so tests import the `.ts` helper
  directly. `test/support/repo.mjs` provides `makeRepo()` for a throwaway repo with an
  optional bare remote, plus `git()` / `writeFile()` / `exists()` — use it instead of
  hand-rolling git fixtures. A test that creates cards through a store directory takes it
  from `test/support/store.mjs` (`makeStore()`), whose `workstationPath` is a temp folder —
  the default is the real `~/Desktop`. `test/ui-consistency.test.mjs` is the odd one out: it greps
  renderer sources for design-system violations (radius ladder, `focus-visible:ring-[3px]`
  on hand-written buttons, `DialogShell` headers) rather than executing anything.
- **Handler behaviour** is unit-testable with `createCore` and a fake `SessionBackend`
  (`test/service.test.mjs`); the WebSocket guards with `startWebServer`
  (`test/web-server.test.mjs`). Call `core.shutdown()` in `t.after` — `pty:start`
  starts a file watcher that otherwise keeps the test process alive.
- **Web UI behaviour**: `npm run test:e2e`, or by hand: `npm start -- --store-path <tmp dir> --no-open --port 47831`
  and open the printed URL. Use a throwaway `--store-path`, never your real store.
  The URL must keep its `?token=…` — that is also what to pass to the built-in
  `visual-parity` skill (`--ref` / `--local`); without it every page is the refusal page.
  Renderer changes need `npm run build:web` before the host serves them — there is
  no hot-reload dev server.
- Stop a `vibeflow` host with `vibeflow shutdown` (same `--store-path` / `--profile`).
- **Delete everything a test created once the test is done** — throwaway store
  dirs, temp repos, worktrees and branches, `tmux -L vibeflow` sessions
  (`vf-<id>`), screenshots not delivered as Artifacts, and anything that landed
  under `~/Desktop` or another default `workstationPath`. Check those places
  before reporting, and say in the report what was removed and what could not be.
- Clean build artifacts before committing: `rm -rf app renderer/.next` (both gitignored).

---

## Gotchas

- **node-pty is native, but do not force a source rebuild by default.**
  `node-pty@1.1.0` ships prebuilt binaries for Windows/macOS, and Windows source
  rebuilds fail in bundled winpty/MSVC. `postinstall` only runs
  `npm run check:node-pty` to verify the installed binary can load (and marks the
  macOS/Linux `spawn-helper` executable). If node-pty is bumped, confirm prebuild
  support first.
- **Stale `renderer/.next` types** can cause phantom "Duplicate identifier" tsc errors —
  `rm -rf renderer/.next` and re-run.
- `dist/`, `dist-npm/`, `app/`, `.next/`, `node_modules/` are gitignored — never commit build output.

---

## Worktree session rules

Each VibeFlow task runs Claude inside a **git worktree** at
`.vibeflow/<branch>/` under the target project. When the session's
`primary working directory` is a worktree path, these rules are **mandatory**:

- **All file reads and writes must use paths inside the worktree.**
  The worktree is a full, independent copy of the repo — edit files relative
  to the session cwd, never via the parent repo's absolute path.

  ```
  ✅  renderer/components/foo.tsx          (relative to session cwd)
  ✅  /Users/.../VibeFlow/.vibeflow/vf-abc123/renderer/components/foo.tsx
  ❌  /Users/.../VibeFlow/renderer/components/foo.tsx  (parent repo — wrong)
  ```

- **All `git` commands must run inside the worktree directory**, not the
  parent repo. Running `git` in the parent repo operates on `main`, not the
  feature branch.

- At session start, confirm the cwd is the worktree before any file op:
  `pwd` should end with `.vibeflow/<branch>`.

Violating these rules causes commits to land on `main` instead of the
feature branch — exactly the failure mode this rule is designed to prevent.

---

## Git / PR

- Commit messages in English; conventional-commit prefixes (`feat:`, `fix:`, `chore:`,
  `docs:`, `build:`). End the body with the `Co-Authored-By` trailer.
- Push only when asked. Do not `npm install` new deps without flagging it.
- **Merging a higher `package.json` version into `main` publishes to npm**, then tags it and
  writes the GitHub release (`.github/workflows/release.yml`). Raise the version only when the
  user asks for a release, in a commit of its own (`npm version <x.y.z> --no-git-tag-version`),
  and never push the tag yourself.
