# Spec：Agent 頁預設關閉，關閉時 core 也停止派工與覆盤

- 狀態：已確認
- Ticket：尚無
- 需求來源：使用者描述（2026-12-16），對照 `docs/features/agent-crew/`、`docs/features/agent-pipeline/`、`docs/features/agent-team/`、`docs/features/taste-loop/` 與目前程式碼
- 更新日期：2026-12-16
- 確認紀錄：2026-12-16 使用者確認整份 Spec，D1 選 A（已有成員、成員卡或流程卡的舊 store 遷移為開啟）；D2 至 D4 依 Spec 所寫一併確認。
  同日確認 Plan 時，使用者同意兩處修正：D1 的「沒有就維持沒設定」改為寫入 `enabled: false`；「進行中的成員卡」限定在 In Progress。
  2026-12-16 pre-PR review 第 1 輪後補一項（尚未經使用者確認）：關閉時流程引擎不推進（範圍第 4 點），讓舊版留下的 `enabled: false` 加流程卡的 store 也成立。

## 問題與目標

實驗性的 Agent 頁目前預設開啟，而且「關閉」只是 renderer 把畫面藏起來。`settings.agentCrew.enabled` 只有 `renderer/pages/home.tsx` 在讀（`enabled !== false`，沒設定視為開啟），core 完全不看它。關掉之後：

- 流程卡（pipeline）照跑，停在關卡（確認規劃、決定下一步、確認回覆）時畫面看不到，卡片卡住。
- 成員卡完成後的覆盤（`agent-retro.ts`）照樣在背景跑，花 token。
- 成員派工（`agents:dispatch`、`pipeline:start`）與下班派工放行流程卡，照樣能做。

目標是把 Agent 頁真正隱藏：沒設定就是關閉，關閉時 core 也停，不只是藏畫面。品味循環（`docs/features/taste-loop/`）成熟後再重新開放。

## 範圍

### 本次包含

1. 預設關閉：`settings.agentCrew.enabled` 沒設定視為關閉。明確設成 `true` 的人維持開啟。
2. core 新增一個判斷函式 `agentCrewEnabled(state)`，位於 `packages/core/src/agent-crew.ts`（types-only、renderer 也能用）。core 與 renderer 都只透過它判斷，不各自讀欄位。
3. 關閉時 core 拒絕：
   - 新的成員派工：`agents:dispatch`。
   - 建立流程卡：`pipeline:start`。
   - 下班派工放行成員卡或流程卡（`vibeflow dispatch` 與夜班自動放行共用的 `dispatchCard`）。
   - 排覆盤與整理：卡片完成時自動排的覆盤、`agents:retro`（手動覆盤）、`agents:tidy`、流程階段的覆盤。
   拒絕時回明確的錯誤碼與繁體中文訊息：`AGENT_CREW_OFF`。
4. 關閉時流程引擎也不推進：不排程階段、不啟動在待辦等成員空位的流程卡、重啟時不恢復 PR 監看。這讓「關閉時沒有流程在跑」對舊版留下的 `enabled: false` 加流程卡的 store 也成立；打開後立即繼續。
5. 有流程卡或成員卡在進行中時，拒絕關閉：`vibeflow:setSettings` 收到 `agentCrew.enabled: false` 時回 `AGENT_CREW_BUSY`，訊息列出那些卡。設定頁的開關還原，並顯示這則訊息。
6. 留存資料：舊 store（沒有 `enabled` 欄位）的行為改變是刻意的；已在使用 Agent 頁的人由 `migrateStore` 處理，見 D1。
7. 更新 `docs/feature-map.md`、`docs/cli-reference.md`、`packages/core/IPC_API_MAP.md` 對應段落，並在 `docs/README.md` 加上本功能。

### 本次不包含

