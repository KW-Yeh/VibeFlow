# Plan：Agent 頁預設關閉，關閉時 core 也停止派工與覆盤

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：2026-12-16 更新的 Spec，使用者同日確認（D1 選 A，D2 至 D4 依 Spec）；兩處差異確認後 spec.md 已更新
- 更新日期：2026-12-16
- 確認紀錄：2026-12-16 使用者確認整份 Plan，並同意與 Spec 的兩處差異（遷移的「沒有」分支寫 `enabled: false`；進行中的成員卡限 In Progress）；spec.md 已同步更新。

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
| --- | --- |
| `packages/core/src/agent-crew.ts` | Agent 頁規則，types-only、renderer 與 core 共用，已有 `assignedCards`、`dispatchProblem`。新判斷函式放這裡，renderer 可以直接 import。 |
| `packages/core/src/store.ts` | `AgentCrewSettings`（`enabled?`、`skin?`、`pipeline?`）。`migrateStore` 在 `getStore()` 建立時執行，慣例以欄位判斷、不升 `STATE_VERSION`（`retireCaptains`、`retireInventory`）。`setSettings` 對 `agentCrew` 做淺層合併。 |
| `packages/core/src/service.ts` 的 `vibeflow:setSettings` | 只接受 `agentCrew.enabled`（boolean），驗證後 `setSettings(value)`。關閉守門放在驗證之後、寫入之前。 |
| `service.ts` 的 `agents:dispatch`、`pipeline:start` | 兩個建立成員工作的入口。錯誤用 `coded(code, message)`。CLI 沒有對應子命令（`SUBCOMMANDS` 不含 dispatch）。 |
| `service.ts` 的 `queueRetro` / `enqueueRetro` | 覆盤的唯一排隊點：卡片完成的自動覆盤（約 2933 行）、`agents:retro`、流程階段的覆盤（`createPipelineEngine` 的 `retro` 依賴，`pipeline-engine.ts` 的 `queueRetro` 呼叫它）、`agents:tidy` 都經過它們。`queueRetro` 會先寫 `setRunRetro(..., 'running')` 再排隊。 |
| `service.ts` 卡片完成流程（約 2916 至 2936 行） | `learns` 為真時，會先讀 `runTranscripts`，再把 `retro: { transcripts }` 寫到卡上，最後 `queueRetro`。要避免寫入 `retro` 欄位（AC-4），守門必須放進 `learns`。 |
| `service.ts` 的 `releaseTick` / `dispatchCard` | 夜班放行。`dispatchCard` 丟出例外時，`releaseTick` 已有 catch：把卡標成 `stuck` 並寫「派工失敗：<訊息>」，批次保留這次嘗試。守門丟 `AGENT_CREW_OFF` 即可沿用，不必另寫失敗處理。 |
| `service.ts` 的 `returnUnstarted` | 啟動失敗的卡回到待辦時保留 `agentId`。所以待辦裡可能留著沒有在跑的 `agentId`，「進行中的成員卡」不能把待辦算進去（見差異 2）。 |
| `renderer/pages/home.tsx` | 292 行 `agentCrew.enabled !== false`；253 行網址 `view=agents` 還原；`AgentPageEnabledContext` 提供給 `view-tabs.tsx`。`changeAgentPage` 失敗時只還原、不顯示訊息。`settingsError` 狀態（179 行）已經顯示在設定頁的 `error`（`settings-dialog.tsx` 927 行）。 |
| `renderer/components/ui/view-tabs.tsx` | `AgentPageEnabledContext` 預設值 `true`，註解寫 `!== false`。 |
| `packages/tui/src`、`packages/cli/src` | 不讀 `agentCrew.enabled`（`grep` 只有 `skin-command.ts` 寫 `skin`）；不需要改。 |
| `test/agent-crew-service.test.mjs`、`test/pipeline-engine.test.mjs`、`e2e/web.e2e.mjs` | `agent-crew-service` 第 42、288 行、`pipeline-engine` 第 64 行與 e2e 各處用 `getStore().set('settings', { autoMode: true, workstationPath })` 建立前置條件，沒有 `agentCrew`。預設反轉後，要在這些前置條件加 `agentCrew: { enabled: true }`。 |
| `docs/feature-map.md`、`docs/cli-reference.md`、`packages/core/IPC_API_MAP.md`、`docs/README.md`、`AGENTS.md` | 06 章入口寫「設定 › 實驗功能可關閉」，115 行實驗功能表；cli-reference 有「CLI agent」「CLI stage」「Night shift」段；IPC_API_MAP 217 行寫 `vibeflow:setSettings` 只收 `agentCrew.enabled`。 |

