# Architecture notes by feature

Moved out of the repo's [AGENTS.md](../AGENTS.md) (section "Architecture &
conventions"). Each note pins the decisions behind one feature; its spec under
`docs/features/` has the rest. Read the note before touching that feature.

- **Appearance** (`appearance.ts`, `appearance-settings.ts`; spec: `docs/features/settings-glass/`):
  `settings.appearance` is written only by the `appearance:*` handlers (`vibeflow:setSettings`
  drops it); the image lives in `<storeDir>/appearance/background.<ext>` and the host serves
  it at `GET /appearance/background`. Surfaces marked `data-glass` refract it in Chromium
  (`renderer/lib/glass/surfaces.ts`) and blur elsewhere. Only mark a surface that sits directly
  on the backdrop — a glass inside glass sees its parent, not the image. Terminals stay opaque.
- **Terminal layouts** (`terminal-layout.ts`, spec: `docs/features/terminal-quadrants/`):
  `VibeFlowState.terminalLayouts.workspace` holds each card's workspace (its own terminal, key =
  task id, plus at most three forks). The 終端機 page has no layout: it shows `terminals` in opening
  order, two to a row (spec: `docs/features/terminal-page-columns/`). The pure functions in
  `terminal-layout.ts` place, move and validate for core and renderer alike; read layouts through
  `getTerminalLayouts()`, which reconciles them with the terminals that exist.
- **Progress and usage come from the agent's own transcript**, never from the model
  (`progress.ts`, `progress-tracker.ts`; spec: `docs/features/task-progress/`). Claude:
  `~/.claude/projects/<cwd→dashes>/*.jsonl` (+ `<session>/subagents/`); Codex: rollouts
  under `~/.codex/sessions` and the library's `codex-home/sessions` (runs launched before
  Library delivery was removed), matched by `cwd`.
  Neither format is a public API — reducers read few fields, skip the rest, and
  `test/fixtures/progress/` pins the shapes. Claude launches add passive hooks that drop
  events into `<userData>/hook-events/<session>/` (outside the worktree, so an agent cannot forge the
  request a phone is asked to allow; sessions of older versions still use
  `<worktree>/.vibeflow-events/`, which only updates activity and stays out of git and diffs like
  `.vibeflow-subagents/`). They only wake the tracker and report permission prompts.
  A `Notification` calls the person only for the types that wait on one; a dialog that asks
  something else (`AskUserQuestion`, an MCP form) is `waitingFor: 'permission'` — nothing may be
  typed into it — plus `activity.question`.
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
- **Factory sessions** (`canvas-engine.ts`, `canvas-adjusting.ts`; spec: `docs/features/factory-first/`):
  - Everything that changes a plan or a task runs inside `guarded(id, …)`, one at a time per id. It is
    not re-entrant: a function that takes it must not be called from inside it. State is read again after
    each `await`. Work nobody waits for goes through `soon`: a rejected promise left alone ends the host.
  - A session's end reaches `sessionEnded` through the backend's `onExit`, passed at every `start` and
    `attach`. tmux reports the engine's own kills too, so what tells them apart is the state: a run that is
    still open when its turn comes was ended by something else. `checkSessions` (every 15 s) finds the ends
    nobody heard and agents that show no sign of life since their process began (`startSession` notes when),
    which is how a trust or login screen looks. VibeFlow never answers such a screen.
    An end is acted on 3 s later (`EXIT_MS`) and not at all once `stopAll` ran: a computer that shuts down
    ends the agents before the host, and what the next host finds still running it brings back.
  - Reading from the tracker (`usage`, `lastReply`, `activity`, `track`) can turn up news of the very item
    being changed. `service.ts` therefore hands it to `onActivity` in a microtask, never from inside the read.
  - A turn's end can be heard before its last words are on the disk, so what the agent said is read through
    `replyAt`, a moment later, and the state is looked at once more after it.
  - `tellRun` is the one way to give a step's session more to do. It brings an ended Claude conversation
    back (`conversationExists` first: resuming one that was never written starts an agent that only knows
    「接著做」), clears the run's earlier report, and puts everything back when the message could not be sent.
    It answers `false` when there is nothing to go on with (Codex); the caller runs the step again.
  - What VibeFlow tries by itself is counted on the run or the plan (`fixes`, `reminded`, `reopened`) and
    starts over (`FRESH`, `PLAN_FRESH`) only when the person acts. A new automatic retry needs its own count
    and limit: at night nobody is there to stop a loop.
  - `asksPerson` reads the end of a reply for a question. Reading it wrong costs one reminder or one stop,
    never a lost question; a PR watch is always taken to ask. `endsOnQuestion` is the strict one, for where
    something else speaks for going on: finished outputs, or a shell still running behind the turn.
  - Whose change it is. A step answers for what its agents change, never for what the person does, and a lock
    violation is sent back by itself, so getting it wrong makes an agent undo the person's work. Time tells
    them apart: while no agent has the step in hand every change is the person's. `rest` takes down the
    worktree when an agent stops (`placement.left`), `settle` notes what differs once one goes on
    (`placement.theirs`: path → content id, so an agent that changes the file again makes it its own).
    Whatever sends a step on goes through `launchRun`, `tellRun`, `complete` or `answerDialog`, which settle
    first. Locked files are judged from `handoffSha`, the last hand-off, never from the step's own start, or
    running it again would excuse what it did. Where git cannot say, it is the person's.
  - A step ends and the next one is assigned in one write (`moveOn`, `endRun(…, to)`); what it was sent with
    stays on the placement until its session has it, so a host that ends in between loses nothing. What is on
    its way to an agent is kept as `telling` until it went out. `checkSessions` picks up what a failed write
    left with nobody at work.
  - `atOnce` is for the person's 停止, 重跑, 退回 and 刪除: a message that waits for the input box is given up
    for it. Read the state inside: the task may have finished while the click waited its turn (`begun`).
  - The watcher reports a thing once. What nobody can take at that moment is kept (`night.hold`) and handed
    over when the watch goes on.
  - Nothing that removes a worktree may trust `workingFiles`, which answers nothing where git fails.
    `unsaved` says what would be lost, commits no branch holds included, and refuses when git cannot say.
  - What a wait asks, its buttons and the first one come from `factory-view.ts` (`taskAsk`, `planStop`),
    shared by the page and the phone. A new `WaitKind`, `PlanWaitKind` or action goes there and into the
    engine's `decide` / `decideResearch`; the phone needs nothing else.
