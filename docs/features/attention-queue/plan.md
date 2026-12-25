# Plan：「等你」佇列（Attention Queue）

- 狀態：已確認（2026-12-16 使用者選定 A 看板層輪詢、B 夜班進行中時膠囊留在頁首、C 單一登記函式）；Task 1–7 已實作
- 對應 Spec：[spec.md](./spec.md)（2026-12-16 已確認）
- 程式碼基準：`feat/taste-loop` @ `7c6dc6e`（已含 main 的 Agent 頁預設隱藏 #135）
- 更新日期：2026-12-16
- 修訂（2026-12-16）：「等你」頁已拿掉（見 spec〈修訂〉）。`attention-view.tsx`、`applyDeferred`、`view=queue` 移除；
  決定列改成在卡片內輪換，也出現在進行中卡的卡片詳情（`edit-task-dialog.tsx`）；沒有卡的品味提案在
  `more-menu.tsx` › `taste-proposals-dialog.tsx`；失敗訊息在 `attention-failure-line.tsx`。下面的 Task 是當時的紀錄。
- 修訂（2026-12-25）：卡片詳情的決定列顯示完整回覆並可直接回覆（`AttentionItem.message`、`vibeflow:replyToTask`、
  `mailbox.unready`），通知類型與選擇題的判讀在 `progress.ts`。驗證見 `test/attention`、`test/progress`、`test/mailbox`、
  `test/master-cards` 與 e2e `waiting cards lead the board…`。
- 分支建議：從 `feat/taste-loop` 開 `feat/attention-queue`。品味循環的空狀態要呼叫 `taste.metrics()`，頁首也和 ⌄ 選單同一個檔案；
  若 #134 先 merge，改從 main 開。

**Goal：** 把所有「要你動手」的事集中到頂層頁「等你」，頁首減到 看板／任務詳情／等你／更多；任務詳情加決定列；看板把等你的卡置頂、已完成收成窄欄。

**Architecture：**

- 項目全由前端從現有狀態算出，不改 core、不動 store（spec 限制）。
- 純邏輯放 `renderer/lib/attention.ts`：輸入是已算好的資料（`CardState`、已讀紀錄、PR 留言），輸出排序後的項目。
  不 import `@/` 別名，才能照 `board-filter.ts` 的作法由 `test/*.test.mjs` 直接載入測試。
- 項目來源用登記表：每個來源是一個函式 `(snapshot) => AttentionItem[]`，加上種類 id 與排序位置。第一版登記三個內建來源；
  品味循環的兩種之後從 `renderer/lib/taste.ts` 登記（taste-loop Task 7）。
- 狀態由 `AttentionProvider`（React context）持有，home 提供一次；頁首、等你頁、決定列、看板、通知都讀同一份。
- 每一頁各自畫一份 `ViewTabs`（現況，`terminal-grid`、`inbox-view`、`kanban-board`、`board-columns`、`agent-crew-view`），
  所以頁首的改動集中在 `ViewTabs` 一個元件，靠 context 取得數字與「更多」選單內容，不改這五處的呼叫。

## 調查結果（和 spec 不一致或 spec 沒寫的地方）

