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
