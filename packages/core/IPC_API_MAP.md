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
| `workspaceGrid:set` | core | `term.setGrid(grid)` | | Saves the multi-card workspace's card order and group presets (`{ order, groups }`). Rejects a malformed grid or a card that is not In Progress. Returns the state, whose `workspaceGrid` is matched to the running cards. |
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

## Agent page (agent-crew)

Spec: [docs/features/agent-crew](../../docs/features/agent-crew/spec.md). Seats live in `VibeFlowState.agents`;
seat states are derived in `agent-crew.ts`, which the renderer bundles too.

| Channel | Where | `VibeFlowApi` | Path in | Notes |
|---|---|---|---|---|
| `agents:runningIds` | core | `agents.runningIds()` | | Task ids whose session is alive (feeds the member states) |
| `agents:create` | core | `agents.create(input)` | | Name, avatar, limit, Library skills, instruction (to `<store>/agents/<id>/`); `SEATS_FULL` past 12, `INVALID_NAME` |
| `agents:update` | core | `agents.update(input)` | | Same fields; only the person writes the instruction |
| `agents:remove` | core | `agents.remove(agentId)` | | Cards keep running and lose `agentId`; its session terminal stays and loses `memberId`; the member's folder is deleted |
| `agents:openSession` | core | `agents.openSession({ agentId, projectPath, agentCli, model? })` | | A standalone terminal (`memberId` set) running the agent in that folder with the member's prompt and skills; no card, worktree or board CLI. One per member (`SESSION_OPEN`); stores the pick as `sessionDefaults`. Returns `{ sessionKey }` |
| `agents:dismissNotice` | core | `agents.dismissNotice()` | | Clears `agentCrewNotice` (captains retired by the migration) |
| `agents:dispatch` | core | `agents.dispatch({ agentId, taskId })` | | A Backlog card gets `agentId`, moves to In Progress and answers; its launch (worktree, Jev routing, agent) runs in the background with the card's own settings, and a failed one returns the card to Backlog with `launchError`; `AGENT_CREW_OFF`, `SEAT_FULL`, `NOT_DISPATCHABLE` (`dispatchProblem`) |
| `agents:retro` | core | `agents.retro({ agentId, taskId, runId? })` | | Retro of one of its Done cards by hand (retry); with `runId`, of one pipeline stage run (result written to `pipeline.history[i].retro`); `AGENT_CREW_OFF`, `NOT_MEMBER_CARD`, `NOT_DONE`, `ALREADY_REVIEWED`, `RETRO_RUNNING` |
| `pipeline:saveSettings` | core | `pipeline.saveSettings({ stages?, maxRounds? })` | | Writes `settings.agentCrew.pipeline` (dispatch defaults); validated members, CLI, effort, rounds 1–5 |
| `pipeline:start` | core | `pipeline.start({ taskId, stages?, config, confirmPlan, maxRounds?, child?, tonight? })` | | A Backlog card enters the stage pipeline (agent-pipeline); answers before its first stage launches (in the background; a failed launch opens the `launch_failed` gate) or parks it in Backlog (`waiting_slot`). A master card takes `child` (its cards' config) instead of `stages`; `tonight` waits for 下班派工 (`scheduled`); `AGENT_CREW_OFF`, `NOT_DISPATCHABLE`, `INVALID_PIPELINE`, `NO_BOARD_CLI` |
| `pipeline:report` | core | `pipeline.report({ taskId, verdict? })` | | `vibeflow task stage done`: records the report; the host checks and hands on when the turn ends; `NOT_PIPELINE`, `VERDICT_REQUIRED` |
| `pipeline:decide` | core | `pipeline.decide({ taskId, gateAt, action, note?, memberId?, templates? })` | | Decides an open gate (`templates`: a template per split key at `confirm_split`) (or `stop` at any time); `GATE_GONE` when the gate changed, `INVALID_ACTION`, `BUSY` |
| `pipeline:replies` | core | `pipeline.replies({ taskId, gateAt, replies, decisions })` | | 確認 PR 回覆: posts the ticked, edited replies via `review.mjs reply`, or starts a fix round; `UNDECIDED` while 需要你決定 items remain |
| `agents:profile` | core | `agents.profile(agentId)` | | Instruction, experience, version, skills, version list, guards, pending proposals and `codexEnforced` |
| `agents:tidy` | core | `agents.tidy(agentId)` | | Headless tidy of the member's own experience and skills (no card), with its newest card's CLI and model; the result is a change list checked by `applyRetro` and saved as a `tidy` version; `AGENT_CREW_OFF`, `RETRO_RUNNING` |
| `agents:saveGuard` / `agents:deleteGuard` | core | `agents.saveGuard({ agentId, guard })` / `deleteGuard({ agentId, id })` | | A guard (`command` text or `skill` name, reason) the member plugin's PreToolUse hook stops on Claude; Codex only reads it in the prompt. Checked by `guardSpecProblem`; `NOT_FOUND` |
| `agents:resolveProposal` | core | `agents.resolveProposal({ agentId, id, accept, guard?, text?, dropInstructionLine? })` | | Approve (optionally edited) or reject a retro's proposal; a rejected one is remembered by key and not proposed again; `RETRO_RUNNING`, `NOT_FOUND` |
| `agents:version` | core | `agents.version({ agentId, n })` | | One version in full; `NOT_FOUND` |
| `agents:setExperience` / `agents:saveSkill` / `agents:deleteSkill` / `agents:rollback` | core | `agents.setExperience` / `saveSkill` / `deleteSkill` / `rollback` | | Each a new version (`source` user / rollback), counted as seen; refused while a retro runs (`RETRO_RUNNING`) |
| `agents:markSeen` | core | `agents.markSeen(agentId)` | | `seenVersion = version`: the page stops showing 新 |
| `agents:export` | core | `agents.exportMembers({ agentIds } \| { all })` | | Member pack JSON text (`agent-bundle.ts`) |
| `agents:importPreview` | core | `agents.importPreview(text)` | | Checks the whole pack (`INVALID_BUNDLE`, `BUNDLE_TOO_NEW`) and lists what each member holds |
| `agents:import` | core | `agents.importMembers({ text, picks })` | | Adds or replaces the picked members; `SEATS_FULL`, `INVALID_NAME` |
| `agents:restyle` | core | `agents.restyle(input)` | | Skin card (`role: 'skin'`, repoless) on a skin folder, by a temporary agent; `NO_BOARD_CLI`, `LAUNCH_FAILED` |
| `usage:planSnapshot` | core | `usage.planSnapshot()` | | Reads `~/.claude/usage-snapshot.json` (written by the user's status line): `missing` / `invalid` / `ok` with 5h and 7d windows; no arguments |
| `usage:codexSnapshot` | core | `usage.codexSnapshot()` | | Codex App Server rate limits, cached for 30 seconds. No arguments. Returns `ok` or `unavailable`. |
| `skins:list` / `skins:getActive` / `skins:validate` | core | `skins.*` | | A broken active skin comes back as the default plus its error |
| `skins:apply` | core | `skins.apply(name \| null)` | | Validates, then writes `settings.agentCrew.skin`; null = default |
| `skins:fork` / `skins:rename` | core | `skins.fork` / `skins.rename` | | `SKIN_IN_USE` while a running skin card edits it |
| `skins:slots` / `skins:uploadAsset` / `skins:clearSlot` / `skins:removeAvatar` | core | `skins.*` | | Uploads are sniffed and size-checked; editing the default first copies it into 「我的造型」 and applies it |
| event `skins:changed` | core | `skins.onChanged(cb)` | | A file under `<store>/skins` changed (300 ms debounce): fetch the active skin again |

`vibeflow:setSettings` accepts `agentCrew: { enabled }` only; the skin is set through `skins:apply`.
`settings.agentCrew.enabled` is read only through `agentCrewEnabled` (`agent-crew.ts`): absent = off, and `migrateStore` writes it once per store (on for a store that already has members, member cards or pipeline cards). While it is off, no new retro is queued (card Done, pipeline stage, `agents:retro`, `agents:tidy`), and the pipeline engine neither ticks nor resumes PR watchers (it catches up when `vibeflow:setSettings` switches the page on).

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

## Host-specific

| Channel | Where | Replacement | Notes |
|---|---|---|---|
| `dialog:pickFolder` | removed | | The Web UI uses the path input plus the recent-projects list |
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
