# CLI, board and launch reference

Moved out of the repo's [AGENTS.md](../AGENTS.md) so agents do not load it on
every session. AGENTS.md keeps the invariants; this file keeps the details of
the `vibeflow` CLI, status tags and the night shift, master cards, and what a
launch sends. `vibeflow --help` and `<command> --help` list every flag.

# CLI task creation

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

## CLI task update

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

## CLI tags and card order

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

## Status tags, night shift and reports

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

## Master cards and starting cards from the CLI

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
- **Card messages are no longer recorded.** `vibeflow:sendMessage` (`task send`) delivers through
  the mailbox and returns `via`; there is no conversation history, unread state or message UI
  (removed 2026-12; spec `docs/features/card-messages/` is history). A person moves text between
  terminals by dragging a selection (`docs/features/text-drag-and-pane-identity/`).

## CLI artifact delivery

From a running task shell, use `vibeflow task artifact add --file <path>` to copy a
chosen report, screenshot or recording into that card's Artifacts tab. The task
ID and store directory default to `VIBEFLOW_TASK_ID` and `VIBEFLOW_STORE_DIR`;
outside a task shell, pass `--task <id>` and `--store-path <dir>`. Existing names
are preserved by choosing a numbered filename. Core creates the Artifact root
and `scratch/` at launch; agents receive their paths through the environment,
not an injected prompt.

## CLI taste (taste-loop)

`vibeflow task verify [--task <id>]` starts the taste verify-and-fix loop on an In Progress card
(`taste:verify`; `--task` defaults to `VIBEFLOW_TASK_ID`). Master cards are refused.

`vibeflow taste list|show|metrics|add|approve|reject|retire|enforce|scoring|retro` reads and changes the
taste ledgers in `<store>/taste/`. Every subcommand needs the running host. `taste metrics` prints
the one-line digest (`--json` for the full metrics). An upgrade card reports where it enforced the
rule with `taste enforce --layer <layer> --where <…> [--command <cmd>]`.

`vibeflow taste scoring --task <id> --on|--off` turns the AI scoring of one card on or off (`--task`
defaults to `VIBEFLOW_TASK_ID`; any column; master cards are refused). `task create
--no-taste-scoring` creates a card with scoring off. Scoring is on by default.

`approve`, `reject` and `retire` answer `TASTE_HUMAN_ONLY` without contacting the host when
`VIBEFLOW_TASK_ID` is set. This only keeps an agent from calling them by mistake: anyone with a
shell can unset the variable, so it is not a security boundary.

## CLI agents (agent-server)

`vibeflow agent` drives the Agent Server of the running host ([spec](features/agent-server/spec.md)); `vibeflow agent --help`
lists every option. An agent or room is named by its id or its name, a goal by its id.

- `agent list | create | delete | stop`, `agent say <agent|room> <text>` (`--queue` waits for the turn, `--instead` stops it, `--rounds` for a room)
- `agent goal create --agent <a> --text <t> [--criterion file:… | command:… | judge:…]…`: without a criterion the agent drafts them
  and the goal waits for `goal confirm`. Then `goal list | show | watch | answer | allow | deny | stop | resume | report | delete`
- `agent assignment list | show | confirm [--revision <n>] | stop`: work split in a room. It is asked for and edited in the browser; `confirm` starts it as it is, once, and with `--revision` only if nobody changed it since
- `agent schedule`, `agent hook` (its secret is printed once), `agent memory show | versions | restore`
- `POST http://127.0.0.1:<port>/hooks/<id>` with `Authorization: Bearer <secret>`: this computer only, 64 KB, 10 a minute

Inside a run the agent has `vf-agent report | plan | handoff | later | assign`, which works for that run only.
`vf-agent assign` without a file answers how to split the work and who can do it; with `--file <json>` it hands the
split in, only where its person asked for it, and the person confirms it. In the work of a part, `vf-agent plan --say
<text>` tells the room once what was taken on, `vf-agent report return --text <why>` gives the part back, and
`vf-agent handoff --replaces <order>` sends an order in place of one that was not finished
([spec](features/room-assignments/spec.md)).
`vf-agent handoff --project <path>` picks the project of the order: a Git project in the agent's folder
(`agent create --project`), absolute or relative to that folder. It can be left out when there is only one.

`vibeflow autostart on|off|status` starts the host at login without a browser: a LaunchAgent on macOS, a Run key on
Windows. Only for the globally installed npm package, because a checkout or an npx cache may be gone at the next login.

## CLI canvas (agent-canvas)

