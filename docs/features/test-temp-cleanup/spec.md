# Spec：測試跑完不留暫存目錄

- 狀態：已確認
- Ticket：尚無
- 需求來源：使用者任務描述「測試跑完不留暫存目錄」（2026-12-16）
- 更新日期：2026-12-16
- 確認紀錄：2026-12-16 使用者確認整份 Spec 與 Plan，決策如下。
  - 守門機制發現殘留時讓指令失敗。
  - e2e 殘留採 B 案：讓 `getStore()` 隨 `setPlatform` 換目錄而重新綁定。使用者的理由是從根本消除這類錯誤，讓程式碼更容易測試。

## 問題與目標

每跑一輪 `npm test` 與 `npm run test:e2e`，系統暫存資料夾（macOS 的 `$TMPDIR`）就多出一批 `vf-*` 目錄。2026-12-16 清理時累積了 8027 個，每輪完整測試約增加 90 個以上。

這個問題要能被抓到：之後新增的測試再漏清理時，`npm test` 應該直接失敗並指出哪些路徑沒刪。

2026-12-16 用獨立 `TMPDIR` 逐檔量測，結果如下。

| 來源 | 殘留數 | 原因 |
| --- | --- | --- |
| `test/library.test.mjs` | 68 | `tmpDir()` helper 建了目錄，沒有任何清理 |
| `test/json-store.test.mjs` | 8 | `tempDir()` helper 沒有清理 |
| `test/tasks-update.test.mjs` | 6 | `seedStore()` 沒有清理 |
| `test/agent-print.test.mjs` | 3 | `makeFakeAgent()` 與一個測試沒有清理 |
| `test/master-dependencies.test.mjs` | 3 | `seed()` 與一個測試沒有清理 |
| `test/decisions.test.mjs` | 1 | `tmpDir()` 沒有清理 |
| `test/web-server.test.mjs` | 1 | 在 `os.tmpdir()` 寫了 `vf-outside-secret.txt`，從沒刪過 |
| `e2e/web.e2e.mjs` | 4 | 測試有刪目錄，但 `getStore()` 綁在第一個測試的目錄，之後的測試又把檔案寫回去（見 plan） |

其餘 76 個單元測試檔沒有殘留。產品程式碼（`packages/*`）沒有在暫存資料夾建了目錄卻不刪的情況：`claude-models.ts` 的 `vf-claude-models-` 目錄在 `onExit` 會刪除。

## 範圍

### 本次包含

- 補上上表 7 個單元測試檔的清理，不改任何測試的期望值。
- 讓 `getStore()` 與聊天紀錄 store 在平台的資料目錄改變時重新綁定，消除 e2e 殘留的根因。
- 新增共用的暫存目錄 helper，讓測試檔結束時一定會刪掉自己建的目錄。
- 在 `scripts/run-tests.mjs` 加防回歸機制：每次執行使用私有暫存資料夾，結束後若不是空的就列出殘留、刪除並讓指令失敗。
- 為這個機制補一組測試（會漏清理的 fixture 與乾淨的 fixture）。
- 更新 `test/README.md`，並在 `docs/README.md` 加上本功能的索引。

### 本次不包含

- 不改 `getStore()` 以外的產品行為。正式環境的資料目錄在 process 內不會改變，行為與現在相同。
- 不清理使用者機器上已存在的 `vf-*` 目錄。
- 不處理 `$TMPDIR` 以外的位置。

## 行為

| 情境或觸發條件 | 預期行為 |
| --- | --- |
| 跑完 `npm test` 或 `npm run test:e2e` | `$TMPDIR` 內 `vf-*` 的數量與開始前相同 |
| 某個測試在暫存資料夾留下檔案或目錄 | `run-tests.mjs` 印出殘留路徑、刪除它們，並以非 0 結束 |
| 測試本身失敗，同時也有殘留 | 測試失敗的結束碼照舊，殘留一樣會印出並刪除 |
| 指定單一檔案，例如 `node scripts/run-tests.mjs ./test/git.test.mjs` | 同樣檢查殘留 |
| 其他程式同時寫入系統暫存資料夾 | 不影響結果，因為只檢查本次執行的私有資料夾 |
| 同一個 process 內 `setPlatform` 換了資料目錄後呼叫 `getStore()` | 回傳指向新目錄的 store，不再讀寫舊目錄 |
| 資料目錄沒有改變 | `getStore()` 回傳同一個 store 物件 |
| 測試被 Ctrl+C 中斷 | 私有暫存資料夾仍會被刪除 |

## 驗收條件

- [ ] AC-1：執行 `npm test` 前後，`find $TMPDIR -maxdepth 1 -name 'vf-*' | wc -l` 的數量相同。
- [ ] AC-2：執行 `npm run test:e2e` 前後，同一個指令的數量相同。
- [ ] AC-3：`run-tests.mjs` 跑一個會留下暫存目錄的測試檔時，輸出殘留路徑並以非 0 結束；跑乾淨的測試檔時以 0 結束。以 `test/` 內的測試驗證。
- [ ] AC-4：`npx tsc --noEmit -p tsconfig.json` 通過，`npm test` 與 `npm run test:e2e` 全部通過，既有測試的期望值沒有被修改。
- [ ] AC-5：`test/README.md` 說明新的 helper 與防回歸機制。
- [ ] AC-6：`setPlatform` 換目錄後，`getStore()` 與聊天紀錄 store 指向新目錄；目錄不變時回傳同一個物件。以 `test/` 內的測試驗證。

## 限制與依賴

- 前後數量比對在其他 session 同時使用 `$TMPDIR` 時會有雜訊。驗收時除了回報前後數字，也用私有 `TMPDIR` 跑一次，證明是空的。
- 守門機制要能在 Windows 運作：`os.tmpdir()` 在 Windows 讀 `TEMP` 與 `TMP`，所以三個環境變數都要設。
- e2e 需要先執行 `npm run build:web`，產出的 `app/` 已被 gitignore。

## 待確認事項

無
