# Plan：Agent 棲地

## 架構

```
packages/core/src/
  habitat-theme.ts      主題格式、限制、檢查（renderer-safe）        ← 合約
  habitat.ts            agent／狀態型別、HabitatApi（renderer-safe） ← 合約
  habitat-farm.ts, habitat-office.ts   內建主題（純資料）
  habitat-store.ts      habitat-state.json 與資料夾
  habitat-prompts.ts    agent 與設計者的提示詞、主題說明
  habitat-service.ts    session、handler、主題檔監看
renderer/lib/habitat/
  contract.ts           World／Stage／Engine 介面                     ← 合約
  world/                地面、物件、角色網格、材質（noise normal roughness subsurface）
  light/                天空、太陽、陰影、鏡面、粒子、後製（其餘 8 個面向）
  engine.ts, camera.ts, residents/   主迴圈、視角、角色行為與動畫、點選、標籤位置
renderer/components/habitat/   頁面
```

資料流：`theme.json` → core 檢查 → `habitat:changed`（revision 加一）→ 頁面 `readTheme` → `engine.setTheme`。
agent 狀態：session + `progress.ts` 的 activity → `HabitatStatus` → `engine.setResidents` 的 mood。

## Stories

| Story | 內容 | 負責的檔案 | 依賴 |
|---|---|---|---|
| [1](stories/1-core.md) | 狀態、session、API | `packages/core/src/habitat-{store,prompts,service}.ts`、handler 表、client、api、對應測試 | 合約 |
| [2](stories/2-world.md) | 物件、地形、材質 | `renderer/lib/habitat/world/` | 合約 |
| [3](stories/3-light.md) | 光線與後製 | `renderer/lib/habitat/light/` | 合約 |
| [4](stories/4-engine.md) | 引擎、視角、角色行為 | `renderer/lib/habitat/engine.ts`、`camera.ts`、`residents/` | 合約 |
| [5](stories/5-page.md) | 頁面與入口 | `renderer/components/habitat/`、`home.tsx` 等接線 | 合約 |
| [6](stories/6-themes.md) | 農場與辦公室 | `packages/core/src/habitat-{farm,office}.ts` | 合約，接著 2、3、4 |
| [7](stories/7-qa.md) | 整合與驗收 | `e2e/`、修正 | 1 至 6 |

Story 1 至 6 同時進行：彼此只透過標了「合約」的檔案溝通，檔案不重疊。
