# Plan：工廠自動駕駛

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：2026-12-23 使用者確認加入夜班後的整份規格
- 更新日期：2026-12-23
- 確認紀錄：2026-12-23 使用者確認整份計畫，並同意提交文件、開 Draft PR 與開始第 1 段

## 現有程式碼調查

| 檔案或專案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `packages/core/src/canvas.ts` | 型別、內建閉環與純函式規則，renderer 也會 import，不能碰 fs。`LOOP_FOR_KIND` 已把研究類型對應到閉環，`TaskProposal.loop` 會存成 `suggestedLoop`。 |
| `packages/core/src/canvas-engine.ts` | 所有副作用都從 `CanvasDeps` 注入，測試可以全部替換。`confirmResearch` 建立任務並複製 spec 與 plan；`place` 複製樣板節點後呼叫 `pump`。 |
| `confirmResearch` 之後的規格 | 任務讀 `canvas/tasks/<id>/spec.md`。`continueResearch` 與 `goBack` 都不會更新它。 |
| `holdsSlot`、`startable` | `running` 與 `waiting` 都占名額，等 PR 狀況的任務也是。 |
| `canvas-store.ts` | `mutateCanvas` 只寫回 `researches`、`tasks`、`templates`、`settings`，新增頂層欄位時必須一起加入。版本目前是 1。migration 只補缺少的內建閉環，不更新既有內容。 |
| `parseNodes`、`validateTemplate` | 儲存樣板的唯一入口。沒有在 `parseNodes` 處理的新欄位，存檔時會消失。 |
| `canvas-brief.ts` | `nodeBrief` 只放節點 `reads` 允許的內容。驗收與審查預設不讀報告，但自訂節點可以設定成讀取。 |
| `report()` | 驗收報告不完整時在 agent 的回合內拒絕（`CRITERIA_REPORT`），agent 可以立刻補交。交付物檢查沿用這個時機。 |
| `heartbeat.ts` | 計時、探測與重試都由外部傳入，可以直接重用。`service.ts` 只傳入看板卡片，所以工廠沒有額度等待。 |
| `progress.ts` | Claude 額度用盡時產生 `waitingFor: 'quota'` 與 `resetsAt`。`onActivity` 沒有處理這個值。 |
| `pr-watcher.ts` | 事件分成 `comments`、`checks`、`base` 等。留言看過後記進狀態檔，不會再通知，所以夜班延後處理的事件要由引擎保存。 |
| `service.ts` 的 `lookUpPr` | 用 `gh pr view` 讀 PR，沒有讀作者。只接受目前專案 remote 的 PR 編號。 |
| `task-terminal.tsx`、`canvas-terminals.tsx` | `readOnly` 會停用輸入。`CanvasTerminals` 讓打開過的 terminal 保持掛載，可以直接搬進新側邊欄。 |
| 測試 | `test/canvas-engine.test.mjs` 的 `harness` 使用真的 git worktree 與假的 session。`e2e/fake-canvas-agent.mjs` 扮演規劃與節點 agent。e2e 與 `test/ux-improvements.test.mjs` 有畫板縮放的檢查。 |
| 看板派工 | 分布在 `release.ts`、`report.ts`、`launch.ts`、`service.ts`、`client.ts`、`tasks.ts`、CLI、TUI、多個 renderer 元件與 `night-prep`。相關測試有 `night-shift`、`release`、`report`、`master-cards`、`library-builtins`。 |

## 方案與取捨

### 資料

| 欄位 | 內容 |
| --- | --- |
| `LoopTemplate.gate` | `always`、`small`、`auto`。缺少時當成 `always`。 |
| `LoopTemplate.signals`、`builtinRevision` | 判斷訊號；內建內容的版次，用來判斷是否有新的內建設定。 |
| `LoopNode.principles`、`deliverable` | 準則最多 3 條；交付物名稱與必填段落。都是選填。 |
| `Research` | 新增 `kindReason`、`kindHistory`、`scope`、`schedule`、`planSha`。 |
| `CanvasTask` | 新增 `spec: { version, history }`、`adjustment`、`schedule`、`preflight`、`quotaWait`、`heldPrEvents`、`scopeAccepted`。 |
| `NodeRun.specVersion` | 這次執行使用的規格版本。 |
| `CanvasSettings.night` | 自動開始、起訖時間、同時張數、保持喚醒。用 `resolveNightSettings` 讀取，舊檔案不用補值。 |
| `CanvasState.shift`、`nightOrder` | 目前或最近一次夜班的時間、事件與結果；夜班清單的順序。 |