## 方案與取捨

方案：一個純函式 `agentCrewEnabled(state)`、一個找出進行中的卡的函式，加上 core 幾個守門點與一個一次性遷移。

- `agentCrewEnabled(state)`：`state.settings?.agentCrew?.enabled === true`。參數用結構型別（只要有 `settings.agentCrew.enabled`），所以 `getState()` 的結果和 renderer 手上的 `{ settings: { agentCrew } }` 都能傳。
- `agentCrewBusyCards(board)`：回傳會被關閉卡住的卡：有 `pipeline` 且不在已完成的卡，加上 In Progress 且有 `agentId` 的非造型卡，以卡片 id 去重。`agentCrewBusyMessage(cards)` 組出 `AGENT_CREW_BUSY` 的訊息，最多列 5 張。
- 守門點（core 只在這些地方呼叫 `agentCrewEnabled`）：
  1. `agents:dispatch`、`pipeline:start`、`agents:retro`、`agents:tidy`：`requireAgentCrewOn()` 丟 `coded('AGENT_CREW_OFF', …)`，放在驗證參數之前，所以什麼都不會被動到。
  2. `queueRetro`：關閉就直接 return，不寫 `running`、不排隊。自動覆盤和流程階段覆盤都經過這裡。
  3. 卡片完成的 `learns`：加上 `agentCrewEnabled(getState())`，關閉時不讀 transcripts、不寫 `retro`。
  4. `dispatchCard`：卡有 `pipeline` 或 `agentId` 而且關閉，丟 `AGENT_CREW_OFF`，放在寫 `dispatch` 欄位之前。
  5. 流程引擎：`schedulePipelines`（每次 `state:changed` 的 tick）、進度追蹤的 `pipelines.onActivity`（階段回合結束時交接）與主機啟動時的 `pipelines.resume()` 在關閉時跳過；`vibeflow:setSettings` 從關到開時呼叫 `pipelines.resume()` 並發出 `state:changed`，引擎隨即追上。（pre-PR review F1-1：舊版留下的 `enabled: false` 加流程卡的 store，守門不保證沒有流程卡。）
  6. `vibeflow:setSettings`：收到 `agentCrew.enabled === false`、目前是開啟、而且有進行中的卡，丟 `AGENT_CREW_BUSY`。目前已經是關閉時重複寫 `false` 不檢查。
- 遷移 `inheritAgentCrew(store)`（`store.ts`，在 `retireCaptains` 之後、`syncWorkspaceGrid` 之前）：`settings.agentCrew.enabled` 是 `undefined` 時，若有成員、有 `agentId` 的卡或有 `pipeline` 的卡，寫 `enabled: true`，否則寫 `enabled: false`。寫入後欄位已定義，同一個 store 不會再遷移。
- renderer：`home.tsx` 與 `view-tabs.tsx` 改用 `agentCrewEnabled`；`AgentPageEnabledContext` 預設改 `false`；`changeAgentPage` 被拒絕時還原開關並把訊息交給 `setSettingsError`。

被放棄的方案：

- 在 `createCore` 啟動時依旗標「不註冊」那幾個 handler：handler table 是各 transport 共用的契約，缺少 handler 會變成 `unknown channel` 而不是明確的錯誤碼與訊息。
- 在 `startTask` / `continueTask` 統一攔截成員卡：會誤傷待辦裡殘留 `agentId` 的一般卡，也會在關閉時中斷人手動啟動的流程。夜班守門只攔「夜班放行」這個自動動作。

與 Spec 有兩處差異，已於 2026-12-16 確認並同步更新 spec.md：

