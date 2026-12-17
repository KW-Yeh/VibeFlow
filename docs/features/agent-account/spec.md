# Spec：Agent 帳號切換

- 狀態：已確認
- Ticket：尚無
- 需求來源：使用者描述（2026-12-17）：在設定按鈕旁新增 Agent 帳號頭像，用來快速切換 CLI 帳號、查看額度；登入過的帳號要存起來，切換時不必重新登入，類似 profile。
- 更新日期：2026-12-17
- 確認紀錄：2026-12-17 使用者選定四項方向：切換只影響 VibeFlow 新啟動的卡片；Claude Code 與 Codex 都支援；額度能查到的就顯示；新增帳號時由 VibeFlow 開終端跑登入。2026-12-17 使用者確認整份 Spec。

## 問題與目標

使用者有多個 Claude Code／Codex 訂閱帳號。現在要換帳號只能在 Terminal 登出再登入，換回來又要重跑一次 OAuth，也看不出每個帳號還剩多少額度。

目標是在頁首放一個帳號頭像。點開後能看到每個已登入的帳號和它的額度，選一個帳號，之後 VibeFlow 啟動的 agent 就用那個帳號。登入過的帳號留在 VibeFlow 裡，切換不必重新登入。

## 範圍

### 本次包含

- 頁首設定按鈕左邊的帳號頭像與下拉面板，每個 view 都有。
- Claude Code 與 Codex 各自一份帳號清單，各自有一個「目前帳號」。
- 「系統預設」帳號：使用者原本 `~/.claude` 與 `~/.codex` 的登入，不能刪除，未選其他帳號時就是它。
- 新增帳號：VibeFlow 為新帳號建一個獨立的 config 目錄，在面板裡開終端執行該 CLI 的登入指令；登入成功後帳號出現在清單。
- 移除帳號：刪除 VibeFlow 為它建的目錄。
- 卡片啟動 agent 時使用目前帳號，並把帳號記在卡片上；之後該卡片續跑（resume、自動續跑、額度探測）仍用它自己的帳號。
- 額度：Codex 每個帳號即時查；Claude 讀各帳號自己的用量快照，非目前帳號顯示最後一次看到的數字和時間。

### 本次不包含

- 改動使用者 Terminal 裡的 `claude`／`codex` 登入狀態。VibeFlow 不讀、不寫 OAuth token，也不碰 Keychain。
- 已在跑的卡片中途換帳號。
- 額度不足時自動換帳號。
- TUI 與 CLI 的帳號切換介面（core 的 handler 會有，介面這次只做 Web UI）。
- 白板（canvas）的 session。它們照舊用系統預設帳號。
- 修改使用者自己的 status line 腳本（見「限制與依賴」）。

## 行為

| 情境或觸發條件 | 預期行為 |
| --- | --- |
| 頁首 | 設定按鈕左邊出現圓形頭像，顯示 Claude 目前帳號 email 的首字母；目前帳號不是系統預設時，頭像加一個小標記 |
| 點頭像 | 打開面板，分「Claude Code」「Codex」兩區。每個帳號一列：email（拿不到就顯示「未知帳號」）、方案名稱（拿得到時）、5 小時與每週額度條；目前帳號有勾選記號 |
| 點另一個帳號 | 該 CLI 的目前帳號立刻換成它，面板與頭像更新；之後新啟動的卡片用它。已在跑的卡片不受影響 |
| 面板載入中 | 帳號列先出現，額度位置顯示「讀取中」 |
| 點「新增帳號」 | 面板內開一個終端，執行 `claude auth login`（或 `codex login`），config 目錄指向新帳號的目錄。使用者在瀏覽器完成授權 |
| 登入成功 | 終端關閉，新帳號出現在清單，不自動設成目前帳號 |
| 登入失敗或使用者關掉終端 | 新目錄刪除，清單不變，顯示一句「登入沒有完成」 |
| 新增的帳號和既有帳號是同一個 email | 仍然新增，清單上兩列同名；不做去重 |
| 某帳號登入已失效（CLI 回報未登入） | 該列顯示「需要重新登入」與「重新登入」按鈕，按下開終端在同一個目錄重跑登入 |
| 移除帳號 | 確認對話框寫明帳號 email 與「之後需要重新登入才能再加回來」；確認後刪除。若它是目前帳號，目前帳號改回系統預設。系統預設帳號沒有移除按鈕 |
| 卡片上記的帳號已被移除，卡片要續跑 | 改用系統預設帳號，卡片終端上方顯示一行說明 |
| Codex 額度 | 每個帳號各自查。查不到時顯示「無法取得額度」 |
| Claude 額度，目前帳號 | 讀該帳號目錄下的 `usage-snapshot.json`，顯示額度與「N 分鐘前更新」 |
| Claude 額度，其他帳號 | 讀同一份檔案，顯示最後一次的數字與時間；超過重置時間的區間顯示「已重置」 |
| Claude 帳號還沒有快照 | 顯示「還沒有額度資料」；系統預設帳號另外附一句檔案路徑提示（沿用 plan-usage 的文案） |
| 面板開著 | 每 60 秒重讀額度；頁面隱藏時不讀 |
| 未安裝某個 CLI | 該區只顯示「未安裝」，沒有新增按鈕 |
| 鍵盤 | 頭像可 Tab 聚焦，Enter 開啟，Esc 關閉面板並把焦點還給頭像 |
| 視窗寬度 | 面板固定寬度、靠右對齊頭像；窄視窗下不超出畫面右緣 |