| 發現 | 影響 |
|---|---|
| **PR 留言只在「被選中的卡」才會查。** `usePrPanel` 是每張卡各自一個 hook，只在 `resume-summary.tsx` 裡用；沒有全看板的來源。Spec 寫「PR 新留言來自既有的 PR 狀態查詢（每 60 秒）」，但這個查詢目前不涵蓋沒被選中的卡。 | 要新增一個看板層的輪詢（Task 2）。這是 plan 最大的新成本，見〈決定事項 A〉。 |
| `usePrPanel` 在查到 `no-pr` 之後就不再輪詢（「沒有 PR 時等人再問」），所以卡片之後才開的 PR 不會被發現。 | 看板層輪詢對 `no-pr` 要隔較長時間重查，否則 PR 一開就看不到留言。 |
| 「卡住」「已停下未讀」的判斷已分散在 `kanban-board.tsx:485`（`waitingOnPerson`）與 `workspace-task-rail.tsx:116–132`（計數）兩處，邏輯重複。 | Task 1 抽成 `attention.ts`，兩處改讀它，順便解決重複。 |
| 已停下未讀的「已讀」規則：選中那張卡就算看過（`kanban-board.tsx:455` 的 effect）；只在任務詳情頁時才記。 | 決定列的「已停下」不會出現（spec 已寫）；等你頁的「看這件」按下去切到任務詳情，同一個 effect 自然標成已讀，不需額外程式。 |
| 「下班派工」不只是一個按鈕：夜班進行中時是一顆狀態膠囊加「停止派工」（`autonomous.tsx` 的 `ReleaseControl`），`board` 的進行中數字也在上面。 | 收進選單後夜班進行中不好找，見〈決定事項 B〉。 |
| 通知 toast 的 `onOpen` 是 `openFromNotice`（`home.tsx:488`），現況開卡片或 Agent 頁。 | Task 6 改成先找佇列裡對應那張卡的項目。 |
| 視圖值 `BoardView` 的 `readViewUrl` 以白名單判斷（`view-persistence.ts` 的 `VIEWS`）。 | 加 `'queue'`，並多讀 `item` 參數。 |

## 決定事項（開工前請確認）

**A. PR 新留言的資料來源。** 三種做法：

1. 看板層輪詢：對「進行中、有分支、非 master」的卡，加上「已完成但 PR 還是 open」的卡，各自 60 秒查一次 `github:prPanel`（同時最多 2 個請求；
   分頁不可見時暫停；`no-pr` 的卡每 5 分鐘再查一次）。**（建議）** 成本是每張這類卡每分鐘一次 `gh`（core 已有快取與去重，我會在 Task 2 先量實際成本）。
2. 只輪詢被選中的卡（現況）：不用新增請求，但「等你」會漏掉沒選中的卡的留言，違反 AC-2。
3. 讓 core 主動推 `pr:commentsChanged` 事件：最準，但要改 core 與 store，違反 spec「不改 core」。

**B. 夜班進行中的控制。** 建議：夜班關著時，「下班派工 (N)」與「晨報」收進「更多」（照 spec）；夜班進行中時，把狀態膠囊（含「停止派工」）留在頁首右側，
因為這是一個會持續好幾個小時、需要隨時能停的狀態，不是一次性動作。選單內仍保留「晨報」。

**C. 品味項目登記介面的形狀。** 建議用單一登記函式 `registerAttentionSource({ kind, order, collect })`，`collect(snapshot)` 回傳項目；
動作用 `{ id, label, run(ctx) }`，`ctx` 帶 `openTerminal(taskId)`、`openDiff(taskId, file)`、`markSeen`。品味循環是第一個外部使用者，所以介面照它的兩種項目反推，不先設計沒人用的欄位。

## 檔案結構

**Create**

- `renderer/lib/attention.ts`：型別（`AttentionItem`、`AttentionAction`、`AttentionSource`）、三個內建來源、`collectAttention`（合併、排序）、`defer`（「稍後」重排）。純函式、無 React、無別名 import。
- `renderer/lib/use-pr-comments.ts`：看板層的 PR 留言輪詢（決定事項 A 的做法 1），回傳 `{ [taskId]: PrPanel | null }`。
- `renderer/lib/attention-context.tsx`：`AttentionProvider`、`useAttention()`：項目清單、數字、`markDone(itemKey)`、`defer(itemKey)`、背景送出狀態與重試。
- `renderer/components/attention-view.tsx`：「等你」頁（清單、單件內容、空狀態、`‹ ›`）。
- `renderer/components/attention-item-view.tsx`：單件的三層內容與按鈕列；等你頁與決定列共用。
- `renderer/components/decision-bar.tsx`：任務詳情的決定列（包 `attention-item-view` 的緊湊版）。
- `renderer/components/more-menu.tsx`：頁首「更多 ▾」選單。
- `test/attention.test.mjs`：`attention.ts` 的測試。

