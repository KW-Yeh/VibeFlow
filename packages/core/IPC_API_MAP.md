# IPC channel → `VibeFlowApi` map

Phase 0 inventory for the core split (see the migration plan,
[docs/plans/CORE_SPLIT_PLAN.md](../../docs/plans/CORE_SPLIT_PLAN.md)): every channel
the Electron main process handled, and every event it pushed.

**Status (Phase 2 done):** the channel names are kept as the wire protocol.
The table now lives in `createCore()` (`service.ts`), and every transport
exposes exactly that table: `web-server.ts` serves it over the WebSocket, and
`local-transport.ts` calls it in-process for the TUI. `client.ts` builds the typed
`VibeFlowApi` (`window.vibeflow`) over any transport. Every **Path in** row
below has been reshaped: those handlers take the task id and resolve paths
and commands inside core. The only exceptions are project picking and library
import, where no task exists yet. The two **drop** rows are gone.

**Status (Electron removed):** the desktop shell is gone, and so are the
**electron** rows (`app:relaunch`, `remote-update:*`) and
both `dialog:*` channels: the Web UI asks for a typed path instead of a native
picker.

A phone never reaches this table: its commands are the fixed list in `packages/core/src/remote/protocol.ts`,
checked by `gateway.ts`, which uses `core.remote` (`RemotePort`).

Channels added since the inventory:

| Channel | Purpose |
|---|---|
| `sessions:list` | Session backend (`pty` / `tmux`) and the running session keys |
| `pty:peek` | Join a running session without restarting it (TUI terminal view) |
| `pty:scrolled` / `pty:scroll-bottom` | Whether a session's own history view (tmux copy-mode) is off the live output, and return it there |
| `pty:scroll-state` / `pty:scroll-to` | A session's history view for a scrollbar (copy-mode flag, history lines, lines scrolled past, pane rows; null for pty), and put it N lines above the live output (0 = live) |
| `projects:record` | `vibeflow open <path>` while a host runs, since only the host writes the store |
| `jira:authStatus` / `jira:inbox` | Atlassian CLI login state and assigned Jira tickets; inbox supports `{ force, scope? }`, with scope `all` or `sprint` |
| `settings:startJiraAuthLogin` / `settings:inputJiraAuthLogin` / `settings:cancelJiraAuthLogin` / `settings:logoutJiraAuth` | Interactive browser authentication through acli; `jira-auth:event` broadcasts PTY output and progress |
| `host:info` / `host:shutdown` | `vibeflow` host only (`packages/cli/src/host.ts`) |
| `host:updateStatus` / event `update:available` | Host's latest npm release check, broadcast when a newer version appears or clears. `installedVersion` / `restartBlocked` are set when a newer install is on disk but the host could not restart into it by itself (TUI host, or pty sessions running) |
| `host:checkUpdate` | Settings dialog's manual npm check: re-queries `latest` now and returns `unsupported` / `current` / `available` (rejects when the registry is unreachable); a change is broadcast as `update:available` too |
| `host:openUpdateTerminal` | Host opens a native terminal that updates the host's own install (its node and CLI entry); `sudo` only when a directory npm rewrites is not writable |
| `host:tmuxSetup` | Whether a pty host should suggest tmux: `needed`, `restartToUse` (installed after the host started), `canInstall` (macOS with Homebrew), `installHint` |
| `host:openTmuxInstallTerminal` | Host opens a native terminal running Homebrew's `install tmux`; refused unless `canInstall` |
| `remote:status` / event `remote:changed` | Host only (`packages/core/src/remote/remote.ts`, merged in `packages/cli/src/host.ts`), 手機遠端 (spec: `docs/features/mobile-remote/`): switch, relay url, whether a registration code is saved (never the code), connection and why not, paired phones, the pairing in progress |
| `remote:configure` | `{ enabled?, url?, code?, keepAwake? }`; https origins only (http for 127.0.0.1); turning on needs a url and a code. Off closes the connection to the relay |
| `remote:pair:start` / `remote:pair:answer` / `remote:pair:cancel` | An 8-character code for ten minutes; `answer` takes `{ allow, number }` and is refused unless `number` is the one on screen |
| `remote:revoke` | `(deviceId)`: cut off at once, its key no longer works |
| `remote:audit` | The last 2,000 things phones did, newest first, without message text |
| `progress:get` | A running card's progress (todos, token usage, activity) read from its agent transcript; `null` until there is one (`progress-tracker.ts`) |
| event `progress:update` | `{ taskId, progress }` on every change to a tracked card's progress |
| event `progress:notify` | `{ taskId, title, notifications }` stage notifications, already filtered by `settings.notifications` |

List the current table with:

```sh
grep -oE "^    '[a-z-]+:[A-Za-z]+'" packages/core/src/service.ts
```

63 handlers, 11 pushed events. **Where** says which side of the boundary
the channel lands on:

- **core**: becomes a `VibeFlowApi` method, the same for every frontend.
- **platform**: goes through `PlatformServices` (`packages/core/src/platform.ts`).
  Each host implements it in its own way.
- **electron**: meaningful only in the former desktop shell. Removed with it.
- **drop**: no caller in the renderer.

**Path in** marks a handler that takes a filesystem path or a command from the
renderer. The plan requires the API to take task ids, not paths. These are the
channels Phase 2 has to reshape. The web transport cannot expose them as they
are.

## Board and tasks

