# Plan：終端機四象限版面

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：2026-12-03 使用者確認整份 Spec
- 更新日期：2026-12-03
- 確認紀錄：2026-12-03 使用者確認整份 Plan，授權依計畫實作

跟 [分岔對話的 plan](../side-chat-fork/plan.md) 一起實作，兩份 plan 的階段編號是同一條順序。

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `packages/core/src/store.ts` | `VibeFlowState.terminals` 是 `StandaloneTerminalEntry[]`（`sessionKey`、`title`、`projectPath`、`taskId`），由 `saveTerminal` / `removeTerminals` 寫入。`migrateStore` 依欄位是否存在補預設值，不看版本號。 |
| `packages/core/src/service.ts` | `terminal:start` 依 sessionKey（`terminal_<uuid>`）建立或接回 shell；`teardownSession` 關 session 並呼叫 `removeTerminals`；`teardownTask` 在刪卡時關掉卡片所有的 session。 |
| `packages/core/src/tmux-backend.ts` | `start` 在 session 還活著、沒有 command 時接回，不重開。前端重新掛載終端機時不會殺掉 shell。 |
| `renderer/pages/home.tsx` | `view` 控制看板、工作區、終端機頁，切換時用 `hidden`，不卸載。`gridTerminals` 由前端建 sessionKey，再透過 `onStateChanged` 跟 `state.terminals` 同步（`withStoredTerminals`）。 |
| `renderer/components/terminal-grid.tsx` | 一到兩欄、每列 640px 的 CSS grid，每個窗格是 `StandaloneTerminal`，順序就是陣列順序，不能拖拉。 |
| `renderer/components/standalone-terminal.tsx` | 在 `useEffect` 動態載入 xterm，`ResizeObserver` 偵測大小變化後 `fit` 並送 `termResize`。卸載時 `dispose`。 |
| `renderer/components/task-workspace-panel.tsx` | 工作區中間只有一個 `TaskTerminal`（主線），工具列含標題、複製路徑、完成按鈕和動作選單。 |
| `renderer/lib/board-moves.ts`、看板卡片 | 拖拉用原生 HTML5，從卡片的握把開始拖。 |
| `test/core-boundary.test.mjs` | `RENDERER_SAFE` 列出 renderer 可以在執行時 import 的 core 模組，必須沒有 import。 |
| 實驗：xterm 搬移（2026-12-03） | 把 xterm 的容器 `appendChild` 到另一個大小不同的父元素後再呼叫 `fit`，行列數從 79×21 變成 46×14，40 行緩衝區保留，搬移前輸入但還沒送出的文字還在，鍵盤輸入正常。 |

## 方案與取捨

**版面資料放在 core，演算法寫成純函式。** 新增 `packages/core/src/terminal-layout.ts`，不 import 任何模組，加進 `RENDERER_SAFE`。core 和 renderer 用同一套規則放置、移動、移除和驗證，避免 core 補位時跟前端拖拉的結果不一致。

資料形狀：

```ts
type CellSpan = 'one' | 'row' | 'col' | 'all'   // row = 往右多佔一格，col = 往下多佔一格，all = 獨佔一組
interface LayoutCell { sessionKey: string; group: number; cell: 0 | 1 | 2 | 3; span: CellSpan }
interface TerminalLayouts { page: LayoutCell[]; workspace: Record<string, LayoutCell[]> }  // workspace 以 taskId 為 key，group 永遠是 0
```

格子編號：0 左上、1 右上、2 左下、3 右下。`row` 只能從 0、2 開始，`col` 只能從 0、1 開始。

**改位置不重新掛載。** 一個頁面的所有窗格放在同一個 CSS grid 裡，用 `gridRow` / `gridColumn` 決定位置（第 g 組佔第 2g+1、2g+2 列），React 的 key 和順序不變。拖拉只改 style，不會讓 xterm 重建。

**分岔在兩頁之間只有一個實體。** 新增 `TerminalHost`，掛在 `home.tsx`。它為每個 `StandaloneTerminal` 建一個固定的容器 div，用 portal 把終端機畫進去。兩頁的格子各放一個 `TerminalSlot`：目前看得到的那個 slot 用 `appendChild` 把容器搬進自己，另一個 slot 顯示佔位框。搬完觸發 `ResizeObserver`，沿用現有的 `fit` + `termResize`。portal 的 container 固定不變，所以 React 不會重新掛載。