**Modify**

- `renderer/components/ui/view-tabs.tsx`：`BoardView` 加 `'queue'`；頁籤改成 看板／任務詳情／等你／更多；數字從 context 讀。
  拿掉 `AgentWaitingContext` 在頁籤上的徽章，改成交給 `more-menu`。
- `renderer/lib/view-persistence.ts`：`VIEWS` 加 `queue`；`readViewUrl`／`writeViewUrl` 帶 `item`；新增 `readDoneCollapsed`／`writeDoneCollapsed`。
- `renderer/pages/home.tsx`：提供 `AttentionProvider` 與更多選單的資料；渲染「等你」頁（照其他頁用 `hidden` 切換，不 unmount）；
  `openFromNotice` 改走佇列；`selectView` 認得 `queue`。
- `renderer/components/kanban-board.tsx`：`waitingOnPerson` 改讀 `useAttention()`；任務詳情上方插入決定列。
- `renderer/components/workspace-task-rail.tsx`：頂端「卡住 n／n 張未讀」改成「等你 n」，來源改讀 `useAttention()`。
- `renderer/components/board-columns.tsx`：進行中欄置頂等你的卡（顯示順序，不改儲存順序）、置頂卡 `draggable` 關掉、
  欄標題「進行中 n · m 張等你」、已完成窄欄（拖放目標照舊接收）。
- `renderer/components/app-header-actions.tsx`：右側只留 設定、新增任務（⌄ 選單照舊）。
- `renderer/components/autonomous.tsx`：`ReleaseControl` 拆成「夜班進行中膠囊」與「選單項目」兩個輸出（決定事項 B）。
- `renderer/components/resume-summary.tsx`：決定列放在它上方；PR chip 的未讀判斷改用共用的已讀紀錄（行為不變）。
- `docs/feature-map.md`：頂列、01、02、05 段改寫，新增「等你」段。
- `docs/features/taste-loop/plan.md`：Task 7、8 的前置條件改成「attention-queue 已合併，介面見該 plan」。
- `test/README.md`：新增 suite 一列；`e2e/web.e2e.mjs`：新增案例（見 Task 8）。

## Task 1：項目模型與排序（純邏輯）

**Files：** Create `renderer/lib/attention.ts`、`test/attention.test.mjs`；Modify `kanban-board.tsx`、`workspace-task-rail.tsx`（改讀共用邏輯）。

- [ ] **Step 1：先寫會失敗的測試**（`test/attention.test.mjs`）
  - 排序：卡住 → 已停下未讀 → PR 新留言（驗收與品味用假來源登記，驗證整體順序 1→5）。
  - 同種類舊的在前（依 `since`）。
  - 已停下：選中的卡不算；已讀紀錄 ≥ `at` 不算；`background`、`working`、`quota`、`handoff` 不算。
  - 卡住：`launchError`、等權限、狀態標成卡住三種原因各自有依據文字。
  - master 卡照常參與；只有進行中的卡產生卡住／已停下；Backlog、Done 的卡不產生。
  - PR 留言：未讀數、最新一則的留言者與第一行；已讀後消失；`seen.pr` 與目前 PR 號碼不同視為全部未讀（沿用 `isCommentUnread`）。
  - 一張卡多件事：各自一個項目；`topItemFor(taskId)` 回傳順序最前那件，`restCount` 是其餘件數。
  - 依據最多 3 項；`defer` 把一件移到最後且不改其他順序。
  - 登記一個外部來源後，它的項目依 `order` 排進去。
