# Story 5：頁面與入口

作為使用者，我要在同一頁看到場景、設定 agent、調整質感、換主題。

合約：`HabitatApi`（`packages/core/src/habitat.ts`；`renderer/lib/api.ts` 的 `habitatApi(): HabitatApi | null` 由 Story 1 提供）、`HabitatEngine`（`renderer/lib/habitat/contract.ts`；`engine.ts` 的 `createEngine` 由 Story 4 提供，用動態 import）、`LOOK_ASPECTS`、`resolveLook`、`characterFor`。

## 要做的

- **入口**：設定 › 實驗功能新增開關（`settings.experimental.agentHabitat`，Story 1 做 core 端）；`BoardView` 加 `'habitat'`；「更多」選單「Agent 棲地」加「實驗」標記，關閉時不出現；`view-persistence.ts`；關閉時 `?view=habitat` 回到工廠。頁面第一次打開後才掛載，之後以 `hidden` 切換，不可見時 `setActive(false)`。
- **版面**：頁首沿用其他頁的 header 與 `ViewTabs`。場景填滿其餘空間，控制項浮在上面：名冊（`ui.roster`）、面板（`ui.panel`）、視角切換、主題與質感按鈕。`ui.accent` 作為這一頁的強調色。角色頭上的名牌含狀態，由 `onLabels` 直接改 transform，不經 React；太遠縮成色點、重疊時讓開。
- **Agent 面板**：檢視（狀態、最近一句、喚醒／停止、傳訊息、終端機、記憶）與編輯（spec 範圍第 2 點的所有欄位；模型與 effort 沿用既有選擇器；專案沿用既有的選資料夾元件）。未儲存的變更在關閉前要確認，刪除要說明會刪掉記憶。
- **質感面板**：12 條滑桿（`LOOK_ASPECTS` 的中文名、英文術語、說明）、真實度總控、三個預設、還原主題原設。拖曳時立即作用，放開才存。面板開著時場景仍看得清楚。
- **主題面板**：清單與切換、設計新主題、設計者的狀態、繼續對它說話、終端機、檔案問題、刪除。
- **第一次使用**：沒有 agent 時，提供三個可直接建立的範例（個性差異明顯），以及自己新增。
- **退路**：沒有 WebGL2 或引擎出錯時，改顯示名冊清單，所有設定仍可用。鍵盤可以從名冊選取每個 agent。窄螢幕面板改為下方抽屜。
- 遵守 `docs/DESIGN.md`、`test/ui-consistency.test.mjs`，沿用 `components/ui/` 既有元件。面板背景要讓文字在任何場景上都清楚。
- 文件：`docs/feature-map.md` 新增一節、`docs/README.md` 新增一列、`AGENTS.md` 的結構與慣例各加最短的一行。

純邏輯（總控與預設的換算、標籤讓位）放成函式並寫 `test/habitat-view.test.mjs`。

## 驗收

renderer typecheck、`ui-consistency` 與自己的測試通過。Story 1、4 還沒完成時，用符合介面的替身在 scratchpad 渲染頁面並截圖（1440、768、390 寬）自己看過；替身不可留在 repo。
