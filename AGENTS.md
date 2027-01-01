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
| Web UI from source | `npm start` | Builds `app/` once if missing, then runs the `vibeflow` CLI from source (`npm start -- tui`, `npm start -- --profile dev --no-open`). |
| Any CLI command | `npm run vibeflow -- <command>` | `status`, `stop`, `shutdown`, `open <path>`, `doctor`, `update`, `tui`, `task …`, `tag …`, `release …`, `report …`, `agent …`, `autostart …` — see `vibeflow --help` |
| Build Web UI | `npm run build:web` | Static export of the renderer into `app/` (what `vibeflow` serves). `-- --webpack` on restricted runners. |
| E2E | `npm run test:e2e` | One file at a time, so slow runners do not start every browser at once. Playwright (playwright-core, the installed Edge/Chrome) drives the Web UI against a real host with a fake agent. Needs `npm run build:web` first. |
| Typecheck (core) | `npx tsc --noEmit -p tsconfig.json` | Checks `packages/*/src/**/*.ts` |
| Typecheck (renderer) | `npx tsc --noEmit -p renderer/tsconfig.json` | Delete stale `renderer/.next` first if you see duplicate-type errors |
| Tests | `npm test` | `scripts/run-tests.mjs`: `node --test` over `test/**/*.test.mjs` with TS type-stripping (set through NODE_OPTIONS so Windows cmd works too), so tests import `packages/*/src/*.ts` directly. Headless — no browser, no host. |
| One test file | `node scripts/run-tests.mjs ./test/git.test.mjs` | Same harness, single file — use while iterating |

