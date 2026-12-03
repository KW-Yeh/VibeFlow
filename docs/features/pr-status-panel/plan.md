# Plan：卡片工作區的 PR 狀態面板

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：2026-12-03 使用者確認整份 Spec（「確認 Spec」）
- 更新日期：2026-12-03
- 確認紀錄：2026-12-03 使用者確認 Plan 並授權實作（「確認，開始實作」）。AC-5／6／7 尚未指定測試 repo，先以 fake gh 驗證。
- 分級：Large。新增 handler table 項目、client／api 方法、一個 renderer 元件和兩個 renderer 模組，並補測試。

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `packages/core/src/github.ts` | `GhRunner`（可注入，測試不連網）、`defaultGhRunner`（30 秒 timeout）、`createGithubService` 的 `cached()` 與 per-project `repoOf` 快取、`isGithubRef`。`resolveTaskLinks` 已寫好「`Task.github` 優先，否則找 head 是卡片分支的 PR」的規則，但依賴 5 分鐘快取的 PR index，不適合每 60 秒用一次。 |
| `packages/core/src/service.ts:1329` | `createCore` 用 `ghRunner` 和 `githubAuthStatus` 建立 `github` service，兩者都可由測試注入。`github:inbox`／`github:taskLinks` handler（:1551）是新 handler 的範本。`git:getPrStatus`（:2278）用 `gh pr view` 在 worktree 裡查 PR，只回 url／number／state。 |
| `packages/core/builtin-skills/pr-watch/scripts/pr-lib.mjs` | agent 端 pr-watch skill 用的 GraphQL 查詢（`PR_QUERY`）：一次取得 `isDraft`、`mergeable`、`mergeStateStatus`、reviews、comments、reviewThreads、最後一個 commit 的 `statusCheckRollup.contexts`。新查詢沿用這些欄位，在 core 另寫一份，因為那份檔案隨 skill 出貨，core 不能 import。 |
| `packages/core/src/client.ts:156`、`renderer/lib/api.ts:175` | `getGithubInbox`／`getGithubTaskLinks` 的 client 方法與 bridge-safe wrapper，新方法照同樣寫法。 |
| `packages/core/IPC_API_MAP.md:174` | GitHub handler 的紀錄位置。 |
| `renderer/components/resume-summary.tsx` | 接續摘要，一行 flex，掛在 `task-workspace-panel.tsx:1603` 的 `belowToolbar`。PR 區塊加在這裡。 |
| `renderer/lib/seen-stops.ts` | localStorage + `useSyncExternalStore` 的 per-viewer 已讀紀錄，`kanban-board.tsx:394` 呼叫 `pruneSeenStops` 清掉已不在看板上的卡。PR 留言已讀照抄這個模式。 |
| `renderer/styles/globals.css` | 有 `success`、`warning`、`destructive`、`primary`、`muted` token，沒有紫色。 |
| `e2e/fake-gh.mjs`、`e2e/web.e2e.mjs:208` | e2e 用 PATH 上的 shim 取代 `gh`，目前回應 `auth status`、`search`、`issue list`、`pr list`。 |
| `test/github.test.mjs`、`test/service.test.mjs:1135` | GitHub 純函式與 service 測試用假的 `GhRunner`；service 測試以 `ghRunner` 注入。 |

## 方案與取捨

**一張卡一個 GraphQL 查詢。** core 新增 `fetchPrPanel(run, repo, target)`，用 `gh api graphql` 一次取回 `viewer.login` 和 PR 資料。target 是 PR 編號（卡片帶 `Task.github` PR 時）或分支名稱（用 `pullRequests(headRefName:, states: [OPEN, MERGED, CLOSED], first: 5, orderBy: {field: CREATED_AT, direction: DESC})` 取編號最大的一個）。這樣每張卡每輪只算一次 GraphQL 查詢，不像 mod 一輪打五、六個 REST API。查到的 PR 編號不另外快取，每次都依分支重查，卡片剛開 PR 也能在下一輪出現。

**host 端合併請求。** handler 是 `github:prPanel({ taskId, force? })`。core 對每張卡保留最近一次結果：30 秒內的非強制請求直接回傳；同時在跑的請求（多分頁、刷新鍵連按）共用同一個 promise。`force` 會跳過 30 秒快取，但仍與進行中的請求共用。卡片的 repo 透過現有的 `repoOf` 快取取得。