- 刪除任何 Agent 相關程式碼，或 `<store>/agents/` 的資料。成員、經驗、版本、skill、守則、造型都留著，重新開啟後原樣還在。
- 品味循環的 D10 至 D12（與成員覆盤、pipeline 的共存規則）不動。
- 成員資料操作與造型：`agents:*` 的新增、編輯、移除、匯入匯出、`vibeflow agent list|export|import`、`skins:*`、`vibeflow skin …`。這些只讀寫資料，不派工也不花 token，畫面隱藏後本來就進不去。
- 成員自己的終端機 `agents:openSession`：由人手動開啟，不是派工；畫面隱藏後進不去。
- 流程關卡處理：`pipeline:report`、`pipeline:decide`、`pipeline:replies`、`pipeline:saveSettings` 維持原樣。關閉的守門保證關閉時沒有流程卡，所以這些不需要再擋。
- 把卡片說的 `task dispatch` 加進 CLI：目前 CLI 沒有這個子命令（`task` 的子命令是 create、update、tag、status、move、start、list、show、send、fork、artifact、stage）。CLI 派給成員的路徑不存在，成員派工只走 `agents:dispatch` 與 `pipeline:start`。`vibeflow dispatch` 是下班派工，列在上面第 3 點。

## 行為

「進行中」指：有 `pipeline` 欄位且不在已完成的卡，或在 In Progress 且有 `agentId`（成員）的卡（不含造型卡）。待辦裡殘留 `agentId` 的卡（啟動失敗退回）沒有在跑，不算。

| 情境或觸發條件 | 預期行為 |
| --- | --- |
| 新 store 或舊 store 沒有 `agentCrew.enabled`（且不符合 D1 的繼承條件） | 視為關閉：看不到 Agent 頁籤、側邊選單與設定以外的 Agent 入口。設定 › 實驗功能 › 「Agent 協作頁（實驗）」開關為關。 |
| `enabled: true`（明確設定過） | 視為開啟，行為與現在相同。 |
| 關閉時呼叫 `agents:dispatch` | 回 `AGENT_CREW_OFF`，「Agent 頁已關閉，請先到設定 › 實驗功能開啟」；卡片不動、不啟動 agent。 |
| 關閉時呼叫 `pipeline:start` | 回 `AGENT_CREW_OFF`，同上；不建立 `pipeline` 欄位。 |
| 關閉時下班派工遇到有成員或流程的卡 | 該卡不放行，標成「卡住」並附上 `AGENT_CREW_OFF` 的原因（沿用夜班既有的派工失敗處理）；其他卡照常放行。 |
| 關閉時成員卡移到已完成 | 卡片正常完成，不排覆盤、不寫 `retro` 記錄；重新開啟後也不補排。 |
| 關閉時呼叫 `agents:retro`、`agents:tidy` | 回 `AGENT_CREW_OFF`。 |
| 關閉前已經在跑或已排進佇列的覆盤 | 讓它跑完（已經在花的 token 不中斷，也不留下停在「執行中」的標記）；之後不再排新的。不算「進行中」，不擋關閉。 |
| 關閉狀態下 store 裡有流程卡（舊版在關閉時留下的） | 引擎不推進：不啟動、不交接、不恢復 PR 監看；卡片原地等待。從關到開時，引擎立即繼續。 |
| 把開關從關切到開 | 立即寫入 `enabled: true`；Agent 頁籤出現。 |
| 把開關從開切到關，沒有進行中的流程卡或成員卡 | 寫入 `enabled: false`；Agent 頁籤消失；若正在 Agent 頁，回到看板。 |
| 把開關從開切到關，有進行中的卡 | `vibeflow:setSettings` 回 `AGENT_CREW_BUSY`，不寫入。訊息例：「還有 3 張卡在進行：A、B、C。先完成或停止流程再關閉」，最多列 5 張，其餘寫「等 N 張」。設定頁開關還原為開，訊息顯示在設定頁。 |
| `vibeflow:setSettings` 只改別的設定，或重複寫 `enabled: false` 而本來就是關 | 不檢查進行中的卡（不是「關閉」這個動作）。 |
| 關閉狀態下 URL 帶 `view=agents` | 載入後回到看板（沿用目前行為，判斷改用 `agentCrewEnabled`）。 |
| 從舊版升級、舊 store 有成員或流程卡 | 依 D1 的決定處理。 |

## 驗收條件

