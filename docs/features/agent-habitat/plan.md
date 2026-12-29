# Plan：Agent 棲地

## 架構

```
packages/core/src/
  habitat-theme.ts      主題格式、限制、檢查（renderer-safe）        ← 合約
  habitat.ts            agent／狀態型別、HabitatApi（renderer-safe） ← 合約
  habitat-farm.ts, habitat-office.ts   內建主題（純資料）
  habitat-store.ts      habitat-state.json 與資料夾
  habitat-prompts.ts    設計者的提示詞、主題說明
  habitat-service.ts    設計者的 session、handler、主題檔監看、每個 agent 的角色
renderer/lib/habitat/
  contract.ts           World／Stage／Engine 介面                     ← 合約
  world/                地面、物件、角色網格、材質（noise normal roughness subsurface）
  light/                天空、太陽、陰影、鏡面、粒子、後製（其餘 8 個面向）
  engine.ts, camera.ts, residents/   主迴圈、視角、角色行為與動畫、點選、標籤位置
renderer/components/habitat/   頁面：sidebar（清單）｜對話欄｜場景
```

資料流：`theme.json` → core 檢查 → `habitat:changed`（revision 加一）→ 頁面 `readTheme` → `engine.setTheme`。
agent 狀態：Agent Server 的 `agentServer:changed` → `lib/agent-view.ts` 的 `moodOf` → `engine.setResidents` 的 mood。

agent 與聊天室已搬到 [`packages/agent-server`](../agent-server/plan.md)；下面 story 1 與 8 裡的那些部分是歷史紀錄。

## Stories

| Story | 內容 | 負責的檔案 | 依賴 |
|---|---|---|---|
| [1](stories/1-core.md) | 狀態、session、API | `packages/core/src/habitat-{store,prompts,service}.ts`、handler 表、client、api、對應測試 | 合約 |
| [2](stories/2-world.md) | 物件、地形、材質 | `renderer/lib/habitat/world/` | 合約 |
| [3](stories/3-light.md) | 光線與後製 | `renderer/lib/habitat/light/` | 合約 |
| [4](stories/4-engine.md) | 引擎、視角、角色行為 | `renderer/lib/habitat/engine.ts`、`camera.ts`、`residents/` | 合約 |
| [5](stories/5-page.md) | 頁面與入口 | `renderer/components/habitat/`、`home.tsx` 等接線 | 合約 |
| [6](stories/6-themes.md) | 農場與辦公室 | `packages/core/src/habitat-{farm,office,washitsu}.ts` | 合約，接著 2、3、4 |
| [8](stories/8-rooms.md) | 聊天室與建議的角色 | `habitat-rooms.ts`、`components/habitat/{sidebar,room-panel,room-files,welcome}.tsx` | 1、5 |
| [7](stories/7-qa.md) | 整合與驗收 | `e2e/`、修正 | 1 至 6 |

Story 1 至 6 同時進行：彼此只透過標了「合約」的檔案溝通，檔案不重疊。

## 驗收紀錄（2026-12-27）

由沒有參與開發的 agent 在真的 host（臨時 store、假的 agent CLI）上執行。

- 驗收條件 1、2、3、5、6、7 通過；4 除了農場的粗糙度之外通過。
- `npm test` 1436 通過、1 略過；Web e2e 16/16。
- 驗收時修正：長面板無法捲動、Escape 重開未儲存對話框、辦公室第一人稱起點沒有地板反射、切換主題時記憶體外洩。
- 預設俯瞰的主畫面三角形數：農場約 47 萬、辦公室約 31 萬。

### 改版（2026-12-28）

聊天室、單獨聊天、共用資料夾、九個建議角色；視角固定、質感調整拿掉。用假的 agent CLI 執行自動測試，並在軟體算圖下看過桌面與 420px 寬的畫面。條件 6 與滑桿、第一人稱有關的舊紀錄已不適用。

### 造型、效果與和室（2026-12-29）

- 引擎：`world/shapes.ts`（管線、花瓣、坐墊、垂布、布簾）、`world/writing.ts`（文字）、`world/repeat.ts`（重複排列）；`materials.ts` 的輪廓光、水波光紋與讓開的牆；`post.ts` 的柔焦；`mirrors.ts` 的濕地面。欄位都可省略，舊的主題檔照常可用，但葉片變寬、樹叢變亮，畫面會和以前略有不同。
- 內建主題共用 `packages/core/src/habitat-build.ts` 的小工具；`habitat-washitsu.ts` 是新的和室，農場與辦公室重新打光並換掉粗糙的物件。
- 限制：材質 64 → 96 種、每個物件的部件 80 → 120 個，重複展開後每個物件最多 600 個部件。
- 每格三角形數（所有繪製階段合計，預設俯瞰）：農場 95 萬 → 134 萬、辦公室 92 萬 → 115 萬、和室 119 萬。
- 在軟體算圖下從多個角度看過三個主題。真實顯示卡上的幀率未驗證。

### 已知限制

- 改版前就在執行的 agent，下次喚醒後才有共用資料夾的權限。

- 粗糙度貼圖在農場幾乎看不出差別（1 至 2% 的像素），在辦公室明顯（21%）。池塘的反射偏弱。
- 只在軟體算圖下看過；真實顯示卡上的幀率、法線細節在鏡頭移動時是否閃爍、觸控手勢未驗證。
- 沒有用真的 Claude／Codex 跑過，包括第一次啟動的資料夾信任畫面。Windows 與 Chromium 以外的瀏覽器未驗證。
- 執行中關掉實驗開關，agent 會繼續跑，但頁面上沒有地方可以停止它；重新打開開關即可停止。
- agent 若在自己的資料夾裡把 `MEMORY.md`、`BRIEF.md` 或 `theme.json` 換成 symlink，host 讀寫時會跟著走。
