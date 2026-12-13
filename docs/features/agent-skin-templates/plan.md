# Plan：Agent 頁造型的卡牌版面與自訂樣板

- 建立日期：2026-12-13
- 對應 [spec.md](spec.md)
- 狀態：依任務授權直接實作。

## 現況

- `packages/core/src/skins.ts`：造型 schema、驗證、資產轉 data URL、上傳與清理。未知欄位一律拒絕。
- `renderer/components/agent-crew/agent-crew-view.tsx`：`SeatCard`／`CaptainCard` 直接畫內容與按鈕。
- 主程式沒有 CSP；`X-Frame-Options` 只作用在伺服器回應，不影響 `srcdoc`。
- 造型資料夾是遞迴監看，新增的 HTML 檔不必改監看。

## 方案

### 隔離（安全邊界）

每個樣板用一個 `<iframe sandbox="allow-same-origin" srcdoc>`：

- 沒有 `allow-scripts`：任何腳本、事件屬性、meta refresh 都不會執行。
- `allow-same-origin` 只為了讓主程式用 `textContent` 填資料、切換狀態屬性（不必重載框，也不做字串拼接，任務標題無法注入標記）。
- 文件第一個元素是 CSP：`default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:`，擋掉所有網路請求。
- 框 `inert`、`aria-hidden`、`pointer-events: none`，裡面的連結點不到。

`validate` 的字串檢查是給作者的錯誤回報，不是安全邊界。

### 資料綁定

`[data-bind="key"]` 填文字（`avatar` 用在 `<img>` 填 `src`）；值為空時設 `hidden`；`[data-if="key"]` 整塊隱藏。
根元素帶 `data-status`／`data-kind`／`data-waiting` 與 CSS 變數 `--hp --running --limit --done --status-color --crew-*`。

### 內建卡牌

內建版面本身就是一份樣板（core 內的字串），與自訂樣板走同一條路徑；`skin init` 把它寫成 `card.html`。

## 修改檔案（依序）

| 步驟 | 檔案 | 內容 |
|---|---|---|
| 1 | `packages/core/src/skin-template.ts`（新增） | 綁定鍵清單、內建卡片樣板、`templateProblems`、`assetRefs`、`frameDocument`（CSP＋基底樣式）。純字串函式，renderer 可匯入。 |
| 1 | `packages/core/src/skins.ts` | `layout: card`、`card`、`scene.html` 的驗證與解析；樣板引用的圖片計入大小、不被上傳清理刪掉；`skin init` 寫 `card.html`。 |
| 1 | `packages/core/src/agent-crew.ts` | `contextShare`、`seatCardData`（填入樣板的值）。 |
| 2 | `packages/core/src/launch.ts` | `SKIN_GUIDE` 加樣板章節。 |
| 3 | `renderer/components/agent-crew/skin-frame.tsx`（新增） | 隔離框與綁定。 |
| 3 | `renderer/components/agent-crew/agent-crew-view.tsx` | 卡牌版面的席位／隊長卡、背景框。按鈕沿用現有元件。 |
| 4 | `builtin-skills/agent-skin/SKILL.md`、`docs/feature-map.md`、`docs/README.md`、`docs/features/agent-crew/spec.md`、`AGENTS.md`、`test/README.md` | 文件同步。 |
| 5 | 驗證 | 見下。 |
| 6 | `<storeDir>/skins/ptcg/skin.json` | `layout` 改 `card`（repo 外）。 |

## 風險

| 風險 | 處理 |
|---|---|
| 有人把 `allow-scripts` 加進框 | `ui-consistency` 加測試鎖住 sandbox 值與 CSP。 |
| 12 個框各帶 data URL 圖片，記憶體變大 | 沿用 5 MB 上限；框只在樣板或造型改變時重建。 |
| 跑中的舊版不認得新欄位 | 目前啟用的是預設造型，改 ptcg 不影響畫面；回報時說明需升級後才能套用。 |

## 驗證

| 檢查 | 對應 |
|---|---|
| `test/skins.test.mjs`、`test/skin-template.test.mjs`（新增）、`test/agent-crew.test.mjs` | AC-1、AC-3、AC-4、AC-6 |
| `npx tsc --noEmit -p tsconfig.json`、`-p renderer/tsconfig.json`、`npm test` | DoD |
| `npm run build:web`、`npm run test:e2e`（擴充 Agent 頁案例） | AC-2、AC-3、AC-4、AC-5 |
| 暫存 store 實際畫面截圖（內建卡牌＋自訂樣板） | AC-2、AC-3 |
| `skin validate ptcg`（用本分支 CLI） | AC-7 |

## 驗證結果

2026-12-13，Windows 11：

- `tsc`（core、renderer）通過；`npm test` 835 項：825 通過、10 略過、0 失敗；`build:web` 成功。
- `test:e2e`：Agent 頁案例通過（含卡牌版面、自訂樣板、框內腳本不執行、外部資源不送出）。另有 2 項失敗（「create, start, type, diff…」終端機等待逾時、「board cards close gaps…」拖曳），在乾淨的 `origin/main` worktree 同樣失敗。
- 隔離實測：以本機 listener 驗證，加上 CSP 時圖片、CSS `url()`、`@import`、字型、`<link>`、`<iframe>`、SVG、meta refresh、script 都沒有送出請求；不加 CSP 的對照組有送達。瀏覽器仍會回報「以 csp 失敗」的 request 事件。
- 以 ptcg 造型副本截圖檢查內建卡牌版面（備戰／戰鬥中／等待權限／已停止、寬與窄視窗）與一份自訂 `card.html`＋`scene.html`，console 無錯誤。