`CANVAS_STATE_VERSION` 升到 2。migration 只處理沒有 `modified` 的內建樣板，其他欄位都在讀取時補預設值。升級前把原檔複製成 `canvas-state.v1.json`，已存在就不覆寫。

第 1、3、4 段都會改動內建內容。每次都提高 `builtinRevision`，migration 依版次執行，不用再升 `CANVAS_STATE_VERSION`。

### 選擇的做法

| 決定 | 理由 | 沒有採用 |
| --- | --- | --- |
| 範圍寫成 `scope.json`，由 `researchProblems` 檢查 | 和 `tasks.json` 相同的模式，agent 在回合內就知道缺什麼。欄位包含預計修改的檔案、契約、留存資料、相依套件、能否還原、待確認事項與建議、執行前檢查。 | 從 spec 的文字解析，容易因措辭失敗。 |
| 關卡自動通過等規劃的回合結束後才執行 | 確認時會關閉規劃的 session。agent 還在執行 `research done` 時關閉，會中斷它自己的指令。 | 回報當下直接確認。 |
| 每次調整開新的評估 session，工作目錄是 `canvas/tasks/<id>/adjust/<n>/` | Codex 不能接回舊對話；一份規劃拆成多張任務時，也不會互相影響。 | 接回原本的規劃 session。 |
| 目前版本的規格仍放在 `spec.md`，舊版放在 `versions/<n>/` | 現有讀取端不用改。先寫舊版，再替換 `spec.md`，最後更新 state。 | 每次讀取都查版本。 |
| 暫停時送出 Esc 並保留 session | `decide('deny')` 已使用同樣的方式。session 不在時改用現有的 `rerun`。 | 直接結束 session，會遺失對話。 |
| 規劃確認後改流程，走調整流程並帶入新的類型 | 不同流程需要的規格段落不同，只換樣板會缺少必要內容。 | 直接替換 `placement.nodes`。 |
| 夜班規則放在新的 `canvas-night.ts`，時間由 `now` 傳入 | 起訖時間、跨日與錯過開始的判斷可以單獨測試。 | 全部加進已有 1,345 行的引擎。 |
| 額度等待另外建立一個 heartbeat，共用同一個探測函式 | 看板與工廠的任務 id 和恢復方式不同。 | 合併兩邊的任務清單。 |
| 新畫面以現有元件重組，移除畫板 | 決定按鈕、terminal、diff、PR 與歷程都能沿用。 | 重寫所有側邊欄內容。 |

### 會影響到的使用端

- `parseNodes`、`validateTemplate`：設定頁、`canvas:template:*` 與測試。
- `CanvasWaiting.kind`：`canvas-view.ts` 的 `WAIT_SHORT`、決定按鈕與通知。`Record<WaitKind, …>` 會讓漏掉的項目在型別檢查失敗。
- `holdsSlot`：`startable`、閉環的執行數顯示與測試。
- `vibeflow canvas research kind`：新增 `--reason`，省略時仍可執行，升級前啟動的 agent 不會失敗。
- 網址 `view=canvas&task=<id>`：保留。規劃中的項目與任務都用同一個參數。

## 預計修改