1. 差異 1（遷移的「沒有」分支）：Spec D1 寫「沒有就維持沒設定」。Plan 改成寫入 `enabled: false`。原因是欄位判斷要靠「已定義」才能保證只遷移一次：若維持沒設定，關閉狀態下用 `vibeflow agent import` 匯入成員、再重啟，下次 `getStore()` 會因為「有成員」把頁面悄悄打開。行為上「沒設定」與 `false` 等價，只多寫一個欄位。
2. 差異 2（進行中的成員卡）：Spec 行為段寫「有 `agentId` 且不在已完成」。Plan 改成「In Progress 且有 `agentId`」，也就是你原本說的「進行中」。原因是 `returnUnstarted` 讓啟動失敗的卡帶著 `agentId` 回到待辦，那張卡沒有在跑，卻會讓人永遠關不掉。D1 遷移的「有 `agentId` 的卡」維持任何欄位都算，因為多開比誤關安全。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| --- | --- | --- |
| `packages/core/src/agent-crew.ts` | 新增 `agentCrewEnabled`、`agentCrewBusyCards`、`agentCrewBusyMessage`、錯誤碼常數 `AGENT_CREW_OFF` / `AGENT_CREW_BUSY` 與關閉訊息（types-only，不新增 runtime import） | AC-3、AC-6、AC-9 |
| `packages/core/src/store.ts` | `AgentCrewSettings.enabled` 的註解改成「沒設定 = 關閉」；新增 `inheritAgentCrew` 並在 `migrateStore` 呼叫 | AC-1、AC-2、AC-10 |
| `packages/core/src/service.ts` | `requireAgentCrewOn()`、`agentCrewOn()`（引擎排程與恢復的守門）；`agents:dispatch`、`pipeline:start`、`agents:retro`、`agents:tidy`、`queueRetro`、完成流程的 `learns`、`dispatchCard`、`vibeflow:setSettings` 加守門 | AC-3、AC-4、AC-5、AC-6、AC-8 |
| `renderer/pages/home.tsx` | `agentPage`、網址還原改用 `agentCrewEnabled`；`changeAgentPage` 被拒絕時還原並顯示訊息 | AC-1、AC-2、AC-7 |
| `renderer/components/ui/view-tabs.tsx` | `AgentPageEnabledContext` 預設改 `false`；更新那行註解 | AC-1 |
| `renderer/components/settings-dialog.tsx` | 「Agent 協作頁（實驗）」說明文字補一句：預設關閉，有進行中的流程卡或成員卡時不能關閉 | AC-7 |
| `test/agent-crew-off.test.mjs`（新增） | 見驗證計畫的測試案例清單：判斷函式、守門、夜班、覆盤、關閉守門、資料不被動到 | AC-3 至 AC-9 |
| `test/store-migration.test.mjs` | 新增 `inheritAgentCrew` 案例：有成員、有 `agentId` 卡、有 `pipeline` 卡、全空、已有 `enabled`、重複遷移 | AC-10 |
| `test/agent-crew-service.test.mjs`、`test/pipeline-engine.test.mjs` | 前置條件的 `settings` 加 `agentCrew: { enabled: true }`（不改期望值）；`pipeline-engine` 另加兩個案例：關閉時引擎不推進待辦等空位的卡且打開後繼續、流程卡在 Done 收尾時不排覆盤 | AC-4、AC-13 |
| `test/README.md` | 登錄新的 suite | AC-11 |
| `e2e/web.e2e.mjs` | Agent 相關的四個測試前置條件加 `agentCrew: { enabled: true }`；第一個主流程測試加「預設沒有 Agent 頁籤」；關閉那段加「有進行中的卡時被拒絕並顯示訊息」 | AC-1、AC-2、AC-7 |
| `docs/feature-map.md` | 06 章入口、實驗功能表（115 行）：預設關閉、關閉時 core 的行為、無法關閉的條件與訊息 | AC-11 |
| `docs/cli-reference.md` | 「CLI agent」「CLI stage」「Night shift」段各補一句：關閉時的行為與 `AGENT_CREW_OFF` | AC-11 |
| `packages/core/IPC_API_MAP.md` | 四個 handler 與 `vibeflow:setSettings` 補錯誤碼；`agentCrew.enabled` 預設值 | AC-11 |
| `docs/README.md` | Features 表新增一列 | AC-11 |
| `docs/features/agent-crew/spec.md` | 檔頭「後續」加一行指向本功能（預設關閉） | AC-11 |
| `AGENTS.md` | Agent page 那段加一句不變式：關閉時 core 拒絕派工、流程卡建立與覆盤，判斷只走 `agentCrewEnabled` | AC-9、AC-11 |

