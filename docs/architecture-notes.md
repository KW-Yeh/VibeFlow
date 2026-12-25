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
- **Multi-card workspace** (`workspace-grid.ts`, spec: `docs/features/multi-card-workspace/`):
  an experimental mode (`settings.experimental.multiCardWorkspace`, Settings › 實驗功能 only) that shows every In Progress card, four to a group.
  `VibeFlowState.workspaceGrid` (`order` of task ids, `groups` presets) is its own field, never
  `terminalLayouts`; `writeBoard` keeps it matched to In Progress (cards that leave drop out, new
  ones join the end). Both modes render the same `WorkspaceSurface` list under one parent and the
  panel portals its `TaskTerminal` into a container it owns, so switching modes never remounts a
  terminal — keep it that way when touching `kanban-board.tsx` or `task-workspace-panel.tsx`.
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
