# Spec：Worktree 依賴同步

- 狀態：已確認
- Ticket：尚無
- 需求來源：使用者於 2026-12-30 的對話。每次建立 worktree 後，都要手動重跑 `npm ci` 才能補齊依賴
- 更新日期：2026-12-30
- 確認紀錄：2026-12-30，使用者確認整份 Spec。安裝失敗時不放舊套件，照常啟動 agent 並顯示原因，並接受無法通過 `npm ci` 的專案不再有複製可用

## 問題與目標

VibeFlow 建立 worktree 時會先 fetch，再從最新的 `origin/<base>` 開始，所以程式碼是新的。`node_modules` 卻是從使用者的主 repo 整份複製過來。主 repo 沒有更新或沒有重新安裝時，worktree 會拿到新的 lockfile 和舊的套件。

複製在背景進行，agent 不會等它完成。agent 若在這段時間執行 `npm ci`，兩邊會同時寫入同一個資料夾。

目標是 agent 開始工作時，`node_modules` 已經符合該 worktree 的 lockfile，使用者不必手動安裝。

## 範圍

### 本次包含

- 看板卡片與工廠任務建立的 worktree。
- 使用 `package-lock.json` 的 npm 專案，包含 npm workspaces，以及子資料夾有自己 `package-lock.json` 的專案。
- 安裝中與安裝失敗的狀態顯示。

### 本次不包含

- yarn、pnpm、bun，以及 `.venv`、`vendor`。維持現有的背景複製。
- 使用者自己下指令，或由 Claude Code 建立的 worktree。
- 更新使用者主 repo 的 `main` 或 `node_modules`。
- worktree 建立之後，lockfile 再度變動時的重新安裝（例如 agent 執行 rebase）。
- 入夜檢查使用的臨時 worktree。它本來就不複製依賴，只執行計畫列出的指令。

## 行為

| 情境或觸發條件 | 預期行為 |
| --- | --- |
| npm 專案，主 repo 裝過依賴 | 建立 worktree 後，依 worktree 的 lockfile 安裝，不複製主 repo 的 `node_modules`。安裝結束後才啟動 agent |
| 主 repo 沒有 `node_modules` | 不安裝，與現況相同 |
| 非 npm 專案 | 維持背景複製，不等待 |
| 安裝進行中 | 卡片的終端機顯示「正在安裝依賴，完成後 agent 會自動啟動」。工廠任務的狀態顯示「正在安裝依賴」 |
| 安裝進行中，使用者在同一張卡片開 shell | shell 等安裝結束後才開啟 |
| 同一個專案同時啟動多張卡片 | 建立分支與 worktree 仍依序進行，安裝可以同時進行 |
| 安裝失敗或超過 10 分鐘 | 清掉未完成的 `node_modules`，照常啟動 agent，並在卡片或任務上顯示失敗原因。不改用主 repo 的舊套件 |
| 安裝途中刪除卡片、停止任務或關閉 VibeFlow | 停止安裝。刪除時要等安裝停止後再移除 worktree |
| 安裝途中 VibeFlow 異常結束 | 下次啟動該卡片或任務時重新安裝，沿用原本的分支與 worktree |
| CLI 以 `--status in_progress` 或 `--status done` 建卡 | 指令不等安裝。卡片第一次啟動 agent 時才安裝 |
| 接續已經啟動過的卡片 | 不重新安裝。上次的失敗訊息在這時清除 |
| 在使用者自己的資料夾執行的卡片、Master 卡片 | 不安裝，不更動任何依賴 |

## 驗收條件

- [x] AC-1：主 repo 的 `node_modules` 是舊版，`origin/<base>` 的 lockfile 已更新。啟動卡片後，agent 開始執行時，worktree 內的套件版本與它自己的 lockfile 相同。
- [x] AC-2：同樣的條件下啟動工廠任務，結果與 AC-1 相同。
- [x] AC-3：安裝結束前，agent 與該卡片的 shell 都不會啟動，畫面顯示正在安裝依賴。
- [x] AC-4：安裝失敗時，agent 仍會啟動，卡片或任務顯示原因，worktree 內沒有舊的或不完整的 `node_modules`。
- [x] AC-5：同一個專案的兩張卡片同時啟動，第二張不必等第一張安裝結束才能開始安裝。
- [x] AC-6：安裝途中刪除卡片，安裝程序會停止，worktree 資料夾不會殘留。
- [x] AC-7：安裝途中強制結束 VibeFlow，再次啟動卡片會完成安裝，不會多出一條分支。
- [x] AC-8：yarn、pnpm 與 `.venv` 專案的行為與現況相同。
- [x] AC-9：安裝後，worktree 的 `git status` 沒有因安裝產生的變更，主 repo 的檔案也沒有變動。

## 限制與依賴

- 安裝會執行專案自己的 install script，與使用者手動執行 `npm ci` 相同。
- 私有 registry 的登入沿用使用者現有的 npm 設定，VibeFlow 不讀取也不保存 token。
- 安裝使用執行 VibeFlow 的 Node 與 npm 版本。專案若用 `.nvmrc` 指定其他版本，VibeFlow 不會切換。
- 沒有網路且 npm 快取不足時會安裝失敗，依失敗情境處理。

## 待確認事項

無