契約檢查（動到 `settings.agentCrew.enabled` 的預設值與四個 handler 的錯誤）：使用端為 `home.tsx`、`view-tabs.tsx`、`settings-dialog.tsx`（透過 `home.tsx` 的 props）、`renderer/lib/api.ts`（只轉送，不判斷）、`client.ts`（型別不變）、`packages/cli/src/skin-command.ts`（只寫 `skin`，合併 `enabled` 時不影響）、`packages/tui`（不讀）、上列三支既有測試與 e2e。實作時用 `grep -rn "agentCrew" packages renderer test e2e` 再核對一次，結果記在下方的實作紀錄。

## 實作順序

1. 判斷函式與訊息（`agent-crew.ts`）＋單元測試。驗證：`npx tsc --noEmit -p tsconfig.json`、`node scripts/run-tests.mjs ./test/agent-crew-off.test.mjs`。commit。
2. 遷移 `inheritAgentCrew`＋遷移測試。驗證：tsc、`node scripts/run-tests.mjs ./test/store-migration.test.mjs`。commit。
3. core 守門（`service.ts`）＋守門測試，並同步把既有兩支測試的前置條件加上 `enabled: true`。驗證：tsc、`node scripts/run-tests.mjs` 跑 `agent-crew-off`、`agent-crew-service`、`pipeline-engine`、`night-shift`、`release`、`service`。commit。
4. renderer（`home.tsx`、`view-tabs.tsx`、`settings-dialog.tsx`）＋e2e 前置條件與新斷言。驗證：`npx tsc --noEmit -p renderer/tsconfig.json`、`npm run build:web`、`npm run test:e2e`。commit。
5. 文件（feature-map、cli-reference、IPC_API_MAP、docs/README、agent-crew spec 檔頭、AGENTS.md、test/README）。驗證：`npm test`（含 `ui-consistency`）。commit。
6. 完整檢查與臨時 store 實測（見驗證計畫），結果寫進本檔「實作與驗證紀錄」，清掉測試資料。commit。

每段實作前先 `git status` 確認只有本任務的檔案。

## 風險與依賴

- 預設反轉影響已經在用 Agent 頁的人：靠 D1 的遷移保護；遷移測試涵蓋三種「在用」的訊號。
- 遷移以 `getStore()` 建立時執行，CLI 直接開 store 的指令（`vibeflow task create`、`vibeflow agent import`）也會觸發，這是現有遷移的共同行為，結果一致。
- 待辦裡殘留 `agentId` 的卡（啟動失敗後）：關閉後夜班會拒絕它並標卡住，原因寫明 `AGENT_CREW_OFF`。人手動啟動不受影響。這是少見情境，記在這裡不另外處理。
- 關閉時已在跑或已排進佇列的覆盤不中斷（D3）；`queueRetro` 只擋新的。佇列中尚未開始的覆盤會照跑（review F1-3，不處理：取消它得清掉流程階段上寫好的「執行中」標記，風險大於收益）。
- 待辦裡殘留 `agentId` 的卡，人手動按「開始」時仍會以成員身分啟動（review F1-2，不處理：它是人主動的動作；若關閉時改掉成員啟動內容，舊版留下的進行中成員卡續跑會少掉成員的 prompt）。
- renderer 載入前 `agentCrew` 是空物件，預設會是關閉：已開啟的人第一次繪製前不會看到 Agent 頁籤，載入完成才出現。`loaded &&` 已經包住頁面本體；頁籤出現的時間點由 e2e 的 Agent 測試涵蓋。
- 測試環境：e2e 需要瀏覽器與 `npm run build:web`；沙盒內若 Turbopack 受限，改用 `npm run build:web -- --webpack`，並在紀錄寫明。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| --- | --- | --- |
| 型別（core） | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| 型別（renderer） | `npx tsc --noEmit -p renderer/tsconfig.json`（先 `rm -rf renderer/.next`） | 工程品質 |
| 單元與 handler 測試 | `npm test` | AC-3 至 AC-10、AC-12 |
| 新 suite 案例：`agentCrewEnabled` | 沒設定、`false`、`true`、`settings` 缺漏 | AC-1、AC-2、AC-9 |
| 新 suite 案例：四個 handler | 關閉時 `agents:dispatch`、`pipeline:start`、`agents:retro`、`agents:tidy` 回 `AGENT_CREW_OFF`，板子、seat、`<store>/agents/` 的檔案內容前後相同 | AC-3、AC-8 |
| 新 suite 案例：覆盤不排 | 關閉時成員卡完成：沒有 `retro` 欄位、fake session 沒有 retro 的啟動；流程階段覆盤的 `retro` 依賴被呼叫時不排 | AC-4 |
| 新 suite 案例：夜班 | 關閉時夜班遇到有 `agentId` 的待辦卡與 `pipeline` 的卡：標 `stuck`、原因含 `AGENT_CREW_OFF`；一般卡放行 | AC-5 |
| 新 suite 案例：關閉守門 | 有 In Progress 成員卡或非完成的流程卡時 `AGENT_CREW_BUSY`、`enabled` 不變、訊息列出標題與「等 N 張」；沒有時可關閉；待辦殘留 `agentId` 的卡不算；重複寫 `false` 不檢查；關了再開成員原樣還在 | AC-6、AC-8 |
| 遷移測試 | `node scripts/run-tests.mjs ./test/store-migration.test.mjs` | AC-10 |
| 建置 | `npm run build:web`（受限環境加 `-- --webpack`） | AC-12 |
| E2E | `npm run test:e2e` | AC-1、AC-2、AC-7、AC-12 |
| 臨時 store 實測 | `npm start -- --store-path <tmp> --no-open --port 47831`，`workstationPath` 指向臨時資料夾，網址保留 `?token=…`，用瀏覽器開：(1) 頁籤列沒有 Agent；(2) 設定 › 實驗功能開關為關；(3) 打開開關後出現 Agent 頁籤；(4) 在 Agent 頁加成員並派一張卡，再回設定嘗試關閉，開關彈回並顯示 `AGENT_CREW_BUSY` 訊息；(5) 完成或停止後可關閉；(6) 網址帶 `view=agents` 在關閉時回看板。截圖放 scratchpad，不放 repo | AC-1、AC-2、AC-6、AC-7 |
| 清理 | `vibeflow shutdown --store-path <tmp>`、刪臨時 store、臨時 repo、worktree、`tmux -L vibeflow` 的 `vf-<id>` session、`rm -rf app renderer/.next`；檢查 `~/Desktop` 沒有殘留 | 專案規範 |