`vibeflow canvas research route <quick|standard|large|clarify> [--kind <kind>] [--with ux,architect] [--reason <text>]`,
`vibeflow canvas research back <pm|ux|architect> --reason <text>`,
`vibeflow canvas research kind <feature|bug|refactor|investigation> [--reason <text>]`, `vibeflow canvas research done`,
`vibeflow canvas adjust done --effect none|spec|separate|flow [--kind <kind>] [--reason <text>]`
and `vibeflow canvas node done [--verdict pass|fail] [--report <file>|-]` are what a canvas session
reports. They find their session through `VIBEFLOW_CANVAS_KEY`, which every canvas launch exports
(with `VIBEFLOW_PROJECT_PATH`, `VIBEFLOW_STORE_DIR`, `VIBEFLOW_CLI`, `VIBEFLOW_CLI_LOADER`; no
`VIBEFLOW_TASK_ID`, since a canvas task is not a card). A step's session also gets `VIBEFLOW_ARTIFACTS_DIR`
and `VIBEFLOW_SCRATCH_DIR`, a folder of the task's own that the 產出 tab shows and that outlives the worktree. They need the running host. `research done` is
checked at once and prints what is missing (exit 1), `scope.json` (what the change touches) included; `node done` is recorded and checked once the
agent's turn ends. A 驗收 node whose spec numbers its criteria (`AC-1`) must answer each of the task's
criteria on its own line, `AC-1: pass｜<evidence>` or `AC-1: fail｜<evidence>`, with `其他: fail｜<reason>`
for anything else; a report that misses one, has no evidence or contradicts the verdict is refused at
once with `CRITERIA_REPORT` and nothing is recorded. A judging node must pass `--verdict`; `--report -` reads the report from stdin,
which is how a read-only node hands one in. A node with a deliverable refuses a report that lacks one of its
sections or leaves it empty (`DELIVERABLE`; 無 is an answer); a 監看 PR node keeps one record per PR event in the same report. A step sent back to finish something may
report again without `--report`: the one it handed in still stands.

## What a launch sends

A launch's prompt is the enabled Library prompt snippets and script listing, then
the user's custom system prompt (Settings), plus the card's title and description.
Two additions: a master card's
system prompt also gets `masterSystemPrompt()` (`launch.ts`): plan, write `plan.md`,
wait for approval unless in auto mode, dispatch with `--after`, end the turn; and a
card with a `masterId` also gets `slaveSystemPrompt()`: which master's plan it
belongs to and what its sibling cards do (`MasterContext`, built by `service.ts`
since `launch.ts` reads no store) — background, not orders, and no duty to report.
A Jev scout
analysis, when there is one, follows the card text in the first prompt. A continuation
(`task start --new-session`) sends the brief instead, and never routes again. Enabled Library
skills (`library.ts`, built-ins included) reach every card, a master's cards too: Claude
loads them as a session-only plugin (`--plugin-dir <library>/plugin --add-dir <library>`),
Codex through `CODEX_HOME=<library>/codex-home`, whose `skills/` merges the project's
`.claude/skills`, `~/.codex/skills` and the Library (closer source wins) with `auth.json`
and `config.toml` linked back. Nothing enabled → no Library flag. Skills the agent CLIs
discover on their own (`~/.claude/skills`, the project's `.claude/skills`,
`~/.codex/skills`, and `~/.agents/skills`, which codex reads whatever `CODEX_HOME` says)
are the user's own setup and are untouched; a same-name one that meets
`SKILL_CONTRACTS` keeps the Library copy out of both agents. Artifact instructions
are not injected — `VIBEFLOW_ARTIFACTS_DIR` replaces them.

## Launch environment

Every launch exports the running card's identity into its shell, so an agent can
put more cards on the board it is itself running on (see `boardEnv` in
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

Codex launches also pass each of these as `-c shell_environment_policy.set.<name>=…`: Codex's
shared app-server daemon keeps the environment of whichever launch started it, so an export
alone can point a session at another card or canvas task.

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

## Less common commands

The everyday ones are in [AGENTS.md](../AGENTS.md).

| Task | Command | Notes |
|---|---|---|
| One-click start | `./start.command` / `start.cmd` | macOS/Linux / Windows; a double-click works for both. Same steps: `npm ci` only when `package-lock.json` is newer than the last install, then `npm run build:web` and `npm start` (extra args pass through). |
| Build npm package | `npm run build:npm` | esbuild bundle of core+cli+tui + the Web UI into `dist-npm/`; then `npm pack ./dist-npm`. Never `npm publish` locally — CI publishes with provenance. |
| Phone app (手機遠端) | `npm run build:mobile`; `npm run relay:setup` / `npm run relay:deploy` | The app the relay serves, into `dist-mobile/`; the other two deploy it and the relay to the user's own Cloudflare account, so only on the user's word (`docs/features/mobile-remote/setup.md`). `-- --dry-run` checks without deploying |
| Doctor | `npm run doctor` | Environment checks; `-- --skip agents` where no agent CLI is installed |
| Update npm install | `vibeflow update` | Only from the globally installed npm package; installs its `@latest` release and asks the user to restart a running host. Source, npx, and local installs are refused. |
| Create task via CLI | `npm run vibeflow -- task create --project <path> --title <text> --prompt <text> --profile dev` | Creates a board card plus git branch/worktree; use `--profile dev` for the dev store and omit it for the default store. `--help` lists every option |
| Renderer build only | `cd renderer && NODE_ENV=production npx next build` | Same output as `npm run build:web` (`../app`). Uses the default Turbopack compiler for local development. |
| Renderer build only (restricted runner) | `npm run build:renderer:webpack` | Same renderer build but forces `next build --webpack`; use this in Codex sandbox, Docker, or CI when Turbopack IPC / port binding is blocked. |
