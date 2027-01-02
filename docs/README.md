# VibeFlow docs

Everything about VibeFlow that is not code lives here. The repo root keeps
only the entry points: [README.md](../README.md) for users and
[AGENTS.md](../AGENTS.md) for anyone changing the code (architecture, commands,
conventions, Definition of Done). Where a document here disagrees with the code
or with `AGENTS.md`, the code and `AGENTS.md` are right.

## Reference

| Document | What it is |
|---|---|
| [code-map.md](code-map.md) | What each file in `packages/`, `renderer/`, `test/` and `docs/` is for. |
| [DESIGN.md](DESIGN.md) | Design-system reference (colors, type, radius, components). `renderer/styles/globals.css` derives its tokens from it; `test/ui-consistency.test.mjs` enforces the radius ladder. |

## Plans (decision records)

Plans and specs written before `features/` existed. Each was implemented, and
each keeps the reasoning behind its choices. Several describe the Electron app
that has since been removed — the status note at the top of each file says what
changed and where the code lives now.

| Document | Feature | Status |
|---|---|---|
| [CORE_SPLIT_PLAN.md](plans/CORE_SPLIT_PLAN.md) | Split the logic into `packages/core`; Web UI + TUI replace Electron | Done — Electron removed 2026-10-01 |
| [AGENT_MODELS_PLAN.md](plans/AGENT_MODELS_PLAN.md) | Model lists from the agent CLIs instead of provider API keys | Done |
| [LIBRARY_PLAN.md](plans/LIBRARY_PLAN.md) | VibeFlow's own skill / prompt / script library, delivered to both agents | Done (Phase 4 not marked in the plan) |
| [MARKDOWN_RENDERING_PLAN.md](plans/MARKDOWN_RENDERING_PLAN.md) | One GFM pipeline for every Markdown surface | Done; the plan-HTML path it covers was removed later |
| [TERMINAL_TABS_PLAN.md](plans/TERMINAL_TABS_PLAN.md) | VSCode-style terminal tabs | Done |
| [REMOTE_SPEC.md](plans/REMOTE_SPEC.md) | Phone remote control over PeerJS | Replaced by [mobile-remote](features/mobile-remote/spec.md); its code is removed |

## Features

One directory per feature, each with a `spec.md` (what and why) and a
`plan.md` (how, and how it was verified).