**輪詢放在 renderer。** 「工作區開著」「頁面在前景」都是 UI 狀態，依 AGENTS.md，core 不讀 UI 概念，所以由 `usePrPanel` hook 決定什麼時候問，core 只負責抓和合併。

**哪些卡不查。** master 卡、`noBranch`／`inPlace` 卡、還沒 provision 的卡，renderer 不發請求（AC-8），core 也回 `{ status: 'none' }` 當第二道防線。

**資料形狀在 core 整理好。** `PrPanel` 型別放在 `github.ts`：PR 基本資料、`checks`（已排序、已分類成 fail／pending／cancel／pass／skip）、`comments`（三種留言合併、排除 viewer 自己、新的在前、只取 body 第一行）、`merge`（`conflict`／`behind`／`unknown`／`ok`）。renderer 只負責畫。數量上限沿用 `pr-lib.mjs` 的 `last:` 值。

**Ready for review。** handler 是 `github:markPrReady({ taskId })`。core 用卡片最近一次查到的 PR 編號執行 `gh pr ready <n> -R <repo>`，client 不傳 PR 編號。成功後清掉該卡快取，renderer 立刻強制刷新。

**顏色。** Merged 需要紫色，沒有現成 token。在 `globals.css` 和 `docs/DESIGN.md` 加一個 `--merged` token，不在元件裡寫 raw color。外框顏色用既有的 `border-success`、`border-destructive`、`border-border`。

