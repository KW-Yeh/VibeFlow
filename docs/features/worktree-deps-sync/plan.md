# Plan：Worktree 依賴同步

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：Spec 更新於 2026-12-30，使用者於同日確認
- 更新日期：2026-12-30
- 確認紀錄：2026-12-30，使用者確認 Plan，並同意以 `clcom-frontend-cl-website` 量測後開始實作

## 現有程式碼調查

調查基準為 `origin/main` 的 `d338612`。

| 檔案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `packages/core/src/git.ts` | `freshStartPoint` 先 fetch 再回傳 `origin/<base>`。`provisionWorktree`、`provisionDetachedWorktree`、`provisionExistingBranch` 和 `adoptRemoteBranch` 建好 worktree 後，都會呼叫 `copySmallIgnoredFiles`（等待完成）與 `copyIgnoredDependenciesInBackground`（不等待） |
| `packages/core/src/service.ts` | `ensureProvisioned` 用 `provisioning` 避免同一張卡片重複建立。`inProjectTurn` 讓同一個專案依序建立。`startTaskSession` 會等 `provisioning`，但 `ensureProvisioned` 一看到 `worktreePath` 就直接返回。`terminal:start` 只在沒有 `worktreePath` 時等待 |
| `packages/core/src/canvas-engine.ts` | `makeWorktree` 呼叫 `deps.provision` 後寫入 `worktreePath` 與 `provisionedAt`。呼叫端只在資料夾不存在時才進入 `makeWorktree`。PR 從雲端帶回本機時，另有一處直接呼叫 `deps.provision` |
| `packages/core/src/tasks.ts` | `provisionTaskWorktree` 由 host 與 CLI 建卡共用 |
| `packages/core/src/canvas-preflight.ts` | 私有函式 `run` 已處理逾時、取消、輸出尾段，以及在 Windows 與 POSIX 結束整個程序樹。`commandEnv` 會移除 `VIBEFLOW_*` 並清空 `NODE_OPTIONS` |
| `renderer/components/task-workspace-panel.tsx` | `provisionNotice` 在卡片有 `worktreePath` 後消失 |
| `packages/core/src/factory-view.ts` | 任務開始執行前顯示「正在建立 worktree」 |

2026-12-30 在本 repo 量測，環境為 macOS、Node 24.18.0、npm 11.16.0。每項只量一次，npm 快取已有資料。

| 做法 | 時間 | 額外占用空間 |
| --- | --- | --- |
| `fs.cp`（現況的複製方式，未含連結處理） | 11.4 秒 | 約 920 MB |
| `fs.cp` 加上 `COPYFILE_FICLONE` | 11.2 秒 | 約 940 MB，沒有產生 clone |
| `cp -c -R` | 4.2 秒 | 約 13 MB |
| `npm ci --prefer-offline`（依最新 lockfile） | 7 秒 | 未量測，`node_modules` 為 1.0 GB |

量測當時，主 repo 的 `node_modules` 比最新 lockfile 少了多個必要套件，`ws` 也停在 8.22.0，而 lockfile 要求 8.23.1。這重現了 Spec 描述的問題。

## 方案與取捨

採用方案：npm 專案一律在 worktree 執行 `npm ci --prefer-offline --include=dev --no-audit --no-fund`，不再複製 `node_modules`。

| 方案 | 優點 | 不採用的原因 |
| --- | --- | --- |
| 比對 lockfile，一致時用 `cp -c` 複製，不一致時安裝 | 一致時快約 3 秒，也節省空間 | 要判斷主 repo 實際裝了什麼。npm 會略過不符合平台的選用套件，比對時要逐一排除。`cp -c` 只適用於 macOS |
| 依 lockfile hash 保存 `node_modules` 快取 | 每版 lockfile 只需安裝一次 | 要管理快取的容量與清除時機。目前的安裝時間還不需要 |
| 改用 pnpm | 各 worktree 共用套件 | 要更動使用者每個專案的套件管理方式 |

`npm ci` 的 7 秒只來自本 repo。階段 0 會在使用者較大的專案重量一次。若超過 60 秒，就先停下來，與使用者重新評估第一個替代方案。

### 判斷哪些資料夾要安裝

從現有的忽略清單取出每個 `node_modules`，再依 worktree 的內容分類：

