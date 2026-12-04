# Plan：Claude 全螢幕啟動設定

- 狀態：已實作並驗證
- 確認紀錄：2026-12-04 使用者回覆「照這樣實作」；完成後直接推 main 並發版
- 對應 Spec：[spec.md](./spec.md)
- 更新日期：2026-12-04

## 現有程式碼調查

| 檔案 | 現況 |
| --- | --- |
| `packages/core/src/launch.ts:235` `buildClaudeSettings(worktreePath?)` | 回傳 inline `--settings` JSON：`theme`、`env`（`CLAUDE_CODE_ENABLE_TODO_TOOLS`、`CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN`），有 worktree 時加上 hooks。由 `assembleCommand`（`:558`）呼叫，分岔的情況不傳 worktree。 |
| `packages/core/src/launch.ts:478` `LaunchOptions` | 單次啟動的選項（`autoMode`、`forkSessionId`…）。新選項加在這裡。 |
| `packages/core/src/service.ts:1112` `launchCommand` / `:1177` `forkCommand` | 兩者都先 `getSettings()`，再把 `autoMode` 等值傳進 `buildAgentCommand`。全螢幕設定從同一個地方傳下去。 |
| `packages/core/src/service.ts:1502` `vibeflow:setSettings` | 驗證 `experimental`、`jira` 後呼叫 `setSettings`。新欄位在這裡驗證是不是 boolean。 |
| `packages/core/src/store.ts:270` `AppSettings` | 全域設定的型別，新增 `claudeFullscreen?: boolean`。 |
| `renderer/components/settings-dialog.tsx` | 「模型與 Agent」區塊在 `:766` 附近（Jev、Model 清單）。草稿 state 加上 `dirty`，再透過 `onSave(...)` 傳給 `home.tsx:500` 的 `handleSaveSettings` 寫入。 |
| `renderer/components/settings-nav.tsx:19` | 「模型與 Agent」分類的說明文字。 |
| `test/claude.test.mjs:391` | 已經有一個測試釘住「Claude 不用 alternate screen」，新的測試寫在它旁邊。 |
| `test/service.test.mjs:1290` | `experimental` 設定的驗證測試，`claudeFullscreen` 照同樣寫法。 |
| Claude Code 2.1.336 | `tui` 設定：`"fullscreen"` 使用 alt-screen renderer（等同 `CLAUDE_CODE_NO_FLICKER=1`），`"default"` 使用 classic；`CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` 一律強制 classic。以上從已安裝 binary 的內建說明字串確認。 |

## 方案

1. **core / launch**
   - `LaunchOptions` 新增 `claudeFullscreen?: boolean`。
   - `buildClaudeSettings(worktreePath, fullscreen)`：關閉時輸出和現在一樣；開啟時把 `tui: 'fullscreen'` 加進 settings，並從 `env` 移除 `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN`。
   - 既有的「為什麼關掉 alternate screen」註解改成說明這個取捨：關閉時捲軸讀得到 tmux history，開啟時讀不到。
2. **core / service**
   - `AppSettings.claudeFullscreen?: boolean`。
   - `launchCommand`、`forkCommand` 傳入 `claudeFullscreen: settings.claudeFullscreen === true`。
   - `vibeflow:setSettings`：`claudeFullscreen` 有值但不是 boolean 時呼叫 `invalid(...)`。
3. **renderer**
   - `SettingsDialog` 新增 props `claudeFullscreen`，以及草稿 state `fullscreen`；`dirty.models` 比對它；`onSave` 多傳一個參數。
   - 「模型與 Agent」最上方新增「Claude Code 啟動」區塊。開關沿用「一般」裡 Auto Mode 的那種列樣式，說明文字：「用 Claude Code 的全螢幕畫面啟動（輸入框固定在底部）。開啟後，終端機右側的捲軸看不到對話，請改用滑鼠滾輪捲動 Claude 自己的畫面。下一次啟動時生效。」
   - `home.tsx`：從 state 讀出這個值並傳給對話框，`handleSaveSettings` 一併寫入。
   - `settings-nav.tsx`：說明改成「Claude Code 啟動方式、Jev 自動選擇與各 Agent CLI 的 model 清單。」
4. **文件**
   - `docs/README.md` 加一列。
   - `docs/feature-map.md` 07 設定表的「模型與 Agent」這一列加上這個開關，並新增一條路徑 07.1。
   - `packages/core/IPC_API_MAP.md` 的 `vibeflow:setSettings` 備註寫上 `claudeFullscreen` 必須是 boolean。
   - `AGENTS.md` 的 Terminal 段落：「Claude launches carry `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1`」改成「除非開了全螢幕設定」。