帳號在畫面上一律以 email 顯示；email 取自 CLI 本身（`claude auth status`、Codex App Server 的帳號資訊），VibeFlow 不另外儲存。

## 驗收條件

- [ ] AC-1：新增 Claude 帳號後，該帳號目錄有自己的登入，`~/.claude` 的登入不變（Terminal 跑 `claude auth status` 的 email 跟新增前相同）。
- [ ] AC-2：選定 Claude 帳號 B 後啟動卡片，卡片裡的 agent 用帳號 B（在卡片終端內 `claude auth status` 顯示 B）；系統預設帳號的使用者設定、skills、CLAUDE.md、plugins、hooks、status line 在卡片裡照常生效。
- [ ] AC-3：卡片用帳號 B 啟動後，把目前帳號換回 A，再讓該卡片 resume，agent 仍用 B，而且能接回原本的對話。
- [ ] AC-4：Codex 同 AC-1～AC-3，並且卡片仍拿得到 VibeFlow Library 的 skills。
- [ ] AC-5：面板顯示每個 Codex 帳號自己的額度；Claude 各帳號顯示自己目錄下快照的數字。
- [ ] AC-6：移除目前帳號後，目前帳號變回系統預設，帳號目錄已刪除。
- [ ] AC-7：登入中途關掉終端，不留下帳號目錄，清單不變。
- [ ] AC-8：重開 VibeFlow 後，帳號清單與各 CLI 的目前帳號都還在。
- [ ] AC-9：VibeFlow 的程式碼不讀取 `.credentials.json`、`auth.json` 內容，也不呼叫 Keychain。

## 限制與依賴

- Claude Code 以 `CLAUDE_CONFIG_DIR` 區分帳號：設了它，登入存在另一個 Keychain 項目，`.claude.json` 也放在該目錄（2026-12-17 實測：指向空目錄時 `claude auth status` 回報未登入，並在該目錄建立 `.claude.json`）。帳號目錄會連結回 `~/.claude` 的內容，讓設定與對話紀錄共用；`.claude.json` 是每個帳號自己的，裡面的專案信任紀錄不共用，所以第一次用新帳號進某個資料夾時，Claude 可能再問一次是否信任。使用者層級的 MCP server 設定在 `~/.claude.json`，啟動時要帶進帳號自己的 `.claude.json`。
- Codex 以 `CODEX_HOME` 區分帳號。VibeFlow 已經為 Library skills 產生自己的 `CODEX_HOME`，並把 `auth.json` 連回 `~/.codex`；改成連到所選帳號的目錄。
- Claude 沒有公開的額度查詢方式。額度只能靠使用者的 status line 寫快照，而使用者目前的腳本（`~/.claude/statusline-command.sh`）固定寫到 `$HOME/.claude/usage-snapshot.json`，所有帳號會寫進同一份檔案。要分帳號，腳本需要改成寫到 `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/usage-snapshot.json`。這是使用者自己的檔案，不在 repo 內，VibeFlow 不自動修改；面板在偵測到非預設帳號沒有快照時提示這件事。使用者本機的腳本已於 2026-12-17 依此修改。
- 帳號清單與目前帳號存在 VibeFlow 的資料目錄與 store，屬於會留存的資料；新增欄位要有預設值，舊的 store 讀進來時視為「只有系統預設帳號」。

## 待確認事項

- 無
