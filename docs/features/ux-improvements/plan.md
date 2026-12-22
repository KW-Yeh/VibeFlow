# Plan：Web UI 五項體驗改善

- 狀態：已完成
- 對應 Spec：[spec.md](./spec.md)
- 更新日期：2026-12-22

## 方案與取捨

| # | 做法 | 理由 |
|---|---|---|
| 1 | `fitViewport` 多一個最低縮放參數，只有第一次打開傳 `FIRST_OPEN_MIN_ZOOM`（0.85） | 「符合畫面」與手動縮放沿用原本的範圍；`edgePan` 讓畫面外的泳道仍拖得到 |
| 2 | `kanban-board.tsx` 的 `openBoardCard` 依 `waitingOnPerson` 分流 | 與看板置頂用同一份「等你」清單，兩者不會不一致 |
| 3 | `board-filter.ts` 新增 `isBoardNarrowed`，提示放在欄位上方 | 只有畫面上沒有卡片時才出現，打字過程不會推動卡片 |
| 4 | core 新增 `readUnsavedWork` 與 `git:getUnsavedWork` | 既有的 `collectWorkingEntries` 與 `git:listCommits` 在 git 失敗時回傳空清單，會把讀不到顯示成 0；也沒有未推送的數字 |
| 5 | `lib/shortcuts.ts`：純函式 `shortcutFor` 判斷，`useShortcuts` 在 `window` 監聽一次 | 判斷規則可以單獨測試 |

`readUnsavedWork` 先確認資料夾本身是 git 根目錄：worktree 遺失 `.git` 時，git 會往上找到專案的 repo，回報別人的數字。

## 修改的檔案

| 檔案 | 內容 |
|---|---|
| `packages/core/src/git.ts`、`service.ts`、`client.ts`、`IPC_API_MAP.md` | 未儲存變更的讀取與 handler |
| `renderer/lib/canvas-view.ts`、`components/canvas/canvas-page.tsx` | 第一次視角 |
| `renderer/components/kanban-board.tsx` | 點擊分流、完成確認 |
| `renderer/components/unsaved-work-note.tsx`、`lib/unsaved-work.ts` | 數字的讀取與文字 |
| `renderer/components/board-columns.tsx`、`lib/board-filter.ts` | 篩選沒有結果 |
| `renderer/components/task-workspace-panel.tsx` | 任務頁籤的執行設定 |
| `renderer/lib/shortcuts.ts`、`pages/home.tsx`、`components/new-task-button.tsx` | 快捷鍵 |

## 驗證

- 單元：`test/ux-improvements.test.mjs`、`test/service.test.mjs`、`test/no-branch-cards.test.mjs`、`test/board-filter.test.mjs`。
- E2E：`e2e/web.e2e.mjs` 的「running cards open the workspace…」。
- 實測：臨時 store、`--backend pty`、獨立 HOME、假 agent，在 1440×900 走過五項。

未驗證：真實的中文輸入法（組字以事件欄位的單元測試涵蓋）、真實 agent、工廠有執行中任務時的第一次視角。
