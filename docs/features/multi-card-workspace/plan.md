# Plan：多卡工作區

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：spec.md 2026-12-04 版，使用者於 2026-12-04 確認整份 Spec。
- 更新日期：2026-12-04
- 確認紀錄：2026-12-04 使用者確認整份 Plan，授權依計畫實作。

## 現有程式碼調查

| 檔案或專案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `renderer/components/kanban-board.tsx` | 工作區頁。`mounted` 記錄開過的卡，每張卡一個 `WorkspaceSurface`（key = task id）包著 `TaskWorkspacePanel`，都是 `<main>` 底下的兄弟節點，沒選中的用 hidden 藏起來，所以 PTY 在切換卡片時不會斷。選中卡片的 effect 會在 session 存在時 `armLaunch(task, { resume: true })`，只對被選中的卡做。 |
| `renderer/components/task-workspace-panel.tsx` | 一張卡的工作區：`WorkspaceTerminals`（主線加分岔）和 inspector（`docked` 或 `rail`，寬度存在 CSS 變數與 localStorage）。主線 `TaskTerminal` 直接 render 在 `WorkspaceTerminals` 的 `QuadrantGrid` 裡。artifacts 與 diff 每 3 秒輪詢一次，每個已掛載的面板都會跑。 |
| `renderer/components/workspace-terminals.tsx`、`quadrant-grid.tsx` | 一張卡的四象限（主線加分岔），用 `LayoutCell`（cell、span）與原生 HTML5 拖拉。 |
| `renderer/components/terminal-host.tsx` | 分岔與一般終端機各自 render 一次，透過 `createPortal` 放進獨立的 container，由目前可見頁面的 `TerminalSlot` 用 `appendChild` 接走，所以 session 只接一次。`activeSurface` 只能有一個值（`'terminals'` 或 `workspace:<taskId>`）。 |
| `renderer/pages/home.tsx:360` | `activeTerminalSurface` 依 view 和選中的卡算出單一 surface。 |
| `packages/core/src/terminal-layout.ts` | 純函式、不 import 任何東西，renderer 透過 `renderer/lib/terminal-layout.ts` 重新 export。`test/core-boundary.test.mjs:76` 的 `RENDERER_SAFE` 列出 renderer 可以在執行期 import 的 core 模組。 |
| `packages/core/src/store.ts` | `terminalLayouts` 由 `migrateStore` 依欄位補預設值，`getTerminalLayouts()` 讀取時和現存終端機對齊。`AppSettings` 的新欄位不需 migration，缺值就用預設。 |
| `packages/core/src/service.ts` | `layout:set` 驗證 payload 後寫入並 emit `state:changed`，是新 handler 可以照抄的模式。`vibeflow:setSettings` 收部分設定並合併。 |
| `renderer/components/workspace-task-rail.tsx` | 進行中卡片的列表，`orderRunning` 把 master 的 slave 排在 master 下面，點卡片呼叫 `onSelect`。 |
| `renderer/components/settings-dialog.tsx`、`settings-nav.tsx` | 設定分類（一般、外觀、通知…），每類一個 nav 項目。 |
| `renderer/lib/card-state.ts` | 卡片狀態（running、stuck、quota、stopped）的唯一判斷來源，頂端提示從這裡取。 |
| `test/terminal-layout.test.mjs`、`test/store-migration.test.mjs`、`test/service.test.mjs` | 版面純函式、migration、handler 的既有測試，新測試照這些寫。 |

## 方案與取捨

### 1. 切換模式時不重新掛載任何終端機

這是整個方案的關鍵。React 換父節點就會 unmount，`TaskTerminal` unmount 會斷開 PTY，畫面和未送出的輸入都會不見。做法有兩層：

