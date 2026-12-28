# Plan：頁首額度速覽

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：spec.md 2026-12-17 確認紀錄
- 更新日期：2026-12-17
- 確認紀錄：2026-12-17 使用者事先說明 Spec 確認後直接寫 Plan 並實作；改動只在前端，沒有 API 或資料形狀變動。

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `packages/core/src/service.ts` | `usage:planSnapshot`、`usage:codexSnapshot` 仍在，前端目前沒有使用 |
| `renderer/lib/api.ts` | `getPlanUsage`、`getCodexUsage` wrapper 仍在 |
| `renderer/components/app-header-actions.tsx` | 每個 view 頁首右側都用 `AppHeaderActions`（看板、工作區、Issues & PRs、收件匣、白板，共 5 處），而且這些頁面同時掛載、用 `hidden` 切換。`NewTaskMenu` 是現成的下拉寫法 |
| `renderer/lib/card-state.ts` | `ago()` 產生「N 分鐘前」 |
| git `68b6a26^:renderer/components/agent-crew/crew-dashboard.tsx` | 已移除的方案用量 widget：輪詢 hook、`untilReset`、額度條與各狀態文案 |

## 方案與取捨

新增 `renderer/components/usage-glance.tsx`，放進 `AppHeaderActions` 的設定按鈕左邊。

因為 5 個頁首同時掛載，各自輪詢會讓每分鐘查 5 次。改成檔案層級的單一 store：第一個訂閱者開始輪詢，最後一個離開就停，元件用 `useSyncExternalStore` 讀。這樣不論掛幾個按鈕，都只有一組查詢。

面板沿用舊 widget 的額度條與文案，額度條顏色改用 `bg-primary`，因為舊的 `--crew-accent` 已隨 Agent 頁移除。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `renderer/components/usage-glance.tsx`（新增） | 共用輪詢 store、頁首按鈕、面板 | AC-1～AC-5 |
| `renderer/components/app-header-actions.tsx` | 設定按鈕左邊放 `UsageGlance` | AC-1 |
| `e2e/web.e2e.mjs` | 頁首有額度按鈕，點開看到兩區 | AC-1 |
| `docs/feature-map.md`、`docs/README.md` | 新入口與新文件 | 工程品質 |

## 實作順序

1. 元件與頁首，跑 renderer typecheck、`npm test`、`npm run build:web`。
2. 實際 Web UI 驗收：暫存 store 開 host，各頁面檢查按鈕與面板，截圖。
3. e2e 與文件。

## 風險與依賴

- Codex 查詢會啟動 `codex app-server`；host 端已有 30 秒快取，前端單一輪詢每 60 秒一次。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| renderer typecheck | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 測試（含 ui-consistency） | `npm test` | 工程品質 |
| Web UI build | `npm run build:web` | 工程品質 |
| e2e | `npm run test:e2e` | AC-1 |
| 實機 | 暫存 store 開 host，切換各頁面看按鈕；點開看兩區額度；切到別的分頁再切回 | AC-1～AC-5 |

## 待確認事項

- 無

## 實作與驗證紀錄

2026-12-17

- `npx tsc --noEmit -p renderer/tsconfig.json`：通過。
- `npm test`：982 項全數通過（含 ui-consistency）。
- `npm run build:web`：成功。
- `npm run test:e2e`：10 項全數通過，主流程新增「頁首額度按鈕開面板、兩區都在、Esc 關閉」。
- 實機（暫存 store，port 47831）：看板頁首顯示「Claude 20% Codex 74%」；面板兩區都有 5 小時與每週額度條、更新時間與重置倒數；Esc 關閉後焦點回到按鈕；白板頁首也有按鈕。頁面上同時有 4 個額度按鈕；共用一組輪詢是設計如此，沒有實際量測請求次數。
- 未驗證：375 寬度下頁首本來就放不下（設定與新增任務按鈕原本就被擠出畫面），額度按鈕讓它更寬；這是既有問題，本次未處理。768／1440 寬度沒有逐一截圖。

## 2026-12-18 修訂：頁首改顯示 5 小時圓餅