- [ ] AC-1：新的臨時 store（沒有 `agentCrew`）啟動 Web UI，頁籤列沒有「Agent」，設定的開關為關。
- [ ] AC-2：`settings.agentCrew.enabled === true` 的 store，Agent 頁與目前相同。
- [ ] AC-3：關閉時 `agents:dispatch`、`pipeline:start`、`agents:retro`、`agents:tidy` 都回 `AGENT_CREW_OFF`，且不改動任何卡片或成員資料。
- [ ] AC-4：關閉時，成員卡完成不排覆盤（沒有 `retro` 欄位寫入、沒有 retro 子行程）；流程階段的覆盤也不排。
- [ ] AC-5：關閉時下班派工不放行有成員或流程的卡，卡片標成卡住並寫出原因；一般卡仍放行。
- [ ] AC-6：有進行中的流程卡或成員卡時，`vibeflow:setSettings({ agentCrew: { enabled: false } })` 回 `AGENT_CREW_BUSY` 且 `enabled` 不變；沒有時可以關閉。訊息列出卡片標題。
- [ ] AC-7：設定頁被拒絕時，開關回到開，並顯示 `AGENT_CREW_BUSY` 的訊息。
- [ ] AC-8：`<store>/agents/` 與 `state.agents` 在整個開關過程中不被刪改；關了再開，成員原樣還在。
- [ ] AC-9：`agentCrewEnabled` 是 core 與 renderer 判斷的唯一入口（`agentCrew.enabled` 不在這個函式以外被讀取，測試以 grep 或單元測試把關）。
- [ ] AC-10：舊 store 的升級結果符合 D1 的決定，並有 `migrateStore` 測試；同一個 store 連續遷移兩次結果相同。
- [ ] AC-11：`docs/feature-map.md`、`docs/cli-reference.md`、`packages/core/IPC_API_MAP.md`、`docs/README.md` 已更新。
- [ ] AC-13：關閉時 store 裡待辦有等成員空位的流程卡：騰出空位後它不啟動；用 `vibeflow:setSettings` 打開後立即啟動。流程卡在 Done 被收尾時不排覆盤。
- [ ] AC-12：`npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`、`npm test`、`npm run build:web`、`npm run test:e2e` 全過。

## 限制與依賴

- 留存資料：`settings.agentCrew.enabled` 是會留存的設定。預設值反轉會改變沒設定過的人的行為，所以要 `migrateStore` 處理（見 D1）。依專案慣例，遷移以欄位判斷而不是版本號，不升 `STATE_VERSION`。
- 契約：`vibeflow:setSettings` 新增 `AGENT_CREW_BUSY` 錯誤、三個 handler 新增 `AGENT_CREW_OFF` 錯誤。renderer 的 `renderer/lib/api.ts`、`AgentPageEnabledContext` 的預設值（目前是 `true`）與設定頁都是使用端，需要一併檢查。
- 既有測試（`test/agent-crew-service.test.mjs`、`test/pipeline-engine.test.mjs`、`e2e/web.e2e.mjs`）沒有設定 `enabled`，改預設後要明確寫 `enabled: true`，這屬於測試前置條件，不是改期望值。
- core 不依賴任何 UI 概念：關閉狀態由 `settings` 決定，不由「目前在哪一頁」決定。

## 待確認事項

無。已決定的事項：

- D1：舊 store 沒有 `enabled` 欄位時，`migrateStore` 檢查 store 裡有沒有成員（`agents`）、有 `agentId` 的卡或有 `pipeline` 的卡。有就寫入 `enabled: true`（視為已在使用），沒有就寫入 `enabled: false`。以欄位判斷，不升 `STATE_VERSION`；寫入後欄位已定義，同一個 store 不會再被遷移（避免關閉時用 CLI 匯入成員、重啟後頁面被悄悄打開）。
- D2：關閉前有進行中的卡時，直接拒絕並列出卡片，不做「警告後強制關閉」。強制關閉會留下關卡看不到的流程卡。
- D3：已經在跑或已排進佇列的覆盤讓它跑完、不中斷，也不擋關閉（避免 seat 狀態殘留 `running` 時永遠關不掉；佇列中的覆盤若在開始前取消，要清掉它在流程階段上寫的「執行中」標記，風險大於收益）。
- D4：「進行中」的卡包含在 In Progress 但已做完、等人看的成員卡，要移到已完成或停止流程才能關閉。
