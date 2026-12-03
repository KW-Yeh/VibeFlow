# Spec：分岔對話（side chat）

- 狀態：已確認
- Ticket：尚無
- 需求來源：使用者在對話中提出（2026-12-03）。在卡片的 agent 對話中示意開 side chat 時，VibeFlow 接收這個訊號，開一個新的終端機執行；使用者選擇「分岔目前對話」。版面另見 [終端機四象限版面](../terminal-quadrants/spec.md)。
- 更新日期：2026-12-03
- 確認紀錄：2026-12-03 使用者確認：side chat 是分岔目前對話，不是在同一個 worktree 開全新的 session；分岔帶完整的 board 環境變數；分岔的 token 不算進卡片用量；卡片上也要有「分岔對話」按鈕。2026-12-03 使用者確認整份 Spec。

## 問題與目標

卡片的 agent 正在做主線工作時，使用者常想帶著同樣的 context 問旁支問題，或試另一個方向，又不想讓主線對話變長、被打斷。目前只能自己開終端機、找出 session id，再手動下 `claude --resume <id> --fork-session`。

目標是讓使用者對 agent 說一句「開個 side chat」，VibeFlow 就在卡片工作區分割出一個新窗格（終端機頁也看得到），跑一個從卡片目前對話分岔出來的 Claude session。主線 session 不受影響。

## 範圍

### 本次包含

- 新增 CLI 指令 `vibeflow task fork`。agent 在卡片 shell 裡執行時，`--task` 預設為 `VIBEFLOW_TASK_ID`。
- host 為該卡片新增一個額外終端機（沿用終端機頁的 `VibeFlowState.terminals`），cwd 是卡片的 worktree，執行 `claude --resume <卡片目前的 session id> --fork-session`。
- Web UI 收到事件後，在卡片工作區分割出新窗格（版面規則見 [終端機四象限版面](../terminal-quadrants/spec.md)），終端機頁也加入同一個窗格。
- Web UI 在進行中卡片的工作區放一個「分岔對話」按鈕，呼叫同一個 handler。
- 分岔 session 帶跟主線相同的 board 環境變數（`VIBEFLOW_TASK_ID`、`VIBEFLOW_CLI`、`VIBEFLOW_ARTIFACTS_DIR` 等）。
- 進度追蹤器排除分岔 session，它的 token 不算進卡片用量。
- 內建 Library prompt snippet，告訴 agent：使用者要求 side chat、分岔或平行對話時，執行 `task fork`。
- 同一張卡可以開多個分岔，標題依序編號。

### 本次不包含

- Codex 卡片：沒有確認過 Codex CLI 的分岔方式，指令直接拒絕。
- 把分岔的結果合併回主線對話。
- 分岔 session 的進度、todos、活動狀態顯示在卡片上。
- TUI 自動切換畫面。TUI 只會在終端機清單看到新的項目（如果 TUI 有顯示這份清單）。

## 行為

| 情境或觸發條件 | 預期行為 |
| --- | --- |
| 進行中的 Claude 卡片，agent 執行 `task fork` | host 新增終端機窗格，標題為「分岔：<卡片標題> #n」，在卡片的 worktree 執行分岔指令。CLI 輸出新窗格的 sessionKey 後立即結束，主線 agent 繼續它的回合。 |
| Web UI 已開啟 | 卡片工作區分割出新窗格，終端機頁也多一個窗格。正在看這張卡的工作區時，聚焦新窗格；沒有在看時不切頁。 |
| Web UI 沒有開啟 | 窗格仍然建立。下次開啟卡片工作區或終端機頁時看得到，且接回同一個 shell。 |
| 卡片標題下的額外終端機清單（看板） | 列出分岔窗格，跟一般額外終端機一樣。點標題會切過去。 |
| 卡片沒有在執行（待辦、已完成，或進行中但 agent 從未啟動過） | 拒絕，錯誤碼 `NOT_RUNNING`，說明只有已經跑過的對話才能分岔。 |
| Codex 卡片 | 拒絕，錯誤碼 `NOT_SUPPORTED`。 |
| Master 卡片 | 允許。cwd 是 master 的資料夾。 |
| 沒有 host 在執行 | 跟其他需要 host 的指令一樣，回 `HOST_NOT_RUNNING`。 |
| 分岔 session 裡的對話 | 不影響卡片的 todos、活動狀態、狀態標籤、通知，也不觸發下班派工的任何判斷。 |
| 關閉窗格、刪除卡片 | 沿用額外終端機的現有行為：關閉窗格會結束 session；刪除卡片會關掉它的所有額外終端機。 |
| 在 Web UI 按「分岔對話」 | 跟 agent 執行 `task fork` 的結果相同。按鈕只在可以分岔的卡片上可按（進行中、Claude、agent 跑過）。 |
| 分岔 session 呼叫 board CLI | 以卡片的身分執行，跟主線一樣能改狀態標籤、建卡、傳訊息給 master。兩邊同時改同一張卡時，後寫的蓋掉先寫的。 |
| 分岔 session 修改了檔案 | 改動直接落在同一個 worktree，主線 agent 看得到。VibeFlow 不鎖定也不攔截。 |

## 驗收條件

- [ ] AC-1：進行中的 Claude 卡片，在它的 shell 執行 `node "$VIBEFLOW_CLI" task fork`，卡片工作區和終端機頁都出現新窗格。窗格裡的 Claude 對話保有主線到目前為止的內容，且 session id 跟主線不同。
- [ ] AC-2：分岔之後，主線 session 的 transcript 檔沒有新增來自分岔的訊息。卡片的 todos 和活動狀態只反映主線。
- [ ] AC-3：Web UI 正在顯示這張卡的工作區時，執行指令後工作區分割出新窗格，焦點在新窗格。
- [ ] AC-4：重新整理頁面後，分岔窗格接回原本的 session，標題不變。
- [ ] AC-5：待辦卡、Codex 卡、沒有 host 時，指令以對應錯誤碼失敗，不建立任何窗格。
- [ ] AC-6：分岔 session 跑了幾個回合後，卡片的用量數字沒有因此增加。
- [ ] AC-7：在 Web UI 進行中的 Claude 卡片按「分岔對話」，結果跟 AC-1、AC-3 相同；待辦卡和 Codex 卡上這個按鈕不能按。
- [ ] AC-8：分岔 session 的 shell 裡 `VIBEFLOW_TASK_ID` 等於卡片 id。
- [ ] AC-9：啟用內建 snippet 後，對 agent 說「幫我開個 side chat」，agent 會執行 `task fork`。

## 限制與依賴

- 依賴 Claude Code 的 `--resume <id> --fork-session`（2.1.335 的 `--help` 有列出）。分岔時需要知道主線的 session id，VibeFlow 已用 `executorSessionId(task.id, task.runId)` 固定這個 id。
- 分岔 session 的 transcript 寫在跟主線相同的 `~/.claude/projects/<worktree>/` 目錄。進度追蹤器目前會把同目錄、同一次 run 期間開始的其他 session 算進卡片用量。
- core 不決定前端要顯示哪個頁面。core 只發出「這張卡新增了分岔窗格」的事件，怎麼排版由 Web UI 決定。

## 待確認事項

- 無
