# Spec：Agent 頁面的方案用量 widget

- 狀態：實作中
- 需求來源：使用者要求 VibeFlow 讀取 Claude Code status line 寫出的用量快照（`~/.claude/usage-snapshot.json`），顯示在 Agent 頁面的儀表板上（2026-12-14，選定方案 A：讀既有檔案，不由 VibeFlow 自行擷取）。

## 目標

在 Agent 頁面儀表板顯示 Claude 訂閱方案的 5 小時與每週用量，查詢不消耗 token。

## 資料來源

- 檔案：`~/.claude/usage-snapshot.json`，由使用者自己的 Claude Code status line 腳本寫出；VibeFlow 只讀，不建立、不修改。
- 格式：

  ```json
  {
    "captured_at": 1797219826,
    "rate_limits": {
      "five_hour": { "used_percentage": 8, "resets_at": 1797220800 },
      "seven_day": { "used_percentage": 2, "resets_at": 1797714000 }
    }
  }
  ```

  時間皆為 Unix 秒。`five_hour`、`seven_day` 各自可缺。
- 數值是 **Claude Code CLI 登入帳號** 的用量，只在 CLI 呼叫過 API 後更新。

## 行為

| 情境 | 顯示 |
|---|---|
| 檔案存在且格式正確 | 5 小時、每週各一條進度條：已用百分比、剩餘百分比、距重置時間；底部「N 分鐘前更新」 |
| 某個區間的 `resets_at` 已過 | 該區間顯示「已重置」，進度條歸零（快照裡的百分比已不適用） |
| 快照裡缺某個區間 | 該列仍顯示，進度條為 0，文字「目前沒有進行中的區間」。實測 Claude Code 2.1.346 在 5 小時區間重置後、新區間開始前不會輸出 `five_hour` |
| 檔案不存在 | 一句說明：需要在 Claude Code 的 status line 寫出這份檔案，附檔案路徑 |
| 檔案存在但無法解析或缺 `rate_limits` | 一句說明：檔案格式不正確 |

- 頁面開啟時讀一次，之後每 60 秒重讀；頁面隱藏時不讀。
- widget id 為 `plan-usage`，與既有 widget 一樣由造型的 `dashboard` 決定是否顯示與順序。沒有設定 `dashboard` 的造型（含內建預設）會顯示它；已明確列出 widget 的造型需自行加入。

## 不做

- 不由 VibeFlow 擷取用量（方案 B：注入 status line）、不呼叫未公開的用量 API。
- 不記錄時間序列（沿用 agent-crew D4）。
- 不支援自訂檔案路徑。

## 驗收

- AC-1：讀取函式對「正常」「缺檔」「壞 JSON」「缺 rate_limits」「單一區間缺」「已過重置時間」都回傳正確結果（`test/plan-usage.test.mjs`）。
- AC-2：`usage:planSnapshot` handler 不接受參數，回傳上述結果。
- AC-3：預設造型的儀表板出現「方案用量」區塊；`skin.json` 寫 `{ "widget": "plan-usage" }` 能通過驗證。
- AC-4：實際 Web UI 中，有檔案時顯示兩條進度條，無檔案時顯示設定說明。

## Codex（2026-12-14）

同一個 widget 分別顯示 Claude Code 與 Codex。Codex 透過本機 CLI 的官方 App Server 查詢，不啟動模型回合。頁面可見時每 60 秒更新，切回頁面立即請求。主機在 30 秒內共用一次查詢結果。資料只留在記憶體。

- AC-5：優先選 codex 額度，按 300 與 10080 分鐘識別區間，順序可互換。缺失的區間不推算剩餘比例。
- AC-6：未安裝、未登入、查詢失敗或無對應額度時提示檢查 CLI 與 ChatGPT 登入。Claude 快照缺失時仍能顯示 Codex，反之亦然。
