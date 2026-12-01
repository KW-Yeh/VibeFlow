# Plan：以任務詳情頁為主的工作流程

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：2026-12-01 使用者看過 design（https://claude.ai/artifact/BjipRmKNXW4N15XP7XsvaR）後確認，並要求清單加寬到 320px
- 更新日期：2026-12-01
- 確認紀錄：2026-12-01 使用者回覆「revert 尚未 commit 的內容，直接改在 main 上，完成並驗收後沒問題就 release」，確認依本 Plan 實作，並授權在 main 上 commit 與 release。

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `packages/core/src/progress.ts` | `reduceClaudeLine` 只從 `type: 'user'` 行的 `<task-notification>` 移除背景 id。重播本機 4 份 transcript（含截圖那張 622c277b）後發現：新版 Claude Code 把結束通知寫成 `type: 'queue-operation'`（`operation: enqueue/remove`，`content` 是同一段 `<task-notification>`），不會出現在 `user` 行。結果是 3 份已結束的 session 最後各留 4 個背景 id。`killed`、`stopped` 兩種狀態也走同一條路 |
| `packages/core/src/progress.ts` | `claudeLastReply` 只在 `continuation.ts` 交接時讀一次，不在 `TaskProgress` 裡。`isClaudePrompt` 已能判斷哪一行是人寫的訊息。Codex 的 `event_msg` 有 `user_message`，reducer 目前只拿來計 turn |
| `packages/core/src/progress-tracker.ts` | `compose()` 合併 transcript 與 hook 的 activity，回合結束且背景還有東西在跑時補上 `activity.background`。`service.ts` 的 `settleIdleDispatched` 與通知已經會讀 `background` |
| `renderer/components/task-progress.tsx` | `activityMark`／`activityLabel` 不讀 `background`，所以背景還在跑的卡顯示成「等待輸入」。這是畫面上誤判的直接原因 |
| `renderer/components/board-columns.tsx`、`message-dialog.tsx`、`workspace-task-rail.tsx` | 其他讀 activity 的地方，要改用同一個狀態判斷 |
| `renderer/components/workspace-task-rail.tsx` | 清單寬 `w-64`（256px），只列進行中的卡，master 底下列出它的待辦、已完成子卡（`SlaveList`），已有清單內拖曳排序（`onMoveTask`） |
| `renderer/components/kanban-board.tsx` | `startTask` 是看板與「開始」共用的開始流程，透過 `onStartRequest` 觸發。工作區只為進行中的卡掛 `TaskWorkspacePanel`，掛過的 panel 保持掛載 |
| `renderer/components/task-workspace-panel.tsx`、`task-terminal.tsx` | 工具列由 `TaskTerminal` 的 `toolbarStart`／`toolbarEnd` 組成。退回待辦用 `HoldButton`（`ui/hold-button`），啟動 Agent、新 session 是 `TaskTerminal` 自己的按鈕 |
| `renderer/components/side-menu.tsx`、`pages/home.tsx` | `SideMenu` 有新增任務、四個頁面入口、遠端控制、設定。四個頁面各自畫頂列（`ViewTabs` 加 `NewTaskButton`），分散在 `board-columns.tsx`、`kanban-board.tsx`、`inbox-view.tsx`、`terminal-grid.tsx` |
| `renderer/lib/board-filter.ts` | 看板的專案、標籤篩選與 master 規則（`matchesBoardFilters`、`masterMatch`），搜尋可以接在這裡 |
| `renderer/pages/home.tsx` | `handleOpenEditTask` 開啟 `EditTaskDialog`，待辦卡的「編輯」直接重用 |
| `test/progress.test.mjs`、`test/fixtures/progress/claude-background.jsonl` | 背景計數已有測試，但用的是舊的 `user` 行格式 |
| `e2e/web.e2e.mjs` | 用 `navigation` 名稱「進行中的任務」找清單（第 374、922、1181 行），沒用到左側導覽列或分支標籤 |
| `test/core-boundary.test.mjs` | renderer 只能在執行期 import 白名單裡的 core 檔案，所以狀態判斷放在 renderer |

## 方案與取捨