### 第 1 段：自動選流程、關卡與名額

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/canvas.ts` | 範圍的型別、`parseScope`、`scopeSize`、`gateDecision`、`repeatedFailure`；`holdsSlot` 排除等待與 PR 監看空檔；新的等待原因。 | AC-4、AC-5、AC-7、AC-28 |
| `packages/core/src/canvas-scope.ts`（新增） | 用 `git diff --name-only` 核對實際改動，辨識測試、lock 與 migration 檔案。 | AC-6 |
| `packages/core/src/canvas-engine.ts` | `submit` 分辨 PR 連結與描述；自動確認並放入流程；開 PR 前核對範圍；同一條件連續失敗時停下；額度等待與恢復。啟動失敗的任務改成等待使用者。 | AC-1 至 AC-3、AC-5 至 AC-7、AC-28 |
| `packages/core/src/canvas-brief.ts` | 規劃說明加入判斷訊號、保守順序、理由與 `scope.json`。 | AC-3、AC-4 |
| `packages/core/src/canvas-store.ts` | 版本 2、備份、更新沒改過的內建樣板，寫回新增的頂層欄位。 | AC-11 |
| `packages/core/src/service.ts`、`client.ts` | `canvas:submit`、`canvas:template:gate`；`lookUpPr` 加讀作者並和目前登入者比對；接上額度 heartbeat。 | AC-1、AC-2、AC-5、AC-28 |
| `packages/cli/src/canvas-command.ts` | `research kind` 新增 `--reason`。 | AC-3 |
| `renderer/components/canvas/new-research-dialog.tsx`、`research-drawer.tsx`、`loop-editor.tsx`、`task-token.tsx` | 改成單一輸入、顯示理由與範圍、設定關卡、舊任務的「開始」按鈕。 | AC-3、AC-5、AC-11 |

### 第 2 段：規格版本與中途調整

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/canvas-adjust.ts`（新增） | 判斷從哪個步驟重做、合併多次補充、比較規格差異的純函式。 | AC-15、AC-18 |
| `packages/core/src/canvas-engine.ts` | 暫停、評估、確認、放棄與恢復；拒絕舊版步驟的回報；重設退回次數；必要時解除並重新鎖定測試；改流程。 | AC-10、AC-14 至 AC-19 |
| `packages/core/src/canvas.ts` | `canvas_a_<taskId>_<n>` session key 與解析。 | AC-14、AC-18 |
| `packages/core/src/canvas-brief.ts` | 評估用的訊息；步驟訊息寫明規格版本，並要求和規格衝突時停下。 | AC-14、AC-15 |
| `packages/cli/src/canvas-command.ts` | `canvas adjust done --effect none\|spec\|separate\|flow`。 | AC-14、AC-15 |
| `packages/core/src/service.ts`、`client.ts` | `canvas:task:adjust`、`adjust:decide`、`task:versions`、`task:basedOn`。 | AC-14 至 AC-19 |
| `renderer/components/canvas/adjust-panel.tsx`（新增）、`node-drawer.tsx` | 輸入框、版本、差異與決定按鈕。 | AC-14 至 AC-19 |

### 第 3 段：夜班

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/canvas-night.ts`（新增） | 起訖時間、下次開始、錯過開始、選出下一張任務、結果摘要。 | AC-24、AC-25、AC-27、AC-29 至 AC-31 |
| `packages/core/src/canvas-preflight.ts`（新增） | 在臨時 worktree 執行檢查，限制時間與輸出，最後一定移除。檢查 `gh` 登入、推送權限、相依任務與重複的檔案。 | AC-26 |
| `packages/core/src/keep-awake.ts`（新增） | macOS 執行 `caffeinate -i -w <host pid>`。host 意外結束時，`-w` 會讓它一起結束。 | AC-34 |
| `packages/core/src/canvas-engine.ts` | 排進、移出、排序；執行中的任務可以在目前步驟交接後排進夜班；夜班中放一邊並換下一張；留言延後處理；重新啟動後恢復；相同環境錯誤達三次時停止啟動。 | AC-24 至 AC-32 |
| `packages/core/src/canvas-brief.ts` | 規劃輸出執行前檢查；夜班中的步驟訊息加入無人時的規則；規格預計修改的檔案在 base 已改變時，第一個步驟先核對規格。 | AC-25、AC-27 |
| `packages/core/src/service.ts`、`client.ts` | `canvas:night:*`；和看板派工互斥，兩邊都檢查。 | AC-24 至 AC-32 |
| `renderer/components/canvas/night-section.tsx`、`night-report.tsx`（新增） | 清單、還沒確認規格的張數、開始與結束、設定、昨晚的結果。先放在現有畫板上方。 | AC-24 至 AC-26、AC-31 |

### 第 4 段：準則與交付物

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/canvas.ts` | 內建準則與交付物、`deliverableProblems`、最多 3 條的檢查。修正重構步驟要求寫報告卻沒有交報告的問題。 | AC-8、AC-20 |
| `packages/core/src/canvas-brief.ts` | 放入準則與必填段落。判定步驟一律不放寫程式步驟的報告，自訂流程也一樣。 | AC-9 |
| `packages/core/src/canvas-engine.ts` | `report()` 立即拒絕缺少段落的報告。監看 PR 每次事件的紀錄接在同一份報告後面，不覆寫。 | AC-8 |
| `packages/core/src/canvas-store.ts` | 提高 `builtinRevision`。 | AC-11 |

