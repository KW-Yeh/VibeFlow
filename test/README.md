# Tests

Headless tests for `packages/core`, the CLI, the TUI and the renderer's pure
helpers — no browser, no test framework, no extra dependencies. They run on
Node's built-in test runner (`node:test`) with native TypeScript type-stripping,
matching the "Runtime verification" section of the repo [AGENTS.md](../AGENTS.md).

## Run

```bash
npm test
```

Which expands to:

```bash
NODE_OPTIONS="--experimental-strip-types --import ./test/support/register.mjs" \
  node --test "./test/**/*.test.mjs"
```

- `--experimental-strip-types` lets Node import the `.ts` source files directly.
- `--import ./test/support/register.mjs` installs a resolve hook
  (`ts-resolver.mjs`) that fixes the extensionless relative imports the source
  files use (e.g. `from './env'` → `./env.ts`). It only kicks in when default
  resolution fails, so builtins and `node_modules` are untouched.
- Passing the flags via `NODE_OPTIONS` is required so they also reach the child
  process each test file runs in. Setting them from a script rather than an
  inline `NODE_OPTIONS=… node` prefix is what makes this work in Windows' cmd.

## Writing a test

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

## What is covered

| Suite | Target | What it checks |
|---|---|---|
| `plan-usage.test.mjs` | `packages/core/src/plan-usage.ts` | reading the status line's usage snapshot: seconds → ms, a window past its reset reads as 0%, clamping, missing / broken / unusable files |
| `codex-usage.test.mjs` | `packages/core/src/codex-usage.ts` | Codex rate limit buckets, window duration, cache and RPC lifecycle |
| `terminal-files.test.mjs` | core `terminal-files.ts`, renderer `terminal-file-links.ts` | terminal path candidates, safe local resolution, bounded previews and error handling |
| `headless-answer.test.mjs` | `packages/core/src/headless-answer.ts` | transcript turns (Claude and Codex, never tool output or meta lines), newest turns kept, headless CLI flags and reading the answer and its cost |
| `pipeline-checks.test.mjs` | `packages/core/src/pipeline-checks.ts` | a spec has acceptance criteria |
| `agent-models.test.mjs` | `packages/core/src/agent-models.ts`, `claude-models.ts`, `codex-models.ts`, `json-lines-process.ts` | model catalog: Claude `initialize` and codex app-server handshakes against `fixtures/agent-models/`, account fields dropped, fallbacks, child-process timeout/exit, in-memory cache |
| `jev-router.test.mjs` | `packages/core/src/jev-router.ts` | current-model effort selection, supported-level validation, credential and model-default fallback |
| `jev-credentials.test.mjs` | `packages/core/src/jev-credentials.ts` | host-only key file under a macOS-style data path, environment fallback, permissions and validation |
| `agent-print.test.mjs` | `packages/core/src/agent-print.ts` | one-shot agent CLI runs: stdin prompt, exit codes, missing CLI |
| `commit-message.test.mjs` | `packages/core/src/git.ts` (`generateCommitMessage`) | per-CLI headless argv (Claude `haiku`, Codex `exec` on a low-cost model) with fake `claude` / `codex` on PATH |
| `agents.test.mjs` | `packages/core/src/agents.ts` | agent registry, default model, default task effort |
| `effort.test.mjs` | `packages/core/src/effort.ts` | effort levels, per-model allowed levels, lowering an unsupported effort |
| `artifacts.test.mjs` | `packages/core/src/artifacts.ts` | artifact dir path, listing and file classification |
| `appearance.test.mjs` | `packages/core/src/appearance.ts`, `appearance:*` handlers | background image validation (mime + magic bytes, 20 MB), replace / remove, settings resolve; `setSettings` cannot write `appearance` |
| `glass-displacement.test.mjs` | `renderer/lib/glass/displacement.ts` | refraction map: flat middle untouched, rim pulled inward, symmetric, scales with the refractive index |
| `attachments.test.mjs` | `packages/core/src/attachments.ts` | writing task attachments safely; CLI `--attach` mime inference |
| `branch-name.test.mjs` | `packages/core/src/branch-name.ts` | slug/ticket derivation, edge & malformed input, the injected title translator (only non-ASCII titles reach it; failures fall back) |
| `claude.test.mjs` | `packages/core/src/launch.ts` | launch prompt assembly: custom system prompt, artifact environment paths, the `--settings` hooks |
| `claude-chrome.test.mjs` | `packages/core/src/launch.ts` | the Chrome flag on Claude launches only |
| `core-boundary.test.mjs` | `packages/core/src/**` | static guard — no electron / react / next imports, no reaching outside core, types-only renderer imports, erasable TypeScript only |
| `decisions.test.mjs` | `packages/core/src/decisions.ts` | legacy decision record cleanup: key before and after worktree cleanup |
| `diff-state.test.mjs` | `renderer/lib/diff-state.ts` | diff polling keeps references and bodies stable |
| `env.test.mjs` | `packages/core/src/env.ts` | PATH augmentation + memoisation |
| `folder-dialog.test.mjs` | `packages/core/src/folder-dialog.ts` | per-OS folder-dialog commands (user text never in a script), cancel detection, output parsing |
| `board-filter.test.mjs` | `renderer/lib/board-filter.ts` | Board project / tag filters: OR within, AND across, untagged, master shown for its matching cards, options, deleted tags dropped |
| `github-filter.test.mjs` | `renderer/lib/github-filter.ts` | Issues & PRs filters: OR within a filter, AND across, unassigned, options (ticked values kept), project-then-number order, one column per repo |
| `github.test.mjs` | `packages/core/src/github.ts` | remote → `owner/repo`, `gh` issue/PR listing and merging (fake runner, no network), `issueType` fallback, per-repo cache and errors, card ↔ Issue/PR link resolution |
| `jira.test.mjs`, `jira-adf.test.mjs`, `jira-columns.test.mjs` | Jira core and renderer helpers | acli JQL/JSON conversion, attachment metadata, ADF Markdown, auth status, cache, status columns and due-date sorting |
| `git.test.mjs` | `packages/core/src/git.ts` | integration against throwaway repos (+ a bare remote): info, worktrees, sync, file names outside ASCII |
| `pr-status.test.mjs` | `packages/core/src/git.ts` (`getPrStatus`) | a PR lookup that runs out of time is killed instead of left running with the worktree as its cwd (a fake `gh` on PATH; skipped on Windows) |
| `commit-diff.test.mjs` | `packages/core/src/commit-diff.ts` | a branch's commits and per-commit files; done-card reads from a merged base, a squash (gh fallback with a fake runner), and the no-PR reason |
| `git-bash.test.mjs` | `packages/core/src/git-bash.ts` | locating Git Bash on Windows |
| `json-store.test.mjs` | `packages/core/src/json-store.ts`, `chat-store.ts` | reads electron-store-era files, atomic writes, corrupt-file refusal, parsing only when the file changed, frozen reads |
| `store-rebind.test.mjs` | `packages/core/src/store.ts`, `chat-store.ts` | `getStore()` and the chat store follow the platform data directory when `setPlatform` changes it, return the same object while it does not, and never write into a directory the platform moved away from |
| `library.test.mjs` | `packages/core/src/library.ts` | library entries: naming, frontmatter, per-kind storage; delivery (plugin dir, CODEX_HOME, prompt text) |
| `builtin-pr-skills.test.mjs` | `builtin-skills/pr-watch/scripts/*.mjs`, `builtin-skills/address-review/scripts/*.mjs` | unanswered-item detection via the reply marker, watcher event priority/backoff/state, both scripts run against a fake `gh` |
| `lock.test.mjs` | `packages/core/src/lock.ts` | one host per machine: takeover of dead locks, port, file mode |
| `mailbox.test.mjs` | `packages/core/src/mailbox.ts` | typing for someone else: bracketed paste + Enter, no typing into a permission dialog, waits for a person to stop typing, never splits a delivery, sender tag, `sendNow` (inbox up to a message, hurrying a queued delivery, refused over a draft or a dialog) |
| `notifier.test.mjs` | `packages/core/src/notifier.ts` | a master hears only of a card's launch failure and of all its cards being Done, once each, waits while it cannot take it, dropped once it is done |
| `continuation.test.mjs` | `packages/core/src/continuation.ts`, `progress.ts` | the brief a card's new session starts from: parts and their order, omission of what could not be read, size caps, the master variant, and the transcript's last reply (`fixtures/progress/claude-last-reply.jsonl`) |
| `progress.test.mjs` | `packages/core/src/progress.ts` | transcript reducers against recorded fixtures (`fixtures/progress/`): todo lists, usage de-duplication, activity, hook events, notification diffs, Claude usage limits (`claude-rate-limit.jsonl`) |
| `progress-tracker.test.mjs` | `packages/core/src/progress-tracker.ts` | finding a card's transcripts under a temp home: incremental reads, run filtering, Codex cwd matching, hook event files, no back-filled notifications, the open permission request |
| `permission-request.test.mjs` | `packages/core/src/permission-request.ts` | the open dialog's request: full text, questions left out, which terminal input answers it, several dialogs at once |
| `web-push.test.mjs` | `packages/core/src/remote/web-push.ts`, `packages/relay/src/push.ts` | the RFC 8291 example byte for byte, VAPID signature, topics Apple accepts, only known push services |
| `remote-crypto.test.mjs` | `packages/core/src/remote/crypto.ts` | the Noise KK handshake against a second implementation, tampering and replay, the relay's challenge, the pairing number, key storage |
| `remote-gateway.test.mjs` | `packages/core/src/remote/gateway.ts`, `snapshot.ts` | what a phone may ask for and see: every handler name refused, stale answers, every factory wait and every stopped plan answerable, a stopped task going on, one id runs once, no folders or secrets sent |
| `remote-core.test.mjs` | `packages/core/src/service.ts` (`remote`) | a permission hook event reaching the phone's view and its answer reaching the terminal, on a real core |
| `remote-link.test.mjs` | `packages/core/src/remote/remote.ts`, `session.ts`, `phone.ts`, `notifier.ts` | the whole chain on a real core and the real relay in workerd: pairing, allowing, a drop mid-command, revoking, pushes, and no readable text on the wire |
| `remote-hostile.test.mjs` | `packages/core/src/remote/*`, `packages/relay/src/*` | what a hostile relay, a stolen phone or another account could try: garbage from the relay, faked pairing and revocation, a session brought back, file errors, who can read the keys, connection floods |
| `relay.test.mjs` | `packages/relay/src/` | who the relay lets in: registration, listed phones, pairing codes that work once, origins, push endpoints |
| `mobile-state.test.mjs` | `packages/mobile/src/` (`ops`, `drafts`, `lists`, `launch`, `push`, `platform`) | when a button may be pressed or a command retried, drafts, list order, what an address may open, when a subscription is sent again |
| `mobile-text.test.mjs` | `packages/mobile/src/reveal.ts`, `markdown.tsx` | characters that hide or reorder text shown as marks, in commands and in prose |
| `platform.test.mjs` | `packages/core/src/platform.ts` | per-OS userData resolution, Node platform defaults |
| `pty-helper.test.mjs` | `packages/core/src/pty-helper.ts` | node-pty `spawn-helper` executable bit and its fix command |
| `recent-projects.test.mjs` | `packages/core/src/recent-projects.ts` | recent-project ordering, replacement and lost-folder flags |
| `pr-panel.test.mjs` | `packages/core/src/pr-panel.ts`, `github.ts` | which cards can have a PR, check ordering and mapping, the three comment kinds merged without the viewer's, merge state, one graphql call by branch or number, the 30 s per-card cache / force / shared in-flight call, `gh` missing or signed out, `gh pr ready` |
| `canvas.test.mjs` | `packages/core/src/canvas.ts`, `canvas-brief.ts` | the built-in loops, template validation, verdicts and send-back rounds, locks, write access patterns, the running limit and dependencies, research outputs per kind, tasks.json, criteria ids and their split over tasks, the 驗收 report contract, principles and deliverable sections, reports a judge never sees, node input checks, the plan's size and gates, which tasks hold a slot, a node brief carrying only what the node reads, and a split task's own scope next to its siblings' |
| `canvas-engine.test.mjs` | `packages/core/src/canvas-engine.ts`, `canvas-checks.ts` | the engine on a real repo with fake sessions: research checks and confirmation, a reported research reopened by talking and checked again at turn end or by 重新檢查, a research changing project files, placing, hand-off at turn end, send-back with the report, rounds running out, read-only and lock violations, no report (told once first) / a question / permission and the person's answers, a lock judged from the last hand-off, checking a PR watch now, dependencies and the running limit, template versions and restore, taking over a PR, finishing (worktree gone, branch kept, taste material, taste scoring status kept on the task), gates, tasks starting by themselves, the scope check before a PR, one criterion failing twice, usage limits, changing a task on the way (hint, new version, drop, joined texts, gate, separate task, other flow, retry, queued), the night shift (order and limit, the check before, end time, restart, held review comments, repeated trouble), a flow's own signals in the brief and an unknown flow in tasks.json, the stop count, why a flow cannot change, deleting a stopped task (committed work stays on its branch, anything else refuses) |
| `canvas-roles.test.mjs` | `canvas-roles.ts`, `roles.ts`, `builtin-roles/`, `canvas-stages.ts`, `canvas-engine.ts` | role texts ship with their licence and sources, role settings, methods per step, two-pass review, sizing routes, planning hand-offs, batches; a large order's batches: their checks, the next one split by itself, cancelling and starting one |
| `canvas-autonomy.test.mjs` | `packages/core/src/canvas-engine.ts`, `canvas-adjusting.ts` (factory-first) | what the factory settles by itself and what it asks: planning that asks, stops short, wants a permission or loses its session; the kind and files the person gave; steps sent back for a missing commit or report, twice at most; a project no PR can be opened for; sessions that come back after a host restart, three times at most, and an answer that finds an ended one; exits heard or found by the clock; an agent held up by a trust or login screen; stopping and going on from the same step, also after the spec changed; deleting finished tasks; text after a PR link; tasks that wait on each other; a server left running behind a turn; files an earlier step or the person changed, never held against a later one |
| `canvas-cloud.test.mjs` | `packages/core/src/canvas-engine.ts`, `canvas.ts` (cloud) | tasks in the cloud on a repo with a real remote and fake sessions: the shortened flow, no slot taken, the prompt, taking the PR over, scope, retry, a quiet or ended session, messages and PR links, stop / go on / reopen, changing where it runs, the starting branch cleaned up, the night list |
| `cloud-session.test.mjs` | `packages/core/src/cloud-session.ts` | stand-ins for `claude` and `codex`: opening and telling a session, reasons for failure, the length limit, picking an environment and restoring the default, recognizing the PR |
| `canvas-races.test.mjs` | `packages/core/src/canvas-engine.ts`, `canvas-adjusting.ts`, `canvas-shift.ts`, `canvas-checks.ts` | what the fuzzer found: clicks and reports that cross each other, a queue nobody jumps, whose change a file is (every way a step goes on after the person changed something, and none that lets an agent's change of a locked file through), PR news and messages that come at a bad moment, a worktree or branch that is gone, a host that ends or a write that fails half-way |
| `canvas-fuzz.test.mjs` | `support/canvas-fuzz.mjs` | 40 short sequences of the factory's fuzzer with fixed seeds; the file's head says how to run more and how to cut a failing one down |
| `canvas-adjust.test.mjs` | `packages/core/src/canvas-adjust.ts` | assessment session keys, where a new version starts over, a split task's criteria, what each effect owes, the answers offered |
| `canvas-night.test.mjs` | `packages/core/src/canvas-night.ts`, `canvas-preflight.ts`, `keep-awake.ts` | windows across midnight, starting late or missing a night, trouble of the machine, overlapping files, the results; checks on a throwaway worktree, commands the project does not list, cancelling; keeping the computer awake on macOS and Windows, with a reason per caller |
| `worktree-deps.test.mjs` | `packages/core/src/worktree-deps.ts`, `git.ts` | npm dependencies installed from the worktree's own lockfile: versions, failure, timeout, cancelling, workspaces, and what is still copied (real `npm`, offline, through `support/npm.mjs`) |
| `canvas-deps.test.mjs` | `packages/core/src/canvas-engine.ts` | a factory task's first step waits for that install; failing, stopping and starting again |
| `canvas-checks.test.mjs` | `packages/core/src/canvas-checks.ts`, `pipeline-checks.ts` (`lockedDrift`) | the hand-off lock check on a real repo: locked files changed before the last hand-off pass, ones changed after it fail whether committed or not, a restore counts as untouched |
| `canvas-scope.test.mjs` | `packages/core/src/canvas-scope.ts` | lock and migration files, what a plan did not allow for, a merged base left out of the task's changes |
| `canvas-store.test.mjs` | `packages/core/src/canvas-store.ts` | upgrading the canvas file: the old one kept once, tasks and edited loops untouched |
| `canvas-service.test.mjs` | `packages/core/src/service.ts` (canvas handlers) | a research session's folder, launch and environment with no card or branch made, canvas session keys reaching `pty:input` / `canvas:attach`, refusals of unknown ids and bad input, a canvas task without a PR, a task's whole diff from its worktree, then its local branch, its PR, or a reason, attachments and their limits, a session's exit reaching the engine, a conversation filed under the folder a link leads to, the artifacts folder, `canvas:submit` with a text or a PR link, the gate handler, the night handlers and their exclusion with 下班派工, the planning agent from the settings, branches named after the title |
| `habitat-residents.test.mjs` | `renderer/lib/habitat/residents/{nav,legs,mind,poses,body}.ts`, `pacer.ts` | the habitat's characters without drawing them: ways round obstacles and water, feet that never slide, where each mood ends, idle life by trait, shared stations, reduced motion, every pose for every build; the pixel ratio settling |
| `habitat-refine.test.mjs` | `renderer/lib/habitat/world/refine.ts`, `packages/core/src/habitat-build.ts` | rings made from melted parts: built-in characters and ones nobody prepared for (`support/habitat-strangers.mjs`) keep their look in one closed skin, thumbs and pointed ears too; cloth ends in a clean line (`cut.ts`); what cannot be done stays melted |
| `habitat-rings.test.mjs` | `renderer/lib/habitat/world/{rings,coat}.ts`, `residents/{legs,body,poses}.ts`, `packages/core/src/habitat-{theme,farm,office,washitsu}.ts` | the body made of rings, on a shiba written by hand (`support/habitat-ring-dog.ts`): one closed surface, the same on both sides, moved by joints near each point; paws reach where they are told; a character on trial is not given by itself; what a `skin`, a coat or eyes are refused for; a coat's picture has one spot for each place, hair lies as combed |
| `habitat-camera.test.mjs` | `renderer/lib/habitat/camera.ts` | steering the habitat with a fake canvas: zoom keeps the point turned round, a drag turns, space + drag pans and stays inside the theme's bounds, a space typed elsewhere is left alone |
| `habitat-view.test.mjs` | `renderer/lib/habitat-view.ts` | the habitat page's sums: 真實度 over the twelve aspects, what is kept over a theme's look, name labels making way, who the scene follows, accent contrast, strengths typed, drafts shown in the scene, the suggested roles and their pages |
| `canvas-view.test.mjs` | `renderer/lib/canvas-view.ts`, `packages/core/src/factory-view.ts` | the factory page's lists (等你決定, 進行中, 已完成) out of plans and tasks, a flow's steps and where an item stands, a question and buttons for every reason to wait, the main button of each wait, a stopped plan in the same shape, changed answers sent back, what an agent does now, how long something waited, usage added up, a finished row's PR / stops / send-backs, the taste scoring line |
| `canvas-cli.test.mjs` | `packages/cli/src/canvas-command.ts` | argument checks before the host is reached |
| `habitat-meshes.test.mjs` | `packages/core/src/habitat-meshes.ts`, `habitat-build.ts` (`mesh`), `renderer/lib/habitat/world/{mesh-format,meshes,parts}.ts` | the finer shapes that ship: the file fits its table, every shape is used, fills its box, faces outwards and has plainer forms; written and read back; standing on its foot when turned and stretched; the block that stands in for a missing file; a theme naming one that is not there, and its light depending on them |
| `habitat-bake.test.mjs` | `renderer/lib/habitat/bake/{format,trace,baked,area,load}.ts` | light worked out beforehand and the picture of the built-in things: what shipped fits the built-in theme as it is now, a bake read back whole, when a theme or a model in it has outgrown its bake, which file a theme's light comes from, the grid of a person's theme; light followed against sums done by hand (open sky, ground, sun under a roof, lamp behind a wall and behind paper), cells inside things |
| `habitat-assets.test.mjs` | `packages/core/src/habitat-{model,assets,builtin-assets,maker-kit}.ts`, `habitat-service.ts` (asset, maker and light handlers) | the library of models: a GLB written and read back, what one is refused for, every shape of the maker's kit run and checked, built-in things named by a theme, adding, replacing and deleting with the themes that follow, the workshop's folder with a fake session; light the page worked out for a theme: kept, replaced, refused, gone with it |
| `habitat-theme.test.mjs` | `packages/core/src/habitat-theme.ts`, `habitat-prompts.ts`, `habitat-build.ts`, `renderer/lib/habitat/world/repeat.ts` | what a theme file is refused for (missing, unknown and oversized fields, names that lead nowhere, joints in a circle, prototype names), every built-in theme passes and gives each character its agent's colour, repeated parts and shingles land where they should, the designer's guide names every choice |
| `habitat.test.mjs` | `packages/core/src/habitat-service.ts`, `habitat-store.ts`, `service.ts` (habitat handlers) | an agent's character in each theme and what an older version kept, ids that try to leave the folder, a stored off switch that no longer counts; themes with fake sessions: a good file, a bad one, a restart |
| `agent-server-boundary.test.mjs` | `packages/agent-server/src/` | what it may import from core, that core does not know it, what the page may use of it |
| `agent-server-goals.test.mjs` | `engine.ts`, `verify.ts`, `prompts.ts` | goals with a fake CLI (`support/agents.mjs`): criteria of every kind, drafts, corrections, limits, questions, permissions, what a run's token may do |
| `agent-server-chat.test.mjs` | `engine.ts`, `queue.ts`, `routing.ts`, `client.ts` | the queue's order and slots, one conversation, steering, rooms, who is asked to answer, one at a time, their rounds and who is named with @, two frontends seeing the same events |
| `agent-server-restart.test.mjs` | `store.ts`, `engine.ts`, `processes.ts` | the server ending at every point where it writes, nothing done twice, processes left behind |
| `agent-server-assignments.test.mjs` | `assignments.ts`, `splitting.ts`, `roles.ts` | work split in a room: what can be used, who splits, the card, the order of the parts, factory orders, a part given back, the summary, a kill at every write of the confirmation |
| `agent-server-executors.test.mjs` | `executors/claude.ts`, `executors/codex.ts`, `permissions.ts` | messages as the real CLIs sent them, arguments without line breaks, what may be written |
| `agent-server-triggers.test.mjs` | `triggers.ts`, `server.ts` | cron in a time zone, missed and overlapping times, webhooks and what they refuse, factory orders |
| `agent-server-memory.test.mjs` | `memory.ts`, `review.ts` | versions, proposals and their sources, secrets, what was refused before |
| `agent-server-habitat.test.mjs` | `from-habitat.ts` | the habitat's agents, chats, memory and files moved once, a move that failed half-way |
| `agent-phone.test.mjs` | `packages/cli/src/agent-phone.ts`, `packages/core/src/remote/{gateway,snapshot}.ts` | goals and chats from the phone over a real server: confirm, answer, allow, refuse with a reason, stop, read; asks that changed; no folder of this computer |
| `agent-view.test.mjs` | `renderer/lib/agent-view.ts` | what waits for the person, the goals' order, split work in few words, a record as lines, schedules as cron and back |
| `autostart.test.mjs` | `packages/cli/src/autostart.ts` | the LaunchAgent and the Run key on throwaway places, where it is not offered |
| `service.test.mjs` | `packages/core/src/service.ts` | the handler table with a fake session backend: launches, resume, refusals, progress events and usage folded into the card, `continueTask` (usage folded once, brief as the first message, busy / duplicate / failed-start handling), tag and `moveTask` handlers, `taste:*` validation, progress reaching the taste verify loop, taste material captured before cleanup removes the worktree, `watchStore` announcing each change once |
| `subagents.test.mjs` | `packages/core/src/subagents.ts` | resetting sub-agent hook events |
| `task-order.test.mjs` | `renderer/lib/task-order.ts` | newest-first card ordering |
| `attention.test.mjs` | `renderer/lib/attention.ts` | the 等你 queue: item sources (stuck, stopped-unread, PR comments), order, deferral, registered sources, pinning, and which cards the PR poller asks about |
| `board-moves.test.mjs` | `renderer/lib/board-moves.ts` | which column drops are allowed and what each means |
| `terminal-url-links.test.mjs` | renderer `terminal-url-links.ts`, `terminal-links.ts` | web links in a terminal: where a URL ends before full-width text, joining rows an agent's renderer broke (rows recorded from Claude Code), OSC 8 clean-up, cell ranges |
| `terminal-layout.test.mjs` | `packages/core/src/terminal-layout.ts` | quadrant placement in a card's workspace: forks, moves and edge drops, reconcile |
| `terminal-text-drag.test.mjs` | `renderer/lib/terminal-text-drag.ts` | dragging a terminal selection: point → buffer cell, selection hit test, dropped text cleanup |
| `tasks-create.test.mjs` | `packages/core/src/tasks.ts` | card creation defaults (Auto Mode) |
| `master-cards.test.mjs` | `packages/core/src/tasks.ts`, `service.ts`, `launch.ts` | master cards: no project or git, own folder, master links, `startTask`, summaries, delete/reset safety, master prompt, `continueTask` on a master and on a master's card, master ↔ card messages, VibeFlow's notes to a master, slave launch background, a master's related projects, cards that wait (`after`) started after Done |
| `master-dependencies.test.mjs` | `packages/core/src/tasks.ts` | `after` stays within one master and never loops; update keeps / clears it; a master's related projects |
| `tags.test.mjs` | `packages/core/src/tags.ts`, `store.ts`, `board-order.ts`, `tasks.ts` | tag names (trim, unique ignoring case), colours, rename / delete reaching every card, `setTaskTags` creating by name and refusing Done cards, Done cards losing their tags on any board write, the `tags` migration, in-column moves |
| `status-tags.test.mjs` | `packages/core/src/status-tags.ts`, `status-keys.ts` | reserved status tags by fixed id, rename-safe lookup, one status per card, `UNKNOWN_STATUS` without a new tag, status events in the open batch, reserved tags not deletable |
| `store-migration.test.mjs` | `packages/core/src/store.ts` | v4 → v7: board, tags and settings kept; release, batches and reports added by field; v5 → v6: 盤點 cards back to Backlog (準備開工 kept, inventory statuses and waits dropped, context appended), the two retired status tags removed, an `inventory` column a v5 binary rewrote dropped; three columns only; `resolveAutonomousSettings` defaults; `workspaceGrid` matched to In Progress at migration and on every board write; v6 → v7: the Agent page's members, pipelines, retros, skin cards, member terminals and store folders removed, a card a member or pipeline was running kept with a note, again for a store an older binary rewrote |
| `heartbeat.test.mjs` | `packages/core/src/heartbeat.ts`, `service.ts` | usage-limit waits with a fake clock: reset + buffer, probe retries at the interval, per-provider waits, and through the host: 等待額度 with the reset time, "continue" through the mailbox, nothing sent to a card waiting on a person, a restarted host rebuilding the timer and resuming the ended session |
| `release.test.mjs` | `packages/core/src/release.ts`, `service.ts` | slot counting and release order; the switch releasing ready cards with new sessions and the execution brief, a freed slot releasing the next, switching off, a restarted host keeping on releasing |
| `night-shift.test.mjs` | `packages/core/src/release.ts`, `launch.ts`, `report.ts`, `service.ts` | tonight's order and dependency waits, a batch draining, the night brief handing the work to work-mode with its overrides (resource checks first, lock-file approval, no-PR work), the master pointing to night-prep, night-prep's per-kind checklists, the morning report's groups; through the host: `NOTHING_READY`, sending Backlog cards up to the limit, an idle card marked 待你確認, the batch closing itself with a report, going again with a correction, a hand-started card dropping 準備開工 |
| `report.test.mjs` | `packages/core/src/report.ts`, `service.ts`, `packages/cli/src/release-command.ts` | the facts table (Done cards from events), pending narrative retried later, keeping N reports, pending reports after a restart, a report through the host and `vibeflow report show`, the taste line closing the facts (none for an empty or unreadable ledger) |
| `taste-ledger.test.mjs` | `packages/core/src/taste/ledger.ts` | taste ledger: project keys from origins, read/write (corrupt files refused, untouched), score → proposal threshold, approve / promote / reject / reopen / merge, re-proposal after 3 doc-layer catches in 8 weeks, retire |
| `taste-parse.test.mjs` | `packages/core/src/taste/parse.ts`, `prompts.ts` | verifier and scorer answers (last ```json block, bad output refused), upgrade / retro / withdrawal card text, prompts |
| `taste-metrics.test.mjs` | `packages/core/src/taste/metrics.ts` | layer counts, doc-layer trend, AI–person agreement, the one-line digest |
| `taste-display.test.mjs` | `packages/core/src/taste-display.ts` | the three verify tones, the 需要你 reasons, and the two taste queue items (at most three facts, 還有 n 項, re-proposal line) |
| `taste-verify.test.mjs` | `packages/core/src/taste-verify.ts` | the verify-and-fix loop with fakes: rounds, turn end, stalled / failed / needs_you, refusals, catches and new candidates, 接受現況 |
| `taste-service.test.mjs` | `packages/core/src/taste-service.ts` | capture before cleanup and background scoring (one card at a time per project), marks, approve (personal entries need a project), refresh on MERGED / CLOSED, enforce, re-proposals, retire with a withdrawal card, no imports from members, guards or pipeline |
| `tasks-update.test.mjs` | `packages/core/src/tasks.ts` | card updates: text patching, provisioned fields kept |
| `no-branch-cards.test.mjs` | `packages/core/src/tasks.ts`, `git.ts`, `service.ts` | cards made without a branch: detached worktree in a git project (no branch, no push), a non-git folder used in place and never touched by reset / complete / delete |
| `task-cli.test.mjs` | `packages/cli/src/task-command.ts` | the `vibeflow task` CLI as an agent shell runs it: a master's new cards default to it, `task send` errors, `task start --new-session` flag checks, `task create --no-branch`, `task tag` / `tag …` / `task move` / `task status` against a store with no host; `vibeflow taste` refusals (`TASTE_HUMAN_ONLY` in a task shell, bad flags) and `task verify` without a host |
| `pty-backend.test.mjs` | `packages/core/src/pty.ts` | real node-pty sessions: re-attach to a running one; fresh, new command or new folder replaces it; a replacement keeps the old size unless it brings its own |
| `pty-kill.test.mjs` | `packages/core/src/pty-kill.ts` | ending a pty on Windows turns off node-pty's late kill of the shell's old pid, and waits for a shell still starting to attach before its console closes, then ends what outlived it; elsewhere only `kill()` |
| `terminal-fit.test.mjs` | `renderer/lib/terminal-fit.ts` | terminal column fitting against scrollbar rounding |
| `tmux-backend.test.mjs` | `packages/core/src/tmux-backend.ts` | tmux sessions: start, re-attach, a replacement keeping the old client's size, exit status, kill vs. detach |
| `tui.test.mjs` | `packages/tui/src/index.ts` | TUI board moves and selection |
| `tui-task-form.test.mjs` | `packages/tui/src/task-form.ts` | TUI new/edit task form defaults and validation |
| `update-command.test.mjs` | `packages/cli/src/update-command.ts`, `main.ts` | global npm update command, source/local/npx/link refusal, npm failure and CLI dispatch |
| `factory-entry.test.mjs` | `renderer/lib/view-persistence.ts`, `github-display.ts`, `jira-display.ts`, `factory-draft.ts`, `factory-links.ts` | which page an address opens and what is written back; what an inbox item puts in the factory's box, the draft it shelves and when that comes back; which links the factory already has |
| `ux-improvements.test.mjs` | `renderer/lib/shortcuts.ts`, `unsaved-work.ts` | when `/` and `n` fire, finish-confirmation wording (unreadable is never none) |
| `update-check.test.mjs` | `packages/cli/src/update-check.ts` | npm latest comparison, release status, the two-hour interval, and the installed-but-not-restarted notice |
| `self-update.test.mjs` | `packages/cli/src/self-update.ts` | detecting a finished npm install, the replacement host's arguments, and the handed-over token |
| `update-terminal.test.mjs` | `packages/cli/src/update-terminal.ts` | OS terminal command, sudo only when the install is not writable, quoting of the host's paths, launch errors |
| `tmux-setup.test.mjs` | `packages/cli/src/tmux-setup.ts` | when a pty host suggests tmux, finding Homebrew, the install terminal command |
| `ui-consistency.test.mjs` | `renderer/**` (source grep) | design-system rules: radius ladder, focus rings, `DialogShell` headers, terminal inset, inert mermaid |
| `web-server.test.mjs` | `packages/core/src/web-server.ts`, `ws-transport.ts` | loopback only, token → cookie, Host / Origin checks |
| `windows-portability.test.mjs` | `test/`, `scripts/`, `e2e/`, `packages/` | static guards for Windows — a file URL becomes a path through `fileURLToPath`, never `URL.pathname`; no top-level `await` after a test file's first `test()` |
| `run-tests-guard.test.mjs` | `scripts/run-tests.mjs` | the temp-folder check: a run that leaves a directory fails and names it (also when a test fails), a clean run passes, and the run's temp folder is always removed |
| `tested-commits.test.mjs` | `scripts/tested-commits.mjs` | whose tests a release or a pull request for one may go by: the commits before it when only the version, or documents on the way, changed; every other change is tested |

`test/support/` holds the harness: the resolve hook, its registrar,
`repo.mjs` (creates isolated throwaway git repos with deterministic identity so
tests never touch the user's git config or network), and `store.mjs`
(`makeStore()`: a throwaway store whose `workstationPath` sits inside it, so
creating a card never makes folders under the real `~/Desktop` default),
`agents.mjs` (`makeAgents(act)`: the Agent Server over a temp folder with `act` as its CLI),
`canvas.mjs` (`harness()`: the canvas engine on a real git repo with every other
dependency faked and recorded in `log`), `model-files.mjs` (one table as GLB, glTF, FBX, OBJ and STL), `habitat.mjs` (`miniTheme()`: the smallest theme
that passes the check), and `tmp.mjs` (`makeTmpDir()` / `makeTmpDirSync()`: a temp directory removed when
the test file ends; `removeSync(...dirs)`: removes directories in a hook, with retries).

## Temp files

`scripts/run-tests.mjs` points `TMPDIR` (`TEMP` / `TMP` on Windows) at a folder
of its own for each run. When the run ends that folder must be empty: anything
left is listed, removed, and the command fails. So a test that needs a
directory under `os.tmpdir()` takes it from `makeTmpDir()` / `makeTmpDirSync()`
(or `makeRepo()` / `makeStore()` with their `cleanup()` in `t.after`), never from a
bare `mkdtemp`. The check sees only this run's folder, so other programs writing to
the system temp folder cannot fail it.

A file that needs a temp directory for all its tests creates it with
`makeTmpDirSync()`, never a top-level `await fs.mkdtemp(...)` after its first
`test()`: on Windows the runner force-exits each test file (`--test-force-exit`)
once the tests it knows of are done, so the tests and `after` hooks registered
after that `await` never run and nothing reports it. `windows-portability.test.mjs`
refuses such an `await`. `removeSync(...dirs)` removes directories in a hook,
with retries, and fails the file with `CLEANUP-FAILED <dir> <code>` when one stays.

When Windows CI fails, the run's `test-output-<os>` artifact holds the full
`npm test` and e2e output. To look around on the runner itself, start the
workflow by hand (Actions › CI & Release › Run workflow) with **debug** ticked: a
failing job then opens a tmate SSH session for 30 minutes, reachable only by the
person who started the run.

## Known gaps (not covered here)

- The renderer components — need a DOM runtime; out of scope for the headless
  suite. `e2e/web.e2e.mjs` (`npm run test:e2e`) drives the Web UI end to end, and
  `e2e/mobile.e2e.mjs` a phone, the relay and a host together.