1. 所在資料夾有 `package-lock.json`，且 `package.json` 的 `packageManager` 沒有指定其他工具，就在該資料夾執行 `npm ci`。
2. 上層 lockfile 的 `packages` 列有該資料夾，表示它是 workspace，由上層的安裝處理。
3. 其他情況維持背景複製。

`copySmallIgnoredFiles` 必須在安裝前完成，因為專案的 `.npmrc` 可能是被忽略的檔案。

### 狀態與等待

- `Task` 與 `CanvasTask` 新增選填欄位 `dependencies?: { status: 'pending' | 'failed'; reason?: string }`。沒有這個欄位代表不需安裝或已經完成。
- 建立 worktree 時，`pending` 與 `worktreePath` 一起寫入。安裝成功就移除欄位，失敗則改為 `failed`。這樣 VibeFlow 中途結束後，仍知道要重新安裝，也不會重複建立分支。
- 安裝在 `inProjectTurn` 之外執行，避免同一個專案的卡片互相等待。
- `ensureProvisioned` 先檢查 `provisioning`，再檢查 `pending`，最後才因為有 `worktreePath` 而返回。`terminal:start` 也要等待進行中的安裝。
- 以 worktree 路徑登記進行中的安裝。移除 worktree 前，先取消安裝並等待程序結束，看板與工廠共用這段邏輯。

### 資料相容性