- 對應 Spec 修訂：spec.md 2026-12-18 確認紀錄。
- 資料：Claude（`plan-usage.ts` 的 `five_hour`）與 Codex（`codex-usage.ts` 的 300 分鐘區間）都已提供 `fiveHour`，可能為 null。不用動 core 或 handler，只改前端。
- 做法：`usage-glance.tsx` 的按鈕拿掉量表圖示和百分比文字，改成兩格（`border-l` 分隔），每格「名稱 + 16px SVG 圓餅」。圓餅用 `pathLength=100` 的圓弧，填滿長度 = 5 小時剩餘 %，底圈 `stroke-muted-foreground/30`（`stroke-muted` 在按鈕 hover 底色上會看不見），填色 `stroke-primary`，任一區間剩餘 < 10% 時 `stroke-destructive`。
- 提示：原生 `title` 要等約一秒，改成每格自己的 CSS 小提示（`group-hover` 顯示；鍵盤使用者靠按鈕名稱），內容只講該 CLI；面板開著時不顯示。按鈕的 `aria-label` 帶兩個 CLI 的完整文字，小提示對螢幕閱讀器隱藏，避免重複。
- 識別色（使用者同日追加）：Claude 用 `tag-orange`、Codex 用 `tag-teal`，寫在 `AGENTS` 的 `tone`。避開 `primary` 藍，因為它在介面上代表一般操作。頁首圓餅填色、面板該區（`rounded-md border border-l-4` + `/5` 淡底）、標題圓點、額度條都用它；文字內容不改。

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `renderer/components/usage-glance.tsx` | 按鈕改兩格圓餅與小提示；面板兩區改成各自的識別色框 | AC-2、AC-4、AC-6、AC-7 |
| `e2e/web.e2e.mjs` | 按鈕有 Claude、Codex 兩格，各自的小提示只講自己 | AC-6 |
| `docs/feature-map.md` | 入口描述改成 5 小時圓餅 | 工程品質 |

驗證：兩個 tsc、`npm test`、`npm run build:web`、`npm run test:e2e`，暫存 store 開 host 實際看頁首、hover 兩格、點開面板。

### 實作與驗證紀錄（2026-12-18）

- `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`：通過。
- `npm test`：992 項全數通過（含 ui-consistency）。
- `npm run build:web`：成功。
- `npm run test:e2e`：11 項全數通過；主流程新增「hover Claude、Codex 兩格，各自的小提示只講自己的 CLI」。
- 實機（暫存 store，port 47831，1280×800）：頁首顯示「Claude ◯ | Codex ●」兩格；當時 Claude 快照只有 `seven_day`、沒有 `five_hour`，Claude 圓餅只剩底色圈，提示寫「Claude Code 沒有進行中的 5 小時區間 · 每週剩 26%」；Codex 提示「Codex 5 小時剩 100% · 每週剩 72%」，圓餅全滿；點開面板文字與先前相同，Esc 關閉。
- 追加識別色後重跑：兩個 tsc 通過、`npm test` 992 項通過、`npm run test:e2e` 11 項通過。實機面板 Claude Code 區是橘色左條與淡橘底、Codex 區是青綠色左條與淡青綠底，額度條與標題圓點同色；頁首 Codex 圓餅為青綠色。
- 未驗證：識別色沒有加進 e2e 斷言（只是 class）；部分填滿（例如剩 64%）與警示色沒在實機看到，當時的真實資料沒有這種值；375／768 寬度沒有截圖。

## 2026-12-28 修訂：Claude 用量改為主動查詢

- 對應 Spec 修訂：spec.md 2026-12-28 確認紀錄，AC-4、AC-8。
- Codex 原本就是每 60 秒經 App Server 即時查詢，不用改。延遲只在 Claude：它只讀 status line 寫的快照。
- 做法：新增 `packages/core/src/claude-usage.ts`，對 `claude -p`（stream-json）送 `get_usage` 控制請求。啟動時帶 `disableAllHooks`、`--strict-mcp-config`、`--no-session-persistence`，因為它會定時執行，不能每次都跑使用者的 hooks 與 MCP server。
- 不直接打 `/api/oauth/usage`：那需要讀使用者的 OAuth token；交給 CLI 處理登入與更新 token。

### 實作與驗證紀錄（2026-12-28）

- 兩個 tsc 通過；`npm test` 1434 項，1433 通過、1 略過；`npm run build:web` 成功。
- 實機（暫存 store 與 HOME、沒有快照檔、用假的 `claude` 回答 `get_usage`）：面板顯示 5 小時剩 64%、每週剩 28% 與「剛剛更新」；CLI 收到的只有控制請求，暫存目錄有清掉。
- 用真的 Claude Code 2.1.358 確認：這組參數不觸發 SessionStart／SessionEnd hooks 與 MCP server；回應的 `total_cost_usd` 為 0、`model_usage` 為空。
- `npm run test:e2e`：17 項全數通過。
- 未驗證：沒有訂閱帳號可用，真實帳號的 `rate_limits` 內容只對照 Agent SDK 0.3.358 的型別。
