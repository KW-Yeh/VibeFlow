# Spec：Claude 全螢幕啟動設定

- 狀態：已確認
- Ticket：尚無
- 需求來源：使用者對話（2026-12-04）：「在設定的地方新增 claude 啟動的全螢幕設定，預設是關閉。」
- 更新日期：2026-12-04
- 確認紀錄：2026-12-04 使用者回覆「照這樣實作」

## 問題與目標

VibeFlow 啟動的每個 Claude session 都固定帶 `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1`（`packages/core/src/launch.ts` 的 `buildClaudeSettings`，commit `40ac042`），所以 Claude 一律用一般（classic）模式畫面。這樣對話會留在 tmux history，終端機右側的捲軸讀得到；代價是拿不到全螢幕的好處，例如輸入框固定在底部、不會閃爍，以及 mod 在提示框上方的 UI 可以用滑鼠操作（見 [pr-status-panel](../pr-status-panel/spec.md) 的需求來源）。

目標：在設定裡加一個開關，讓使用者選擇 VibeFlow 啟動 Claude 時要不要用全螢幕。預設關閉，也就是維持目前的行為。

## 已確認決策

- **範圍是全域設定**，不提供每張卡片各自設定。
- **預設關閉**：沒有這個欄位時，行為和現在完全一樣（繼續帶 `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1`）。
- **開啟時**：在 Claude 的 inline `--settings` 裡設定 `tui: "fullscreen"`，並且不帶 `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN`。`tui` 是 Claude Code 2.1.336 本身的設定（`"fullscreen"`／`"default"`，說明見 `/tui`），只對這次啟動的 session 有效，不會改到使用者自己的 `~/.claude/settings.json`。
- **適用範圍**：所有互動式的 Claude 啟動，包括卡片第一次開始、resume、新 Session 接續、分岔對話，以及卡片上的額外 agent terminal。Codex 不受影響。
- **生效時間**：下一次啟動時生效，執行中的 session 不會被重啟。
- **位置**：設定 › 模型與 Agent，新增「Claude Code 啟動」區塊，放在 Model 清單上方；和其他欄位一起按「儲存設定」才寫入。

## 可觀察行為與驗收條件

- AC1：全新安裝或舊的 store（沒有這個欄位）時，開關顯示為關閉；Claude 的啟動指令和現在逐字相同。
- AC2：開關打開並儲存後，下一次啟動的 Claude 指令中，`--settings` 含 `"tui":"fullscreen"`，且不含 `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN`。其他內容（theme、`CLAUDE_CODE_ENABLE_TODO_TOOLS`、hooks）不變。
- AC3：分岔對話的指令也遵守這個設定（分岔沒有 hooks，這點不變）。
- AC4：Codex 的指令不受設定影響。
- AC5：`vibeflow:setSettings` 收到非 boolean 的 `claudeFullscreen` 時拒絕（`INVALID_REQUEST`）。
- AC6：設定頁的開關會標示未儲存狀態（模型與 Agent 分類旁的提示），按「取消」後恢復原值；重新整理頁面後，已儲存的值仍在。
- AC7（runtime）：在 dev Web UI 打開開關後啟動一張 Claude 卡片，終端機顯示全螢幕畫面（輸入框固定在底部）。用滑鼠滾輪可以捲動 Claude 自己的對話歷史，輸入、送訊息（inbox）和權限對話框都正常。關掉開關、再開一張新卡片，又回到一般模式。

## 開啟後的已知取捨（寫進開關說明）

- VibeFlow 終端機右側的捲軸讀的是 tmux history。全螢幕畫面不會寫進 history，所以捲軸只看得到 Claude 啟動前的那幾行（沒有 history 時會隱藏），對話要用 Claude 自己的捲動來看。
- Claude 的全螢幕 renderer 如果啟動失敗，Claude 會自己退回一般模式，VibeFlow 不另外處理。

## 不在範圍內

- 每張卡片各自的全螢幕設定、新增任務表單裡的選項。
- TUI 或 CLI 的設定入口（目前兩者都沒有設定頁）。
- 讓 VibeFlow 的捲軸在全螢幕下也能捲動 Claude 的對話。
- 重啟執行中的 session 來套用新設定。

## 資料與相容性

- `AppSettings` 新增選填欄位 `claudeFullscreen?: boolean`，沒有這個欄位等於關閉。這個值存在 `vibeflow-state.json` 裡，屬於會留存的資料：
  - 舊的 store 讀進來時沒有這個欄位，等於關閉，所以不需要 migration，`STATE_VERSION` 也不用改。
  - 舊版 VibeFlow 讀到新 store 時會略過這個欄位（設定以 patch 寫入），不會壞。