新欄位是選填，舊卡片沒有它就視為不需安裝，因此不必提高 `STATE_VERSION`，也不需要 migration。舊版 VibeFlow 讀到這個欄位時的行為，要在階段 3 以測試確認。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/command-run.ts`（新增） | 移入 `canvas-preflight.ts` 的 `run` 與 `commandEnv`，行為不變 | 工程品質 |
| `packages/core/src/canvas-preflight.ts` | 改用上述共用函式 | 工程品質 |
| `packages/core/src/worktree-deps.ts`（新增） | 分類資料夾、執行安裝、逾時、取消、清除未完成的 `node_modules` | AC-1、AC-4、AC-6、AC-8、AC-9 |
| `packages/core/src/git.ts` | 要安裝的資料夾不再複製，並在 `ProvisionResult` 回傳是否需要安裝 | AC-1、AC-8 |
| `packages/core/src/store.ts`、`packages/core/src/canvas.ts` | 新增 `dependencies` 欄位 | AC-3、AC-4、AC-7 |
| `packages/core/src/tasks.ts` | `ProvisionedFields` 帶出 `dependencies` | AC-1、AC-7 |
| `packages/core/src/service.ts` | 調整 `ensureProvisioned`、`terminal:start`、移除 worktree 與 `shutdown`，並提供安裝函式給工廠 | AC-1、AC-3、AC-5、AC-6、AC-7 |
| `packages/core/src/canvas-engine.ts` | 進入步驟前完成 `pending` 的安裝，包含資料夾已經存在與 PR 帶回本機的情況 | AC-2、AC-6、AC-7 |
| `packages/core/src/factory-view.ts` | 顯示「正在安裝依賴」 | AC-3 |
| `renderer/components/task-workspace-panel.tsx` | `pending` 時顯示等待說明，`failed` 時顯示原因 | AC-3、AC-4 |
| `renderer/components/canvas/task-drawer.tsx` | 顯示安裝失敗的原因 | AC-4 |
| `packages/tui/src/index.ts` | 啟動訊息加入安裝依賴 | AC-3 |
| `test/worktree-deps.test.mjs`（新增）、`test/git.test.mjs`、`test/service.test.mjs`、`test/canvas-service.test.mjs` | 對應測試 | AC-1 至 AC-9 |
| `test/README.md`、`docs/feature-map.md`、`docs/README.md` | 更新測試對照、啟動卡片的預期行為與文件索引 | 工程品質 |

## 實作順序

0. 在使用者指定的一個較大專案，量測 `npm ci --prefer-offline` 的時間。使用臨時 worktree，量完刪除。
1. 抽出 `command-run.ts`，確認入夜檢查的既有測試通過。
2. 完成 `worktree-deps.ts` 與單元測試。測試使用本機 `file:` 套件，不連線到 registry。
3. 接上看板流程，包含狀態欄位、等待、取消與中斷後重試。
4. 接上工廠流程。
5. 更新 Web UI、TUI 與文件。
6. 執行完整檢查，並在實際畫面驗證。

## 風險與依賴

- `npm ci` 會執行 install script，內容來自 worktree 的 commit。工廠接手既有 PR 時，也會執行該分支的 script。agent 目前就會在同樣的分支執行安裝，但改動後會變成自動執行。
- host 可能由 `npm start` 啟動，環境中會有 `npm_lifecycle_*`、`npm_package_*`、`npm_command` 和 `npm_config_local_prefix`。安裝前移除這些變數，保留使用者自己設定的 `NPM_CONFIG_*` 與 token 變數。
- host 的 `NODE_ENV` 若是 `production`，npm 會略過開發依賴，所以指令加上 `--include=dev`。
- Node 版本與專案要求不同時，原生模組可能無法使用。這次不切換版本，失敗原因會顯示在卡片上。
- 多張卡片同時安裝會增加 CPU 與磁碟負載。同時數量受現有的並行上限控制，手動啟動的卡片不受限。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| core 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 新增的單元測試 | `node scripts/run-tests.mjs ./test/worktree-deps.test.mjs` | AC-1、AC-4、AC-6、AC-8、AC-9 |
| 全部測試 | `npm test` | AC-1 至 AC-9 |
| Web UI 建置 | `npm run build:web` | 工程品質 |
| E2E | `npm run test:e2e` | AC-3 |
| 看板實測 | 使用臨時 store 與臨時 `workstationPath`。準備 lockfile 落後的主 repo，啟動兩張卡片，比對 worktree 的套件版本與畫面訊息 | AC-1、AC-3、AC-5、AC-9 |
| 工廠實測 | 在同樣的環境啟動一個工廠任務 | AC-2、AC-3 |
| 失敗與中斷實測 | 分別使用無效的 registry、安裝途中刪除卡片、安裝途中強制結束 host | AC-4、AC-6、AC-7 |

實測結束後，刪除臨時 store、repo、worktree、分支與 tmux session。

## 待確認事項

無

## 實作與驗證紀錄

2026-12-30 完成階段 0 至 5，階段 6 的結果如下。

階段 0 以 `clcom-frontend-cl-website` 量測，lockfile 有 2,211 個套件。`npm ci --prefer-offline` 兩次分別為 10 秒與 12 秒，`cp -c -R` 為 14 秒。低於 60 秒的門檻，維持原方案。

| 檢查 | 結果 |
| --- | --- |
| core 與 renderer 型別 | 通過 |
| `npm test` | 1,569 項中 1,566 項通過、1 項略過、2 項失敗，見下方說明 |
| `npm run build:web` | 通過 |
| `npm run test:e2e` | 通過（19 項） |
| 看板實測 | 兩張卡片同時安裝，套件版本與 lockfile 相同，`git status` 沒有變更，主 repo 未變動。終端機依序顯示建立 worktree 與安裝依賴 |
| 工廠實測 | 狀態顯示「正在安裝依賴」，安裝後才開始第一個步驟 |
| 失敗與中斷實測 | lockfile 與 `package.json` 不一致時，agent 照常啟動並顯示原因。安裝途中刪除卡片，資料夾沒有殘留。強制結束 host 後重新啟動，安裝在原分支完成 |

`npm test` 的兩項失敗：

- `canvas-fuzz.test.mjs`：測試的假環境缺少新介面。補上後通過，並加入「依賴安裝完成前不得啟動 session」的檢查，另外跑了 1,000 組隨機順序。其中種子 1973 出現 `parked-but-not-stopped`，在未改動的 `d338612` 以同一種子也會出現，屬於既有問題。
- `canvas-service.test.mjs` 的「a PR whose branch is still out in another worktree」：與本次改動無關。git 以中文輸出訊息時，`service.ts` 只比對英文訊息。以 `LC_ALL=C` 執行則通過。

與原計畫的差異：

- 工廠測試放在新增的 `test/canvas-deps.test.mjs`，npm 測試用的 repo 由 `test/support/npm.mjs` 產生。
- 失敗情境以不一致的 lockfile 實測，沒有測無效的 registry。

已知限制：

- host 被強制結束時，進行中的 `npm ci` 可能繼續執行到結束。若立刻重新啟動同一張卡片，兩個安裝可能同時寫入。
- 舊版 VibeFlow 讀到 `dependencies` 欄位的行為沒有測試。
- 沒有在 Windows 上執行。
