# Plan：分岔對話（side chat）

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：2026-12-03 使用者確認整份 Spec
- 更新日期：2026-12-03
- 確認紀錄：2026-12-03 使用者確認整份 Plan，授權依計畫實作

版面的部分在 [終端機四象限版面的 plan](../terminal-quadrants/plan.md)。兩份 plan 的階段編號是同一條順序。

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `packages/core/src/launch.ts` | `executorSessionId(task.id, task.runId)` 決定主線的 Claude session id。`claudeResumeOrFresh` 先檢查 transcript 檔是否存在再決定 `--resume`。`buildClaudeSettings` 在有 worktree 時才加 hooks（進度、inbox、`SessionStart` 的 `.ready` 標記）。`boardEnvPrefix` 產生 `VIBEFLOW_*` 環境變數。 |
| `packages/core/src/service.ts` | `launchCommand` 組出主線的啟動指令；`terminal:start` 建立掛在卡片下的額外終端機並寫進 `state.terminals`；`sessions.start(key, { cwd, command })` 可以直接帶指令啟動。`vibeflow:sendMessage` 是 CLI 透過 host 呼叫的範例。 |
| `packages/core/src/progress-tracker.ts` | `discoverClaude` 會收進 worktree 目錄下所有在這次 run 期間開始的 transcript。todos 和活動只看 `target.sessionId`，但用量會把其他 session 一起加總（`runUsage`）。hook 事件會用 `session_id` 過濾掉別的 session。 |
| `packages/cli/src/task-command.ts` | `HOST_COMMANDS`（`start`、`list`、`show`、`send`）透過 `remote.api.*` 呼叫 host；沒有 host 時回 `HOST_NOT_RUNNING`。在卡片 shell 裡 `--task` 預設為 `VIBEFLOW_TASK_ID`。 |
| `packages/core/builtin-skills/` | 內建 skill 各自一個目錄、一份 `SKILL.md`，透過 Library 送到每張卡（Claude 用 `--plugin-dir`）。 |
| 實驗：Claude Code 2.1.335（2026-12-03） | `claude -p --resume A --fork-session --session-id B` 可以用。B 的 transcript 是新檔案，A 的行數不變。B 會把 A 的歷史（含 assistant 訊息的 `usage`，時間戳記是原本的）整段複製過去，所以用量不排除 B 的話會重複計算。 |

## 方案與取捨

**分岔是一個掛在卡片下的額外終端機，由 host 建立。** host 產生 `forkSessionId`（UUID）和 sessionKey（`terminal_<uuid>`），寫進 `state.terminals`，並記錄 `forkSessionId`，然後用 `sessions.start(key, { cwd: worktree, command })` 直接帶著分岔指令啟動。Web UI 沒開也能建立。前端之後掛上終端機時呼叫 `terminal:start`，tmux 會接回而不是重開。

分岔指令：`boardEnvPrefix(...)` + `claude --resume <executorSessionId> --fork-session --session-id <forkSessionId> --settings '<不含 hooks 的設定>'`，加上主線的 model、effort 和 Library 參數。不帶 hooks，是因為 inbox hook 會搶走要給主線的訊息，`SessionStart` 也會改寫主線的 `.ready` 標記。指令結尾加 `; exec $SHELL -l`，Claude 結束後窗格留下 shell，而不是直接關掉。

**指定分岔的 session id，讓追蹤器排除它。** `ProgressTracker` 新增一個選項 `ignoredSessions(taskId)`，由 service 從 `state.terminals` 裡這張卡的 `forkSessionId` 取得。`discoverClaude` 遇到這些檔案就放進 `rejected`。不用比對時間戳記來判斷，因為分岔複製過來的歷史跟主線的時間戳記一樣。

**一個 handler，三個入口。** 新增 `terminal:fork`（只收 `taskId`），CLI 的 `task fork`、Web UI 的按鈕和內建 skill 都呼叫它。回傳 `{ sessionKey, forkSessionId, inWorkspace }`，並發出 `terminal:forked` 事件，讓 Web UI 決定要不要聚焦。