## 待確認事項

無。

## 實作與驗證紀錄

### 完成內容

- `agent-crew.ts`：`agentCrewEnabled`、`agentCrewBusyCards`、`agentCrewBusyMessage`、`AGENT_CREW_OFF` / `AGENT_CREW_BUSY`。`agentCrewBusyCards` 另外排除 `phase: 'ended'` 的流程卡：流程已結束、沒有關卡會等人，卡在 In Progress 等 PR 時不該讓人關不掉。
- `store.ts`：`inheritAgentCrew`，在 `retireCaptains` 之後執行；沒有 `enabled` 時，有成員、有 `agentId` 的卡或有 `pipeline` 的卡寫 `true`，否則寫 `false`。
- `service.ts`：`agents:dispatch`、`pipeline:start`、`agents:retro`、`agents:tidy` 先 `requireAgentCrewOn()`；`queueRetro` 與完成流程的 `learns` 在關閉時跳過；`dispatchCard` 對有 `pipeline` 或 `agentId` 的卡拒絕；`vibeflow:setSettings` 關閉守門。
- renderer：`home.tsx`、`view-tabs.tsx`、`settings-dialog.tsx`；被拒絕時開關還原，訊息顯示在設定頁。
- 文件：feature-map、cli-reference、IPC_API_MAP、docs/README、agent-crew spec 檔頭、AGENTS.md、test/README。
- 契約檢查：`grep -rnE "agentCrew\??\.enabled" packages renderer` 只剩 `agent-crew.ts`（判斷函式）、`store.ts`（遷移判斷「是否已決定」）與 `service.ts` 的一則驗證訊息字串；`test/agent-crew-off.test.mjs` 的 AC-9 案例把這點固定下來。`packages/cli/src/skin-command.ts` 只寫 `skin`，`packages/tui` 不讀，未改動。

### 與 Plan 的差異