不選的方案：
- 用 env `CLAUDE_CODE_NO_FLICKER=1`：是個沒有公開說明的開關，`tui` 是 Claude 正式的設定名稱，比較可靠。
- 開啟時只拿掉 `DISABLE_ALTERNATE_SCREEN`、不設 `tui`：這樣會不會全螢幕，要看使用者自己的 `~/.claude/settings.json` 和 Claude 的試用機制，結果不確定，不符合「開了就是全螢幕」。
- 即時生效（像實驗功能那樣不經過儲存）：這個設定要到下一次啟動才有作用，和其他啟動設定一起按儲存比較一致。

## 修改順序

1. 先寫 core 的測試：`claude.test.mjs` 涵蓋 AC1–AC4，`service.test.mjs` 涵蓋 AC5，確認它們在改之前會失敗。
2. 改 `launch.ts`、`store.ts`、`service.ts`，讓測試通過。
3. 改 renderer 的設定頁和 `home.tsx`。
4. 更新文件（上面第 4 點）。
5. 驗證（下一節），然後按階段 commit。

## 驗證命令

- `npx tsc --noEmit -p tsconfig.json`
- `npx tsc --noEmit -p renderer/tsconfig.json`
- `node scripts/run-tests.mjs ./test/claude.test.mjs`、`./test/service.test.mjs`（開發中用），最後跑 `npm test`
- `npm run build:web`
- `npm run test:e2e`：有動到設定頁和 handler 的驗證，所以要跑
- Runtime（AC6、AC7）：用臨時 store 和臨時 repo（`workstationPath` 指向暫存資料夾）跑 dev host，在設定頁開關並儲存，啟動一張 Claude 卡片看全螢幕畫面、滾輪捲動和 inbox；再關掉開關，開一張新卡片確認回到一般模式。測完關掉 host，刪除臨時 store、repo、worktree 和 `vf-<id>` tmux session，再檢查 `~/Desktop` 有沒有殘留。

## 風險

- `tui` 是 Claude Code 的設定。之後如果改名或拿掉，開關會變成沒有作用（Claude 會略過不認得的設定，不會啟動失敗）。測試只驗證 VibeFlow 傳出的內容，不驗證 Claude 的行為。
- 全螢幕下滑鼠滾輪能捲動 Claude 的畫面，前提是 tmux（`mouse on`）會把滾輪事件交給 Claude。這點要在 AC7 實測；如果不行，就在說明文字寫清楚怎麼捲動，或回頭討論。

## 驗證結果

- AC1–AC4：`test/claude.test.mjs` 新增測試，涵蓋預設輸出不變、開啟時帶 `tui: "fullscreen"` 且沒有 `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN`（第一次啟動、resume、agent-only、分岔），以及 Codex 不受影響。改程式前測試失敗，改完通過。
- AC2、AC5：`test/service.test.mjs` 新增測試，涵蓋非 boolean 時回 `INVALID_REQUEST`；打開設定後，下一次 `pty:start` 的指令會帶 `"tui":"fullscreen"`。改程式前測試失敗，改完通過。
- `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` 都沒有錯誤。`npm test` 796 pass、0 fail。`npm run build:web` 成功。`npm run test:e2e` 6 pass、0 fail。
- AC6（dev Web UI，臨時 store）：開關預設關閉；打開後「模型與 Agent」旁出現未儲存提示；儲存後 store 寫入 `"claudeFullscreen": true`，重新整理頁面後仍是開啟。
- AC7（runtime）：從 UI 啟動 Claude 卡片後，程序參數裡有 `"tui":"fullscreen"`。但卡片停在 Claude 的資料夾信任或 `--add-dir` 對話框，驗證時不代替使用者按同意，所以改成用同一份 `--settings` 在已信任的目錄直接執行 `claude`，比較開關兩種情況：開啟時 tmux 回報 `alternate_on=1`、`mouse_any_flag=1`（Claude 接收滑鼠，滾輪交給 Claude 捲動）；關閉時 `alternate_on=0`。
- 沒有驗證到：卡片在全螢幕下的 inbox 訊息遞送和權限對話框（被上面的對話框擋住）。這兩者都不讀畫面（`mailbox.ts` 以按鍵判斷草稿，權限是靠 hooks 回報），理論上不受影響。
- 測試資料已清除：臨時 store、repo、worktree、`vf-<id>` tmux session、暫用的 tmux server。`~/Desktop` 和 `~/.claude/projects` 沒有這次留下的東西。