**判斷能不能分岔。** 卡片在進行中、agent 是 Claude、`launchedAt` 有值，而且主線的 transcript 檔存在。前三項不成立回 `NOT_RUNNING` 或 `NOT_SUPPORTED`；transcript 不存在也回 `NOT_RUNNING`，因為 `--resume` 會直接失敗。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/store.ts` | `StandaloneTerminalEntry` 加 `forkSessionId?: string`。可選欄位，舊資料不需要轉換。 | AC-1、AC-6 |
| `packages/core/src/launch.ts` | 新增 `forkCommand(task, forkSessionId, opts)`，重用 `boardEnvPrefix`、model、effort 和 Library 參數的組法，設定用不含 hooks 的 `buildClaudeSettings`。 | AC-1、AC-2、AC-8 |
| `packages/core/src/service.ts` | `terminal:fork` handler：檢查條件、建立終端機紀錄、用 `placeInWorkspace` / `placeInPage` 放進版面、啟動 session、發出 `terminal:forked` 和 `state:changed`。把 `ignoredSessions` 傳給 tracker。 | AC-1、AC-3、AC-5、AC-7 |
| `packages/core/src/progress-tracker.ts` | `ignoredSessions` 選項，命中的 transcript 不計入用量，也不當成主要 session。 | AC-2、AC-6 |
| `packages/core/src/client.ts`、`renderer/lib/api.ts`、`packages/core/IPC_API_MAP.md` | `forkTask(taskId)`、`onTerminalForked`；更新對照表。 | AC-3、AC-7 |
| `packages/cli/src/task-command.ts` | `task fork` 子命令，加入 `SUBCOMMANDS`、`HOST_COMMANDS` 和說明，輸出 JSON。 | AC-1、AC-5 |
| `packages/core/builtin-skills/side-chat/SKILL.md`（新增） | 使用者要 side chat、分岔、開平行對話時，用 `VIBEFLOW_CLI`（有 loader 時加 `--import`）執行 `task fork`，回報窗格已開，然後繼續原本的工作。沒有 `VIBEFLOW_CLI` 時告訴使用者 board 是唯讀的。確認 `library-builtins.ts` 會自動收進新目錄。 | AC-9 |
| `renderer/components/task-workspace-panel.tsx` | 動作選單加「分岔對話」，不符合條件時停用並說明原因。 | AC-7 |
| `renderer/pages/home.tsx` | 收到 `terminal:forked` 時，如果正在看那張卡的工作區，就聚焦新窗格；否則不切頁。 | AC-3 |
| `test/service.test.mjs` | 用假的 `SessionBackend` 檢查：送出的指令含 `--resume <executor id>`、`--fork-session`、`--session-id <forkSessionId>` 和 `VIBEFLOW_TASK_ID`，不含 hooks；待辦卡、Codex 卡、沒有 transcript 時被拒絕且沒有建立窗格；工作區已滿時只放進終端機頁。 | AC-1、AC-3、AC-5、AC-8 |
| `test/progress-tracker.test.mjs`、`test/fixtures/progress/` | 加一份分岔 transcript 的 fixture（複製主線歷史），確認用量不變、todos 只看主線。 | AC-2、AC-6 |
| `test/task-cli.test.mjs` | `task fork` 沒有 host 時回 `HOST_NOT_RUNNING`。 | AC-5 |
| `AGENTS.md`、`docs/README.md` | CLI 段落加 `task fork`；加入兩份新文件。 | 工程品質 |

## 實作順序

1. （版面 plan 的階段 1：版面核心。）
2. **分岔核心**：`forkSessionId` 欄位、`forkCommand`、`terminal:fork`、tracker 排除，以及 service 和 tracker 的測試。用 `npm test` 驗證。
3. **入口**：client 方法、CLI 子命令、內建 skill、文件，以及 CLI 測試。
4. （版面 plan 的階段 3、4：終端機頁與工作區的四象限，包括「分岔對話」按鈕和 `terminal:forked` 的聚焦。）
5. **驗證**：完整 DoD，加上用真的 Claude 卡片實測。

## 風險與依賴

- `--fork-session` 搭配 `--session-id` 只在 2.1.335 實測過。舊版 Claude Code 如果不接受這個組合，分岔會失敗，窗格裡會留下錯誤訊息和 shell。這次不偵測版本，只在 skill 和錯誤說明中提到。
- 分岔帶完整的 board 環境變數（spec 已確認），兩邊同時改同一張卡時，後寫的蓋掉先寫的。
- 分岔和主線在同一個 worktree 改檔，VibeFlow 不處理衝突（spec 已確認）。
- 主線 agent 在回合中途執行 `task fork` 時，分岔拿到的是到那個工具呼叫為止的對話。主線的回合不受影響。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| 型別（core） | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| 型別（renderer） | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元測試 | `npm test` | AC-1、AC-2、AC-5、AC-6、AC-8 |
| 建置 | `npm run build:web` | 工程品質 |
| E2E | `npm run test:e2e`（handler table 有變動） | 工程品質 |
| 真實分岔 | 用暫存 store 啟動 host，建立一張 Claude 卡讓它跑一個回合，在卡片 shell 執行 `node "$VIBEFLOW_CLI" task fork`：工作區分成左右兩半、分岔記得主線的內容、`~/.claude/projects/<worktree>/` 多一個 `<forkSessionId>.jsonl`、主線檔沒有新增分岔的訊息、在分岔裡 `echo $VIBEFLOW_TASK_ID` 等於卡片 id。 | AC-1、AC-2、AC-3、AC-8 |
| 用量 | 分岔跑兩個回合後，比較卡片顯示的用量和分岔前一樣。 | AC-6 |
| 按鈕與拒絕 | 在進行中的 Claude 卡片按「分岔對話」；待辦卡、Codex 卡的按鈕停用。 | AC-5、AC-7 |
| skill | 對主線 agent 說「幫我開個 side chat」，確認它執行 `task fork`。 | AC-9 |

## 待確認事項

- 無

## 實作與驗證紀錄

2026-12-03 實作完成。

- 完成內容：`terminal:fork` handler 與 `terminal:forked` 事件、`launch.ts` 的 `forkSessionId` 選項（不帶 hooks、結尾 `exec "$SHELL" -l`）、追蹤器的 `ignoredSessions`、`vibeflow task fork`、內建 skill `side-chat`、工作區選單的「分岔對話」、`AGENTS.md` 與 `IPC_API_MAP.md`。
- 實作中發現的 bug：前端接上分岔窗格時，`terminal:start` 重寫終端機紀錄並弄丟 `forkSessionId`，工作區因此不分割。已改成保留這個欄位，並在 service 測試加上這個情況。
- 檢查結果：`npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` 無錯誤；`npm test` 770 個全過；`npm run build:web` 成功；`npm run test:e2e` 5 個全過。把追蹤器的排除拿掉時，用量測試會得到 4728（重複一倍），確認測試能抓到重複計算。
- 瀏覽器實測：用 CLI `task fork` 與選單的「分岔對話」各分岔一次，工作區分割、焦點移到新窗格、第 4 個分岔回傳 `inWorkspace: false`。
- 未驗證：沒有用真的 Claude 對話跑完 AC-1、AC-2、AC-6、AC-8、AC-9。測試資料夾跳出 Claude Code 的資料夾信任提示，這屬於權限提示，不能代為同意，所以主線 transcript 是用 fixture 假造的，分岔窗格停在信任提示。`--fork-session` 搭配 `--session-id` 的行為已在 2.1.335 用 `claude -p` 單獨確認過。