**沒採用的做法。**
- 重用 `github:taskLinks`：它的 PR index 快取 5 分鐘，也沒有 checks 和留言。
- 每輪先 `gh pr view` 再 `gh api`：會多一次 process 和 REST 用量。
- host 端定時輪詢：host 不知道哪張卡的工作區開著，只能全部輪詢，十幾張進行中的卡會白白吃掉額度。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/github.ts` | 新增 `PrPanel` 等型別、`PR_PANEL_QUERY`、`fetchPrPanel`、純函式 `toPrPanel`（排序 checks、合併並過濾留言、判斷 merge 狀態）、`markPrReady`；`GithubService` 加 `prPanel(task, { force })`（30 秒快取、共用進行中請求、驗證 `gh` 登入狀態）與 `markPrReady(task)`。 | AC-1 到 AC-7、AC-9 |
| `packages/core/src/service.ts` | handler `github:prPanel`、`github:markPrReady`：`requireTask`，判斷卡片是否可查，呼叫 github service。 | AC-1、AC-5、AC-8 |
| `packages/core/src/client.ts` | `getPrPanel(taskId, opts)`、`markPrReady(taskId)`。 | 全部 |
| `packages/core/IPC_API_MAP.md` | 補兩個 handler。 | 工程品質 |
| `renderer/lib/types.ts` | 以 `export type` 轉出 `PrPanel` 相關型別。 | 全部 |
| `renderer/lib/api.ts` | 兩個 bridge-safe wrapper（沒有 bridge 時回 null）。 | 全部 |
| `renderer/lib/seen-pr-comments.ts`（新增） | localStorage `vibeflow:seen-pr-comments`，`{ [taskId]: { pr, at } }`；`markPrCommentsSeen`、`unreadCount`、`pruneSeenPrComments`、`useSeenPrComments`。PR 編號不同時視為沒讀過。 | AC-3、AC-4 |
| `renderer/lib/use-pr-panel.ts`（新增） | 掛載時抓一次；每 60 秒一次；`document.hidden` 時暫停，回到前景且超過 60 秒就立刻抓；merged／closed 後停止；`refresh()` 強制抓取；失敗時保留上次資料並記錄錯誤。 | AC-3、AC-7 |
| `renderer/components/pr-status-panel.tsx`（新增） | 收合列與展開區、外框顏色、刷新／已讀／Ready for review 按鈕、外部連結（`target="_blank" rel="noreferrer"`）。按鈕遵守 `ui-consistency` 的 `focus-visible:ring-[3px]` 與 radius 規則。 | AC-1 到 AC-7、AC-9 |
| `renderer/components/resume-summary.tsx` | 第一行右側放 PR 收合列，展開區接在下方；可查的卡才掛 `PrStatusPanel`。 | AC-1、AC-8 |
| `renderer/components/kanban-board.tsx` | 在 `pruneSeenStops` 旁邊呼叫 `pruneSeenPrComments(boardIds)`。 | AC-4 |
| `renderer/styles/globals.css`、`docs/DESIGN.md` | 新增 `--merged` token。 | AC-7 |
| `test/github.test.mjs` | `toPrPanel`：checks 排序、viewer 留言排除、三種留言合併、merge 狀態對應、找不到 PR；`prPanel` 的 30 秒快取、`force`、共用進行中請求、`gh` 未安裝／未登入不呼叫 `gh`；`markPrReady` 的參數。 | AC-2、AC-3、AC-6、AC-9 |
| `test/service.test.mjs` | master 卡、`noBranch` 卡、未 provision 卡回 `none` 且不呼叫 `ghRunner`；未知 task id 被拒。 | AC-8 |
| `e2e/fake-gh.mjs`、`e2e/web.e2e.mjs` | fake gh 回應 `api graphql`（PR 面板查詢）和 `pr ready`；e2e 驗收合列出現、展開、按已讀。若現有 e2e 流程沒有已 provision 且有 PR 的進行中卡片，就在這一步補一張。 | AC-1、AC-4、AC-5 |
| `docs/README.md`、`test/README.md` | 加入本功能目錄；suite 對照若有變動就更新。 | 工程品質 |

## 實作順序

1. **core 資料層**：`github.ts` 的型別、查詢、`toPrPanel`、service 方法，以及 `test/github.test.mjs`。驗證：`node scripts/run-tests.mjs ./test/github.test.mjs`、`npx tsc --noEmit -p tsconfig.json`。
2. **handler 與 client**：`service.ts`、`client.ts`、`IPC_API_MAP.md`、`test/service.test.mjs`。驗證：`npm test`。
3. **用真的 `gh` 對查詢做煙霧測試**：用 `node --experimental-strip-types` 跑一次 `fetchPrPanel`，對象是你指定的一個有 PR 的 repo／分支（只讀），確認 GraphQL 欄位名稱和權限沒問題。
4. **renderer**：`types.ts`、`api.ts`、`seen-pr-comments.ts`、`use-pr-panel.ts`、`pr-status-panel.tsx`、`resume-summary.tsx`、`kanban-board.tsx`、`--merged` token。驗證：`npx tsc --noEmit -p renderer/tsconfig.json`、`npm test`（`ui-consistency`）、`npm run build:web`。
5. **e2e**：擴充 fake gh 與 `web.e2e.mjs`。驗證：`npm run test:e2e`。
6. **執行時期檢查**：`npm start -- --store-path <tmp> --no-open --port 47831`，store 的 `workstationPath` 設成 temp 資料夾，在有 PR 的卡片上逐條跑 AC，截圖放進 plan 紀錄。
7. **文件**：`docs/README.md`、`test/README.md`，以及本 plan 的實作紀錄。

## 風險與依賴

- **GraphQL 用量**：一個查詢有好幾層 connection，每次大約 1 到數點。十張卡每 60 秒一次，約每小時 600 到 1000 點，GraphQL 每小時上限 5000 點。用 `gh api rate_limit` 觀察；超過預期就把間隔拉長或縮小 `last:` 數量。
- **跟 agent 共用額度**：卡片裡的 agent（pr-watch skill、`gh` 指令）用同一個帳號的額度，兩邊加起來才是總用量。
- **`mergeable` 是 `UNKNOWN`**：GitHub 在 base 前進後要重新計算，期間顯示「計算中」，下一輪自動更新，不另外重試。
- **AC-5、AC-6、AC-7 要動真實 PR**：Ready for review、製造衝突、merge 都會改 GitHub 上的狀態，需要一個可以隨意開關 PR 的測試 repo。這三條在 e2e 用 fake gh 驗，真實環境驗證等你指定 repo，不會拿你的工作 PR 來試。
- **契約變動**：只新增 handler 和型別，不改現有 handler 的形狀；`ResumeSummary` 只有一個使用端（`task-workspace-panel.tsx`），props 不變。
- **留存資料**：只新增一個 localStorage key，沒有既有資料要轉換，不需要 migration。格式不對時當成沒讀過，做法同 `seen-stops`。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| core 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元與 service 測試 | `npm test` | AC-2、AC-3、AC-6、AC-8、AC-9 |
| Web UI 建置 | `npm run build:web` | 工程品質 |
| e2e | `npm run test:e2e` | AC-1、AC-4、AC-5（fake gh） |
| 真實 `gh` 查詢 | 對指定 repo／分支跑 `fetchPrPanel`，只讀 | AC-1、AC-2、AC-3 |
| 執行時期 | temp store 開有 PR 的卡片：看收合列、展開、點連結、按已讀後重新整理、刷新、背景分頁暫停輪詢（看 host log 或 network） | AC-1 到 AC-4、AC-8、AC-9 |
| 真實 PR 狀態變化 | 在你指定的測試 repo：Ready for review、製造衝突、merge | AC-5、AC-6、AC-7 |

## 待確認事項

- AC-5、AC-6、AC-7 要在真實 GitHub 上驗，需要一個可以隨意開關 PR 的測試 repo。沒有的話，這三條只做 e2e（fake gh）驗證，並在紀錄中註明。

## 實作與驗證紀錄

2026-12-03 實作完成。

### 與 Plan 的差異

- 查詢、整理和型別放在新檔 `packages/core/src/pr-panel.ts`，`github.ts` 只在 `GithubService` 加 `prPanel` 與 `markPrReady`，避免 `github.ts` 再長 200 行。
- 沒有新增 `--merged` token。`globals.css` 已有 `--tag-purple`（與 master 同色），Merged 外框用 `border-tag-purple/70`，`docs/DESIGN.md` 不用改。
- 單元測試放在新 suite `test/pr-panel.test.mjs`，不是 `test/github.test.mjs`。
- renderer 不判斷卡片能不能有 PR（renderer 不能在執行期 import core 的 `canHavePr`）。每張卡掛載時都問 host 一次，core 回 `not-applicable` 後 hook 就停止輪詢，GitHub 不會被呼叫。
- 已合併或已關閉的 PR，`merge` 一律是 `ok`。真實 PR #125（merged）回的 `mergeable` 是 `UNKNOWN`，不這樣處理會顯示「計算中」。
- 實際量到一次查詢花 1 個 GraphQL 點（`rateLimit { cost }`），比 Plan 估的低。

### 檢查結果

| 檢查 | 結果 |
| --- | --- |
| `npx tsc --noEmit -p tsconfig.json` | 通過 |
| `npx tsc --noEmit -p renderer/tsconfig.json` | 通過 |
| `npm test` | 780／780 通過（含 `ui-consistency`） |
| `npm run build:web` | 成功 |
| `npm run test:e2e` | 5／5 通過；新步驟驗證 PR #105（fake gh）的收合列、未讀、CI 連結、排除自己的留言、已讀、Ready for review、重新整理後已讀仍在 |
| 真實 `gh` 查詢 | 對 KW-Yeh/VibeFlow #125（merged）與 #126（draft）跑 `fetchPrPanel`，欄位與 checks 正確 |
| 執行時期（temp store、內建瀏覽器） | 在 KW-Yeh/VibeFlow 開測試 PR #127（head `test/pr-panel-head` → base `test/pr-panel-base`，不碰 `main`）：AC-1 收合列與連結、AC-2 checks 清單、自己的留言不列出、AC-5 按鈕後 GitHub 上 `isDraft: false` 且外框變綠、AC-6 在 base 推衝突 commit 後顯示「有衝突」且外框變紅、AC-7 merge 進測試 base 後手動刷新顯示 Merged 與紫色外框 |
| 清理 | 兩個測試分支已從 origin 刪除；PR #127 是 merged 狀態，GitHub 不能刪除 PR，留在 repo 的 PR 清單中；temp store、clone、tmux session `vf-4183f4fd` 已清掉 |

### 沒有驗到的部分

- AC-3 用「別人」的真實留言：只有使用者自己的帳號可用，自己的留言依 Spec 不列出。別人的留言與未讀計數只在 e2e（fake gh）驗過。
- merged 之後「不再自動抓取」只從程式（`use-pr-panel.ts` 的 `polls()`）確認，沒有在執行時期量測請求次數；背景分頁暫停輪詢同樣沒有實測。
- AC-9（`gh` 未登入）只有單元測試，沒有在 UI 實測。

### 執行時期發現並已修正

- 窄寬度時收合列會超出摘要列右邊界：收合列改成可縮，狀態文字可截斷。
- 「已讀」「Ready for review」按鈕字級比周圍大：改成 `h-7 text-xs`。