- 需要多改的既有測試：`test/agent-models.test.mjs` 的「開啟 store 時清掉舊 API key」用整份 `settings` 做 `deepEqual`，遷移現在會替每個 store 寫 `agentCrew: { enabled: false }`，所以期望值加上這個新預設；API key 被清掉的斷言沒動。該行的假 key 觸發 secret 掃描，依 repo 慣例加 `pragma: allowlist secret`。
- e2e 的 Agent 頁測試原本在有成員卡進行中時關閉開關，現在會被拒絕，所以改成先驗證被拒絕與訊息，再把卡移到已完成後關閉；成員數改為比對關閉前後。

### 驗證結果

| 檢查 | 命令 | 結果 |
| --- | --- | --- |
| 型別（core） | `npx tsc --noEmit -p tsconfig.json` | 通過 |
| 型別（renderer） | `rm -rf renderer/.next && npx tsc --noEmit -p renderer/tsconfig.json` | 通過 |
| 單元與 handler 測試 | `npm test` | 967 個全過（含新 suite `agent-crew-off` 10 個、遷移 2 個、`pipeline-engine` 新增 3 個） |
| 建置 | `npm run build:web` | 成功（Turbopack，未用 `--webpack`；pre-PR review 修正後重跑一次） |
| E2E | `npm run test:e2e` | 10 個全過（第一次有 1 個失敗，是我把成員數寫死成 1，已修正；pre-PR review 修正後重跑一次） |
| 臨時 store 實測 | `npm start -- --store-path <tmp> --no-open --port 47831`，瀏覽器操作 | 頂列沒有 Agent 頁籤；設定 › 實驗功能開關為關、說明文字已更新；打開後 Agent 頁籤出現；沒有進行中的卡時再關掉，頁籤消失；store 檔寫入 `agentCrew.enabled: false` |

臨時 store 實測沒有在畫面上重現 `AGENT_CREW_BUSY`：那需要派一張卡給成員，會真的啟動 agent。這個情境由 e2e（fake session）與 `agent-crew-off` suite 涵蓋。

### 清理

已用 `vibeflow shutdown` 關掉我啟動的 host，刪除臨時 store 與 workstation、`app/`、`renderer/.next`；測試建立的 temp 目錄由各測試的 `after` 刪除。`~/Desktop` 沒有本次殘留。`tmux -L vibeflow` 內的 `vf-*` session 是其他卡的，沒有動。

### 未解決限制

- 沒有驗證 `npm run build:npm` 與 `npm pack` 安裝（本次沒改打包，DoD 只在有 stage npm package 時要求）。
- 待辦裡殘留 `agentId` 的卡在關閉狀態下夜班會被拒絕並標卡住（Plan 風險段已記錄）。

### pre-PR review

第 1 輪（reviewer 判定 NOT_READY：0 個 🔴、1 個 🟡、3 個 🟢）：

- F1-1 🟡 流程引擎沒有守門：接受，已修（`service.ts` 的 `schedulePipelines`、`resume`、`vibeflow:setSettings` 從關到開），並補兩個 `pipeline-engine` 測試；拿掉守門確認測試會失敗。
- F1-2 🟢 手動開始殘留 `agentId` 的待辦卡仍以成員啟動：不處理，理由見風險段。
- F1-3 🟢 已排進佇列的覆盤照跑：不處理，理由見風險段，並寫進 spec D3。
- F1-4 🟢 測試缺口：接受，已補夜班流程卡、流程卡 Done 收尾不覆盤、引擎關閉時不推進三個案例。

第 2 輪（reviewer 判定 NOT_READY：0 個 🔴、1 個 🟡、0 個 🟢；F1-2、F1-3 的不處理被接受，F1-4 已解決，F1-1 部分解決）：

- F2-1 🟡 `pipelines.onActivity` 沒有守門，關閉時執行中的階段回合結束仍會交接並啟動下一階段：接受，已修（`service.ts` 進度追蹤的 `onUpdate`），並補 `pipeline-engine` 測試（關閉時回報並結束回合不交接、打開後才交接）；拿掉守門確認測試會失敗。

第 3 輪（reviewer 判定 READY：0 個 🔴、0 個 🟡、0 個 🟢）。reviewer 確認 engine 內部沒有其他入口：PR watcher 只能經 `resume`、`tick`、`onActivity` 或人的關卡決定建立，`pipeline-engine.ts` 沒有計時器，`releaseDeferred` 的覆盤走已守門的 `queueRetro`，heartbeat 不呼叫 `pipelines.*`。
