# 實作與驗證

- `canvas.ts`：環境與 session 的型別、`cloudNodes`、輸入檢查、名額。
- `cloud-session.ts`：開 session（`claude --cloud` 用 pty，`codex exec --cloud`）、傳訊息、選環境、認 PR。
- `canvas-engine.ts`「cloud」一段：開始、每分鐘找 PR、帶回本機、停止與重開。
- `renderer/components/canvas/cloud-settings.tsx`、`cloud-select.tsx`：環境清單與執行位置。

## 決定

- 用 PR 內文的標記認 PR，因為 CLI 不提供雲端 session 的狀態。標記含執行次數，重開後不會認到前一個的 PR。
- 開 session 途中 VibeFlow 結束時先問使用者，不自動再開，避免重複使用額度。

## 驗證

- `test/canvas-cloud.test.mjs`、`test/cloud-session.test.mjs`、`test/canvas-service.test.mjs`，
  以及 `e2e/web.e2e.mjs` 的雲端流程（假的 CLI 與 `gh`）。
- **還沒用真的帳號驗證**：`/remote-env` 的畫面文字、Claude 與 Codex 實際開出的 session、Codex 環境頁的網址。
