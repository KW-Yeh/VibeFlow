# Plan：測試跑完不留暫存目錄

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：spec 更新日期 2026-12-16，使用者於同日確認
- 更新日期：2026-12-16
- 確認紀錄：2026-12-16 使用者確認，e2e 採 B 案。

## 現有程式碼調查

| 檔案或 Nx 專案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `scripts/run-tests.mjs` | `npm test` 與 `npm run test:e2e` 共用的入口。以 `spawn` 跑 `node --test`，環境變數只加了 `NODE_OPTIONS`。沒有任何暫存資料夾檢查。 |
| `test/support/repo.mjs`、`test/support/store.mjs` | `makeRepo()`、`makeStore()` 都回傳 `cleanup`，用 `fs.rm(..., { recursive, force, maxRetries: 10 })`。新 helper 沿用同樣的刪除參數。 |
| `test/library.test.mjs:30` | `tmpDir(prefix)` 被呼叫 57 次，沒有 `after`。單檔留下 68 個目錄，是最大宗。 |
| `test/json-store.test.mjs:15`、`test/decisions.test.mjs:12`、`test/tasks-update.test.mjs:24`、`test/master-dependencies.test.mjs:39,57`、`test/agent-print.test.mjs:15,60` | 各自用 `mkdtemp` 建目錄，沒有刪。 |
| `test/web-server.test.mjs:16-19` | `webDir` 有刪，但 `vf-outside-secret.txt` 直接寫在 `os.tmpdir()`。測試要驗證 `/../vf-outside-secret.txt` 解析不出去，所以檔案必須在 `webDir` 的上一層。 |
| `e2e/web.e2e.mjs`（9 處 `mkdtempSync`） | 每個測試都有 `t.after` 刪目錄，但整個檔案共用一個 process。`packages/core/src/store.ts:698` 的 `getStore()` 只建一次，綁在第一次呼叫它的測試（jira 那個）。後面的測試呼叫 `createCore()`（`service.ts:1239`）時，會對舊 board 裡進行中的卡片呼叫 `trackProgress`，在已刪除的目錄裡重建 `.vibeflow-events`。jira 測試自己的目錄則被後面每個測試寫 store 時整個寫回來。 |
| `packages/core/src/claude-models.ts:21` | 在 `os.tmpdir()` 建 `vf-claude-models-`，`onExit` 會刪。不是產品 bug。 |
| `packages/core/src/pty.ts:79`、`service.ts:1023`、`quota-probe.ts:19`、`branch-name.ts:95` | 只把 `os.tmpdir()` 當作 cwd 或預設輸出位置，沒有建目錄。 |
| `packages/tui/src/task-form.ts:251` | 建 `vibeflow-` 目錄給 `$EDITOR` 用，測試沒有走到。這次量測沒有殘留。 |

根因調查方式如下。每個 `test/*.test.mjs` 各自用獨立 `TMPDIR` 跑，檢查該目錄剩什麼。e2e 另外用 `mkdir` 追蹤加上 stack trace，確認殘留目錄是在下一個測試的 `createCore()` 裡重建的。

## 方案與取捨

**防回歸**：`run-tests.mjs` 為每次執行建立私有暫存資料夾，並把 `TMPDIR`、`TEMP`、`TMP` 指向它。子行程結束後，資料夾必須是空的，否則列出殘留、刪除，並以非 0 結束。

- 替代方案是比對跑前跑後系統 `$TMPDIR` 的 `vf-*` 數量。這會被同時使用該資料夾的其他 session 或 VibeFlow host 干擾（`vf-claude-models-` 就會由 host 建立），會誤報。私有資料夾沒有這個問題，也能抓到非 `vf-` 開頭的殘留。
- 殘留一律讓指令失敗，因為只警告的話沒有人會處理。

**單元測試**：新增 `test/support/tmp.mjs`，提供 `makeTmpDir(prefix)` 與 `makeTmpDirSync(prefix)`。helper 在被 import 時用 `node:test` 的 `after` 登記一次，檔案內所有測試結束後刪掉全部登記過的目錄。7 個漏清理的檔案改用它，不必每個測試各寫一個 `t.after`。`library.test.mjs` 的 57 個呼叫點只需要改 helper 本身。