- **Factory tasks in the cloud** (`cloud-session.ts`, "cloud" in `canvas-engine.ts`; spec: `docs/features/cloud-tasks/`):
  - `cloudNodes` replaces every step up to 開 PR with one `cloud` step when the task is placed. Nothing
    runs on this computer, so it holds no slot; the CLI ends as soon as the session is known.
  - No CLI reports a cloud session's progress. The prompt asks for a mark (`vibeflow-task: <task>-<run>`)
    in the PR body, and `watchCloud` looks for it through `gh` once a minute.
  - Environments are never listed through an account's credentials: `/remote-env` runs in a pty, and
    the default it writes is read and put back. A change to that must keep the rest of the file.
- **What the page holds for the factory** (`renderer/lib/`): `use-canvas.ts` keeps the one subscription to
  `canvas:changed`, `use-session-progress.ts` what each session is doing, `factory-draft.ts` the box's draft
  and what was shelved for it, `plan-draft.ts` the person's changes to a finished plan. They are module
  stores because the same thing shows in two places at once (a card and the drawer, a tab and the title);
  component state there would let one place send what the other had changed.
- **The Agent Server** (`packages/agent-server`, wired in `packages/cli/src/agent-host.ts`; spec and plan: `docs/features/agent-server/`):
  - It knows neither the board, the factory nor core's services; the host hands it `factory`, `terminal`, `library`,
    `probe` and the rest as `deps`. `test/agent-server-boundary` lists the few core modules it may import.
  - `state.json` is written first and atomically, with the events of that change in its `outbox`; then they are
    appended to `events/<threadId>.jsonl`. A start appends what is still in the outbox, by `seq`, so the state and
    the record never disagree. Everything goes through `engine.commit`; nothing changes `store.state` elsewhere.
  - One step is one CLI process. Its commands outlive it (Claude gives each its own process group), so a run is found
    again by the mark in its environment plus the process tree (`processes.ts`), and nothing is done again before
    they are gone. When that cannot be told, the goal waits for the person.
  - The prompt goes in through stdin and Claude's system prompt and settings through temporary files: `claude.cmd`
    runs through cmd.exe, which ends a command line at its first line break.
  - `vf-agent` in a run reports with a token that lives as long as the run and reaches `agentServer:report` only.
    Confirming criteria, limits, permissions and proposals have no report.
  - Text from a webhook, a file or the factory travels as `external` and is quoted as data in the prompt. A proposal
    about the person that rests on such text alone is refused.
  - A room's message goes through a `route` job first (`routing.ts`), whose agentId is `ROUTER`, no agent's; `Talk.picked`
    is who takes part and `held` lets one of them speak at a time. The habitat's camera relies on that: `speakerOf` in
    `habitat-view.ts` moves the view only when someone else speaks.
  - A factory order carries the effect's id as `origin`; after a crash `find(origin)` says whether it was sent.
  - The phone gets it through `agent-phone.ts`, as items like any other, checked against the ask's id at the moment it acts.