| Feature | Summary |
|---|---|
| [terminal-file-preview](features/terminal-file-preview/spec.md) ([plan](features/terminal-file-preview/plan.md)) | Click local file paths in task and independent terminals to preview images and text |
| [workspace-layout](features/workspace-layout/spec.md) ([plan](features/workspace-layout/plan.md)) | A running card's workspace: one toolbar shared with the terminal, and an inspector that docks or folds into an icon rail |
| [board-workspace-split](features/board-workspace-split/spec.md) ([plan](features/board-workspace-split/plan.md)) | The board and the task workspace as two full-height pages; the workspace lists running cards in a foldable left rail |
| [master-cards](features/master-cards/spec.md) ([plan](features/master-cards/plan.md)) | Master cards: a repo-less orchestrator that dispatches, starts and follows other cards |
| [task-form-layout](features/task-form-layout/spec.md) ([plan](features/task-form-layout/plan.md)) | Create and edit a card in one dialog layout: content on the left, a property sidebar on the right, fits half-height screens |
| [cli-update](features/cli-update/spec.md) | Add `vibeflow update` to install the latest npm release from the CLI |
| [npm-update-notice](features/npm-update-notice/spec.md) | Check npm every two hours, show a newer-version notice, and display the running version in Settings |
| [tmux-prompt-and-update-sudo](features/tmux-prompt-and-update-sudo/spec.md) ([plan](features/tmux-prompt-and-update-sudo/plan.md)) | Prompt to install tmux when the host runs on node-pty, and add `sudo` to the update terminal only when the install dir needs it |
| [view-persistence](features/view-persistence/spec.md) | A reload keeps the current view, open card and tabs, work-item filters, and the 終端機 page's running shells |
| [organize-files](features/organize-files/spec.md) | Move the root-level docs into `docs/` and add this index |
| [builtin-skills](features/builtin-skills/spec.md) ([plan](features/builtin-skills/plan.md)) | Ship built-in skills (visual-parity, generic pr) in every user's Library; default evidence outputs to task Artifacts and temporary files to scratch |
| [spec-tab](features/spec-tab/spec.md) | The 決策 tab shows the branch's `spec.md` instead of a separate decision record |
| [lazy-branch-provisioning](features/lazy-branch-provisioning/spec.md) | Create the branch/worktree when a card starts, not when it is created; only backlog cards are editable |
| [task-progress](features/task-progress/spec.md) | Derive each card's progress (todo list) and token usage from the agent's own JSONL transcript instead of model-written progress files; hook-driven stage notifications with toggles |
| [github-issues-prs](features/github-issues-prs/spec.md) | Replace the sidebar task tree with an Issues & PRs view (GitHub via `gh`), convert an Issue/PR into a Backlog card, and show each card's linked Issue/PR |
| [github-filters](features/github-filters/spec.md) | Project / assignee / author multi-select filters and project-then-number ordering in the Issues & PRs view; PRs I have reviewed stay listed |
| [agent-model-catalog](features/agent-model-catalog/spec.md) | Claude Code and Codex model lists from the signed-in local CLIs (`claude` stream-json `initialize`, `codex app-server` `model/list`; no API key, no prompt), and the effort slider follows each model's supported levels (adds `max` / `ultra`); falls back to the builtin lists |
| [jev-routing](features/jev-routing/spec.md) ([plan](features/jev-routing/plan.md)) | Use Jev to pick model and effort for cards that leave them open, scouting unclear tasks first |
| [taste-loop](features/taste-loop/spec.md) ([plan](features/taste-loop/plan.md)) | Taste loop: collect taste candidates from diffs, reviews and verification, auto verify-and-fix (2 rounds), AI scoring and promotion proposals the user approves, enforced in the repo (code, lint, tests, AGENTS.md) while the ledger stays local; [design](https://claude.ai/artifact/MeThmBrux7hkofQ1XX6p1q) |
| [cloud-tasks](features/cloud-tasks/spec.md) ([plan](features/cloud-tasks/plan.md)) | Factory tasks that run in a Claude or Codex cloud environment up to their Draft PR, then come back to this computer for PR care; the list of environments and where to make one |
| [agent-habitat](features/agent-habitat/spec.md) ([plan](features/agent-habitat/plan.md)) | Page of persistent agents, a tab beside the factory, that live in a real-time 3D scene: a farm, an office, a Japanese room or a theme an agent designs, beside an always-open chat: rooms where the agents discuss with each other, one agent alone, and files each room shares |
| [habitat-baking](features/habitat-baking/spec.md) ([plan](features/habitat-baking/plan.md)) | Light worked out beforehand for the habitat's built-in themes (with a switch to compare), their finer ready-made shapes, the same light worked out in the background for a person's own themes, and the library of imported, built-in and agent-made models that themes name |
| [habitat-rings](features/habitat-rings/spec.md) ([plan](features/habitat-rings/plan.md)) | On trial: habitat characters whose bodies are rings of points round every limb, with a back, neck, tail and legs that bend down to the paw. Every built-in character has such a twin |
| [agent-server](features/agent-server/spec.md) ([plan](features/agent-server/plan.md)) | The Agent Server behind the habitat, `vibeflow agent` and the phone: goals that run to a verified result and survive a restart, a queue with schedules and webhooks, memory that is reviewed after each goal, and one event stream for the habitat, the CLI and the phone |
| [room-assignments](features/room-assignments/spec.md) ([plan](features/room-assignments/plan.md)) | Done. Hand out work from a habitat room: the product owner splits what was agreed into parts, the person confirms one card, each agent does its part and sends its own factory orders; the 目標 tab becomes 工作, which shows progress and every order |
| [attention-queue](features/attention-queue/spec.md) ([plan](features/attention-queue/plan.md)) | One 等你 queue for everything that needs the person: stuck, stopped-unread, new PR comments and taste items, one at a time; a decision bar above the terminal; header cut to 看板, 任務詳情, 等你 and a 更多 menu |
| [header-usage](features/header-usage/spec.md) ([plan](features/header-usage/plan.md)) | A plan usage button beside settings in every view's header: Claude Code and Codex remaining side by side, a panel with 5-hour and weekly bars, read from the default login |

| [agent-crew](features/agent-crew/spec.md) ([plan](features/agent-crew/plan.md)) | Removed with the Agent page; replaced by agent-canvas (store v7). Experimental Agent page: persistent agent seats with idle/working/waiting status, dispatch to idle seats, a usage dashboard, and user-made skins (any avatar theme) applied through `vibeflow skin` |
| [plan-usage](features/plan-usage/spec.md) ([plan](features/plan-usage/plan.md)) | Removed with the Agent page; replaced by agent-canvas (store v7). Agent page dashboard widget showing 5-hour and weekly usage from the Claude Code status line snapshot and Codex App Server |
| [agent-team](features/agent-team/spec.md) ([plan](features/agent-team/plan.md)) | Removed with the Agent page; replaced by agent-canvas (store v7). Agent page seats become team members: dispatch an existing Backlog card, members carry a user-written instruction plus self-updated experience and skills learned from a post-Done retro, exportable to other machines; captains removed |
| [agent-crew-off](features/agent-crew-off/spec.md) ([plan](features/agent-crew-off/plan.md)) | Removed with the Agent page; replaced by agent-canvas (store v7). The Agent page is off by default, and while it is off core refuses member dispatch, pipeline cards and retros; it cannot be switched off while a pipeline card or a member's card is running; stores already using it stay on |
| [agent-pipeline](features/agent-pipeline/spec.md) ([plan](features/agent-pipeline/plan.md)) | Removed with the Agent page; replaced by agent-canvas (store v7). Experimental, Agent page only: one card runs through fixed stages (plan, acceptance tests, implement, verify, PR, PR feedback), each stage handled by a different member in a new session, with host-checked hand-offs, a verify loop with a round limit, and a per-stage retro |
| [agent-canvas](features/agent-canvas/spec.md) ([plan](features/agent-canvas/plan.md)) | A standalone whiteboard that replaces the Agent page. A planning area turns research into confirmed tasks; tasks are dragged into user-built loop templates whose nodes run one after another, each in a new session, with go-back rules on verdict nodes and a side panel holding the decision bar and a live terminal |
| [factory-autopilot](features/factory-autopilot/spec.md) ([plan](features/factory-autopilot/plan.md)) | The factory picks a flow for each task and runs it without dragging; per-step principles and deliverable checks; a task-first screen replaces the whiteboard. |
| [factory-first](features/factory-first/spec.md) ([plan](features/factory-first/plan.md)) | The factory is the page VibeFlow opens on, with the board kept as a fallback until the listed conditions are met. Planning asks its questions on the page, missed commits and reports are sent back to the agent first, sessions carry on after a restart, stopped tasks keep their place, and every row shows what its agent is doing |
| [factory-roles](features/factory-roles/spec.md) ([plan](features/factory-roles/plan.md)) | Bring the BMad Method's division of labour into the factory: an order is sized first (small change, standard, large, clarify), large ones are planned by several roles in fresh sessions with an independent readiness check, and each story is its own task and small PR, split batch by batch |
| [terminal-page-columns](features/terminal-page-columns/spec.md) | 終端機頁 fixed layout: every terminal half width and two rows tall, side by side in opening order; dragging and resizing removed from that page only |
| [agent-skin-templates](features/agent-skin-templates/spec.md) ([plan](features/agent-skin-templates/plan.md)) | Removed with the Agent page; replaced by agent-canvas (store v7). Skin layout `card` (a trading card per seat) and skin-authored HTML/CSS templates for the card and the background, shown in a script-free sandboxed frame |
| [jira-inbox](features/jira-inbox/spec.md) | Atlassian sign-in via `acli jira auth login --web` and a Jira tab of tickets assigned to me; Issues & PRs split into Jira / Issues / PRs tabs with their own filters; the terminal pane is hidden outside the board; item details in a modal; one-click card creation |
| [work-order-page](features/work-order-page/spec.md) ([plan](features/work-order-page/plan.md)) | Refine the shared work-item view, Jira ticket layout, project selection, links, and attachment access |
| [jira-board-scope](features/jira-board-scope/spec.md) ([plan](features/jira-board-scope/plan.md)) | Show Jira work items in four full-width columns and filter the Jira fetch scope |
| [terminal-grid](features/terminal-grid/spec.md) ([plan](features/terminal-grid/plan.md)) | Independent project-folder terminals in a top-level grid, with one-click card actions |
| [prompt-free-artifacts](features/prompt-free-artifacts/spec.md) ([plan](features/prompt-free-artifacts/plan.md)) | A launch sends only the custom system prompt and the card: no Library skills, prompt snippets or Artifact text; Artifact directories are created in core and files delivered explicitly through the task CLI |
| [test-temp-cleanup](features/test-temp-cleanup/spec.md) ([plan](features/test-temp-cleanup/plan.md)) | Tests leave nothing in the system temp folder; `npm test` fails when a run does, and `getStore()` follows the platform data directory |
| [time-cost-ux](features/time-cost-ux/spec.md) ([plan](features/time-cost-ux/plan.md)) | Show a deleting / finishing state on the card while the host deletes or cleans it up, and a toast when it fails |
| [ux-improvements](features/ux-improvements/spec.md) ([plan](features/ux-improvements/plan.md)) | Readable first view of the factory, running cards open the workspace, empty search results say so, the finish confirmation counts unsaved work, `/` and `n` shortcuts |
| [mobile-remote](features/mobile-remote/spec.md) ([plan](features/mobile-remote/plan.md), [direction](features/mobile-remote/direction.md), [setup](features/mobile-remote/setup.md)) | Released in 5.9.0; some criteria still need a real phone. A phone PWA that shows what waits for you on the board and in the factory, answers it, sends messages and adds work, through an end-to-end encrypted relay on the user's own Cloudflare account (no WebRTC); replaces the PeerJS remote; [design](https://claude.ai/artifact/6Q8hNskYb8bWWavNmDrGxF) |
| [worktree-deps-sync](features/worktree-deps-sync/spec.md) ([plan](features/worktree-deps-sync/plan.md)) | Install npm dependencies from the worktree's own lockfile before the agent starts, instead of copying the main checkout's `node_modules` |

## Adding a document

- New feature work → `features/<slug>/spec.md` + `plan.md`.
- Add a row to this index in the same change.
- Docs that sit next to code stay there: `packages/core/IPC_API_MAP.md` and
  `test/README.md`.