Less common ones (packaging, phone app and relay, doctor, update, creating a card, renderer-only
builds) are in [docs/cli-reference.md](docs/cli-reference.md#less-common-commands). Never
`npm publish` locally, and run `relay:setup` / `relay:deploy` only on the user's word.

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

- `packages/core/src/` — all business logic, no electron / react / next. `service.ts` holds the
  handler table, `client.ts` the frontend API, `store.ts` the state, `launch.ts` the agent commands.
- `packages/cli/src/` — the `vibeflow` command and its host; `packages/tui/src/` — the Ink board.
- `packages/agent-server/src/` — the Agent Server; `packages/mobile/` + `packages/relay/` — the phone
  app and its Cloudflare relay; `packages/core/builtin-skills|builtin-roles/` — texts VibeFlow ships.
- `renderer/` — the Web UI (`packages/web/` is a placeholder): `pages/home.tsx` wires it, `components/`,
  `lib/api.ts` wraps the bridge, `lib/types.ts` re-exports core's types.
- `test/` — `node --test` suites; `e2e/` — Playwright; `docs/` — everything that is not code.

What each file is for: [docs/code-map.md](docs/code-map.md). Look a file up there before searching for it.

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
- **Provisioning at launch** ([architecture notes](docs/architecture-notes.md)): a card's branch + worktree are created by
  `ensureProvisioned` at its first launch, never at creation (except non-backlog CLI cards). Ask
  `provisionedAt`, not `launchedAt`, whether a card ever had a branch. Remove a worktree only after
  `cancelInstall`. An `inPlace` card runs in the user's own folder: nothing that tears a card down
  may remove or rewrite that folder.
- **Column names shown to people come from `column-labels.ts`** (待辦 / 進行中 /
  已完成), in the Web UI, TUI, reports and messages alike; column ids stay English in
  data, the CLI's JSON and its flags. Jira's own column names are external data and stay as Jira has them.
- **The store is v7** (`STATE_VERSION`; what `migrateStore` does: [architecture notes](docs/architecture-notes.md)). Read a board
  through `normalizeBoard` and iterate `COLUMN_IDS`, never a hard-coded column list.
- **Appearance**: see [architecture notes](docs/architecture-notes.md); `settings.appearance` is written only by `appearance:*` handlers.
- **Only Backlog cards are editable** (`vibeflow:updateTask` refuses others; the
  CLI's `task update` is the exception). Editing a Backlog card's project, base or
  branch only rewrites the store; one that already has a clean worktree gives it
  (and its local branch) up, one with changes is refused.
- **The factory (工廠, `canvas` in code) is the page VibeFlow opens on; the board and the
  workspace are kept as fallbacks** until the conditions in `docs/features/factory-first/spec.md`
  are met, so new work goes into the factory and the board only gets fixes.
- **The factory is not the board** ([architecture notes](docs/architecture-notes.md); specs: `docs/features/agent-canvas/`,
  `docs/features/factory-autopilot/`, `docs/features/factory-first/`; the last one wins). It has its own
  state (`canvas-store.ts`) and engine (`canvas-engine.ts`); the board's store never reads it, and canvas
  tasks never appear on the board or in the workspace. Core starts its sessions; the renderer only
  attaches and must never `pty:kill` them. Ask `researchSessionKey(research)` for a session key, never
  build it. Changing `builtinNodes` needs a higher `BUILTIN_REVISION`.
- **Factory orders are sized first** (`Research.route`; none = standard): `quick`, `standard`,
  `large`, `clarify`. A large order is planned role by role, each in a new session, then split
  into batches; a story is one task, one branch, one Draft PR. Roles are job titles with working
  rules, no personas, and the name of the method they come from stays out of the UI and commands
  ([spec](docs/features/factory-roles/spec.md)). A role text change keeps `SOURCES.md` true.
- **The Agent Server** (`packages/agent-server`, `vibeflow agent`, page: Agent 棲地) is neither board nor factory: goals run to a verified result and survive a restart, code changes go to the factory as orders. In a room it is first decided who answers (`routing.ts`), and one speaks at a time. State is changed only through `engine.commit` ([spec](docs/features/agent-server/spec.md), [notes](docs/architecture-notes.md)).
  The habitat is its page plus themes, a tab beside the factory: the two are the main features; three.js loads only through the dynamic import in `habitat-scene.tsx` ([spec](docs/features/agent-habitat/spec.md)).
- **Terminal layouts**: see [architecture notes](docs/architecture-notes.md). Moving a pane must never remount a terminal.
- **Each Task carries its own `projectPath`/`projectName`.** Anything touching a
  worktree (cleanup, delete, diff, terminal cwd) resolves it from the task, not a global.
- **Terminal** ([architecture notes](docs/architecture-notes.md)): `task-terminal.tsx` imports xterm dynamically inside `useEffect`, never at
  module top. PTY lifecycle is tied to mount — pages switch with `hidden`, never by unmounting.
- **Branch/worktree naming**: `generateBranchName` turns a card's or factory task's title into
  `feature/<slug>` / `fix/<slug>` (a ticket code wins; a Chinese title is translated), falling
  back to `vf-<id>`; `resolveBranchName` adds `-<id>` when the name is in use locally or on
  origin. The worktree folder is the branch with `/` as `-`, under the project's workspace. `ensureGitignore` adds `.vibeflow/` to
  the target project's `.gitignore`.
- **Dark theme**: the app wraps content in `<div className="dark">`; style with the
  shadcn token classes (`bg-background`, `text-muted-foreground`, etc.), not raw colors.
- **Progress & usage, model lists, Issues & PRs, diff by commit, Markdown/mermaid**: see [architecture notes](docs/architecture-notes.md). Progress comes from the agent's transcript, model lists from the signed-in CLIs (never an API key), GitHub from the user's `gh`; mermaid stays dynamically imported with `securityLevel: 'strict'`.

---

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

- **`packages/core/src/*` logic** belongs in `test/<helper>.test.mjs`. Use `makeRepo()`
  (`test/support/repo.mjs`) for git fixtures and `makeStore()` (`test/support/store.mjs`) for a store:
  the default `workstationPath` is the real `~/Desktop`. Call `core.shutdown()` in `t.after`.
  More on writing tests: [test/README.md](test/README.md#writing-a-test).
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

Each VibeFlow task runs its agent inside a **git worktree** in the project's workspace folder,
outside the main checkout: `<workstationPath>/<project>/<branch, / as ->/`, where `workstationPath`
is a setting (default `~/Desktop`). Old cards may still use `<project>/.vibeflow/<branch>/`. When the session's
`primary working directory` is a worktree path, these rules are **mandatory**:

- **All file reads and writes must use paths inside the worktree.**
  The worktree is a full, independent copy of the repo — edit files relative
  to the session cwd, never via the parent repo's absolute path.

  ```
  ✅  renderer/components/foo.tsx          (relative to session cwd)
  ✅  /Users/.../workspaces/VibeFlow/feature-foo/renderer/components/foo.tsx
  ❌  /Users/.../VibeFlow/renderer/components/foo.tsx  (parent repo — wrong)
  ```

- **All `git` commands must run inside the worktree directory**, not the
  parent repo. Running `git` in the parent repo operates on `main`, not the
  feature branch.

- At session start, confirm the cwd is the worktree before any file op:
  `git rev-parse --show-toplevel` is the worktree's path and `git branch --show-current` is not `main`.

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
  and never push the tag yourself. Title its pull request `chore: release v<x.y.z>`: with nothing but
  the version in it, it goes by the tests its content passed before (`scripts/tested-commits.mjs`).