替代方案是每頁各掛一個終端機，兩個都接同一個 session。spec 已經排除這個做法，因為 tmux 只有一組行列數，`node-pty` 也只有一條輸出。

**拖拉用原生 HTML5。** 每個窗格標題列有握把。每一格有一個放置區，相鄰兩格的交界有一個細長的放置區（每組 4 條交界）。不新增套件。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/terminal-layout.ts`（新增） | 純函式：`placeInPage`、`placeInWorkspace`（滿 4 個回傳 null）、`moveCell`（放到格子、交界、交換）、`removeKey`（移除後清掉空組、只剩主線時改成 `all`）、`validateLayout`、`pageLayoutFromTerminals`（舊資料轉換）。 | AC-2、AC-3、AC-4、AC-5、AC-7、AC-9 |
| `packages/core/src/store.ts` | `VibeFlowState.terminalLayouts`。`migrateStore` 欄位不存在時，用 `pageLayoutFromTerminals(terminals)` 建立 page 版面，workspace 為空物件。新增讀寫函式；`removeTerminals` 同時把 key 從兩種版面移除。 | AC-6、AC-9 |
| `packages/core/src/service.ts` | `terminal:start` 建立新的終端機時呼叫 `placeInPage`。新增 `layout:set`（參數 `{ scope: 'page' \| taskId, cells }`），用 `validateLayout` 驗證：sessionKey 必須存在、格子不重疊、workspace 最多 4 個。刪卡時刪掉它的 workspace 版面。每次寫入後發 `state:changed`。 | AC-4、AC-5、AC-6 |
| `packages/core/src/client.ts`、`renderer/lib/api.ts`、`packages/core/IPC_API_MAP.md` | `setTerminalLayout` 方法與 wrapper；更新 handler 對照表。 | AC-4 |
| `test/core-boundary.test.mjs` | `RENDERER_SAFE` 加 `terminal-layout.ts`。 | 工程品質 |
| `renderer/components/terminal-host.tsx`（新增） | `TerminalHost`、`TerminalSlot`、`useActiveSlot`：固定容器、portal、依目前頁面決定哪個 slot 持有容器。 | AC-8 |
| `renderer/components/quadrant-grid.tsx`（新增） | 共用的四象限 grid：依 `LayoutCell` 排位置、窗格標題列與握把、格子和交界的放置區、拖拉中的高亮。 | AC-4、AC-5 |
| `renderer/components/terminal-grid.tsx` | 改用 `QuadrantGrid` 和 `TerminalSlot`，每組高度維持 640px，可捲動。 | AC-7 |
| `renderer/components/task-workspace-panel.tsx` | 卡片有分岔時，中間改成 `QuadrantGrid`：主線 `TaskTerminal` 和分岔的 `TerminalSlot` 放在格子裡。主線的工具列當成它的標題列，加上握把。沒有分岔時維持原狀。顯示「已達 4 個」提示。 | AC-1、AC-2、AC-3 |
| `renderer/pages/home.tsx` | 掛上 `TerminalHost`，`gridTerminals` 改由 host 渲染；把目前頁面和選中的卡傳給 `useActiveSlot`。 | AC-8 |
| `test/terminal-layout.test.mjs`（新增） | 純函式的案例，見驗證計畫。 | AC-2 到 AC-7、AC-9 |
| `test/store-migration.test.mjs` | 舊 store 沒有 `terminalLayouts` 時的轉換。 | AC-9 |
| `test/service.test.mjs` | `layout:set` 的驗證與拒絕、關終端機和刪卡時清理版面。 | AC-6 |
| `e2e/web.e2e.mjs` | 終端機頁開 5 個終端機，確認出現第二組；拖拉交換位置；重新整理後版面不變。 | AC-4、AC-6、AC-7 |
| `docs/README.md`、`AGENTS.md` | 加入新文件；Architecture 段落補一行版面資料的位置與 `terminal-layout.ts` 的角色。 | 工程品質 |

## 實作順序

1. **版面核心**：`terminal-layout.ts`、store 欄位與 migration、`layout:set`、清理流程，以及對應測試。用 `npm test` 驗證。
2. （分岔 plan 的階段 2、3：分岔 handler、CLI、內建 skill。）
3. **終端機頁**：`TerminalHost`、`TerminalSlot`、`QuadrantGrid`，終端機頁改成四象限並支援拖拉。先在這一頁驗證拖拉、捲動和重新整理。
4. **工作區**：中間區改用 `QuadrantGrid`，主線進格子，分岔用 `TerminalSlot`，在工作區和終端機頁之間搬移。
5. **驗證**：跑完整 DoD，在瀏覽器實際操作。

## 風險與依賴

- `TaskTerminal` 的工具列和 xterm 是同一個元件，放進格子後寬度可能只有原本的一半。工具列需要在窄寬度時收合，`task-workspace-panel.tsx` 已經有一個寬度下限（行 139 的常數），會一併檢查。
- 多個瀏覽器分頁同時拖拉時，後寫的版面會蓋掉先寫的。core 只驗證格式，不合併。對單人使用的本機工具來說可以接受。
- 搬移容器時如果 slot 還沒有實際大小（頁面 `hidden`），`fit` 會算出 0。只在 slot 可見時才搬，並沿用 `standalone-terminal.tsx` 等待版面的做法。
- `ui-consistency` 測試會檢查新按鈕和圓角，新元件要沿用既有的 `IconButton` 與 radius 等級。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| 型別（core） | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| 型別（renderer） | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元測試 | `npm test`（含新的 `test/terminal-layout.test.mjs`：第一個分岔變左右兩半、第 2 和第 3 個分岔補位、第 4 個回傳 null、交換、放到交界、不合法的交界被拒、移除後清空組、只剩主線改成 `all`、舊資料轉換） | AC-2、AC-3、AC-4、AC-5、AC-7、AC-9 |
| 建置 | `npm run build:web` | 工程品質 |
| E2E | `npm run test:e2e` | AC-4、AC-6、AC-7 |
| 瀏覽器實測 | `npm start -- --store-path <tmp> --no-open --port 47831`（設定 `workstationPath` 為暫存目錄），用 `visual-parity` 截圖：只有主線的工作區、一到三個分岔的工作區、拖拉交換、佔兩格、終端機頁兩組、重新整理後。 | AC-1 到 AC-8 |
| 切頁保留輸入 | 在分岔窗格輸入一段文字不送出，切到終端機頁再切回來，文字還在；從 host log 確認該 session 只呼叫過一次 `pty:start`。 | AC-8 |

## 待確認事項

- 無

## 實作與驗證紀錄

2026-12-03 實作完成。

- 完成內容：`packages/core/src/terminal-layout.ts`、store 的 `terminalLayouts` 與 migration、`layout:set`；renderer 新增 `terminal-host.tsx`（單一實體加 portal，由目前看得到的 slot 接手容器）、`quadrant-grid.tsx`（格子與交界放置區、原生拖拉）、`workspace-terminals.tsx`；終端機頁和工作區都改成四象限。
- 與 plan 的差異：工作區提示依實際情況顯示「已達 4 個，N 個分岔只在終端機頁」或「N 個分岔只在終端機頁」（關掉分岔後有空位，但沒放進工作區的分岔不會自動搬進來）。
- 檢查結果：`npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` 無錯誤；`npm test` 770 個全過；`npm run build:web` 成功；`npm run test:e2e` 5 個全過（終端機頁的斷言改成四象限的尺寸，並加上拖拉交換的檢查）。
- 瀏覽器實測（暫存 store）：終端機頁開 5 個時第 5 個進入第二組；拖拉交換與佔兩格都能保存，xterm 不重建；重新整理後版面與終端機內容都還在；工作區第一個分岔分成左右兩半，第 2、3 個依序補位，第 4 個只在終端機頁並顯示提示；拖拉主線交換位置；關到只剩主線時主線佔滿；分岔在工作區與終端機頁之間切換時是同一個 xterm 實體，尺寸跟著重算；重新整理後工作區版面還在。
- 未驗證：AC-8 的「未送出的輸入保留」只用 xterm 實體不變間接確認（session 停在 Claude 的資料夾信任提示，沒有輸入框可以打字），沒有從 host log 計算 `pty:start` 次數。拖拉用合成的 DragEvent 驅動，沒有用真的滑鼠拖。
- 已知限制：窄寬度（約 480px）時仍是兩欄，舊版會改成單欄；主線工具列在四分之一格裡會很擠。