- **面板層**：兩種模式都 render 同一份 `WorkspaceSurface` 清單，在同一個 `<main>` 底下、同樣的 key，只換樣式。單卡模式維持現在的 hidden／顯示；多卡模式把 `<main>` 變成可捲動的 CSS grid，每個 `WorkspaceSurface` 用 `grid-row`／`grid-column` 放到它的組和格子。組標題也是同一個 grid 裡的兄弟節點，key 不會跟卡片重複。
- **主線終端機層**：`TaskWorkspacePanel` 把 `TaskTerminal` render 進自己持有的一個 container（`createPortal`），單卡模式的 `QuadrantGrid` 格子和多卡模式的窗格都只是接走這個 container 的 slot。做法跟 `terminal-host.tsx` 處理分岔一樣，但只在面板內部，不需要把 `TaskTerminal` 的十幾個 props 搬到 host。

替代方案是把主線終端機也交給 `TerminalHostProvider` 管。它要把 launch、resume、provision 等狀態從 kanban-board 搬進 host，改動面大，所以不採用。

### 2. 多卡版面的資料

新的頂層欄位 `workspaceGrid`，不碰 `terminalLayouts`：

```ts
interface WorkspaceGrid {
  order: string[]                 // 進行中卡片的 task id，顯示順序
  groups: (GridPreset | null)[]   // 第 i 組的版面，null 或缺值 = 自動
}
type GridPreset = 'full' | 'lr' | 'tb' | 'l1r2' | 'r1l2' | 't1b2' | 'b1t2' | 'quad'
```

- 不沿用看板 In Progress 欄的順序。卡片進入進行中時會被放到那一欄的最前面，Spec 要求的是排到最後面，而且列表會把 slave 排在 master 下面，兩者都對不上。
- 讀取時對齊：`getWorkspaceGrid()` 去掉已不在進行中的 id（後面的卡自然往前補），把新的進行中卡片依列表順序加到最後，並把 `groups` 截到實際組數。跟 `getTerminalLayouts()` 一樣在讀取時算，所以卡片完成、拖回待辦、刪除都不需要額外 hook。
- 分組、套用版面、靠左等操作寫成純函式，放在新的 `packages/core/src/workspace-grid.ts`（不 import 任何東西，加進 `RENDERER_SAFE`）。renderer 算出下一個狀態，送 `workspaceGrid:set`，core 驗證後保存。這跟 `layout:set` 的分工相同。

### 3. 開關

`AppSettings.experimental?: { multiCardWorkspace?: boolean }`，缺值為 false，走既有的 `vibeflow:setSettings`，不需要 migration。設定頁新增「實驗功能」分類，工作區頂端放「單卡／多卡」切換鈕，兩者寫同一個值。

### 4. 同時有多個 active surface

`TerminalHostProvider` 的 `activeSurface` 改成 `activeSurfaces: ReadonlySet<TerminalSurface>`。單卡模式只有一個，跟現在相同；多卡模式包含所有進行中卡片的 `workspace:<id>`。一個分岔同時只會顯示在一個 slot（多卡模式每格只顯示一個選中的終端機），所以不會兩個 slot 搶同一個 container。

### 5. 多卡模式的面板

`TaskWorkspacePanel` 加 `variant: 'single' | 'pane'`，以及 pane 用的 `dockInspector`、`dragHandle`、`layoutMenu` 等 props。

- pane 的工具列沿用 `TaskTerminal` 的 toolbar（標題、id、完成、更多動作），在完成左邊加版面選單按鈕。
- 終端機區不用 `QuadrantGrid`。有分岔時在狀態列加「主線｜分岔 N」分頁，顯示選中的那一個（主線 slot 或 `TerminalSlot`）。選中的分頁只存在 renderer 的 state，不保存。
- inspector：`dockInspector` 為 true（這組只有一格）時沿用 docked 版面；否則一律是窗格內的 icon rail 加抽屜，不讀全域的 `InspectorMode`，也不改寫它，單卡模式的偏好不受影響。
- 每張卡開了哪個 inspector 分頁，沿用面板自己的 state。

### 6. 掛載與自動 resume