**web-server**：`serve()` 改為建一個外層目錄，`webDir` 是它底下的 `web/`，`vf-outside-secret.txt` 寫在外層。測試用的路徑 `/../vf-outside-secret.txt` 仍然解析到那個檔案，斷言不變。

**e2e 根因（B 案）**：`packages/core/src/store.ts` 的 `getStore()` 記住建立 store 時 `getPlatform().userDataDir()` 的值，目錄與目前不同就重新建立並跑 `migrateStore`；相同就回傳同一個物件。`chat-store.ts` 的 `getChatStore()` 是同樣的單例寫法，一併改。正式環境的資料目錄在 process 內不變，所以行為不變。每個 e2e 測試呼叫 `setPlatform` 後就拿到自己的 store，不會再對上一個測試的 board 呼叫 `trackProgress`，也不會把檔案寫回已刪除的目錄。

- 替代方案 A 是只改測試，在檔案結束時再刪一次。它能讓目錄消失，但單例仍然讓測試互相污染，所以不採用。
- e2e 檔案本身預期不用改。若修完 store 後仍有殘留，再把 `mkdtempSync` 換成 `makeTmpDirSync`。
- `e2e/web.e2e.mjs` 裡「The store outlives the earlier tests」的註解與 `setBoard` 清空動作原本是為了這個污染而寫。若改完後測試仍通過，這些保留不動，只在總結提出。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `scripts/run-tests.mjs` | 建立私有暫存資料夾、設定三個環境變數、結束後檢查、列出殘留、刪除、改變結束碼 | AC-1, AC-2, AC-3 |
| `test/support/tmp.mjs`（新增） | `makeTmpDir`、`makeTmpDirSync`，檔案結束時刪除 | AC-1 |
| `test/run-tests-guard.test.mjs`（新增） | 以子行程跑 fixture，驗證殘留會失敗、乾淨會通過、測試失敗時結束碼不被蓋掉 | AC-3 |
| `test/fixtures/tmp-guard/leaks.fixture.mjs`、`clean.fixture.mjs`（新增） | 給上面的測試用。檔名不含 `.test.`，不會被 glob 撈到 | AC-3 |
| `test/library.test.mjs`、`json-store.test.mjs`、`tasks-update.test.mjs`、`master-dependencies.test.mjs`、`agent-print.test.mjs`、`decisions.test.mjs` | `mkdtemp` 改用 helper | AC-1 |
| `test/web-server.test.mjs` | 外層目錄加 helper，`vf-outside-secret.txt` 移到外層 | AC-1 |
| `packages/core/src/store.ts` | `getStore()` 記住綁定的目錄，目錄改變時重新建立 | AC-2, AC-6 |
| `packages/core/src/chat-store.ts` | `getChatStore()` 同上 | AC-6 |
| `test/store-rebind.test.mjs`（新增） | 驗證換目錄後兩個 store 都指向新目錄，目錄不變時回傳同一個物件 | AC-6 |
| `e2e/web.e2e.mjs` | 預期不改。修完 store 後仍有殘留才改用 helper。實際只刪了兩行過時的註解 | AC-2 |
| `test/README.md` | 說明暫存目錄規則與防回歸機制，並加上新測試的列 | AC-5 |
| `docs/README.md` | 加上本功能的索引 | AC-5 |

## 實作順序

1. 改 `run-tests.mjs` 並寫 `run-tests-guard.test.mjs`。驗證：`node scripts/run-tests.mjs ./test/run-tests-guard.test.mjs` 通過。再跑 `npm test`，預期會失敗並列出上表的殘留，這是修正前的重現證據。commit。
2. 新增 `test/support/tmp.mjs`，修 7 個單元測試檔。驗證：每個檔單獨用 `node scripts/run-tests.mjs` 跑過，再跑 `npm test` 全綠。commit。
3. 先寫 `test/store-rebind.test.mjs`，確認它在修正前失敗，再改 `store.ts` 與 `chat-store.ts` 讓它通過。驗證：`npm run build:web` 後跑 `npm run test:e2e` 全綠且沒有殘留，同時跑完整 `npm test`。commit。
4. 更新 `test/README.md`、`docs/README.md`。
5. 跑完整的 DoD，記錄前後數字。