- [ ] **Step 2：實作** `attention.ts`；兩處既有重複邏輯改讀它。
  `card-state.ts` 用 `@/` 別名，`attention.ts` 不直接 import 它，改由呼叫端傳入每張卡的 `CardState`。
- [ ] **Step 3：驗證**：`node scripts/run-tests.mjs ./test/attention.test.mjs`、`npx tsc --noEmit -p renderer/tsconfig.json`、
  `npm test`（`ui-consistency` 會檢查新元件的 class）。
- [ ] **Step 4：Commit** `feat: derive the waiting-on-you items from card state`

## Task 2：PR 留言的看板層輪詢

**Files：** Create `renderer/lib/use-pr-comments.ts`；Modify `renderer/lib/seen-pr-comments.ts`（只加讀取用的 helper）。

- [ ] **Step 1：先量成本。** 在臨時 store 開 3 張有 PR 的卡，看 `github:prPanel` 一次的耗時與 core 是否已快取；把結果寫進本檔〈實作紀錄〉。
  若實測每次超過 2 秒，退回決定事項 A 的做法 2 並重新問使用者。
- [ ] **Step 2：實作** hook：對符合條件的卡輪詢（同時最多 2 個、分頁隱藏暫停、`no-pr` 每 5 分鐘重查、錯誤時保留上次結果），
  結果餵給 `collectAttention`。
- [ ] **Step 3：測試**：輪詢排程的決策（哪些卡該查、何時查）寫成純函式放 `attention.ts` 旁，由 `test/attention.test.mjs` 覆蓋；
  hook 本身靠 Task 8 的 e2e（假 `gh`）。
- [ ] **Step 4：Commit** `feat: poll PR comments for every running card`

## Task 3：頁首、更多選單、`queue` 頁的骨架

**Files：** Create `attention-context.tsx`、`more-menu.tsx`、`attention-view.tsx`（先做列表與空狀態）；
Modify `view-tabs.tsx`、`view-persistence.ts`、`home.tsx`、`app-header-actions.tsx`、`autonomous.tsx`。

- [ ] **Step 1：實作**
  - `ViewTabs` 四個頁籤；「等你」有項目時顯示琥珀數字；「更多」在目前頁是其中之一時顯示該頁名稱並標為目前。
  - 更多選單：收件匣、終端機、下班派工（含數字）、晨報；Agent 頁開啟時加 Agent（帶它的「在等你」數字，不算進等你）。
  - 夜班進行中的膠囊留在頁首右側（決定事項 B）。
  - 網址：`?view=queue&item=<種類>:<id>`；舊的 `view` 值全部保留（AC-1）。
  - `home.tsx` 加「等你」頁容器（`hidden` 切換，沿用 Agent 頁寫法）。
- [ ] **Step 2：驗證**：兩個 tsc、`npm test`、`npm run build:web -- --webpack`；用臨時 store 實際打開，逐項走 AC-1、AC-6、AC-12。
- [ ] **Step 3：Commit** `feat: add the waiting page and the header's more menu`

## Task 4：「等你」頁的單件內容與動作

**Files：** Create `attention-item-view.tsx`；Modify `attention-view.tsx`、`attention-context.tsx`。

- [ ] **Step 1：實作**
  - 三層：標題與按鈕、最多 3 項依據、第 3 層收在「依據」裡（內建三個來源沒有第 3 層，只留版位，品味來源之後使用）。
  - 動作：`打開終端機`（切任務詳情並選卡）、`看留言`（同上，並展開 PR chip）、`標成已讀`（呼叫 `markStopSeen`／`markPrCommentsSeen`）、`稍後`、`‹ ›`。
  - 在頁內完成：立刻換下一件；背景送出，送出前按鈕鎖住；失敗時通知列顯示原因與「重試」。
    內建三種的「完成」都是寫本機已讀紀錄（同步、不會失敗），所以失敗路徑只由外部來源（品味）觸發，這裡先用假來源測。
  - 正在看的那件被別處處理掉：換下一件，通知列一行「這件已在別處處理」。
  - `item` 網址參數的讀寫。