### 第 5 段：新畫面

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `renderer/components/canvas/canvas-page.tsx` | 改成輸入框、結果、等你決定、夜班、進行中與已完成。 | AC-12、AC-13 |
| `task-composer.tsx`、`decision-card.tsx`、`task-row.tsx`、`task-drawer.tsx`（新增，同目錄） | 主畫面的項目與側邊欄。側邊欄包含概覽、Terminal、Diff、PR 與歷程。 | AC-10、AC-12、AC-13、AC-21 至 AC-23 |
| `flow-settings.tsx`（新增，同目錄） | 沿用 `loop-editor.tsx` 的欄位，加入關卡、訊號、準則清單、交付物與夜班設定。 | AC-5、AC-20 |
| `renderer/lib/canvas-view.ts` | 規劃與任務合併成同一種列表項目；每種等待原因的說明與按鈕。移除縮放與平移函式。 | AC-12、AC-13 |
| `loop-lane.tsx`、`loop-node.tsx`、`task-token.tsx`、`planning-region.tsx`、`output-region.tsx`、`new-research-dialog.tsx`、`research-card.tsx`、`research-drawer.tsx`、`node-drawer.tsx`、`output-drawer.tsx` | 內容搬到新元件後刪除。 | AC-12 |
| `e2e/web.e2e.mjs`、`test/ux-improvements.test.mjs` | 畫板的縮放、平移與拖曳檢查，改成新畫面的流程檢查。這些行為依規格移除。 | AC-1、AC-12、AC-21 至 AC-23 |

