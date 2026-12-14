# Plan：終端機頁固定兩欄

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：spec.md 2026-12-14 已確認
- 更新日期：2026-12-14
- 確認紀錄：2026-12-14 使用者確認 Plan 並授權開始實作。

## 現有程式碼調查

- 終端機頁是 `renderer/components/terminal-grid.tsx`。它用 `QuadrantGrid`（`quadrant-grid.tsx`）排版，固定 `rowHeight={316}`，每個 Terminal 標題列有 `DragGrip`，版面變動時呼叫 `host.saveLayout('page', cells)`。
- 版面資料在 store 的 `terminalLayouts`（`packages/core/src/terminal-layout.ts` 的 `TerminalLayouts`）：`page` 是終端機頁，`workspace[taskId]` 是卡片工作區。
  - `store.ts` 的 `saveTerminal` 會把新 Terminal 放進 `page`（`placeInPage`，預設佔一整排）；`getTerminalLayouts` 用 `reconcilePage` 補上漏掉的；`setPageLayout` 給 `layout:set` 的 `page` scope 用；`migrateStore` 在沒有 `terminalLayouts` 時建一份。
  - `renderer/components/terminal-host.tsx` 對外提供 `pageCells`（再 `reconcilePage` 一次）和 `saveLayout`。
- 卡片工作區（`workspace-terminals.tsx`）用同一個 `QuadrantGrid` 和 `saveLayout(task.id, …)`，這次不動。
- 跳到某個 Terminal 已經有機制：`focusedSessionKey` 會讓 `terminal-grid.tsx` 捲到它並聚焦（卡片的「查看 Terminal」用的就是這個）。
- 測試：`test/terminal-layout.test.mjs` 測 `placeInPage`／`reconcilePage` 等純函式；`e2e/web.e2e.mjs` 約 1132–1176 行測終端機頁的尺寸（每排 316px、新 Terminal 佔整排）和跨組拖拉。TUI 沒有讀 `terminalLayouts`（grep 過 `packages/tui`）。

## 方案與取捨

### 方案 1：終端機頁不再用 QuadrantGrid（採用）

`terminal-grid.tsx` 改成單純的 CSS grid：`grid-cols-2`、每格固定高度 640px（兩個 316px 列加 8px 間距），依 `terminals` 陣列的順序（就是 `listTerminals()` 的開啟順序）排列。標題列拿掉 `DragGrip`。

- 好處：程式最少，順序只有一個來源，不需要版面資料。
- 窄畫面：spec 沒寫。現在新開的 Terminal 都佔整排，所以窄畫面不會擠；改成兩欄後，480px 寬時每個只剩約 220px。做法是容器寬度小於 640px 時改成一欄（Tailwind container query，頁面已經有 `@container`），寬度足夠時才兩欄。e2e 現在就有 480px 寬的檢查。

### 方案 2：保留 QuadrantGrid，只是鎖住拖拉（不採用）

要把每個 Terminal 固定成「縱向兩格」並禁止拖拉，等於在一個為拖拉設計的元件上加限制，還要繼續維護 `page` 版面資料。沒有好處。

### 版面資料的去留

- `TerminalLayouts.page` 移除，型別只剩 `workspace`。
- `migrateStore`：如果 `terminalLayouts` 還有 `page`，把它刪掉（可重複執行，依資料形狀判斷，不升 `STATE_VERSION`）。舊版程式讀到沒有 `page` 的 store 時，`reconcilePage(undefined, …)` 會重建一份，不會壞。
- `saveTerminal` 不再寫 `page`；`setPageLayout`、`placeInPage`、`removeFromPage`、`reconcilePage` 若只剩終端機頁使用就刪除（`removeFromPage` 等先 grep 確認）。
- `layout:set` 只接受卡片 id 當 scope；`'page'` 回 `INVALID_REQUEST`。`client.ts` 的 `setLayout` 簽名不變。

## 預計修改