- **背景計數修在 core 的 reducer。** `queue-operation` 行的 `content` 是 `<task-notification>` 時，交給現有的 `backgroundEnded` 判斷。同一份通知會出現 enqueue 和 remove 兩次，從清單移除不存在的 id 不會出錯，所以不用去重。另外把 `TaskStop`／`KillShell` 的 `tool_use` 也當成結束，這樣通知沒寫進 transcript 時也不會漏。
- **「你最後說的」「Agent 最後回覆」放進 `TaskProgress`**，加兩個可省略的欄位 `lastPrompt`、`lastReply`，由 reducer 一路更新，各截到 2,000 字。不另開 handler，因為 progress 本來就即時推送，摘要跟著更新不需要額外輪詢。替代方案是點卡時再呼叫 handler 讀檔，但這樣做不到「不切卡也會更新」（AC-3）。
- **四種狀態集中在 `renderer/lib/card-state.ts`（新增）**，輸入 `Task` 與 `TaskProgress`，輸出 `running`／`background`／`stuck`／`quota`／`stopped` 與文案。不放 core，因為要加 core-boundary 白名單，TUI 這次也用不到。
- **已讀紀錄**存在 localStorage `vibeflow:seen-stops`，格式是 `{ [taskId]: activity.at }`。這是新的 key，沒有舊資料要遷移。讀取時會清掉已不存在的卡。
- **待辦區直接放進 `WorkspaceTaskRail`**，拖曳沿用現有的 HTML5 拖曳。從待辦拖進進行中區時呼叫 `onStartRequest`，在待辦區內拖動時呼叫 `onMoveTask`。
- **待辦卡內容用新元件 `backlog-task-pane.tsx`**，顯示在工作區主區。已掛載的進行中 panel 維持 `hidden`，不卸載。
- **共用頂列**：新增 `renderer/components/app-header-actions.tsx`，包含訊息中心、遠端控制、設定、新增任務，四個頁面的頂列都換成它。遠端控制、設定的 handler 從 `home.tsx` 傳下來。
- **「⋯」選單**：`TaskTerminal` 加一個 `actionsInMenu` 模式，把啟動 Agent、新 session、退回待辦收進選單，標籤與刪除由 `task-workspace-panel.tsx` 放進同一個選單。選單的開關與關閉行為沿用 `board-columns.tsx` 的 `useDismissible`。按住才生效的項目繼續用 `HoldButton`。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/progress.ts` | `queue-operation` 通知與 `TaskStop`／`KillShell` 會移除背景 id；Claude、Codex reducer 記錄 `lastPrompt`、`lastReply`；`TaskProgress` 加這兩個欄位 | AC-3、AC-5a |
| `packages/core/src/progress-tracker.ts` | `compose()` 帶出 `lastPrompt`、`lastReply` | AC-3 |
| `test/progress.test.mjs`、`test/fixtures/progress/claude-background-queue.jsonl`（新增） | 新格式的背景結束、`TaskStop`、最後訊息與回覆的測試；fixture 從真實 transcript 截取並去識別化 | AC-3、AC-5a |
| `renderer/lib/card-state.ts`（新增）、`renderer/lib/seen-stops.ts`（新增） | 四種狀態判斷與文案；已讀紀錄讀寫 | AC-5、AC-5a |
| `renderer/components/task-progress.tsx`、`board-columns.tsx`、`message-dialog.tsx` | 改用 `card-state` | AC-5a |
| `renderer/components/workspace-task-rail.tsx` | 寬度 320px；每張卡兩行；卡住與未讀標示；「N 張卡住 · M 張未讀」；待辦區（拖曳開始、排序、準備開工、master 子卡不重複） | AC-5、AC-6、AC-7 |
| `renderer/components/backlog-task-pane.tsx`（新增） | 待辦卡內容，有「編輯」「開始」 | AC-8 |
| `renderer/components/resume-summary.tsx`（新增） | 接續摘要，可收合（localStorage `vibeflow:resume-summary-collapsed`） | AC-3、AC-4 |
| `renderer/components/task-workspace-panel.tsx`、`task-terminal.tsx` | 工具列改顯示標題、「完成」加「⋯」選單；摘要放在 terminal 上方 | AC-2、AC-3 |
| `renderer/components/kanban-board.tsx` | 傳待辦與開始、編輯的 handler 給清單；選中待辦卡時顯示 `BacklogTaskPane` | AC-6、AC-7、AC-8 |
| `renderer/components/app-header-actions.tsx`（新增）、`board-columns.tsx`、`kanban-board.tsx`、`inbox-view.tsx`、`terminal-grid.tsx` | 共用頂列右側按鈕 | AC-1 |
| `renderer/pages/home.tsx`、`renderer/components/side-menu.tsx`（刪除） | 拿掉 `SideMenu`，handler 改傳給頂列 | AC-1 |
| `renderer/lib/board-filter.ts`、`board-columns.tsx` | 搜尋框與比對（標題、描述、分支、id、PR／Issue 編號），套用 master 規則 | AC-9 |
| `e2e/web.e2e.mjs` | 補上：待辦區拖曳開始、點待辦卡、頂列設定按鈕 | AC-1、AC-7、AC-8 |
| `AGENTS.md`、`docs/README.md` | 專案結構提到的元件與新文件 | 文件 |

## 實作順序

1. **core：背景計數與最後訊息。** 改 reducer、tracker，補測試。用 `node scripts/run-tests.mjs ./test/progress.test.mjs` 驗證，再重播本機那 3 份 transcript，背景 id 應該都歸零。
2. **renderer：狀態判斷。** 新增 `card-state`、`seen-stops`，換掉三處舊判斷。看板、清單的狀態點應該已經正確。
3. **清單改版與待辦區。** 加寬、兩行、標示、跳轉、待辦區拖曳。
4. **待辦卡內容。** 點待辦卡、編輯、開始。
5. **工作區工具列與接續摘要。**
6. **拿掉 `SideMenu`，換成共用頂列。**
7. **看板搜尋。**
8. **e2e、文件、完整 DoD。**

每個階段完成後跑一次 typecheck 與相關測試，第 3 到 7 階段各自用 `npm run build:web` 加上手動開 host 看畫面。

## 風險與依賴

- **transcript 格式不是公開 API。** `queue-operation` 是從本機 Claude Code 的輸出觀察到的。新舊兩種格式都保留處理，並用 fixture 固定下來。
- **`TaskProgress` 是跨端的型別。** core、renderer、WebSocket 都在用。新欄位設成可省略，舊的前端讀到也不會出錯。TUI 不讀這兩個欄位。
- **progress 推送量變大。** 每次推送多兩段最多 2,000 字的文字。progress 只在 transcript 有新行時推送，影響有限；若發現卡頓再改成只在變更時送。
- **舊卡的背景 id。** 修正後 tracker 重讀 transcript 時會重新計算，host 重啟後殘留的 id 會消失，不需要遷移。
- **拖曳衝突。** 清單內排序與跨區開始共用同一套拖曳。開始只接受從待辦拖到進行中區，反方向不接受。退回待辦仍然只能從「⋯」選單按住。
- **按住才生效的項目放進選單後**，選單必須在按住期間保持打開，否則會中斷。實作時要驗證這一點。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| core 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 測試 | `npm test`（含 `progress`、`ui-consistency`、`core-boundary`） | AC-3、AC-5a |
| 真實 transcript 重播 | 用 reducer 重播本機 3 份留有背景 id 的 transcript，背景 id 歸零 | AC-5a |
| 建置 | `npm run build:web` | 工程品質 |
| E2E | `npm run test:e2e` | AC-1、AC-7、AC-8 |
| 手動操作 | `npm start -- --store-path <tmp> --no-open --port 47831`，用 fake agent 建卡，逐項操作 AC-1 到 AC-9，並截圖對照 design | AC-1 到 AC-9 |

## 待確認事項

- 無

## 實作與驗證紀錄

2026-12-01 實作完成，與 Plan 不同的地方：

- **沒有 activity 的卡算「已停下」。** 實際操作時發現，從未啟動 agent 的進行中卡片會顯示轉圈的「執行中」（舊版也一樣）。改成沒有任何 activity 時算「已停下」，這種情況沒有時間戳，所以不算未讀。
- **接續摘要放在工具列下方。** 第一次實作時，摘要被放在 `TaskTerminal` 外面，結果出現在工具列上方。改為由 `TaskTerminal` 的 `belowToolbar` 插在工具列與 terminal 之間。
- **收件匣與通知的「前往卡片」維持原行為。** 待辦卡仍然開編輯視窗。只有任務詳情頁左側清單點待辦卡時，才在右側顯示卡片內容（`selectInWorkspace`）。
- **網址帶待辦卡 id 時保留選取。** 原本 `home.tsx` 會清掉不在進行中的選取，現在也接受待辦卡，已完成或已刪除的卡仍然會清掉。
- **頂列只加「設定」。** 原本的 `SideMenu` 沒有收到 `onRemoteShare`，所以遠端控制按鈕本來就不會顯示，這次維持一樣。
- **待辦卡內容沒有附件。** renderer 沒有列出待辦卡附件的 API，這次不新增。
- **`message-dialog.tsx` 沒有改。** 它判斷的是收件卡的 agent 能不能接收打字，背景有沒有東西在跑不影響這件事。
- **狀態顏色使用既有的 design token。** 卡住用 `warning`，執行中用 `primary`，已停下用 `muted-foreground`。design 裡的橘色沒有對應的 token，所以沒有新增顏色。

驗證結果：

| 檢查 | 結果 |
| --- | --- |
| `npx tsc --noEmit -p tsconfig.json` | 通過 |
| `npx tsc --noEmit -p renderer/tsconfig.json` | 通過 |
| `npm test` | 742 / 742 通過（新增：`queue-operation` 與 `TaskStop` 背景結束、最後訊息與回覆、Codex 最後訊息、看板搜尋與 master 規則） |
| 真實 transcript 重播 | 本機 3 份原本各殘留 4 個背景 id 的 transcript，重播後歸零 |
| `npm run build:web` | 通過 |
| `npm run test:e2e` | 5 / 5 通過。已改成從頂列操作，並新增：網址帶待辦卡、待辦卡「編輯」、把待辦卡拖到進行中區會開始執行、⋯ 選單裡的新 session 與刪除 |
| 手動操作（暫存 store、1440×900） | 清單寬度 320px、待辦區、待辦卡內容、工具列標題加 ⋯ 選單、接續摘要位置、看板搜尋「sentry」只剩 1 張 |

沒有驗證的項目：

- 「背景執行中」「卡住」「等額度」與未讀點在真實 agent 下的畫面。這次手動操作沒有啟動真的 agent，這部分只靠 reducer 測試與真實 transcript 重播。
- Codex 的 `agent_message` 與 `last_agent_message` 只用合成的資料行測試過，沒有拿真的 Codex rollout 驗證。