- [ ] **Step 2：驗證**：Task 1 的測試補「完成／稍後／被別處處理」案例；實際走 AC-2、AC-4、AC-5、AC-9。
- [ ] **Step 3：Commit** `feat: show one waiting item at a time with its actions`

## Task 5：任務詳情的決定列

**Files：** Create `decision-bar.tsx`；Modify `kanban-board.tsx`、`workspace-task-rail.tsx`、`resume-summary.tsx`。

- [ ] **Step 1：實作**
  - 決定列在 `ResumeSummary` 上方，只顯示該卡順序最前那件，右側「還有 n 件」→ 切到等你並篩到這張卡。
  - 動作是「打開終端機」時不顯示該按鈕。
  - 清單頂端計數改成「等你 n」，順序與佇列相同。
  - **終端機不能重新掛載（AC-11）：** 決定列放在終端機容器之外，只改容器高度；不改終端機的 React key 或父層結構。
- [ ] **Step 2：驗證**：實際在臨時 store 跑一張卡，讓它卡住後出現決定列、處理後消失，確認終端機內容與捲動位置不變（AC-3、AC-11）。
  e2e 增加「終端機輸出的某個標記字串在決定列出現與消失前後都還在」。
- [ ] **Step 3：Commit** `feat: add the decision bar above the terminal`

## Task 6：看板置頂、已完成窄欄、通知去處

**Files：** Modify `board-columns.tsx`、`view-persistence.ts`、`home.tsx`。

- [ ] **Step 1：實作**
  - 進行中欄：等你的卡顯示在最上面（依佇列順序），儲存順序不變；這些卡的把手 `draggable={false}`，拖別欄的路徑保留（用「更多」或選單換欄）。
    欄標題「進行中 n · m 張等你」；卡片底部狀態行用琥珀色寫原因。
  - 已完成欄預設窄欄（欄名、張數、「展開」）；拖放目標維持有效；展開與否存 `vibeflow:done-collapsed`（每個瀏覽器）。
  - 通知 toast：`openFromNotice` 先找佇列裡這張卡的項目，找到開「等你」並停在那件；找不到維持現況（AC-10）。
- [ ] **Step 2：驗證**：`test/board-moves.test.mjs`、`test/task-order.test.mjs` 不應變；新增 `test/attention.test.mjs` 的置頂排序案例（純函式 `pinWaiting`）。
  實際拖一張卡進窄欄，確認完成與清理與現況相同（AC-8）；處理完後卡片回原位（AC-7）。
- [ ] **Step 3：Commit** `feat: pin waiting cards and fold the done column`

## Task 7：登記介面與品味空狀態的版位

**Files：** Modify `attention.ts`、`attention-view.tsx`。

- [ ] **Step 1：實作**
  - `registerAttentionSource` 對外公開；`taste-loop` Task 7 的兩種項目走這裡（本 plan 不實作它們）。
  - 空狀態在「沒有等你的事」下方留一行：呼叫 `taste.metrics()`，`line` 是 null 就不顯示；有項目時不顯示。
- [ ] **Step 2：驗證**：測試「外部來源登記後依 `order` 排序」「來源丟例外時其他來源照常」；
  e2e：「空的等你不顯示品味行（沒有品味資料）」。
- [ ] **Step 3：Commit** `feat: let other features register waiting items`

## Task 8：e2e、文件、收尾

- [ ] e2e（`e2e/web.e2e.mjs`，用假 agent 與假 `gh`）：
  1. 卡住、已停下未讀、PR 有未讀留言各一張 → 等你數字 3、順序正確（AC-2）。
  2. 「打開終端機」→ 任務詳情、決定列、不顯示該按鈕（AC-3）。
  3. 「標成已讀」→ 換下一件、數字減 1（AC-4）；「稍後」→ 移到最後，重新整理後恢復（AC-5）。
  4. 清空後空狀態、無按鈕、頁籤無數字（AC-6）。
  5. 重新整理 `?view=queue&item=…`（AC-9）。
  6. 已完成欄預設窄欄、展開後重新整理仍展開（AC-8）。