| 檔案 | 改動 |
|---|---|
| `packages/core/src/terminal-layout.ts` | `TerminalLayouts` 移除 `page`；刪除只給終端機頁用的函式 |
| `packages/core/src/store.ts` | 遷移刪除 `page`；`saveTerminal`、`getTerminalLayouts` 不再處理 `page`；刪除 `setPageLayout` |
| `packages/core/src/service.ts` | `layout:set` 拿掉 `page` scope |
| `renderer/components/terminal-host.tsx` | 拿掉 `pageCells` |
| `renderer/components/terminal-grid.tsx` | 改成兩欄 grid，拿掉 `QuadrantGrid` 與 `DragGrip` |
| `test/terminal-layout.test.mjs`、`test/store-migration.test.mjs` | 刪除終端機頁版面的案例；加上遷移刪除 `page` 的案例 |
| `e2e/web.e2e.mjs` | 終端機頁尺寸改成「半寬、640px 高、兩個一排」；刪除跨組拖拉；加一段「關掉第一個，其餘往前補、沒有重新啟動」 |
| `packages/core/IPC_API_MAP.md`、`docs/feature-map.md`（04.1）、`test/README.md` | 同步說明 |

## 實作順序

1. Core：型別、遷移、`layout:set`、刪除函式。驗證：`npx tsc --noEmit -p tsconfig.json`、`terminal-layout`、`store-migration`、`service` 測試。
2. Renderer：`terminal-host.tsx`、`terminal-grid.tsx`。驗證：renderer tsc、`ui-consistency`。
3. E2E 與文件。驗證：`npm run build:web -- --webpack`、`npm run test:e2e`。

## 風險與依賴

- **契約變動**：`layout:set` 的 `page` scope 和 `VibeFlowState.terminalLayouts.page` 消失。使用端只有 Web UI 的 `terminal-host.tsx`／`terminal-grid.tsx` 和測試；TUI 不讀。
- **留存資料**：舊 store 的 `terminalLayouts.page` 由遷移刪除；降回舊版時舊版會自己重建，順序變成開啟順序。
- **終端機重新掛載**：關掉一個 Terminal 後其他的換位置，必須沿用 `TerminalSlot` 的 portal 機制，不能讓 xterm 重新掛載（AC-3）。
- **分岔 Terminal**：仍出現在終端機頁，排在開啟順序的位置。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
|---|---|---|
| 型別 | `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 測試 | `npm test` | AC-4、AC-5 |
| E2E | `npm run test:e2e` | AC-1、AC-2、AC-3、AC-5、AC-6 |
| 畫面 | 暫存 store 開三個 Terminal 和一個分岔，截圖確認排列；關掉第一個；用有舊 `page` 資料的 store 開啟 | AC-1 到 AC-4 |

## 待確認事項

- 無

## 實作與驗證紀錄

2026-12-14，branch `feat/agent-team`。

實作照方案 1：`terminal-grid.tsx` 改成 `grid-cols-1 @2xl:grid-cols-2`，每個 Terminal `h-[640px]`；`TerminalLayouts.page`、`placeInPage`、`removeFromPage`、`reconcilePage`、`setPageLayout` 刪除；`migrateStore` 把舊的 `terminalLayouts.page` 移除；`layout:set` 只接受卡片 id。窄畫面的門檻用 Tailwind 的 `@2xl`（42rem，672px），不是 plan 寫的 640px。

驗證：
- core 與 renderer tsc 無錯誤；`npm test` 883 個全過（新增舊 `page` 資料被移除的遷移測試；service 測試改成驗開啟順序與 `page` scope 被拒絕）。
- `npm run test:e2e` 7 個全過：三個 Terminal 都 640px 高、等寬，前兩個同一排、第三個在第二排左邊；沒有拖拉把手；1600px 與 480px 寬度下內容不截斷，480px 時一排一個；關掉第一個後其餘兩個同一排，session 沒有重啟。卡片工作區四象限的 e2e 照常通過。
- 實際 Web UI：成員 session 加兩個一般 Terminal 排成兩欄；關掉第一個後其餘往前補，xterm 還在。

沒驗：AC-6（跨 Terminal 拖曳選取文字）這次沒跑，相關程式沒改。