| Channel | Where | `VibeFlowApi` | Path in | Notes |
|---|---|---|---|---|
| `vibeflow:getState` | core | `getState()` | | Board + settings in one read; the plan's `listTasks()` + `getSettings()` |
| `vibeflow:setBoard` | core | `setBoard(board)` | | The renderer replaces the whole board to move cards between columns. Only `launchedAt` is taken from the payload; every other field (tags included) comes from the store |
| `vibeflow:moveTask` | core | `moveTask({ taskId, beforeId })` | | Reorders one card within its column (`beforeId` null = end); `INVALID_MOVE` when the anchor is in another column. Board and workspace rail share this order |
| `vibeflow:createTask` | core | `createTask(input)` | projectPath, workDir | The user picks the project path. Valid input, but validate it with a schema. `role: 'master'` takes no project; `workDir` (master only) must be an existing absolute folder; `masterId` must name a master; `after` (ids) must be cards of the same master without a loop; `projects` (master only) must be existing absolute folders; `nightPrep` (master only, boolean); `createBranch: false` makes a branchless card (detached worktree, or a non-git folder used as is) |
| `vibeflow:updateTask` | core | `updateTask(id, patch)` | | Backlog cards only. `projectPath` / `baseBranch` / `branch` are stored, not provisioned; a clean worktree is given up. `masterId` (id or null) moves the card under / out of a master and drops its `after`; `projects` (master only, `[]` clears); `nightPrep` (master only, boolean) |
| `vibeflow:setTaskTags` | core | `setTaskTags({ taskId, add?, remove? })` | | Any column but Done (`TASK_DONE` on add). `add` takes ids or names; an unknown name creates the tag. A board write strips tags from Done cards. Adding a reserved status tag (`status:<key>`) removes the card's other one, and a change of status is logged in the open release batch as the user's |
| `vibeflow:setTaskStatus` | core | `setTaskStatus({ taskId, status, reason? })` | | A reserved status by key (`ready`) or tag name (`準備開工`); `null` clears it. One status per card; the reason is kept in `Task.statusNote`. `UNKNOWN_STATUS` lists the choices and creates no tag; `TASK_DONE` on a Done card |
| `tags:create` | core | `createTag({ name, color? })` | | Name trimmed, unique ignoring case (`TAG_EXISTS`); colour from `TAG_COLORS`, default the least used |
| `tags:update` | core | `updateTag({ tagId, name?, color? })` | | `tagId` may also be a name |
| `tags:delete` | core | `deleteTag(tagId)` | | Also removes the tag from every card |
| `vibeflow:startTask` | core | `startTask(id)` | | Backlog → In Progress and the agent starts on the host, with no frontend involved (`task start`, master dispatch, 下班派工). A card the night shift sent (`Task.dispatch`) gets the night brief as its first message |
| `vibeflow:setRelease` | core | `setRelease({ enabled })` | | On (下班派工): `NOTHING_READY` when no card can go out; else opens a batch and sends 準備開工 cards (待辦, then In Progress cards marked to go again) up to `settings.autonomous.concurrency`; keeps sending as slots free up (and after a host restart) and closes the batch by itself once every card it sent stopped. Off: nothing more goes out, running cards carry on, the batch closes and its 晨報 is written |
| `reports:list` | core | `listReports()` | | Batch reports, newest first (`complete` or `pending` = 待補寫) |
| `reports:read` | core | `readReport(id)` | | One report's index entry and markdown (`<storeDir>/reports/<id>.md`); only report-id-shaped ids |
| `vibeflow:continueTask` | core | `continueTask({ taskId, force? })` | | An In Progress card that has run carries on in a new agent session (`task start --new-session`, the workspace's hold button): usage so far is folded into `Task.usage`, `runId` / `launchedAt` change, and the new session's first message is a brief core builds (card text, branch / PR state, todos, the last reply; a master's cards instead of git) — the client sends only the id and `force`. The old session is replaced, not killed. Refusals: `NOT_IN_PROGRESS`, `NOT_LAUNCHED`, `NO_WORKTREE`, `AGENT_BUSY` (working or on a permission dialog, unless `force`), `ALREADY_CONTINUING` |
| `task:summaries` | core | `taskSummaries({ masterId?, taskId? })` | | Column, model and effort it runs on (its own or Jev's), running session, todo x/y, activity, PR and outcome per card, plus `after` / `projects` (`task list` / `task show`) |
| `vibeflow:replyToTask` | core | `replyToTask({ taskId, text })` | | The person's answer to a card whose agent stopped, typed framed as the person's (決定列 › 回覆). Never left waiting: `NOT_READY` while the agent is on a dialog, working again, its input box holds unsent text, or the session is open in another terminal; `NOT_RUNNING` for a dead one |
| `vibeflow:sendMessage` | core | `sendMessage({ from, to, text, force? })` | | Hands a tagged message to `to`'s agent (`task send`); returns `via`: `queued` (in its inbox, read by its next hook, or typed once the agent is idle with an empty input box — retried every 5 s; `taskSummaries` reports what still waits as `inbox`), `hook` (already read) or `typed`. Only master ↔ its own cards (`NOT_RELATED`); a dead session is `NOT_RUNNING`. Typing never sends a person's unsent text along and, without an inbox, refuses a permission dialog unless `force` (`TARGET_BLOCKED`). Each message is recorded (`card-messages.ts`): unread until its inbox file is gone (read `via` hook or typed) or the typed delivery succeeds; failed with the reason otherwise |
| `vibeflow:removeTask` | core | `removeTask(id)` | | |
| `vibeflow:resetTaskRun` | core | `resetTaskRun(id)` | | "Return to Backlog" wipes the run |
| `vibeflow:cleanupTask` | core | `cleanup(id)` | | Moved to Done: worktree, branch and artifacts removed; then starts a master's cards that waited on it (auto mode) and tells the master when all its cards are Done |
| `vibeflow:deleteTask` | core | `deleteTask(id)` | | Also deletes a legacy decision record |
| `vibeflow:setSettings` | core | `updateSettings(patch)` | | `appearance` in the patch is ignored — only the `appearance:*` handlers write it; `claudeFullscreen` and `tmuxPromptDismissed` must be booleans; `agentCrew.enabled: false` is refused with `AGENT_CREW_BUSY` while a pipeline card is not over or a member has an In Progress card |
| `appearance:setBackground` / `appearance:clearBackground` / `appearance:setVisibility` | core | `setBackground({ mime, dataBase64 })`, `clearBackground()`, `setBackgroundVisibility(n)` | | Image lands in `<storeDir>/appearance/background.<ext>` (PNG/JPEG/WebP, magic bytes checked, ≤ 20 MB); served at `GET /appearance/background` |
| `settings:jevKeyStatus` / `settings:saveJevApiKey` / `settings:removeJevApiKey` | core | Jev key status, save, remove | | Key is stored in a host-only file, never in board state; status returns no key bytes |
| `projects:listRecent` | core | `listRecentProjects()` | | |
| `board:getCliLaunchInfo` | core | `getCliLaunchInfo()` | | Now reads `PlatformServices.sourceRoot()` |
| `attachments:write` | core | `writeAttachments(id, files)` | | Into the worktree, or the staging dir while the card has none |

## Sessions (PTY)

| Channel | Where | `VibeFlowApi` | Path in | Notes |
|---|---|---|---|---|
| `pty:start` | core | `term.start({ taskId, launch })` | ~~cwd, command~~ | **Done.** The renderer sends a launch intent (`{ resume, includeTaskPrompt }`, or none for a shell). Core resolves the cwd and builds the command (`launch.ts`, formerly `renderer/lib/claude.ts`). A launch on a card with no worktree provisions it first (`ensureProvisioned`); a shell on one is refused. A shell or a resume on a running session re-attaches to it on either backend. Cards without a model ask Jev for model (and effort when `auto`), scouting the worktree read-only with the strongest model when Jev cannot judge; cards with a model and `auto` effort ask Jev for effort only; a model plus manual effort bypasses Jev. When Jev is unavailable (no key, quota 402/429, any failed request), no `--model` / effort flag is sent, so the CLI keeps its own current setting; only a failed scout launches the strongest model at `high`. |
| `terminal:start` | core | `term.startStandalone({ sessionKey, taskId?, projectPath? })` | selected folder when no task exists | Starts an independent shell in a running card's branch worktree (provisioning it if needed), or the project directory for Backlog and completed cards without a worktree. Manually selected directories are validated; with neither a task nor a folder the shell opens in the home directory (entry saved without `projectPath`, not recorded as a recent project). Saved to `VibeFlowState.terminals` (with `title`) before the session starts, so every frontend lists it and a reloaded page re-attaches; a pty that is still running is re-attached, not restarted. `pty:kill` releases it and drops the entry, as does deleting its card. |
| `terminal:rename` | core | `term.renameStandalone(sessionKey, title)` | | Renames a saved standalone terminal; a blank title is ignored. Returns the state. |
| `layout:set` | core | `term.setLayout(scope, cells)` | | Saves a card's workspace layout (`scope: <taskId>`, its own terminal plus at most 3 forks); the 終端機 page has no layout (terminals show in opening order), so any other scope is refused. Rejects malformed or overlapping cells and unknown terminals. Returns the state. |
| `terminal:fork` | core | `forkTask(taskId)` | `terminal:forked`, `state:changed` | Forks a running Claude card's conversation (`claude --resume <executor> --fork-session --session-id <new>`, no hooks, same board env) into a new standalone terminal in the card's worktree, placed in the card's workspace when it holds fewer than four terminals. `NOT_SUPPORTED` for Codex, `NOT_RUNNING` unless the card is In Progress and its session's transcript exists. Returns `{ sessionKey, forkSessionId, inWorkspace }`. |
| `pty:input` | core | `writeInput(id, data)` | | Keyed by `sessionKey`, not task id (a task has several terminal tabs) |
| `pty:resize` | core | `resize(id, cols, rows)` | | Same `sessionKey` note |
| `pty:kill` | core | `stopSession(id)` | | |
| `claude:sessionExists` | core | `term.sessionExists(taskId)` | ~~cwd~~ | **Done.** Takes the task id |

## Git and review

| Channel | Where | `VibeFlowApi` | Path in | Notes |
|---|---|---|---|---|
| `git:getInfo` | core | `inspectProject(path)` | projectPath | Runs before a task exists, so a path is the only possible input |
| `git:initRepository` | core | `initRepository(path)` | projectPath | Same |
| `git:getDiff` | core | `getDiff(id)` | | |
| `git:getDiffEntries` | core | `getDiffEntries(id, opts)` | | |
| `git:getDiffFile` | core | `getDiffFile(id, file)` | | `file` is relative to the worktree. Keep the containment check |
| `git:getUnsavedWork` | core | `getUnsavedWork(id)` | | `{ uncommitted, unpushed }` for the finish confirmation; a count that cannot be read is null; null for a card without its own git worktree; local only |
| `git:listCommits` | core | `listCommits(id)` | | `base..HEAD` commits (≤50) + uncommitted summary; local only, safe to poll |
| `git:getCommitEntries` | core | `getCommitEntries(id, ref)` | | `ref` = hex sha of a `base..HEAD` commit, or `'working'`; anything else → null / invalid |
| `git:getCommitFile` | core | `getCommitFile(id, ref, file)` | | `file` must be one of that commit's entries |
| `git:getDoneCommitDiff` | core | `getDoneCommitDiff(id, sha)` | | `sha` must be in `task.outcome.commits`. Project base first (fetches base), else the PR via `gh api` |
| `git:getDoneCommitFile` | core | `getDoneCommitFile(id, sha, file)` | | Only for a commit the base contains |
| `git:approve` | core | `approve(id, message)` | | |
| `git:generateCommitMessage` | core | `generateCommitMessage(id)` | | |
| `git:getPrStatus` | core | `getPrStatus(id)` | | |
| `git:getGithubCompareUrl` | core | `getCompareUrl(id)` | | |
| `git:refreshBase` | drop | | | Handler with no preload or renderer caller |

## Artifacts, sub-agents

| Channel | Where | `VibeFlowApi` | Path in | Notes |
|---|---|---|---|---|
| `task:listArtifacts` | core | `listArtifacts(id)` | | |
| `task:readArtifact` | core | `readArtifact(id, name)` | | |
| `task:openArtifactsDir` | platform | `openArtifactsDir(id)` → `openPath` | | Core resolves the directory, and the host opens it. That works for the Web UI too, because core runs on the user's machine |
| event `subagents:update` | core | `on('subagents:changed')` | | |
| event `pty:reset` | core | `term.onReset(cb)` | | `{ sessionKey }` just before a launch command starts in that session (a start, a new session, a pipeline hand-off). The terminal clears its screen and expects the new agent; a shell tab never gets it. |
| event `terminal:forked` | core | `onTerminalForked(cb)` | | `{ taskId, sessionKey, inWorkspace }` after `terminal:fork`; the Web UI focuses the fork when it shows that card's workspace. |

## Chat

| Channel | Where | `VibeFlowApi` | Path in | Notes |
|---|---|---|---|---|
| `chat:load` | core | `chat.load(id)` | | |
| `chat:send` | core | `chat.send(id, text, …)` | ~~worktreePath~~ | **Done.** Worktree, workspace and agent come from the task |
| `chat:cancel` | core | `chat.cancel(id)` | | |
| `chat:compact` | core | `chat.compact(id)` | | |
| event `chat:chunk` / `chat:phase` | core | `on('chat:chunk')` / `on('chat:phase')` | | Pushed through `EventSink` |

## Library

| Channel | Where | `VibeFlowApi` | Path in | Notes |
|---|---|---|---|---|
| `library:list` | core | `library.list()` | | |
| `library:import` | core | `library.import(kind, source)` | sourcePath | The user picked it. Web UI needs a path input or an upload |
| `library:create` / `read` / `update` / `setDescription` / `setEnabled` / `delete` | core | `library.*` | | |
| `library:restoreBuiltin` | core | `library.restoreBuiltin(name)` | | Name only; must be a skill this install ships |
| `library:removedBuiltins` | core | `library.removedBuiltins()` | | Shipped skills the user deleted |
| `library:getLaunchInfo` | — | — | ~~worktreePath~~ | **Removed.** Only launch assembly needed it, and that runs in core now |

## Agents and accounts

| Channel | Where | `VibeFlowApi` | Path in | Notes |
|---|---|---|---|---|
| `env:detectAgents` | core | `detectAgents()` | | |
| `agents:listModels` | core | `listAgentModels(agent, refresh?)` | | From the agent CLI's own catalog (no API key), cached in host memory since host start; never starts a CLI unless `refresh` (Claude `initialize` handshake / `codex app-server` `model/list`). Each model carries its effort levels; `pending` / `loginRequired` flag a fallback list |
| `settings:connectAgent` / `settings:refreshAgentModels` | — | — | | **Removed.** Model lists no longer need a provider API key |
| `settings:githubAuthStatus` | core | `github.status()` | | |
| `settings:startGithubAuthLogin` | core | `github.startLogin()` | | Streams `github-auth:event` to the requesting frontend |
| `settings:cancelGithubAuthLogin` | core | `github.cancelLogin()` | | |
| `settings:logoutGithubAuth` | core | `github.logout()` | | |
| event `github-auth:event` | core | `on('github:auth')` | | |
| `github:inbox` | core | `getGithubInbox({ force? })` | | Account-wide search discovers GitHub repos with open Issues/PRs involving the `gh` user, even without board cards; results cached 5 min, with board `origin`s used only to map a local project path |
| `github:prPanel` | core | `getPrPanel(taskId, { force? })` | | A card's PR (by `Task.github` PR, else newest PR whose head is its branch): state, merge state, checks, comments except the viewer's, in one `gh api graphql` call; answer shared per card for 30 s, in-flight calls shared even when forced; master / no-branch / unstarted / non-GitHub cards answer `not-applicable` without calling `gh` |
| `github:markPrReady` | core | `markPrReady(taskId)` | | `gh pr ready` on the card's PR (resolved by core), then drops that card's cached panel |
| `github:taskLinks` | core | `getGithubTaskLinks({ force? })` | | Task id → linked Issue/PR (card's `github` source, PR by branch, `outcome.pr`, closing issues) |

## Plan usage (plan-usage)

The Agent page that drew these is gone (agent-canvas); the channels stay for the canvas.

| Channel | Where | `VibeFlowApi` | Path in | Notes |
|---|---|---|---|---|
| `usage:planSnapshot` | core | `usage.planSnapshot()` | | Reads `~/.claude/usage-snapshot.json` (written by the user's status line): `missing` / `invalid` / `ok` with 5h and 7d windows; no arguments |
| `usage:codexSnapshot` | core | `usage.codexSnapshot()` | | Codex App Server rate limits, cached for 30 seconds. No arguments. Returns `ok` or `unavailable`. |

## Taste loop (taste-loop)

Ledgers live in `<userData>/taste/` (`personal.json`, `projects/<key>.json`, `pending/<taskId>.json`), never in the store. Handlers take entry ids or task ids; `taste:createRetro` and `taste:add` / `taste:approve` take a `projectPath` only where no card exists yet. Errors carry `code` (`TASTE_*`, `TASK_NOT_RUNNING`, `NOT_A_REPO_CARD`, `VERIFY_BUSY`, `NOT_AN_UPGRADE_CARD`).

| Channel | Where | Replacement | Notes |
|---|---|---|---|
| `taste:verify` | core | `taste.verify(taskId)` | Starts the verify-and-fix loop on an In Progress card (checks, a headless reviewer, findings through the mailbox, up to 2 rounds; the next round starts when the agent's turn ends). Refuses pipeline (`TASTE_PIPELINE_CARD`), master/skin and non-running cards and a card already verifying (`VERIFY_BUSY`). State lives in `Task.tasteVerify` |
| `taste:dismissVerify` | core | `taste.dismissVerify(taskId)` | 接受現況: `needs_you` / `stalled` / `failed` → `passed` with `acceptedAt`; otherwise `TASTE_VERIFY_NOT_WAITING` |
| `taste:mark` | core | `taste.mark({ taskId, file, excerpt, note, polarity })` | A diff mark: a new candidate with a `diff` catch |
| `taste:add` | core | `taste.add({ statement, why?, moment, taskId? \| projectPath? })` | Neither = a personal candidate |
| `taste:list` / `taste:pendingCount` | core | `taste.list()` / `taste.pendingCount()` | Every ledger; proposals waiting for the person |
| `taste:approve` | core | `taste.approve({ entryId, layer?, projectPath? })` | Creates a Backlog upgrade card; a personal entry needs `projectPath` (`TASTE_PROJECT_REQUIRED`) and gets a linked project entry |
| `taste:reject` / `taste:retire` | core | `taste.reject` / `taste.retire({ entryId, reason })` | Rejecting a re-proposal keeps the doc-layer rule; retiring an enforced rule creates a Backlog withdrawal card |
| `taste:enforce` | core | `taste.enforce({ taskId, layer, where, command? })` | From an upgrade card; promoted when its PR merges (`taste:refresh`, also run after every cleanup) |
| `taste:refresh` | core | `taste.refresh()` | Upgrade PRs: MERGED → promoted, CLOSED → back to proposed |
| `taste:createRetro` | core | `taste.createRetro({ projectPath, errorText })` | A Backlog card that traces an error found after release |
| `taste:setScoring` | core | `taste.setScoring({ taskId, enabled })` | Per-card AI scoring switch (`Task.tasteScoringOff`), any column; off drops queued material, a running score finishes. Returns `{ tasteScoringOff }` |
| `taste:metrics` | core | `taste.metrics()` | `{ metrics, line }`; `line` is the one-line digest, null while the ledgers are empty |
| event `taste:changed` | core | `taste.onChanged(cb)` | A ledger was written |

## Canvas (agent-canvas)

The canvas keeps its own `<userData>/canvas-state.json` (`CanvasState`, its own version) and its files under `<userData>/canvas/` (`research/<id>/` is a research session's working folder; `tasks/<id>/` holds the confirmed `spec.md` / `plan.md` and each node run's report `runs/<seq>.md`). The board's store never sees it. Sessions are keyed `canvas_r_<researchId>` and `canvas_n_<taskId>_<seq>`; `pty:input` / `resize` / `scroll-*` / `peek` accept them while the canvas knows the key. Handlers take ids; a `projectPath` only for a new research or a PR to take over. Errors from the engine carry `code` (`UNKNOWN_CANVAS_TASK`, `UNKNOWN_RESEARCH`, `NOT_CONFIRMED`, `NOT_AWAITING`, `HAS_CHANGES`, `INVALID_TEMPLATE`, `TEMPLATE_IN_USE`, `BUILTIN_TEMPLATE`, `NOT_WAITING`, `INVALID_ACTION`, `MISSING_VERDICT`, `NOT_CURRENT`, …).

| Channel | Where | Replacement | Notes |
|---|---|---|---|
| `canvas:state` | core | `canvas.state()` | Researches, tasks, templates, settings |
| event `canvas:changed` | core | `canvas.onChanged(cb)` | The whole `CanvasState` after every change |
| event `canvas:notify` | core | `canvas.onNotify(cb)` | `{ taskId, kind: 'waiting' \| 'done' \| 'ready', title, reason }`, only while notifications are on. `taskId` is a task's or a plan's; `ready` = a plan waits to be confirmed or an investigation has its conclusion |
| `canvas:research:create` | core | `canvas.createResearch({ title, background?, projectPath, agent?, model?, effort? })` | Starts the research session in its own folder: Claude with `--add-dir <project>` and `permissions.deny` on the project, Codex with `-s workspace-write`. Records the project as recent |
| `canvas:research:kind` | core | `canvas.setResearchKind({ researchId, kind })` | The person's choice; tells a running session what its outputs now are. Refused with `TARGET_BLOCKED` while its dialog is open |
| `canvas:research:route` | core | `canvas.setResearchRoute({ researchId, route })` | The person's choice of size (`RESEARCH_ROUTES`), as the kind above. The agent cannot change it afterwards; `NO_ROUTE` on an investigation |
| `canvas:research:batch` | core | `canvas.setBatch({ researchId, key, action })` | One batch of a confirmed large order: `cancel` one that has not been split yet, `start` one that would go on waiting (also a cancelled one, or one whose plan was deleted). `UNKNOWN_BATCH`, `BATCH_STARTED` otherwise. A batch whose `after` are done is split without this: core starts a plan with `parentId` and `batchKey` |
| `canvas:research:continue` | core | `canvas.continueResearch({ researchId, text?, role? })` | Back to 研究中 (a confirmed research stays confirmed); one that had passed is checked again when the next turn ends; restarts an ended Claude session with `--resume` and clears `sessionClosed`. A plan that stopped over changed project files takes them as its new baseline. `text` (or a short 「接著做」) is what the session is told; when it cannot be, the plan stays as it was. On a large plan that waits for its confirmation the text goes to `role` (default `pm`), and the roles after it look again; `INVALID_ROLE` in any other state |
| `canvas:research:decide` | core | `canvas.decideResearch({ researchId, action, note?, requestId? })` | Answers a plan that stopped (`status: 'waiting'`, `waiting.kind`): `reply`, `go_on`, `recheck`, `allow` / `deny` (as `canvas:task:decide`), `plan_it` / `close` on the analyst's conclusion, `send_back` when a role sent the plan back once too often; what fits is `planActions` in `factory-view.ts`, anything else is `INVALID_ACTION` |
| `canvas:research:recheck` | core | `canvas.recheckResearch(id)` | 重新檢查: the same check as `research done`, asked by the person. Answers `{ ok, problems, files? }`; passing moves it to 等你確認 |
| `canvas:research:proposals` / `canvas:research:confirm` | core | `canvas.saveProposals(…)` / `canvas.confirmResearch({ researchId, proposals, start? })` | Only at 等你確認. Confirm creates the tasks (each with its `criteria` ids, unknown ones dropped) and copies spec / plan into each task's folder, then ends a Claude research's session (`sessionClosed`); Codex's stays. `start` puts every task with a loop into it at once. Tasks that wait on each other in a ring are refused (`WAITING_RING`), here and in `canvas:task:edit` |
| `canvas:research:delete` | core | `canvas.deleteResearch(id)` | Ends the session and removes the research folder; its tasks stay |
| `canvas:research:files` | core | `canvas.researchFiles(id)` | `{ spec, plan, tasks, conclusion, criteria }` |
| `canvas:submit` | core | `canvas.submit({ text, projectPath, agent?, model?, effort?, schedule?, kind?, route?, cloud?, attachments? })` | Text that opens with a link to the signed-in user's own PR in this project goes straight to PR 照護 (`NOT_YOUR_PR`, `OTHER_REPO`, `PR_TAKEN` otherwise), and what follows the link is its first event; any other text starts a research, with the agent of `settings.planning` when none is given (Claude without either). `kind` and `route` are not judged again by the agent. `attachments`: at most 10 files of 10 MB, kept in `attachments/` of the plan and of each task. Answers `{ id }` of the task or research |
| `canvas:task:place` | core | `canvas.place({ taskId, templateId })` | Snapshots the template's latest version |
| `canvas:task:stop` / `canvas:task:rerun` / `canvas:task:goBack` | core | `canvas.stop(id)` / `canvas.rerun(id)` / `canvas.goBack({ taskId, nodeId, note? })` | Stop ends the session and returns the task to planning, keeping branch, worktree and its place (`parked`). All three give up a message still waiting for the input box, refuse a finished task with `TASK_DONE`, and the last two one that has not begun with `NOT_BEGUN` |
| `canvas:task:continue` | core | `canvas.continueTask(id)` | A stopped task goes on from `parked`; `NOT_STOPPED` without one |
| `canvas:task:decide` | core | `canvas.decide({ taskId, action, note?, nodeId?, requestId? })` | Answers what the task waits on; the allowed actions depend on `waiting.kind`. `allow` needs `waiting.request` shown whole (`UNKNOWN_PROMPT`) and still open in the terminal (`STALE_PROMPT`; `requestId` = the one the person read). A node whose turn ended without a report waits as `question` (with `waiting.message`, the agent's last reply) or `no_report`; `reply` sends `note` into the node's session, brought back with `--resume` when it ended (Codex: the step runs again with the question and the answer). `go_on` does the same without a note, `fix` sends back what the hand-off check missed, `upgrade` moves a 小改動 that grew to a full flow with its commits, `finish` skips 開 PR and the PR watch |
| `canvas:task:adjust` | core | `canvas.adjust({ taskId, text })` | 追加或調整: pauses the step (its session stays) and starts an assessment session `canvas_a_<taskId>_<n>` in `canvas/tasks/<id>/adjust/<n>/`; more text while one is open joins it. A task without a spec (PR 照護) hands the text straight to its session. Answered through `canvas:task:decide` with `adjust_apply`, `adjust_apply_all`, `adjust_separate`, `adjust_merge`, `adjust_drop` or `adjust_retry` |
| `canvas:task:flow` | core | `canvas.changeFlow({ taskId, kind })` | 改流程, as an adjustment; `HAS_CHANGES` once the branch holds any of the task's work |
| `canvas:task:versions` | core | `canvas.versions(taskId)` | Every version's spec and plan with who let it through, and the draft in hand. The current one is `spec.md`, older ones are in `versions/<n>/`. `flowBlocker` says why the task cannot take another flow (`null` = it can) |
| `canvas:task:basedOn` | core | `canvas.basedOn({ taskId, text })` | Plans a new task with this one's spec copied to the research's `base/` |
| `canvas:adjust:report` | core | `canvas.adjustReport({ sessionKey, effect, kind?, reason? })` | `vibeflow canvas adjust done`; checked at once, acted on when the turn ends |
| `canvas:task:prPanel` / `canvas:task:markPrReady` | core | `canvas.prPanel({ taskId, force? })` / `canvas.markPrReady(taskId)` | The card PR chip's data for a canvas task (`github.prPanelFor`): by `task.pr` number, else the worktree's branch; `not-applicable` without either |
| `canvas:task:checkPr` | core | `canvas.checkPr(taskId)` | A task waiting for the next PR event at `watch_pr` (no session yet, or one with `idleAt` set) restarts its watcher, which polls the PR at once; `false` otherwise |
| `canvas:task:edit` / `canvas:task:delete` | core | `canvas.editTask(…)` / `canvas.deleteTask(id)` | Edit: planning only. Delete: a stopped or finished task (`TASK_IN_LOOP` otherwise). Removes the worktree, refuses with `HAS_CHANGES` over anything not committed, and keeps a branch that has commits |
| `canvas:task:files` | core | `canvas.taskFiles(id)` | Spec, plan, criteria and reports |
| `canvas:task:artifacts` / `canvas:task:artifact` / `canvas:task:openArtifacts` | core | `canvas.artifacts(id)` / `canvas.artifact(id, name)` / `canvas.openArtifacts(id)` | What the steps left in `canvas/tasks/<id>/artifacts/` (`VIBEFLOW_ARTIFACTS_DIR` of every step): the list, one file's content (never outside the folder), the folder in the file manager |
| `canvas:task:rangeDiff` / `canvas:task:rangeFile` | core | `canvas.rangeDiff(id)` / `canvas.rangeFile(id, path)` | A task's whole change since it began: its worktree while it has one (commits, uncommitted changes and new files), then the local branch, else its PR's files through `gh`, else a `reason`; one file's old/new content |
| `canvas:template:save` / `canvas:template:validate` | core | `canvas.saveTemplate({ templateId, name?, nodes, signals? })` / `canvas.validateTemplate(nodes)` | Every node field is checked (`parseNodes`); save refuses `errors` and bumps the version. `signals` (≤ 500 characters) tells the planning agent when to pick the flow; changing only them does not mark a built-in as modified |
| `canvas:template:gate` | core | `canvas.setGate({ templateId, gate })` | `always` / `small` / `auto`: whether a plan for this loop waits for the person. No new version; PR 照護 has none |
| `canvas:template:create` / `canvas:template:restore` / `canvas:template:delete` | core | | Built-ins cannot be deleted; a template with running or queued tasks cannot be deleted |
| `canvas:night:add` / `canvas:night:remove` / `canvas:night:startNow` | core | `canvas.nightAdd({ taskId, templateId? })` / `canvas.nightRemove(id)` / `canvas.nightStartNow(id)` | Tonight's list. Adding runs the plan's checks at once on a throwaway worktree of the base (only commands the project's docs or config spell out) and asks `gh` whether it can push; a failure waits as `preflight`. A running task joins after its current step |
| `canvas:night:order` | core | `canvas.nightOrder(ids)` | The order tasks start in |
| `canvas:night:start` / `canvas:night:end` / `canvas:night:seen` | core | `canvas.nightStart()` / `canvas.nightEnd()` / `canvas.nightSeen()` | A shift runs until the next end time. Refused with an empty list (`NOTHING_TONIGHT`), while one is open (`SHIFT_OPEN`) and while the board's 下班派工 is on (`BOARD_SHIFT`); `vibeflow:setRelease` is refused during a shift (`CANVAS_SHIFT`). `seen` puts the results away |
| `canvas:night:settings` | core | `canvas.nightSettings({ auto?, start?, end?, concurrency?, keepAwake? })` | `HH:MM` local time, 1–20 at a time |
| `canvas:roles` | core | `canvas.roles()` → `{ roles: { id, text }[], sources }` | What VibeFlow ships for each factory role (`builtin-roles/`), read-only |
| `canvas:settings:save` | core | `canvas.saveSettings({ maxRunning?, planning?, cloudEnvironments?, roles? })` | `roles`: per role `{ agent?, model?, effort?, extra? (≤ 2000), off? }`, `off` only for `ux` and `architect`; the object replaces the saved one. `maxRunning`: 1–50, or `null` = no limit. `planning`: `{ agent, model?, effort? }`, who writes the plans |
| `canvas:cloud:default` | core | `canvas.cloudDefault()` | The Claude environment id in `~/.claude/settings.json`, or `null` |
| `canvas:cloud:pick` / `canvas:cloud:pickInput` / `canvas:cloud:pickCancel` | core | `canvas.startCloudPick()` / `canvas.inputCloudPick(data)` / `canvas.cancelCloudPick()` | Runs Claude Code's `/remote-env` in a pty; the picked id is reported and the previous default put back. One at a time |
| event `canvas:cloud:event` | core | `canvas.onCloudPick(cb)` | `CloudPickEvent`: `starting`, `output`, `picked { id, name }`, `cancelled`, `error` |
| `canvas:attach` | core | `canvas.attach({ sessionKey, cols?, rows? })` | Joins a running canvas session; never starts an agent. `null` when it is not running |
| `canvas:progress` | core | `canvas.progress(sessionKey)` | The session's progress snapshot |
| `canvas:report` | core | `canvas.report({ sessionKey, verdict?, report? })` | `vibeflow canvas node done`. Acted on when the turn ends |
| `canvas:research:report` | core | `canvas.researchReport({ sessionKey, route?, kind?, with?, back?, reason? })` | `vibeflow canvas research route|kind|back|done`; the first two write `guide.md` in the planning folder; `large` / `clarify`, `back` and a finished role hand over when the turn ends (`handoff`), to a session `canvas_r_<id>_<n>`; `STAGE_OVER` from a session that has handed over; done is checked at once and answers what is missing |

`cloud` in `canvas:submit`, `canvas:research:confirm` / `proposals` and `canvas:task:edit` is `{ agent, id }` of an environment in `settings.cloudEnvironments` (`null` in an edit = this computer). While a task is in the cloud, `canvas:task:adjust` sends the text to its session, or takes over the PR a link names.

## Habitat (agent-habitat)

Themes, their designers and which character an agent has in each: `<userData>/habitat-state.json` (`HabitatState`) and `<userData>/habitat/` (`themes/<id>/` is a designer's working folder, `kept/<id>.json` the last version of a theme that passed the check, `assets/<name>/` the library of models, `workshop/` the folder of the agent that makes them). The agents themselves are the Agent Server's, below.

| Channel | Where | Replacement | Notes |
|---|---|---|---|
| `habitat:state` / event `habitat:changed` | core | `habitat.state()` / `habitat.onChanged(cb)` | The whole `HabitatSnapshot`, sessions' status included |
| `habitat:characters:set` | core | `habitat.setCharacters(agentId, characters)` | Theme id → character; `null` when the agent is deleted. Themes that are gone are left out |
| `habitat:theme:read` | core | `habitat.readTheme(id)` | The last version that passed the check, with its revision; built-in things it names are already its parts, and `models` has the version of each of its own library's. The files are at `GET /habitat-assets/<name>/<model.glb\|picture.png>?v=<version>` (same cookie as the page) |
| `habitat:theme:select` | core | `habitat.selectTheme(id)` | |
| `habitat:theme:create` | core | `habitat.createTheme({ name, brief, base, agentCli, model?, effort? })` | Copies `base` and starts its designer; does not select it. Nothing stays when the designer cannot start |
| `habitat:theme:tell` / `habitat:theme:stop` / `habitat:theme:delete` | core | `habitat.tellDesigner(id, text)` / `habitat.stopDesigner(id)` / `habitat.deleteTheme(id)` | Own themes only |
| `habitat:asset:builtins` | core | `habitat.builtinAssets()` | Name, label and theme of each built-in thing |
| `habitat:asset:add` | core | `habitat.addAsset({ name, label, source, author, license, dataBase64, replace? })` | One GLB, checked again here (`habitat-model.ts`); `NAME_TAKEN` without `replace`, `BAD_MODEL` with the reason |
| `habitat:asset:picture` / `habitat:asset:delete` | core | `habitat.setAssetPicture(name, version, dataBase64)` / `habitat.deleteAsset(name)` | The picture is drawn by the page; it is left out when the model has changed since |
| `habitat:maker:tell` / `habitat:maker:stop` | core | `habitat.tellMaker({ text, agentCli?, model?, effort? })` / `habitat.stopMaker()` | Session `habitat_m_maker`; what it writes to `workshop/out/` comes into the library by itself |
| `habitat:light:save` | core | `habitat.saveLight(themeId, dataBase64)` | Light the page worked out for one of the person's themes, kept in `habitat/light/<id>.bin`; checked first, and a rough version never replaces a finished one. Read back over HTTP: `/habitat-assets/<id>/light.bin` |
| `habitat:look:set` | core | `habitat.setLook(themeId, look)` | Replaces the person's strengths for that theme; `null` clears them |
| `habitat:attach` | core | `habitat.attach({ sessionKey, cols?, rows? })` | As `canvas:attach` |

## Agent Server (agent-server)

The table lives in `packages/agent-server/src/server.ts`, not in core; `packages/cli/src/agent-host.ts` adds it to the host's.
The frontend API is `createAgentServerClient(transport)` (`packages/agent-server/src/client.ts`), in the page as `window.vibeflowAgents`.
State: `<userData>/agent-server/`.

| Channel | Client | Notes |
|---|---|---|
| `agentServer:state` / event `agentServer:changed` | `state()` / `onChanged(cb)` | The whole `ServerSnapshot` |
| `agentServer:events` / event `agentServer:event` | `events(threadId, after?, limit?)` / `follow(threadId, …)` | From a `seq` on, without a gap; `follow` asks again after a reconnect |
| event `agentServer:delta` | | Text while it is written; never kept |
| event `agentServer:notify` | | `{ goalId?, assignment?: { id, threadId }, title, kind: 'waiting' \| 'done' \| 'incomplete', reason }`: a goal that waits, is done or incomplete, or split work that waits to be confirmed or is all over. A part that is done is not told by itself |
| `agentServer:agent:save` / `:delete` / `:stop` | `saveAgent`, `deleteAgent`, `stopAgent` | |
| `agentServer:room:save` / `:delete` | `saveRoom`, `deleteRoom` | The lobby is `all`, an agent alone `dm-<agentId>`, a goal's thread `goal-<goalId>` |
| `agentServer:room:lead` | `setLead(threadId, agentId \| null)` | Who splits the work of a room or the lobby; `null` = its product owner, else VibeFlow |
| `agentServer:assignment:request` | `requestAssignment(threadId, text?)` | 交辦: posts the words, or a stock sentence, and has the work split whatever they say |
| `agentServer:assignment:update` / `:confirm` / `:stop` | `updateAssignment(id, revision, { summary, parts })`, `confirmAssignment(id, revision)`, `stopAssignment(id)` | The first two are refused when `revision` is not the latest (`CHANGED`), and a second confirmation is `ALREADY_SETTLED`. No run's token reaches these |
| `agentServer:assignment:part` | `changePart(id, part, { do: 'start' \| 'cancel' \| 'give', agentId? })` | One part of a confirmed split |
| `agentServer:post` | `post(threadId, text, { mode?, rounds? })` | `mode`: `steer` (default), `queue`, `instead` |
| `agentServer:talk:stop` | `stopTalk(threadId)` | No further round |
| `agentServer:answer` | `answer(requestId, 'once' \| 'goal' \| 'deny')` | The first answer counts |
| `agentServer:goal:create` / `:criteria` / `:resume` / `:priority` / `:stop` / `:delete` | `createGoal`, … | `criteria` confirms a draft or replaces them; `resume` may raise limits |
| `agentServer:goal:report` / `:files` / `:file`, `agentServer:output` | | Names are looked up in the goal's own folder |
| `agentServer:files`, `agentServer:file:read` / `:add` / `:delete` | | A thread's shared folder |
| `agentServer:memory:read` / `:write` / `:versions` / `:version`, `agentServer:proposal:accept` / `:reject` | | Owner: an agent's id or `user` |
| `agentServer:schedule:save` / `:enable` / `:delete`, `agentServer:hook:create` / `:enable` / `:delete` | | A hook's secret is in the answer to `create` only |
| `agentServer:settings` | `settings(…)` | |
| `agentServer:terminal:open` / `:close` | | Takes a direct chat over in a terminal (Claude); the page attaches with `terminal:attach` |
| `agentServer:report` | | `vf-agent`, with its run's token |

Outside the table: `POST /hooks/<id>` (`web-server.ts` `onHook`), loopback only, with the hook's own secret instead of the page's.

## Host-specific

| Channel | Where | Replacement | Notes |
|---|---|---|---|
| `dialog:pickFolder` | removed | | The Web UI uses the path input plus the recent-projects list |
| `host:autostart` / `host:setAutostart` | host | `getAutostart()` / `setAutostart(on)` | `{ supported, on, reason? }`; global npm installs on macOS and Windows |
| `dialog:pickLibrarySource` | removed | | The Web UI asks for a typed path |
| `dialog:pickFolder` | platform | `PlatformServices.pickFolder` (`folder-dialog.ts`) | Native folder dialog on the host (osascript / PowerShell / zenity, kdialog). Returns `{ path }`, `{ canceled }` or `{ unsupported }`; the renderer falls back to a typed path on unsupported or error |
| `shell:openExternal` | platform | `PlatformServices.openExternal` | The browser frontend can simply `window.open` |
| `app:getVersion` | core | `getVersion()` | Read from `package.json` instead of `app.getVersion()` |
| `app:relaunch` | electron (removed) | | Hot update of the `.app` |
| `remote-update:getState` / `check` / `download` / `install` | electron (removed) | | electron-updater. npm installs update through npm |
| event `remote-update:state` / `update:available` | electron (removed) | | |
| event `state:changed` | core | `on('task:changed')` … | Today this pushes the full state after a CLI write. Also emit it after every core mutation, so a second frontend stays in sync |
| `message` | drop | | nextron scaffold echo |

## Pushed events via `EventSink`

`pty.ts` and `chat-session.ts` now take an `EventSink`
(`packages/core/src/events.ts`) instead of Electron's `WebContents`; the
WebSocket connections behind `EventBus` implement it.

### Terminal file preview

| Channel | Input | Result |
|---|---|---|
| `terminal:readFile` | `{ sessionKey, path }` | `TerminalFileResult`: bounded image/text preview, binary reason, or typed file error |
| `terminal:existingFiles` | `{ sessionKey, paths }` | `string[]`: the candidates (first 128) that resolve to an existing regular file; stat only, no read. Lets link detection accept paths that span spaces or agent-inserted line breaks |
| `terminal:openFile` | `{ sessionKey, path }` | `TerminalFileOpenResult`: explicit host OS open, success or error message |

All three require a known session. Core resolves relative paths from its launch directory;
local absolute paths and `file:` URLs are accepted. Special files and remote URLs
are rejected. Files are read only after a user clicks; OS opening is a separate action.