- **The habitat's themes** (`habitat-service.ts`, `habitat-store.ts`, `habitat-prompts.ts`; spec: `docs/features/agent-habitat/`):
  - The habitat keeps only themes, their designers' sessions and which character an agent has in each theme. The first
    start of the Agent Server moves the agents that used to live here (`from-habitat.ts`): it copies, checks, and
    leaves the old files; their folders stay where they are, because Claude files a conversation by its folder.
  - `theme.json` is untrusted: its designer writes it and only what `checkTheme` lets through is drawn. The last
    good version lives in `habitat/kept/`, outside the designer's folder, so a broken file survives a restart as
    a list of problems and never as a blank scene. `revision` rises only when the version to draw changed.
  - The library (`habitat-assets.ts`, spec: `docs/features/habitat-baking/`): one kind of GLB, read by `habitat-model.ts`
    in core (to check it) and in the page (to draw it). Every other format is converted in the browser
    (`renderer/lib/habitat/assets/convert.ts`) and checked again by core. Built-in things are not files:
    `withBuiltinAssets` puts their parts into a theme before the page gets it. After changing a built-in theme's things
    run `node scripts/draw-habitat-things.mjs`.
  - The finer things of the built-in themes are parts of shape `mesh`: made by `scripts/habitat-meshes/`, written by
    `scripts/make-habitat-meshes.mjs` to `public/habitat/meshes.bin` and the table `habitat-meshes.ts`. A name that has
    shipped stays, because copied themes hold it. All three built-in themes ship their light: after changing one, run
    `node scripts/bake-habitat.mjs <name>` (a test says so).
  - A character's body is melted parts (`world/melt.ts`), rings made from those (`rings: true`, `world/refine.ts`, worked out
    in workers before the theme is built; a body that fails its checks stays melted) or rings written by hand (`skin`,
    `world/rings.ts`, spec: `docs/features/habitat-rings/`). Ask `refined(theme, character)` for the
    joints it really has. New joints animate only a body that has all of them (`Body.supple`). `trial: true` keeps a
    character out of `characterFor`, so adding it changes nobody's. The ring twins of the built-in characters are
    `inRings(old)`; only the shiba's is written by hand (`habitat-ring-bodies.ts`).
    With `skin.coat` (only the shiba) the body is also laid out flat and gets its own picture, painted once by the graphics
    card when first drawn (`world/coat.ts`), and hair that lies as it is combed. A material added for a character
    still changes the theme's bake fingerprint.
  - A person's own theme gets its light in the background (`renderer/lib/habitat-bake.ts`, `lib/habitat/bake/worker.ts`):
    a rough version, then the finished one, worked out in web workers, checked and kept by core
    (`habitat/light/<id>.bin`, one a theme) and put on with `engine.setLight`, which never builds the world again.
    What a bake holds for is told by `fingerprintOf`; what changes how light falls belongs in it.
  - The built-in themes (`habitat-farm.ts`, `habitat-office.ts`, `habitat-washitsu.ts`) are plain data written with the
    helpers of `habitat-build.ts`. A new shape, surface or effect goes into `habitat-theme.ts` with its check, into the
    engine and into the designer's guide (`themeGuide`), which a test compares; every new field is optional, because
    themes people already have must still pass.
  - A designer may write its own `theme.json` without asking even with Auto Mode off; everything else follows the setting.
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
- **The store is v7** (`STATE_VERSION`): `release`, `batches`, `reports` are added
  by field in `migrateStore`, and a board that still has an `inventory` column (v5,
  or rewritten by a v5 binary) has its cards moved to the head of Backlog —
  準備開工 kept, the inventory statuses and limit waits dropped, the person's inventory
  context appended to the description. v7 removed the Agent page (`retireAgentCrew`):
  members, pipelines, retros, skin cards and `<store>/agents|skins|skin-cards|pipeline/`
  go; a card a member or pipeline was running stays with a line saying so. Read a board
  through `normalizeBoard` and iterate `COLUMN_IDS`, never a hard-coded column list.
- **The factory is not the board** (specs: `docs/features/agent-canvas/`,
  `docs/features/factory-autopilot/`, `docs/features/factory-first/`; the last one wins).
  How its sessions end, come back and are told things: "Factory sessions" above. Its state is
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
