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
| Any CLI command | `npm run vibeflow -- <command>` | `status`, `stop`, `shutdown`, `open <path>`, `doctor`, `update`, `tui`, `task …`, `tag …`, `release …`, `report …` — see `vibeflow --help` |
| Build Web UI | `npm run build:web` | Static export of the renderer into `app/` (what `vibeflow` serves). `-- --webpack` on restricted runners. |
| Build npm package | `npm run build:npm` | esbuild bundle of core+cli+tui + the Web UI into `dist-npm/`; then `npm pack ./dist-npm`. Never `npm publish` locally — CI publishes with provenance. |
| E2E | `npm run test:e2e` | Playwright (playwright-core, the installed Edge/Chrome) drives the Web UI against a real host with a fake agent. Needs `npm run build:web` first. |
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

### CLI task creation

Create a VibeFlow task without opening the UI:

```sh
npm run vibeflow -- task create \
  --project /path/to/project \
  --title "Fix login bug" \
  --prompt "Investigate and fix the login failure" \
  --status backlog \
  --effort high \
  --attach ./screenshot.png \
  --profile dev
```

- Required flags: `--project`, `--title`, and `--prompt`.
- `--status` accepts `backlog`, `in_progress`, or `done`; it defaults to `backlog`.
  `--ready` marks a backlog card 準備開工 so the next 下班派工 sends it out.
  A card written straight into `in_progress` does **not** auto-launch — that only
  happens when a card is moved in the app — so leave CLI-created cards in backlog
  unless you intend to start them from the UI.
- Every other creation option the new-task dialog offers has a flag:
  `--base-branch`, `--branch`, `--mode existing|new` (`new` runs `git init` first),
  `--agent` / `--model`, `--effort auto|low|medium|high|xhigh|max|ultra`, and
  `--attach <path>` (repeat per file; the CLI reads the bytes and infers the mime).
- `--branch` is the branch the task runs on. Left out, the name is derived from
  the card (`branch-name.ts`) and quietly de-duplicated when it is created; given
  explicitly, it is created verbatim or the call fails (`INVALID_BRANCH_NAME`,
  `BRANCH_ALREADY_EXISTS` for a local collision, `WORKTREE_DIR_EXISTS`) — checked
  at creation and again when the branch is actually created. A name
  that already exists **on origin only** is not an error: the branch is fetched
  and checked out so the card continues that work instead of starting a new
  branch off the base. Same field, same rules, in the new-task dialog.