多卡模式下，所有進行中卡片都要掛載。把「選中卡片時，session 存在就 resume」的 effect 改成對每一張新掛載的卡執行一次，單卡模式的行為不變。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/workspace-grid.ts`（新增） | `GridPreset`、preset 的格子定義、`groupCards(order, groups)`（依每組容量分組，自動組最多 4 張）、`reconcileGrid(grid, runningIds)`、`applyPreset`、`moveToHalf`、`applyToAll`、`resetAuto`、`swapCards`、`gridProblem`（驗證用）。純函式，不 import。 | AC-2～AC-6 |
| `packages/core/src/store.ts` | `VibeFlowState.workspaceGrid`；`migrateStore` 依欄位補 `{ order: [], groups: [] }`；`getWorkspaceGrid()`、`setWorkspaceGrid()`；`getState()` 回傳對齊後的值；`AppSettings.experimental`。 | AC-3、AC-9、AC-11 |
| `packages/core/src/service.ts` | `workspaceGrid:set` handler：驗證 order 只含進行中卡片、不重複，groups 只含合法 preset，寫入後 emit `state:changed`。 | AC-9 |
| `packages/core/src/client.ts`、`renderer/lib/api.ts` | `setWorkspaceGrid` 方法與 wrapper（bridge 不存在時回傳 null）。 | AC-9 |
| `packages/core/IPC_API_MAP.md` | 記錄新 channel。 | 工程品質 |
| `renderer/lib/workspace-grid.ts`（新增） | 重新 export core 的 `workspace-grid.ts`，同 `renderer/lib/terminal-layout.ts`。 | — |
| `test/core-boundary.test.mjs` | `RENDERER_SAFE` 加 `workspace-grid.ts`。 | 工程品質 |
| `renderer/components/terminal-host.tsx`、`renderer/pages/home.tsx` | `activeSurface` 改為 `activeSurfaces` 集合，多卡模式包含所有進行中卡片的 surface。 | AC-8 |
| `renderer/components/kanban-board.tsx` | 讀開關；多卡模式掛載所有進行中卡片、各自自動 resume；`<main>` 依模式切換成捲動 grid；組標題、空狀態、頂端提示；捲動到某張卡；拖拉交換與邊緣自動捲動；頂端「單卡／多卡」切換鈕。 | AC-1～AC-3、AC-6、AC-10 |
| `renderer/components/task-workspace-panel.tsx` | 主線 `TaskTerminal` 改成 render 進面板自己的 container；`variant: 'pane'`：分岔分頁、窗格內 inspector、版面選單按鈕、拖拉把手。`variant: 'single'` 的外觀與行為不變。 | AC-1、AC-7、AC-8 |
| `renderer/components/workspace-terminals.tsx` | 主線格子改用 slot 接走面板的 container。 | AC-1、AC-8 |
| `renderer/components/layout-menu.tsx`（新增） | 版面選單：移動與調整大小四個、填充與排列四個、套用到所有組、恢復自動版面。目前的版面標示出來，可用鍵盤操作，Esc 關閉。 | AC-4、AC-5 |
| `renderer/components/workspace-task-rail.tsx` | 多卡模式顯示每張卡的位置（例如「2·左」），點卡片改成捲過去並把焦點移到那一格。 | AC-10 |
| `renderer/components/settings-nav.tsx`、`settings-dialog.tsx` | 新分類「實驗功能」，內含「多卡工作區」開關與一行說明。 | AC-1、AC-11 |
| `test/workspace-grid.test.mjs`（新增） | 分組、對齊（補位、新卡加到最後、截掉多餘的組設定）、各種 preset、靠左等四種移動、套用到所有組、交換、驗證。 | AC-2～AC-6 |
| `test/store-migration.test.mjs`、`test/service.test.mjs` | 舊 store 補欄位；`workspaceGrid:set` 的驗證與寫入；卡片離開進行中後讀到補位結果。 | AC-3、AC-9、AC-11 |
| `e2e/web.e2e.mjs` | 打開開關、多卡模式顯示多張卡、切回單卡模式、重新整理後保留。 | AC-1、AC-2、AC-9 |
| `test/README.md`、`docs/README.md`、`AGENTS.md` | 新測試檔、文件索引、架構段落補一行 `workspaceGrid` 與開關的位置。 | 工程品質 |

## 實作順序

1. **core 資料與規則**：`workspace-grid.ts`、store 欄位與 migration、`workspaceGrid:set`、client 方法與 api wrapper、單元測試。驗證：core typecheck、`npm test`。
2. **主線終端機改走 portal**（單卡模式行為不變）：`TaskWorkspacePanel` 的 container、`WorkspaceTerminals` 的 slot。驗證：renderer typecheck、`npm run build:web`，在單卡模式拖動主線和分岔、切換卡片，終端機內容與未送出輸入都在。
3. **開關與 active surface 集合**：設定頁分類、`activeSurfaces`、頂端切換鈕（多卡模式先只顯示一般 grid 的骨架）。驗證：開關持久化、單卡模式不變。
4. **多卡 grid**：`<main>` 的 grid 版面、組標題、掛載全部進行中卡片、自動 resume、`variant: 'pane'` 的窗格（工具列、分岔分頁、窗格內 inspector）。驗證：AC-2、AC-3、AC-7、AC-8。
5. **版面選單與拖拉**：`layout-menu.tsx`、交換、自動捲動。驗證：AC-4～AC-6。
6. **列表與頂端提示**：位置標示、捲動、看不到的卡等你處理時的提示。驗證：AC-10。
7. **E2E 與文件**：`e2e/web.e2e.mjs`、README／AGENTS 更新，跑完整 DoD。

每個階段完成就 commit 一次。

## 風險與依賴

- **很多終端機同時顯示**：多卡模式會同時掛載所有進行中卡片的 xterm，以及它們各自的 artifacts／diff 輪詢（每 3 秒）。卡片多時，可能拖慢畫面和 git。處理方式是只讓窗格在畫面內的卡輪詢（用 IntersectionObserver），畫面外的卡停止輪詢，xterm 照常接收輸出。實作後以 8 張卡實測，記錄結果。
- **xterm 換父節點後的尺寸**：terminal-quadrants 已經驗證分岔換父節點可以正常重繪。主線改走 portal 後要再確認一次，特別是從單卡（大）切到多卡（小）時 tmux 的行列數。
- **自動 resume 一次觸發多張卡**：打開多卡模式時，所有曾跑過的進行中卡片會一起 resume。這跟現在逐張點開的結果相同，只是時間點集中。用既有的 `termSessionExists` 判斷，不會啟動新的 run。
- **列表順序和多卡順序不同**：列表照看板順序（slave 在 master 下面），多卡照 `workspaceGrid.order`。列表上標出位置，避免使用者以為兩者一致。
- **docked inspector 寬度**：一組只有一格時沿用 docked 版面，寬度變數是全域共用的，跟單卡模式一起調整。這是可接受的副作用。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| core 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元測試 | `npm test`（含新的 `test/workspace-grid.test.mjs`、`ui-consistency`、`core-boundary`） | AC-2～AC-6、AC-9、AC-11 |
| 建置 | `npm run build:web` | 工程品質 |
| E2E | `npm run test:e2e` | AC-1、AC-2、AC-9 |
| 單卡模式不變 | 用拋棄式 `--store-path` 啟動 host，開關關閉，對照改版前截圖 | AC-1 |
| 多卡版面與補位 | 建 6 張進行中卡片，打開開關，確認兩組；完成第 2 張，確認補位 | AC-2、AC-3 |
| 版面選單與拖拉 | 依 AC-4、AC-5、AC-6 操作並截圖 | AC-4～AC-6 |
| 窗格內 inspector | 在某格打開 Git diff，確認其他格沒被遮住 | AC-7 |
| 終端機不重開 | 在分岔分頁輸入文字不送出，切換模式；在 host log 確認該 session 只有一次 `pty:start` | AC-8 |
| 重新整理 | 重新整理後檢查模式、順序、各組版面與單卡模式的四象限 | AC-9 |
| 頂端提示 | 讓畫面外的卡停在權限提示，點提示確認捲過去 | AC-10 |
| 舊 store | 用沒有 `workspaceGrid` 的 store 啟動 | AC-11 |

測試卡片用 `vibeflow task create --store-path <tmp>` 建立，store 的 `workstationPath` 設在暫存資料夾。

## 待確認事項

- 無

## 實作與驗證紀錄

尚未實作。