## 風險與依賴

- 私有暫存資料夾讓路徑變長，若測試在其中建立 unix socket，可能超過 macOS 的 104 字元上限。第 1 步跑完整 `npm test` 時會發現。
- 守門機制會嚴格到任何殘留都失敗，包含不是 `vf-` 開頭的。若發現某個測試刻意留下檔案，要修測試，不要放寬檢查。
- `getStore()` 改為隨目錄重新綁定，會讓持有舊 store 物件的程式碼繼續指向舊目錄。調查範圍內，`createCore` 等模組每次都呼叫 `getStore()` 而不長期持有物件，實作時再用 grep 與完整測試確認。
- 以往依賴「store 跨測試保留」的 e2e 測試可能因此失敗。若發生，修測試的前置資料，不改期望值。
- 其他 session 正在使用的 `$TMPDIR` 會讓前後數字不穩定，驗證時另外附私有 `TMPDIR` 的結果。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| 型別檢查 | `npx tsc --noEmit -p tsconfig.json` | AC-4 |
| 單元測試 | `npm test` | AC-1, AC-3, AC-4 |
| store 重新綁定 | `node scripts/run-tests.mjs ./test/store-rebind.test.mjs` | AC-6 |
| 單檔測試 | `node scripts/run-tests.mjs ./test/run-tests-guard.test.mjs` | AC-3 |
| e2e | `npm run build:web` 後 `npm run test:e2e` | AC-2, AC-4 |
| 前後數量 | 兩個測試指令前後各執行 `find $TMPDIR -maxdepth 1 -name 'vf-*' \| wc -l` | AC-1, AC-2 |
| 不受干擾的證明 | 以空的私有 `TMPDIR` 跑兩個測試指令，結束後該資料夾為空 | AC-1, AC-2 |
| 守門機制 | 暫時在某個測試加一行 `mkdtemp` 不刪，確認 `npm test` 失敗並列出路徑，之後還原 | AC-3 |

## 待確認事項

無

## 實作與驗證紀錄

2026-12-16 完成。

實作與計畫的差異：

- `test/support/tmp.mjs` 提前到第 1 步建立，因為守門測試要用它。
- 修好 `getStore()` 後，e2e 不需要改成用 helper，只刪了兩行「store 跨測試保留」的過時註解。
- `chat-store.ts` 與 `getStore()` 是同一個寫法，一併修正。其他模組層級的快取（`env.ts`、`git-bash.ts`、`inbox.ts`）與資料目錄無關，沒有動。

重現（修正前）：

- 用獨立 `TMPDIR` 逐檔量測，7 個單元測試檔共殘留 90 個項目，e2e 殘留 4 個目錄。
- 加入守門機制後、修正前跑 `npm test`：956 個測試全過，但輸出「The run left 90 item(s)」並以 1 結束，清單與量測一致。
- `test/store-rebind.test.mjs` 在修正前 4 個測試中有 3 個失敗，修正後全過。

修正後：

| 檢查 | 結果 |
| --- | --- |
| `npx tsc --noEmit -p tsconfig.json` | 通過 |
| `npx tsc --noEmit -p renderer/tsconfig.json` | 通過 |
| `npm test` | 960 個測試全過，沒有殘留訊息 |
| `npm run test:e2e`（先 `npm run build:web`） | 10 個測試全過，沒有殘留訊息 |
| `find $TMPDIR -maxdepth 1 -name 'vf-*' \| wc -l`，`npm test` 前後 | 271 → 271 |
| 同一指令，`npm run test:e2e` 前後 | 271 → 271 |

271 是開始前就存在的舊殘留，包含先前版本與其他 session 留下的項目。這次沒有清理它們。

沒有驗證的項目：

- Windows 上的 `TEMP` / `TMP` 行為，只依 `os.tmpdir()` 的文件行為設計，沒有在 Windows 實際跑。
- 沒有手動在測試加入漏清理再看 `npm test` 失敗；`run-tests-guard.test.mjs` 以 fixture 涵蓋這個情境。