### 第 6 段：移除看板的下班派工

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/release.ts`、`report.ts`、`launch.ts`、`service.ts`、`client.ts`、`tasks.ts`、`store.ts` | 移除派工、晨報與夜班 brief。看板 store 升一版，只拿掉「準備開工」標籤。保留額度等待與其他狀態標籤。派工仍在進行時不升級資料。 | AC-33 |
| `packages/cli/src/release-command.ts`、`task-command.ts`、`main.ts`、`packages/tui/src/task-form.ts` | 移除 `dispatch`、`release`、`report`、`--ready` 與 `--night-prep`。執行舊指令時說明改用工廠夜班。 | AC-33 |
| `renderer/components/autonomous.tsx`、卡片選單、設定與相關對話框 | 移除入口。額度探測間隔移到一般設定。 | AC-33 |
| `packages/core/builtin-skills/night-prep/` | 移除。使用者自己修改過的 Library 副本保留。 | AC-33 |

每一段都更新 `packages/core/IPC_API_MAP.md`、`docs/feature-map.md`、`docs/cli-reference.md` 與 `test/README.md` 中受影響的部分。第 5 段更新 `AGENTS.md` 的工廠說明，第 6 段移除其中的看板派工說明。

## 實作順序

六段都在 `feat/factory-autopilot-1` 上依序完成，每段各自 commit，最後開一個 Draft PR（使用者 2026-12-23 指示，取代原本每段一個 PR 的做法）。前一段的檢查通過後才開始下一段。

1. **文件。** spec、plan 與索引放在同一個 PR 的第一個 commit。
2. **第 1 段。** 先寫 `scopeSize`、`gateDecision` 與 `holdsSlot` 的測試，再改引擎，最後接上現有畫面。完成後用 10 個過去的真實需求測試分類。7 個以下正確時停下，先修正規劃說明，不進入第 2 段。
3. **第 2 段。** 先完成版本保存與舊回報的拒絕，再做暫停與恢復，最後做畫面。
4. **第 3 段。** 依序完成時間規則、入夜檢查、無人規則與畫面。先用一分鐘的夜班驗證，再實際跑一晚。
5. **第 4 段。** 更新內建內容並檢查 migration。
6. **第 5 段。** 新畫面完成且 e2e 通過後，才刪除舊元件。
7. **第 6 段。** 確認規格的條件成立後，再次取得使用者同意才移除。 使用者 2026-12-23 決定先不做，Draft PR 只包含第 1 至 5 段。

## 風險與依賴

- **送出 Esc 後 agent 不一定立刻停止。** 等到 activity 顯示回合結束才開始評估，30 秒內沒有停止就結束 session。Codex 與 Claude 都要實際測試。
- **評估期間舊步驟交出回報。** `adjustment` 存在時，`report()` 與 `complete()` 都拒絕處理，並用 `specVersion` 再檢查一次。
- **使用者同時在多個視窗確認。** 所有狀態變更都在 `guarded` 內重新讀取狀態，第二次操作會得到「狀態已改變」。
- **升級後退回舊版 VibeFlow。** 舊版會忽略新欄位，但在舊版儲存樣板會遺失準則與關卡。發版說明寫明，並保留 `canvas-state.v1.json`。
- **執行前檢查會執行 agent 寫出的指令。** 指令必須出現在專案文件或設定檔中，程式會核對；使用者確認規格時看得到。不符合的指令不執行，並說明原因。執行環境移除 `VIBEFLOW_*` 變數。
- **入夜檢查需要安裝相依套件，可能很久。** 一次只跑一張任務，每個指令最多 15 分鐘，可以取消。
- **畫面改動很大。** 第 5 段單獨成為 commit，不混入 core 行為變更。
- 不新增 npm 套件。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| core 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 純函式與引擎測試 | `npm test`。擴充 `test/canvas.test.mjs`、`canvas-engine.test.mjs`、`canvas-service.test.mjs`、`canvas-cli.test.mjs`；新增 `canvas-scope`、`canvas-adjust`、`canvas-night`、`canvas-preflight`、`canvas-migration` 測試。 | AC-1 至 AC-11、AC-14 至 AC-20、AC-24 至 AC-34 |
| 建置 | `npm run build:web` | 工程品質 |
| 完整流程 | `npm run test:e2e`。擴充 `e2e/fake-canvas-agent.mjs`，涵蓋預設關卡到 Draft PR、中途調整、夜班與重新整理。 | AC-1、AC-12、AC-13、AC-15、AC-21 至 AC-24、AC-31 |
| 版面與鍵盤 | 拋棄式 store 的 Web UI，在 375、768、1440 px 檢查水平捲動、焦點順序與 axe。 | AC-12 |
| migration | 用版本 1 的測試資料啟動兩次，比對任務、執行中的樣板快照與改過的樣板。不使用真實 store。 | AC-11 |
| 分類準確度 | 10 個過去的真實需求，記錄預期與實際類型。 | AC-3 |
| 真的 agent | 在測試用 repo 各跑一次 Claude 與 Codex：暫停、調整、恢復，以及開 Draft PR。 | AC-1、AC-14 至 AC-17 |
| 夜班 | 一分鐘的夜班，包含重新啟動 host；用 `pgrep caffeinate` 檢查喚醒行程。之後實際跑一晚。 | AC-24 至 AC-32、AC-34 |

測試結束後移除拋棄式 store、worktree、分支與 tmux session，並在實作紀錄寫明。

## 待確認事項

無。

## 實作與驗證紀錄

### 第 1 段（2026-12-23）

- 型別檢查、`npm test`（1,050 個）、`npm run build:web` 與 e2e 全部通過。e2e 涵蓋：預設關卡停下、「小任務自動通過」後自動開始、開 PR 前因超出範圍停下。
- 分類測試：10 個過去的真實需求，預期答案在執行前寫定，9 個正確。判錯的是「升級 Strapi 版本」，歷史記錄是重構，這次判成 Bug。測試只給任務文字，沒有讓 agent 讀專案。
- 入口按鈕叫「交給工廠」，不叫「新增任務」：同一頁的頂列已經有看板的「新增任務」。
- `LoopTemplate.signals` 還沒加入。判斷訊號目前寫在 `canvas-brief.ts`，第 5 段做設定頁時再處理。
- 尚未驗證：真的 agent 從送出描述一路跑到 Draft PR；真的額度用盡與恢復。目前只用假的 session 測過。

### 第 2 段（2026-12-23）

- 引擎的調整流程獨立成 `canvas-adjusting.ts`，規則放在 `canvas-adjust.ts`。決定按鈕沿用 `canvas:task:decide`，沒有另外新增 `adjust:decide`。
- 評估中的 session 還在回答時又收到補充，會先結束再帶著全部文字重新啟動，避免它用舊的內容回報。
- 真的 Codex：在測試 repo 執行到一半時送出提示，暫停、評估、回到同一個 session 並完成任務。
- 真的 Claude：在規劃 session 執行前景指令時送出 Esc，再送文字，1.4 秒後在同一個對話照新的內容回覆。測試 repo 會跳出「Trust this repository?」，這個提示要由使用者決定，所以沒有用 Claude 跑完整的任務流程。
- 尚未驗證：真的 agent 產生新版規格後重做，以及已開 PR 的任務沿用同一個 PR。兩者目前只用假的 session 測過。

### 第 3 段（2026-12-23）

- 夜班規則在 `canvas-night.ts`，引擎端獨立成 `canvas-shift.ts`，入夜檢查在 `canvas-preflight.ts`，保持喚醒在 `keep-awake.ts`。
- 任務上的夜班資料合併成一個 `night` 欄位，內含排進時間、是否等目前步驟做完、檢查結果與對應的規格版本，沒有分成 `schedule` 與 `preflight`。規格改版後，舊的檢查結果不算數。
- 執行前檢查的指令要出現在專案文件、CI 設定或 `package.json` 等檔案裡才會執行。已經有分支的任務不重跑這些指令，因為乾淨的 base 不能代表它的狀態。
- 實際跑過一分鐘的夜班：自動開始、沒過的檢查停在「等你決定」、強制結束 host 後重開仍是同一個夜班、到點結束。`caffeinate` 在夜班開始時出現，在 host 被強制結束或夜班結束時消失。375 px 沒有水平捲動。
- 尚未驗證：真的 agent 在夜班執行、真的額度用盡與恢復、實際跑一整晚。

### 第 4 段（2026-12-23）

- 每個步驟的準則與交付物寫在 `canvas.ts` 的節點預設值，`BUILTIN_REVISION` 升到 2。沒改過的內建流程自動換成新內容，改過的不動。
- 開 PR 的必填段落是 PR 內文的段落。agent 回報時要附上內文全文，VibeFlow 檢查這份文字，不另外讀取 GitHub 上的內文。
- 驗收用現行的逐條格式，復盤用現行的品味候選格式，所以這兩步沒有必填段落。
- 規劃新增兩項檢查：`spec.md` 要有「不能改變的行為」，`scope.json` 要有 `checks`。重構沿用既有的「所有既有行為不變」。

### 第 5 段（2026-12-23）

- 規劃與任務合併成同一種列表項目，規則在 `lib/canvas-view.ts`。側邊欄只有一個 `TaskDrawer`，一直掛載，所以切換任務、分頁或寬度不會重開 terminal。
- 計畫沒列到的 core 改動：
  - 流程的判斷訊號。
  - 規劃用的 CLI 設定，輸入框因此不用問 CLI。
  - 任務停下的次數，用在「已完成」。舊任務沒有這個紀錄，不顯示次數。
  - 不能改流程的原因。
  - 停止後、分支沒有變動的任務可以刪除。以前要先拖回規劃區，拖曳移除後需要這條路。
- 內建流程只改判斷訊號時，不算「已修改」，之後仍會跟上新的內建內容。
- 工廠頂列在窄視窗換成兩行，因為 375 px 時「新增任務」會被裁掉。
- 使用者看得到的「閉環」「節點」改成「流程」「步驟」。給 agent 的說明沒有改。
- e2e 涵蓋：只用鍵盤交辦、打開與關閉；375、768、1440 px 沒有水平捲動；terminal 沒有重新掛載；換步驟時自動切換 session；評估調整時唯讀；斷線後不能操作。
- 尚未驗證：真的 agent 依自訂流程的判斷訊號選流程。

### 分支名稱（2026-12-23，使用者追加）

- 工廠任務的分支改用標題命名，做法和看板卡片相同，例如 `feature/export-orders`、`fix/cart-total`。標題含單號時用單號。中文標題由 Claude 翻成英文，翻不出來時才用 `vf-<任務代號>`。
- 名稱被用掉時在後面加任務代號。檢查範圍包含別人剛推上遠端的分支，以及只差大小寫的名稱。已有名為 `feature` 的分支時，改用 `feature-<名稱>`。看板卡片也適用。
- 已經建立的分支不改名。