- `--no-branch` (the dialog's 「建立分支」 switch, off) makes a card that never gets
  a branch (`Task.noBranch`, `branch: ''`): a git project gets a detached worktree
  cut from the base and nothing is pushed; a folder that is not a git repo is
  accepted and used as is (`Task.inPlace`, `worktreePath === projectPath`).
  Cannot be combined with `--branch`. Spec: `docs/features/no-branch-cards/`.
- `--effort` defaults to `auto`, matching the UI. The default lives in
  `packages/core/src/agents.ts` (`DEFAULT_TASK_EFFORT`) and is applied in
  `createTaskFromInput`, so both entry points produce identical cards.
- Leave `--model` out to let Jev pick one at launch (spec: `docs/features/jev-routing/`):
  a card without a model asks Jev for complexity, model and effort; when Jev cannot
  judge, the strongest catalog model reads the worktree read-only first and its
  analysis joins the prompt. The choice lives in `jevRoute`, never in `Task.model`,
  so a restart routes again and a resume reuses it. Masters are never scouted.
- Unknown flags are rejected, so a typo fails loudly instead of being ignored.
- `--profile dev` writes to `<appData>/vibeflow (development)/vibeflow-state.json`,
  which is what `npm start -- --profile dev` uses. Omitting `--profile` writes to the
  default store at `<appData>/vibeflow/vibeflow-state.json`. `<appData>` (the same
  directories the former Electron app used) is:
  `~/Library/Application Support` on macOS, `%APPDATA%` on Windows,
  `$XDG_CONFIG_HOME` (or `~/.config`) on Linux.
- `--store-path <dir>` can override the store directory explicitly.
- A `backlog` card (the default) only records its branch name: no branch,
  worktree or push until the card first starts in the app (see "Provisioning at
  launch" below). `--status in_progress|done` provisions at creation instead,
  since those columns never auto-launch. The JSON output's `worktreePath` is
  `null` for an unprovisioned card.
- Verify a provisioned task with `git worktree list --porcelain`, and any task by
  reading the selected store JSON.

### CLI task update

Rewrite an existing card's text or move it between columns:

```sh
npm run vibeflow -- task update \
  --task abc12345 \
  --title "[索引] Fix login bug" \
  --prompt "本卡已拆成 3 張子卡" \
  --status backlog \
  --profile dev
```

- `--task` is required, plus at least one of `--title` / `--prompt` / `--status` / `--master`.
- `--prompt` with an empty string clears the description; omitting it leaves the
  description untouched. A blank `--title` is ignored rather than blanking the card.
- Only text and column are editable. Branch, worktree and project path are
  provisioned on disk, so `updateTaskFromInput` refuses to touch them — a card must
  not be able to claim a different worktree without re-provisioning.
- `--status` moves the card to the head of the target column. It does **not**
  launch anything — use `task start` for that.
- `--master <id>` puts the card under a master card; `--master none` takes it out.
- A running app picks the change up on its own — `main.ts` watches the store file's
  directory and pushes fresh state to the renderer.

### CLI tags and card order

Tags say what a card is waiting on (spec: `docs/features/card-tags-reorder/`).
The board keeps one list (`VibeFlowState.tags`, each `{ id, name, color }`);
a card stores tag ids in `Task.tags`. These commands write the store directly,
so they need no host, and in a task shell `--task` / the store default to
`VIBEFLOW_TASK_ID` / `VIBEFLOW_STORE_DIR`:

```sh
npm run vibeflow -- task tag --add "等待 PL review PR" [--add …] [--remove …] [--color amber]
npm run vibeflow -- task move --task <id> (--before <id> | --after <id> | --top | --bottom)
npm run vibeflow -- tag list | create --name … [--color …] | update --tag … [--name …] [--color …] | delete --tag …
```

- Tags are named by id or by name ignoring case; names are unique ignoring case.
  `task tag --add` with a name no tag has yet creates it (least-used colour unless
  `--color`). Colours are `TAG_COLORS` in `packages/core/src/tag-colors.ts`.
- **A Done card never has tags.** `writeBoard` (`store.ts`) strips them from the
  Done column on every board write, so no path into Done can skip it. Every board
  write must go through `writeBoard` / `setBoard`, never `store.set('board', …)`.
- Tags stay editable in every column but Done (`vibeflow:setTaskTags`), unlike the
  rest of a card. `vibeflow:setBoard` ignores tags in its payload.
- Card order is the column array's order. `task move` / `vibeflow:moveTask` move one
  card within its column; the board and the workspace rail show the same order.

### Status tags, night shift and reports

Specs: `docs/features/night-shift/` (下班派工, the night brief, the morning report;
the 盤點 column was removed there) and `docs/features/autonomous-run/` (status tags,
usage limits, reports). The board has three columns: Backlog, In Progress, Done.

```sh
npm run vibeflow -- task status --set <key|名稱> [--reason "…"] | --clear   # no host
npm run vibeflow -- task create … --ready                                   # 排進今晚
npm run vibeflow -- dispatch [--stop | --status]                             # 下班派工 (host); = release on|off|status
npm run vibeflow -- report list | show --report <id>                       # no host
```

- **Daytime prep** is the built-in skill `night-prep` (`packages/core/builtin-skills/night-prep/`),
  not core code: restate, classify each item with work-mode's table, gather that kind's
  checklist (`playbooks/`), split into cards that do not share files, run the repos' own
  install / test / registry / `gh` checks without reading secrets, write `plan.md` and wait
  for confirmation, then `task create --ready [--after …]`. Each card's description is a
  task sheet (背景 / 範圍 / 驗收條件 / 已定案的決定 / 資源檢查 / 不在授權內). A master
  asked for tonight follows it instead of its own confirm / start steps.
- **Status tags** (`status-tags.ts`, keys in `status-keys.ts`): six reserved tags
  with fixed ids `status:<key>` (ready, running, quota_wait, needs_review, stuck,
  pr_opened), added at host start, not deletable, one per card. Code reads the id,
  never the name. `setTaskStatus` is the only writer; it keeps the reason in
  `Task.statusNote` and logs a `StatusEvent` in the open batch.
- **Night shift** (`release.ts`, `setRelease` / `dispatchCard` / `closeBatch` in
  `service.ts`): on = 下班派工 — refused with `NOTHING_READY` when `dispatchable()` is
  empty, else a batch, then 準備開工 cards in order (待辦, then In Progress cards marked
  to go again; cards whose `after` is not Done wait) up to `concurrency`. Every
  non-master In Progress card holds a slot unless its status is needs_review / stuck /
  pr_opened / ready. A sent card gets `Task.dispatch`; its first launch sends
  `nightShiftBrief()` once (`dispatch.briefedAt`): use work-mode, with the night's
  overrides only — confirmations count as given, no questions, a Draft PR, report a
  status and end the turn, never watch the PR; re-run the sheet's 資源檢查 first and
  stop as 卡住 on a failure; a lock-file change only when the sheet records the
  approval; work without a PR reports `needs_review` with its report's path. A card going again gets a
  `continueTask` session with `dispatch.redo` (the reason the person wrote) first. A
  card started by hand drops its 準備開工 and gets no brief. A sent card that ends its
  turn with no status (and no background task of its own still running), or sits on a permission prompt, becomes 待你確認
  (`settleIdleDispatched`). The batch stays open until the person turns it off
  (`dispatch --stop` / 停止派工); only then does `closeBatch` record what it skipped and
  write the report. It never closes itself. Ticks run on `state:changed`, board writes, cleanup and host start
  (deferred to a microtask).
- **Usage limits** (`claudeQuotaLimit` in `progress.ts`, `heartbeat.ts`): a Claude
  transcript line with `isApiErrorMessage` + `error: 'rate_limit'` gives
  `activity.waitingFor: 'quota'` and `resetsAt`; the host stores `Task.quotaWait`,
  marks 等待額度, and the heartbeat probes after `resetsAt + 60 s` (else every
  `heartbeatMinutes`), then types "continue" through `mailbox.ts` or resumes the ended
  session. A continue that only reached the inbox does not end the wait: the card keeps
  等待額度 until the agent works again, and later attempts wake it instead of posting
  another. A card waiting on a person gets nothing. Codex limits are not detected.
- **Reports** (`report.ts`): a closed batch writes its 晨報 to `<storeDir>/reports/<id>.md` —
  a facts table from the batch's events first, grouped 需要你處理 / 等你驗收 / 已完成 plus
  沒有派出, then an agent narrative
  (`reportAgent` / `reportModel` / `reportEffort`, default Claude haiku low); a failed
  narrative leaves it `pending` and retries. `reportKeep` (default 10) prunes the oldest.
- **Settings** live in `settings.autonomous`, always read through
  `resolveAutonomousSettings` (never written by migration, so new defaults apply).

### Master cards and starting cards from the CLI

A **master** card (`Task.role === 'master'`, spec: `docs/features/master-cards/`)
belongs to no repo. It plans and dispatches: its agent reads the task (and the
master's related `projects`, read-only), writes the split into its `plan.md`
artifact, waits for the person unless in auto mode, creates the cards, starts
those that wait on nothing, and ends its turn. The person then works with each
card directly; the master is not in the loop (spec: Phase 7). A card dispatched
by one carries `masterId`; a card has at most one master and masters do not nest.

```sh
npm run vibeflow -- task create --role master --title "…" --prompt "…" [--work-dir <dir>] [--project <repo> …]
npm run vibeflow -- task create --project <repo> --title "…" --prompt "…" --master <masterId> [--after <id> …]
npm run vibeflow -- task update --task <id> --after <id|none>
npm run vibeflow -- task start --task <id>          # Backlog → In Progress + agent starts
npm run vibeflow -- task start --task <id> --new-session [--force]   # In Progress → carry on in a new agent session
npm run vibeflow -- task list [--master <id>]       # column, running, todos x/y, activity, PR
npm run vibeflow -- task show --task <id>
npm run vibeflow -- task send --task <id> --text "…" [--force]   # type a message into that card's agent
npm run vibeflow -- task fork [--task <id>]           # side chat: fork a running Claude card's conversation
```

- A master keeps its folder in `worktreePath` (default `<storeDir>/masters/<id>/work`,
  created at first start; `--work-dir` picks any existing folder, git or not), so
  terminal, transcripts, progress and artifacts need no special case. **Every git
  operation must check `isMasterTask` first** (`gitWorktree()` in `service.ts`).
- Deleting a master removes only `<storeDir>/masters/<id>` and clears `masterId` on
  its cards; a `--work-dir` folder is never deleted.
- `start` / `list` / `show` / `send` talk to the running host (lock file → WebSocket),
  because only the host owns agent sessions and live progress; without one they
  fail with `HOST_NOT_RUNNING`. In a task shell the store defaults to
  `VIBEFLOW_STORE_DIR`.
- `vibeflow:startTask` does what dragging a card into In Progress does, headlessly.
  A frontend that later opens the card re-attaches to the running session.
- `task start --new-session` (`vibeflow:continueTask`, spec: `docs/features/fresh-session-continuation/`)
  replaces an In Progress card's agent session with a new one that starts from a
  brief core builds (`continuation.ts`: card text, branch / PR state, todos, the last
  reply; a master gets its cards instead of git), so the context stops growing. It
  folds the usage so far into `Task.usage` and swaps `runId` / `launchedAt`; worktree,
  branch and artifacts stay. A working agent is refused (`AGENT_BUSY`) unless `--force`.
  The client sends only the id and `force`, never the brief's text.
- `task fork` (`terminal:fork`, spec: `docs/features/side-chat-fork/`) forks an In Progress
  Claude card's conversation into a standalone terminal in its worktree:
  `claude --resume <executor> --fork-session --session-id <new>`, the card's board env, **no
  hooks** (the inbox and progress hooks belong to the card's own session). The terminal entry
  keeps `forkSessionId`; the progress tracker ignores those sessions, since a fork copies the
  card's history and usage. The built-in `side-chat` skill runs it when the person asks.
- `task create` run from a master's shell (`VIBEFLOW_TASK_ID` is a master) puts the
  new card under it without `--master`.
- `--night-prep` on a master (`Task.nightPrep`, the card form's 今晚派工) makes its prompt follow the
  `night-prep` skill without being asked: confirm first (auto mode included), cards created with
  `--ready`, no `task start`, and the host no longer auto-starts its waiting cards.
- `--project` on a master (repeatable) stores `Task.projects`: folders its launch
  gets as `--add-dir` (Claude and Codex) for planning. `--after` stores `Task.after`:
  cards **of the same master** this one waits on (`INVALID_DEPENDENCY` for another
  master, itself, an unknown id or a loop). When a card reaches Done through
  `vibeflow:cleanupTask` (base already synced), `readyDependents` (`dependencies.ts`)
  finds the master's Backlog cards whose waits are all Done and the host starts them
  — only while the master is In Progress with auto mode on. Deleting a card drops
  it from its siblings' `after`.
- **Masters and their cards talk through the host, not by polling — and rarely.**
  `task send` (`vibeflow:sendMessage`) types a `<vibeflow from="<id> <title>">` message
  into the other card's agent; only a master and its own cards may (`NOT_RELATED`
  otherwise). It is optional: cards do not report to their master. `notifier.ts` tells
  a master only two things — a card's `launchError` (it breaks the plan's order) and
  that all its cards are Done (time to sum up) — each once, batched, held while the
  master is on a dialog or not running, dropped once it leaves In Progress. Pending
  notes live in host memory only.
- **Everything handed to an agent goes through `mailbox.ts`**, a person's keys
  (`pty:input`) included. A message must never be sent along with text the person
  typed but has not sent (a draft lasts until Enter / Ctrl+C / Ctrl+U).
  A Claude card whose session's `SessionStart` hook marked `<worktree>/.vibeflow-inbox/.ready`
  gets messages through its inbox (`inbox.ts`): `PostToolUse` / `UserPromptSubmit`
  hooks add them as context and `Stop` keeps the agent going with them, so nothing
  is typed (`via: 'queued'` / `'hook'`). Only an idle agent with an empty input box and
  no direct tmux client is woken by typing, retried every 5 s while a message waits
  (an interrupt counts as idle); `task show` reports what still waits as `inbox`. Everywhere else (Codex, sessions launched
  before the inbox): one bracketed paste + Enter, never into a permission dialog unless
  forced (`TARGET_BLOCKED`), only once the person has no draft and stopped typing for
  `VIBEFLOW_QUIET_MS` (3 s), never split by another write. Codex reports no permission
  dialog, so for Codex that guard and the blocked note do not apply.
- **Card messages are recorded** (`card-messages.ts`, `vibeflow-messages.json` in the
  store dir; spec: `docs/features/card-messages/`). Every `vibeflow:sendMessage` and every
  message the person writes from the Web UI (`messages:send`, framed `from="person"`) is
  kept per conversation (source card → recipient). An inbox message is read once its file
  leaves the inbox (`via: 'hook'`, or `'typed'` when the mailbox reports it typed it);
  a typed delivery is read when it lands, failed with the reason otherwise; a host
  restart fails what was still queued in memory. VibeFlow's own notes (notifier, quota
  continue) are not recorded. `messages:sendNow` (`mailbox.sendNow`) skips the waits for
  an idle agent and a quiet person but still refuses a draft (`DRAFT_PENDING`) or a
  permission dialog. Deleting a card drops every conversation it is part of.

### CLI artifact delivery

From a running task shell, use `vibeflow task artifact add --file <path>` to copy a
chosen report, screenshot or recording into that card's Artifacts tab. The task
ID and store directory default to `VIBEFLOW_TASK_ID` and `VIBEFLOW_STORE_DIR`;
outside a task shell, pass `--task <id>` and `--store-path <dir>`. Existing names
are preserved by choosing a numbered filename. Core creates the Artifact root
and `scratch/` at launch; agents receive their paths through the environment,
not an injected prompt.

### What a launch sends

A launch's prompt is the enabled Library prompt snippets and script listing, then
the user's custom system prompt (Settings), plus the card's title and description.
Two additions: a master card's
system prompt also gets `masterSystemPrompt()` (`launch.ts`): plan, write `plan.md`,
wait for approval unless in auto mode, dispatch with `--after`, end the turn; and a
card with a `masterId` also gets `slaveSystemPrompt()`: which master's plan it
belongs to and what its sibling cards do (`MasterContext`, built by `service.ts`
since `launch.ts` reads no store) — background, not orders, and no duty to report. A Jev scout
analysis, when there is one, follows the card text in the first prompt. A continuation
(`task start --new-session`) sends the brief instead, and never routes again. Enabled Library
skills (`library.ts`, built-ins included) reach every card, a master's cards too: Claude
loads them as a session-only plugin (`--plugin-dir <library>/plugin --add-dir <library>`),
Codex through `CODEX_HOME=<library>/codex-home`, whose `skills/` merges the project's
`.claude/skills`, `~/.codex/skills` and the Library (closer source wins) with `auth.json`
and `config.toml` linked back. Nothing enabled → no Library flag. Skills the agent CLIs
discover on their own (`~/.claude/skills`, the project's `.claude/skills`,
`~/.codex/skills`) are the user's own setup and are untouched. Artifact instructions
are not injected — `VIBEFLOW_ARTIFACTS_DIR` replaces them.

### Launch environment

Every launch exports the running card's identity into its shell, so an agent can
put more cards on the board it is itself running on (see `boardEnvPrefix` in
`packages/core/src/launch.ts` and `packages/core/src/board-cli.ts`):

| Variable | Value |
|---|---|
| `VIBEFLOW_TASK_ID` | the card's id — what `task update --task` takes |
| `VIBEFLOW_MASTER_ID` | only on a master's card: its master's id — what `task send --task` takes to report |
| `VIBEFLOW_PROJECT_PATH` | the card's project — what `task create --project` takes |
| `VIBEFLOW_BRANCH` / `VIBEFLOW_BASE_BRANCH` | the card's branch and its base |
| `VIBEFLOW_STORE_DIR` | store dir of the **running** app — pass it as `--store-path` instead of guessing `--profile` |
| `VIBEFLOW_CLI` / `VIBEFLOW_CLI_LOADER` | From source: `scripts/vibeflow.mjs` and the loader it needs (a `file://` URL — `node --import` rejects a bare Windows `C:/…` path). From the npm build: the bundled `dist/vibeflow.mjs`, with **no** loader. |
| `VIBEFLOW_AUTO_MODE` | `1` / `0` |
| `VIBEFLOW_ARTIFACTS_DIR` / `VIBEFLOW_SCRATCH_DIR` | Prepared directories for user-facing evidence and temporary working files |

`VIBEFLOW_CLI` being absent is the signal that the board is read-only for the agent;
anything that writes cards must degrade instead of emitting a command that cannot run.
Call the CLI by absolute path — the agent's cwd is its worktree, not this repo:

```sh
if [ -n "$VIBEFLOW_CLI_LOADER" ]; then
  node --experimental-strip-types --import "$VIBEFLOW_CLI_LOADER" "$VIBEFLOW_CLI" task create ...
else
  node "$VIBEFLOW_CLI" task create ...
fi
```

---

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
│   └── artifacts.ts, decisions.ts, recent-projects.ts, library.ts, subagents.ts, …
├── core/builtin-skills/   skills VibeFlow ships (copied to dist/builtin-skills by build:npm)
├── cli/src/               `vibeflow` command: main.ts (dispatch), host.ts (lock+core+server),
│                          remote.ts (client of a running host), doctor.ts, task-command.ts
├── tui/src/index.ts       Ink board; Enter = tmux attach, or pty passthrough (Ctrl+] back)
│   └── task-form.ts       n / e: the new-task and edit-task forms (Web UI fields; description in $EDITOR)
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
  (`launch.ts`, `client.ts`, `ws-transport.ts`, `effort.ts`); `test/core-boundary` enforces it.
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
  An `inPlace` card runs in the user's own folder: `gitWorktree()` returns nothing
  for it, and nothing that tears a card down may remove or rewrite that folder.
- **Column names shown to people come from `column-labels.ts`** (待辦 / 進行中 /
  已完成), in the Web UI, TUI, reports and messages alike; column ids stay English in
  data, the CLI's JSON and its flags. Jira's own column names are external data and stay as Jira has them.
- **The store is v6** (`STATE_VERSION`): `release`, `batches`, `reports` are added
  by field in `migrateStore`, and a board that still has an `inventory` column (v5,
  or rewritten by a v5 binary) has its cards moved to the head of Backlog —
  準備開工 kept, the inventory statuses and limit waits dropped, the person's inventory
  context appended to the description. Read a board through `normalizeBoard` and
  iterate `COLUMN_IDS`, never a hard-coded column list.
- **Appearance** (`appearance.ts`, `appearance-settings.ts`; spec: `docs/features/settings-glass/`):
  `settings.appearance` is written only by the `appearance:*` handlers (`vibeflow:setSettings`
  drops it); the image lives in `<storeDir>/appearance/background.<ext>` and the host serves
  it at `GET /appearance/background`. Surfaces marked `data-glass` refract it in Chromium
  (`renderer/lib/glass/surfaces.ts`) and blur elsewhere. Only mark a surface that sits directly
  on the backdrop — a glass inside glass sees its parent, not the image. Terminals stay opaque.
- **Only Backlog cards are editable** (`vibeflow:updateTask` refuses others; the
  CLI's `task update` is the exception). Editing a Backlog card's project, base or
  branch only rewrites the store; one that already has a clean worktree gives it
  (and its local branch) up, one with changes is refused.
- **Terminal layouts** (`terminal-layout.ts`, spec: `docs/features/terminal-quadrants/`):
  `VibeFlowState.terminalLayouts` holds the 終端機 page (groups of four cells) and each card's
  workspace (its own terminal, key = task id, plus at most three forks). The pure functions in
  `terminal-layout.ts` place, move and validate for core and renderer alike; read layouts through
  `getTerminalLayouts()`, which reconciles them with the terminals that exist.
- **Multi-card workspace** (`workspace-grid.ts`, spec: `docs/features/multi-card-workspace/`):
  an experimental mode (`settings.experimental.multiCardWorkspace`, Settings › 實驗功能 or the
  workspace's 單卡／多卡 switch) that shows every In Progress card, four to a group.
  `VibeFlowState.workspaceGrid` (`order` of task ids, `groups` presets) is its own field, never
  `terminalLayouts`; `writeBoard` keeps it matched to In Progress (cards that leave drop out, new
  ones join the end). Both modes render the same `WorkspaceSurface` list under one parent and the
  panel portals its `TaskTerminal` into a container it owns, so switching modes never remounts a
  terminal — keep it that way when touching `kanban-board.tsx` or `task-workspace-panel.tsx`.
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
- **Branch/worktree naming**: branch `vf-<id>`, worktree `<project>/.vibeflow/vf-<id>`,
  where `<id>` is the first 8 chars of a UUID. `ensureGitignore` adds `.vibeflow/` to
  the target project's `.gitignore`.
- **Dark theme**: the app wraps content in `<div className="dark">`; style with the
  shadcn token classes (`bg-background`, `text-muted-foreground`, etc.), not raw colors.
- **Progress and usage come from the agent's own transcript**, never from the model
  (`progress.ts`, `progress-tracker.ts`; spec: `docs/features/task-progress/`). Claude:
  `~/.claude/projects/<cwd→dashes>/*.jsonl` (+ `<session>/subagents/`); Codex: rollouts
  under `~/.codex/sessions` and the library's `codex-home/sessions` (runs launched before
  Library delivery was removed), matched by `cwd`.
  Neither format is a public API — reducers read few fields, skip the rest, and
  `test/fixtures/progress/` pins the shapes. Claude launches add passive hooks that drop
  events into `<worktree>/.vibeflow-events/` (excluded from git and diffs like
  `.vibeflow-subagents/`); they only wake the tracker and report permission prompts.
  Codex gets **no** hook: `-c notify=…` would replace the user's own `notify`. A run's
  usage is folded into `Task.usage` on restart and completion.
- **Model lists come from the signed-in agent CLIs, never an API key**
  (`packages/core/src/agent-models.ts`, spec: `docs/features/agent-model-catalog/`).
  At host start (`startHost` → `core.warmModelCatalog()`), in the background: Claude
  Code answers the stream-json `initialize` control request (`claude-models.ts`; no
  prompt, no transcript, not a published interface), Codex answers `model/list` on
  `codex app-server` (`codex-models.ts`). Answers stay in host memory; the pickers
  only read them (`agents:listModels`), and the settings refresh asks again.
  `createCore` never asks by itself, so tests do not start real CLIs. Fallbacks:
  Claude → builtin aliases; Codex → `models_cache.json` → builtin. Only `models` is
  read from either answer — account fields are dropped. Each model carries the
  effort levels it accepts; the pickers and `launchCommand` both lower a card's
  effort through `effort.ts` (`clampEffort`), and the launch omits it for a model
  that takes none. `test/fixtures/agent-models/` pins both answer shapes.
- **Issues & PRs come from the user's own `gh`** (`packages/core/src/github.ts`,
  spec: `docs/features/github-issues-prs/`). Account-wide search discovers github.com
  repos independently of the board; the list is the open Issues/PRs assigned to, opened by (and for PRs,
  awaiting review from or already reviewed by) the signed-in `gh` account. Fetches
  are cached per repo for 5 minutes; the view's refresh button forces one. A card converted from an
  Issue/PR stores it in `Task.github`; other cards find their PR by branch
  (`github:taskLinks`). No token is stored — `gh`'s login is the only credential.
- **Git diff by commit** (`packages/core/src/commit-diff.ts`, spec:
  `docs/features/commit-diff/`). A running card's tab switches between every
  changed file and `base..HEAD` commits (plus "uncommitted"); the choice is a
  per-viewer pref in `DiffViewPrefs.groupBy`. A done card lists the commits its
  outcome recorded and reads one only when opened: from the project's base when
  it contains the commit (merge / fast-forward), else from `outcome.pr` via
  `gh api` (unified patch only), else a reason. Handlers take hex shas or
  `'working'` only; a done card reads only shas in its outcome.
- **No spec/decision tab.** VibeFlow does not display a branch's `spec.md`
  (removed in `docs/features/commit-diff/`); the feature-spec-plan skill still
  commits it to the repo. `decisions.ts` only deletes `<worktree-dir>.DECISIONS.md`
  leftovers from older versions with their card.
- **Markdown renders in the renderer** through
  `components/markdown-content.tsx` → `markdown-body.tsx`. Raw HTML is disabled.
  Verbatim text (sub-agent prompts, logs, non-`.md` artifacts) stays in a `<pre>`.
  The single exception is a `mermaid` fence, which `markdown-body` hands to
  `mermaid-diagram.tsx` and which reaches the DOM as markup; `securityLevel: 'strict'`
  plus root-level `htmlLabels: false` are what keep that output inert, and
  `ui-consistency` fails if either is relaxed. mermaid is imported dynamically, never
  at module scope — it is the heaviest chunk in the renderer and has no place in the
  initial bundle. An idle callback in `pages/_app.tsx` warms it once — chunk **and** a
  throwaway render, since mermaid's first render costs more than its import. Left cold,
  the first diagram of a session lands ~350ms after the text around it and grows its
  panel a second time, which reads as a scrollbar flicker.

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