- [ ] 文件：`docs/feature-map.md`、`docs/DESIGN.md`（若新增琥珀色用法）、`docs/README.md`（本 plan）、`test/README.md`、taste-loop plan 的前置條件。
- [ ] DoD：兩個 tsc、`npm test`、`npm run build:web -- --webpack`、`npm run test:e2e`、臨時 store 的 runtime 走過 AC-1 到 AC-12，測完刪除測試資料。
- [ ] 清掉本 plan 裡已經不成立的說明，把〈實作紀錄〉補上與計畫不同之處。

## 風險與回頭路

- **PR 輪詢的成本**（Task 2 Step 1 先量）。退路：做法 2，AC-2 的 PR 那一項改成只涵蓋被選中的卡，需要重新確認 spec。
- **置頂與拖曳**：`board-columns.tsx` 的拖放與排序邏輯（`aimInsert`、`dragging`）很綿密；置頂只改顯示清單，不碰儲存順序，
  並以 `board-order.ts` 的既有測試守住。
- **頁首動到五個頁面**：全部經過 `ViewTabs`，所以每個 Task 的驗證都要在五個頁面各看一次頁首（board、workspace、github、terminals、agents）。
- **和 #134 的相依**：這張卡從 `feat/taste-loop` 開；若 #134 的 review 要求改 `app-header-actions.tsx`，會衝突，merge 時以 attention-queue 為準重做 ⌄ 選單的位置。
- 不在本 plan 範圍：品味循環的兩種項目與驗收紀錄分頁（taste-loop Task 7、8 剩餘部分）、pipeline 關卡、TUI。

## 實作紀錄

分支 `feat/attention-queue`。

**和計畫不同的地方：**

- `attention.ts` 直接 import `card-state` 與已讀紀錄：測試的 resolver 認得 `@/` 別名，計畫裡「不 import 別名」的顧慮不成立。
- master 卡一開始被排除（沿用原本看板的規則），使用者 2026-12-16 確認照 spec 讓它參與卡住與已停下；已改回，任務清單也一併標示。
- 決定列的「還有 n 件」直接打開那張卡最前面的項目，沒有做「篩到這張卡」的篩選。
- 「看留言」對已完成的卡只會打開卡片的面板，不會展開 PR chip（PR chip 在進行中卡的接續摘要裡）。
- Task 2 的成本：core 的 `prPanel` 本來就有每張卡 30 秒快取與同時請求去重，所以看板層輪詢對選中的卡不會重複打 `gh`；
  沒有另外量實際耗時，只看了程式。
- 「下班派工」選單項在夜班進行中停用，停止鍵留在頁首。
- e2e 既有案例的導覽改走「更多」；開頁面時預設把已完成欄展開（`openPage`），另有一個案例驗證預設窄欄。

**驗證（實際執行）：** 兩個 tsc 乾淨、`npm test`（1069 項）、`npm run build:web -- --webpack`、`npm run test:e2e`（12 項，含新的「等你」案例：數字、排序、稍後、網址、決定列、標成已讀、空狀態、終端機不重新掛載、已完成欄窄欄與記憶）。
臨時 store 上看過頁首、更多選單、空狀態、已完成窄欄的畫面。

**沒驗：** PR 新留言在真實 `gh` 上的輪詢（單元測試與假資料覆蓋排程與項目，e2e 沒有）；點系統通知打開對應項目（AC-10）；夜班進行中的頁首膠囊；已完成欄展開後在窄視窗的版面；AC-12 的 Agent 數字只靠既有 e2e 的選單文字檢查。
