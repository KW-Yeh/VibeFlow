# Plan：耗時操作的等待回饋

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：spec.md 2026-12-16 已確認
- 更新日期：2026-12-16
- 確認紀錄：2026-12-16 使用者確認方向：卡片內「刪除中／收尾中」狀態、工作區清單同步、失敗 toast，只動 renderer

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
|---|---|
| `renderer/pages/home.tsx` | `handleDeleteTask`（四個刪除入口共用）與 `handleTaskDone` 都只 `await` 後 `setBoard`，沒有 pending 狀態，也沒有 catch；`toasts` 與 `NotificationToaster` 已在這裡，`Toast` 帶 `taskId`，點擊會開卡片 |
| `renderer/components/kanban-board.tsx` | `moveTask(task, 'done')` 先樂觀把卡片放進已完成，再呼叫 `onTaskDone`；`confirmTaskDone` 對主卡片與子卡片依序 `await onTaskDone` |
| `renderer/components/board-columns.tsx` `TaskCard` | 標頭有拖曳把手、選單鈕；已完成卡片顯示「complete」；卡片底部已有 `role="status"` 加 `Loader2 animate-spin` 的狀態列寫法（Jev 分派中）可沿用 |
| `renderer/components/workspace-task-rail.tsx` | 進行中列、待辦列、收合後的圓點三種項目，各自是 `<button>`；只列進行中與待辦卡片 |
| `renderer/components/task-terminal.tsx`、`task-workspace-panel.tsx` | 退回待辦、接續、啟動 Agent、commit 等已各自有 pending 文字或 spinner，本次不動 |
| `docs/features/motion-animations/spec.md` | 動畫不延遲資料更新；減少動態效果時要退化；卡片退場已用 `AnimatePresence` |

## 方案與取捨

採用 renderer 內的 React context `CardBusyProvider`，在 `home.tsx` 持有 `Record<taskId, 'deleting' | 'finishing'>`，卡片與工作區清單用 `useCardBusy(taskId)` 讀取。

- **為什麼用 context，不用 props**：要顯示的地方是 `TaskCard` 與 `WorkspaceTaskRail` 的三種項目，中間隔著 `KanbanBoard`、`BoardColumns` 兩層；context 不必改這些元件的 props 介面。
- **為什麼不放進 core**：pending 只對送出操作的畫面有意義；放進 core 要新增事件與 store 欄位，還要處理 host 重啟時殘留的狀態，代價與需求不成比例（spec「本次不包含」已排除）。
- **主卡片連同子卡片**：`confirmTaskDone` 在依序收尾前，先用 context 的 setter 把所有要收尾的卡片標成 `finishing`，每張跑完各自清除。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
|---|---|---|
| `renderer/lib/card-busy.tsx`（新增） | `CardBusy` 型別、`CardBusyProvider`、`useCardBusy(id)`、`useSetCardBusy()`、兩種狀態的顯示文字 | AC-1、AC-2、AC-4 |
| `renderer/pages/home.tsx` | 持有 busy state 並包 provider；`handleDeleteTask`／`handleTaskDone` 前後標記與清除，失敗時推 toast | AC-1、AC-2、AC-3 |
| `renderer/components/kanban-board.tsx` | `confirmTaskDone` 多張時先全部標成 `finishing` | AC-2 |
| `renderer/components/board-columns.tsx` | 收合的已完成欄顯示「收尾中 n」；`TaskCard` 讀 busy：`aria-busy`、淡化、`cursor-wait`、不開啟、不能拖、選單鈕或「complete」換 spinner、底部狀態列 | AC-1、AC-2 |
| `renderer/components/workspace-task-rail.tsx` | 三種項目讀 busy：`disabled`、淡化、狀態點換 spinner、副標換狀態文字、不能拖 | AC-4 |
| `docs/feature-map.md`、`docs/README.md` | 補上刪除與完成的等待行為、新增本功能文件 | 文件 |

## 實作順序

1. `card-busy.tsx` 與 `home.tsx`：狀態、provider、錯誤 toast。驗證：renderer typecheck。
2. `TaskCard` 與 `kanban-board.tsx` 的多張收尾。驗證：typecheck、`npm test`（ui-consistency）。
3. `workspace-task-rail.tsx`。驗證：同上。
4. 文件更新，`npm run build:web`、`npm run test:e2e`，再到實際 Web UI 驗收。

## 風險與依賴

- 本地刪除通常不到一秒就結束，spinner 會一閃而過，不易手動驗收：瀏覽器驗收時在頁面內把 `window.vibeflow.deleteTask`／`cleanupTask` 包一層延遲，觀察中間狀態，再驗證失敗路徑（讓包裝丟出錯誤）。
- 卡片已在 host 端被刪掉但 renderer 還標著 `deleting`：`finally` 一律清除，不會殘留。
- 刪除中的卡片仍會出現在其他前端（TUI、另一個分頁）且可操作：spec 已排除。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
|---|---|---|
| Renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 測試（含 ui-consistency） | `npm test` | AC-5 |
| 建置 | `npm run build:web` | AC-5 |
| E2E | `npm run test:e2e` | AC-5 |
| 瀏覽器驗收 | 臨時 store 起 host，建一張進行中卡片；包延遲後刪除、完成，截圖中間狀態；包成丟錯後確認 toast 與卡片恢復；從編輯表單與工作區標頭刪除，確認清單狀態 | AC-1～AC-4 |

## 待確認事項

- 無

## 實作與驗證紀錄

2026-12-16

實作：`renderer/lib/card-busy.tsx`（新增）、`home.tsx`、`kanban-board.tsx`、`board-columns.tsx`、`workspace-task-rail.tsx`，以及 `docs/feature-map.md`、`docs/README.md`。

瀏覽器驗收時發現，已完成欄預設收合，收尾中的卡片看不到，因此補上收合欄位的「收尾中 n」，spec 已加入這一列。

| 檢查 | 結果 |
|---|---|
| `npx tsc --noEmit -p renderer/tsconfig.json` | 通過 |
| `npm test` | 1085 pass / 0 fail |
| `npm run build:web` | 通過 |
| `npm run test:e2e` | 通過（exit 0；收合欄位那次修改之前跑的） |
| 瀏覽器驗收（臨時 store、臨時 repo，Chrome 1440×900，用延遲 3 秒的包裝取代 `window.vibeflow.deleteTask`／`cleanupTask`） | AC-1：`aria-busy=true`，狀態列顯示「刪除中：停止終端、移除 worktree…」，點擊不會開啟，回應後卡片移除。AC-3：失敗時跳出 toast「刪除失敗：…」，`aria-busy` 清除。AC-2：收合欄位顯示「收尾中 1」；展開後卡片顯示「收尾中」標籤與狀態列，收尾期間點擊不開啟表單（dialog 0），結束後可開啟（dialog 1）。AC-4：工作區清單的項目為 disabled，顯示 spinner 與刪除中文字 |

未驗證：375／768 寬度（看板本身不支援窄螢幕，不在本次範圍）、收尾失敗的 toast（與刪除失敗共用 `toastFailure`，沒有另外跑）、從編輯表單與已完成表單刪除（都走同一個 `handleDeleteTask`，沒有逐一點過）。

已知限制：工作區右側面板在刪除期間仍可操作（spec 範圍只到左側清單）。完成拖曳後約 0.3 秒內，卡片會因既有的退場動畫同時出現在兩欄，這是原本就有的行為。
