# VibeFlow docs

Everything about VibeFlow that is not code lives here. The repo root keeps
only the entry points: [README.md](../README.md) for users and
[AGENTS.md](../AGENTS.md) for anyone changing the code (architecture, commands,
conventions, Definition of Done). Where a document here disagrees with the code
or with `AGENTS.md`, the code and `AGENTS.md` are right.

## Reference

| Document | What it is |
|---|---|
| [feature-map.md](feature-map.md) | 功能地圖與驗證路徑：Web UI 每個頁面、TUI 與 CLI 的入口 → 操作 → 預期，附對應的 spec 與元件。設計或驗證畫面前先從這裡找路徑。 |
| [cli-reference.md](cli-reference.md) | `vibeflow` CLI 與看板操作細節：建卡／改卡、標籤、狀態標籤與下班派工、master 卡片、`task send` 與 mailbox、artifact、launch 送出的內容與環境變數。從 AGENTS.md 搬出；不變式仍留在 AGENTS.md。 |
| [architecture-notes.md](architecture-notes.md) | 依功能整理的架構決策：外觀、終端機版面與多卡工作區、進度與用量、模型清單、Issues & PRs、依 commit 看 diff、Markdown／mermaid。從 AGENTS.md 搬出。 |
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
| [REMOTE_SPEC.md](plans/REMOTE_SPEC.md) | Phone remote control over PeerJS | Host side done (in the Web UI); the phone web app is not in this repo |

## Features

One directory per feature, each with a `spec.md` (what and why) and a
`plan.md` (how, and how it was verified).

| Feature | Summary |
|---|---|
| [autonomous-run](features/autonomous-run/spec.md) ([plan](features/autonomous-run/plan.md)) | A 盤點 column where a card runs headlessly to write spec.md / plan.md with 執行準備 and check its resources; reserved status tags; a release switch that starts ready cards under a concurrency limit; Claude usage limits detected and carried on after the reset; batch reports |
| [night-shift](features/night-shift/spec.md) ([plan](features/night-shift/plan.md)) | 日夜接力: the 盤點 column is gone; mark Backlog cards 準備開工 (排進今晚), one 下班派工 sends them out under the concurrency limit with a night brief that hands the work to work-mode and only overrides what would wait for a person, idle cards are marked 待你確認, the batch stays open until 停止派工 closes it and writes a 晨報; a running card can go out again with a correction; the daytime prep (classify per work-mode kind, per-kind checklist, split, resource checks, confirm, `--ready`) is the built-in `night-prep` skill |
| [card-tags-reorder](features/card-tags-reorder/spec.md) ([plan](features/card-tags-reorder/plan.md)) | Reorder cards within a column (board and workspace rail share the order) and colored status tags, editable from the UI and the CLI |
| [terminal-file-preview](features/terminal-file-preview/spec.md) ([plan](features/terminal-file-preview/plan.md)) | Click local file paths in task and independent terminals to preview images and text |
| [multi-card-workspace](features/multi-card-workspace/spec.md) ([plan](features/multi-card-workspace/plan.md)) | Experimental multi-card workspace: every running card in stacked groups of four, a per-pane inspector, a macOS-style layout menu, behind a switch in Settings |
| [workspace-layout](features/workspace-layout/spec.md) ([plan](features/workspace-layout/plan.md)) | A running card's workspace: one toolbar shared with the terminal, and an inspector that docks or folds into an icon rail |
| [workspace-hub](features/workspace-hub/spec.md) ([plan](features/workspace-hub/plan.md)) | The task page as home base: four card states (running / stuck / quota / stopped, background work counts as running), a resume summary above the terminal, Backlog cards in the workspace list, no side menu, board search |
| [board-workspace-split](features/board-workspace-split/spec.md) ([plan](features/board-workspace-split/plan.md)) | The board and the task workspace as two full-height pages; the workspace lists running cards in a foldable left rail |
| [master-cards](features/master-cards/spec.md) ([plan](features/master-cards/plan.md)) | Master cards: a repo-less orchestrator that dispatches, starts and follows other cards |
| [task-form-layout](features/task-form-layout/spec.md) ([plan](features/task-form-layout/plan.md)) | Create and edit a card in one dialog layout: content on the left, a property sidebar on the right, fits half-height screens |
| [settings-glass](features/settings-glass/spec.md) ([plan](features/settings-glass/plan.md)) | Settings split into categories with a side nav; glass look with real edge refraction over a user-uploaded background image |
| [cli-update](features/cli-update/spec.md) | Add `vibeflow update` to install the latest npm release from the CLI |
| [npm-update-notice](features/npm-update-notice/spec.md) | Check npm every two hours, show a newer-version notice, and display the running version in Settings |
| [view-persistence](features/view-persistence/spec.md) | A reload keeps the current view, open card and tabs, work-item filters, and the 終端機 page's running shells |
| [organize-files](features/organize-files/spec.md) | Move the root-level docs into `docs/` and add this index |
| [builtin-skills](features/builtin-skills/spec.md) ([plan](features/builtin-skills/plan.md)) | Ship built-in skills (visual-parity, generic pr, pr-watch, address-review, work-mode) in every user's Library; default evidence outputs to task Artifacts and temporary files to scratch |
| [spec-tab](features/spec-tab/spec.md) | The 決策 tab shows the branch's `spec.md` instead of a separate decision record (removed by commit-diff) |
| [commit-diff](features/commit-diff/spec.md) ([plan](features/commit-diff/plan.md)) | Git diff grouped by commit for running cards, a Git diff tab on done cards (local git, then `gh`), and the 決策 tab removed |
| [lazy-branch-provisioning](features/lazy-branch-provisioning/spec.md) | Create the branch/worktree when a card starts, not when it is created; only backlog cards are editable |
| [task-progress](features/task-progress/spec.md) | Derive each card's progress (todo list) and token usage from the agent's own JSONL transcript instead of model-written progress files; hook-driven stage notifications with toggles |
| [github-issues-prs](features/github-issues-prs/spec.md) | Replace the sidebar task tree with an Issues & PRs view (GitHub via `gh`), convert an Issue/PR into a Backlog card, and show each card's linked Issue/PR |
| [board-filters](features/board-filters/spec.md) | Project / tag multi-select filters on the board, applied to all three columns and kept across reloads |
| [github-filters](features/github-filters/spec.md) | Project / assignee / author multi-select filters and project-then-number ordering in the Issues & PRs view; PRs I have reviewed stay listed |
| [agent-model-catalog](features/agent-model-catalog/spec.md) | Claude Code and Codex model lists from the signed-in local CLIs (`claude` stream-json `initialize`, `codex app-server` `model/list`; no API key, no prompt), and the effort slider follows each model's supported levels (adds `max` / `ultra`); falls back to the builtin lists |
| [jev-routing](features/jev-routing/spec.md) ([plan](features/jev-routing/plan.md)) | Use Jev to pick model and effort for cards that leave them open, scouting unclear tasks first |
| [commit-message-model](features/commit-message-model/spec.md) ([plan](features/commit-message-model/plan.md)) | Generate commit messages with a low-cost model (Claude `haiku`, Codex `gpt-5.6-luna`); Codex's `-p` (= `--profile`) call fixed to `exec` with the prompt on stdin |
| [claude-fullscreen](features/claude-fullscreen/spec.md) ([plan](features/claude-fullscreen/plan.md)) | A Settings › 模型與 Agent switch (off by default) that launches Claude with its fullscreen renderer (`tui: "fullscreen"`) instead of forcing the classic one; applies from the next launch, forks included |
| [no-branch-cards](features/no-branch-cards/spec.md) ([plan](features/no-branch-cards/plan.md)) | Opt out of a branch when creating a card (detached worktree, or the folder itself when it is not a git repo); the workspace rail shows project and branch on separate lines |

| [jira-inbox](features/jira-inbox/spec.md) | Atlassian sign-in via `acli jira auth login --web` and a Jira tab of tickets assigned to me; Issues & PRs split into Jira / Issues / PRs tabs with their own filters; the terminal pane is hidden outside the board; item details in a modal; one-click card creation |
| [work-order-page](features/work-order-page/spec.md) ([plan](features/work-order-page/plan.md)) | Refine the shared work-item view, Jira ticket layout, project selection, links, and attachment access |
| [jira-board-scope](features/jira-board-scope/spec.md) ([plan](features/jira-board-scope/plan.md)) | Show Jira work items in four full-width columns and filter the Jira fetch scope |
| [terminal-grid](features/terminal-grid/spec.md) ([plan](features/terminal-grid/plan.md)) | Independent project-folder terminals in a top-level grid, with one-click card actions |
| [text-drag-and-pane-identity](features/text-drag-and-pane-identity/spec.md) ([plan](features/text-drag-and-pane-identity/plan.md)) | Replaces the card message UI: drag selected text between terminals, full-width default for new page terminals, master/slave labels and accent bar on multi-card panes |
| [terminal-quadrants](features/terminal-quadrants/spec.md) ([plan](features/terminal-quadrants/plan.md)) | Quadrant layouts: a card's workspace holds its terminal plus up to three forks, the 終端機 page grows in groups of four; drag to place, span two cells, layouts kept by core |
| [side-chat-fork](features/side-chat-fork/spec.md) ([plan](features/side-chat-fork/plan.md)) | Fork a running Claude card's conversation into a side-chat terminal beside it (`task fork`, the 分岔對話 action, the `side-chat` skill); forks never count toward the card's usage |
| [pr-status-panel](features/pr-status-panel/spec.md) ([plan](features/pr-status-panel/plan.md)) | A running card's PR in its workspace summary: state, CI checks, comments and merge state from one `gh api graphql` call every 60 s; links, Ready for review, mark read (per browser) and manual refresh; nothing is handed to the agent |
| [prompt-free-artifacts](features/prompt-free-artifacts/spec.md) ([plan](features/prompt-free-artifacts/plan.md)) | No Artifact text in the launch prompt (Library delivery came back with pr-watch); Artifact directories are created in core and files delivered explicitly through the task CLI |
| [pr-watch](features/pr-watch/spec.md) ([plan](features/pr-watch/plan.md)) | Built-in pr-watch skill: a script waits on a PR and wakes the agent for new review comments (address-review), failed CI checks, or a base it must merge (conflicts resolved unattended only with a `verify_command`) until merge/close; Library delivery to launches restored |
| [motion-animations](features/motion-animations/spec.md) ([plan](features/motion-animations/plan.md)) | Which motion.dev React patterns fit VibeFlow (tab indicators, card travel, rolling token counts, copy feedback, loading crossfade, stacked toasts) and which were left out |
| [task-sheet](features/task-sheet/spec.md) ([plan](features/task-sheet/plan.md)) | Clicking a board card opens its sheet (edit a Backlog card, read the others, delete); inbox「建立卡片」opens a prefilled create sheet that only references the item and can make a master |
| [fresh-session-continuation](features/fresh-session-continuation/spec.md) ([plan](features/fresh-session-continuation/plan.md)) | Continue an In Progress card in a new agent session (UI hold button, `task start --new-session`) that starts from a core-built brief — card text, branch/PR state, todos, the last reply — instead of the whole history; usage is folded into the card |
| [card-messages](features/card-messages/spec.md) ([plan](features/card-messages/plan.md)) | **Removed 2026-12** (history). Message bubbles per source → recipient card: a persisted history with read/unread, sending an unread message into the session right away, and typing a message to a card as the person |
| [autonomous-run](features/autonomous-run/spec.md) ([plan](features/autonomous-run/plan.md)) | An inventory column that writes spec/plan and checks resources headlessly, a release switch that starts ready cards in order, status tags, rate-limit wait-and-continue per card, and a report per release batch |

## Adding a document

- New feature work → `features/<slug>/spec.md` + `plan.md`.
- Add a row to this index in the same change.
- Docs that sit next to code stay there: `packages/core/IPC_API_MAP.md` and
  `test/README.md`.
