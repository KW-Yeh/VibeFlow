# Plan：階段流程（實驗性）

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：spec.md 2026-12-14 已確認（D1 至 D8）。寫 plan 時調整了兩個細節，已寫回 spec：第一階段的成員滿額時卡片留在待辦；PR 回覆由系統直接送出。
- 更新日期：2026-12-14
- 確認紀錄：2026-12-14 使用者確認 plan 與寫回 spec 的兩個調整；PR 回饋的手動驗收可以在 VibeFlow 的 GitHub repo 開測試用 PR。

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
|---|---|
| `packages/core/src/service.ts:672` `continueTask` | 換新 session 的完整流程：檢查 `AGENT_BUSY`、組交接摘要、把用量併進 `Task.usage`、換 `runId` 與 `launchedAt`、`startTaskSession(..., brief)`，失敗時還原。可以傳 `wrapBrief`（夜班就這樣用，:856）。成員不是參數，啟動時才從 `task.agentId` 讀，所以換手前先改 `agentId` 就會換成員。 |
| `service.ts:1145` `launchCommand` | 有 `continuation` 時不跑 Jev 路由，沿用卡片已定的模型與 effort（:1164）。模型取 `taskModel(task) ?? route.model`（:1097）。`memberLaunchInfo(task)`（:1118）依 `agentId` 帶入成員的指示、經驗與 skill。 |
| `service.ts:781` `startTask` | 只接受待辦卡片，移到進行中後 `startTaskSession`。沒有傳交接摘要的參數，第一個階段需要加一個內部參數。 |
| `service.ts:499` progress `onUpdate` | 每次 activity 改變都會呼叫，`settleIdleDispatched`（:909）在這裡判斷「結束回合但沒回報」，用 `activity.at > briefedAt` 排除前一個 session 的舊狀態。流程的回合結束判斷掛在同一個地方，用同樣的寫法。 |
| `service.ts:1628-1683` `queueRetro` / `runRetro` | 每個成員一個佇列，依序覆盤。`runRetro` 只讀 `task.retro.transcripts`，結果寫回 `task.retro`。`runTranscripts(task)`（:592）只回傳目前這一輪的對話紀錄（`since = launchedAt`），所以在換 session 前取一次，就剛好是這個階段的紀錄。 |
| `service.ts:2557` `vibeflow:cleanupTask` | 卡片完成時觸發整張卡的覆盤（:2569 的 `learns`）。流程卡要跳過這裡，因為每個階段已經覆盤過。 |
| `service.ts:2830` `agents:dispatch` | 名額檢查用 `assignedCards(seat, board)`（只算進行中且 `agentId` 是該成員的卡片）加上 `dispatching` 預留表，在同一段同步程式裡檢查並預留。流程換手沿用同一張預留表。 |
| `service.ts:2175` `vibeflow:sendMessage`、`mailbox.deliver` | 要送進 session 的文字都經過 `mailbox.ts`，不會打進權限對話或使用者還沒送出的草稿。關卡的「退回修改」「提醒它回報」用 `mailbox.deliver`。 |
| `packages/core/src/agent-crew.ts` | 純函式，renderer 可直接用（在 `test/core-boundary.test.mjs:76` 的 `RENDERER_SAFE` 清單）。席位狀態由進行中卡片的 `agentId` 推導，所以等成員空位的流程卡清掉 `agentId` 就不佔名額。 |
| `packages/core/src/agent-retro.ts:97` `RetroInput` / `retroPrompt` | 輸入是成員內容、卡片標題描述與變更摘要、對話紀錄。要加「階段名稱」與「導正訊號」（驗收失敗報告、被你改過的回覆）兩個可選欄位。 |
| `packages/core/src/release.ts:10` `holdsSlot`、`:38` `dispatchable` | 夜班的名額與可派卡片。流程卡要排除在兩者之外（spec「本次不包含」）。 |
| `packages/core/src/artifacts.ts` | 每張卡的 Artifacts 資料夾（`VIBEFLOW_ARTIFACTS_DIR`），`listArtifacts` / `readArtifact`，前端用 `task:readArtifact` 讀。spec、plan、各階段報告都放這裡，檔名固定。 |
| `packages/core/builtin-skills/pr-watch/scripts/pr-watch.mjs` | 純 Node 加 `gh`，參數 `--pr --state --since-now`，用 exit code 回報事件：10 comments、11 base、12 checks、0 merged/closed、2 error。可以由 host 以子程序執行，cwd 設成 worktree。 |
| `packages/core/builtin-skills/address-review/scripts/review.mjs` | `fetch [PR]` 列出還沒回覆的項目；`reply [PR]` 從 stdin 讀 `[{id, body}]`，送出並附「已處理」標記。host 可以直接執行這兩個子命令。 |
| `packages/cli/src/task-command.ts:452` `HOST_COMMANDS`、`:459` `hostCommand` | 需要 host 的子命令從這裡經 WebSocket 呼叫 handler；`VIBEFLOW_TASK_ID` 是 `--task` 的預設值。 |
| `packages/core/src/store.ts` `Task`、`AgentCrewSettings`（:268） | 流程狀態放在 `Task` 的新欄位，流程設定放在 `settings.agentCrew`；兩者都是可選欄位。 |
| `renderer/components/agent-crew/agent-crew-view.tsx`（505 行）、`seat-detail.tsx`、`dispatch-dialog.tsx` | Agent 頁的版面、成員卡、派工對話框。流程區插在成員格線上方。 |
| `renderer/components/markdown-content.tsx` | 既有的 Markdown 渲染（含 mermaid），審閱面板直接用。 |
| `renderer/lib/view-persistence.ts` | 網址記錄 `view` 與 `task`。Agent 頁上的 `task` 就拿來表示打開中的流程卡，不新增參數。 |
| 測試 | `test/agent-crew-service.test.mjs`（`createCore` 加假的 `SessionBackend` 與 `agentRunner`）、`test/agent-crew.test.mjs`、`test/store-migration.test.mjs`、`test/support/repo.mjs` 的 `makeRepo()`。e2e 的假 agent（`e2e/web.e2e.mjs:59`）不會寫 hook 事件，測試可以自己寫 `Stop` 事件到 `<worktree>/.vibeflow-events` 模擬回合結束。 |

## 方案與取捨

### 1. 一張卡、多個 session，換手沿用 `continueTask`

每個階段開始時，先把卡片的 `agentId`、`agentCli`、`model`、`effort` 換成該階段的設定，再呼叫 `continueTask`，並用 `wrapBrief` 換上階段的交接摘要。直接改卡片自己的欄位，是因為啟動、分岔、進度追蹤、覆盤都讀這些欄位，改一處全部一致。流程開始時把卡片原本的值存在 `pipeline.cardDefaults`，流程結束或停止時還原。

第一個階段用 `startTask` 加一個內部參數傳交接摘要。有交接摘要時不跑 Jev 路由；階段與卡片都沒指定模型時，就用 CLI 預設模型。

另一個做法是每個階段一張卡，用 `--after` 串起來。但每張卡有自己的 branch，各階段要在同一個 branch 上接力，所以不採用。

### 2. 引擎放在新模組，service.ts 只接線

service.ts 已經 3077 行。流程拆成：

- `pipeline.ts`：沒有 import 的純函式與型別，renderer 也能用。內容包括階段清單與中文名稱、下一步的決定（`decideNext`）、各階段的交接摘要文字、關卡種類與文案、流程列要顯示的資料（`pipelineRow`）、Artifacts 檔名。
- `pipeline-checks.ts`：階段的 git 檢查。包括這段有沒有 commit、worktree 是否乾淨、改到哪些檔案、有沒有動到鎖定檔案，以及 PR 是否存在。
- `pipeline-engine.ts`：`createPipelineEngine(deps)`，跟 `notifier.ts` 一樣用注入的相依物件，不直接碰 store 或 session。負責開始、回報、回合結束、換手、關卡操作、等空位、取消，以及 host 重啟後的接續。
- `pr-watcher.ts`：host 端執行 pr-watch 腳本的子程序管理，每張卡一個，可以停止，exit 時回呼引擎。

### 3. 流程狀態存在卡片上

```ts
type PipelineStageId = 'plan' | 'tests' | 'implement' | 'verify' | 'pr' | 'feedback'
interface PipelineStageConfig { memberId?: string; agentCli?: AgentCliId; model?: string; effort?: AgentEffort }

interface TaskPipeline {
  stages: PipelineStageId[]                  // 開啟的階段，依固定順序
  config: Partial<Record<PipelineStageId, PipelineStageConfig>>  // 派工時的快照
  confirmPlan: boolean
  maxRounds: number
  stage: PipelineStageId
  step?: 'triage' | 'fix' | 'rebase'         // PR 回饋內的子步驟
  phase: 'running' | 'gate' | 'waiting_slot' | 'watching' | 'ended'
  gate?: { kind: PipelineGateKind; reason?: string; at: number }
  round: number
  reported?: { at: number; verdict?: 'pass' | 'fail' }
  stageStartedAt: number
  stageStartSha?: string
  locked?: string[]
  pr?: { number: number; url?: string }
  feedback: number                           // 第幾次 PR 回饋
  note?: string                              // 你在關卡寫的意見，帶進下一個交接摘要
  cardDefaults: { agentCli?: AgentCliId; model?: string; effort?: AgentEffort; agentId?: string }
  history: PipelineRun[]                     // 每一段：階段、子步驟、輪、成員、runId、起訖、結果、判定、報告檔名、commit 數、覆盤狀態
  ended?: { reason: 'merged' | 'closed' | 'stopped' | 'no_pr'; at: number }
}
```

`Task.pipeline?: TaskPipeline` 與 `AgentCrewSettings.pipeline?: PipelineSettings` 都是可選欄位，舊 store 不需要轉換；舊版程式讀到時會忽略，卡片就是一般卡片（AC-15）。`migrateStore` 不需要改，但要加一個測試確認不會碰這兩個欄位。

### 4. 回報與回合結束分開

- agent 執行 `vibeflow task stage done [--verdict pass|fail]`。新的 handler `pipeline:report` 只記下 `reported`，不換手。
- 換手時機是 `onUpdate` 收到回合結束（`waiting` + `input`、不在背景執行，且 `activity.at > stageStartedAt`）：
  - 有 `reported`：執行完成條件檢查，再依 `decideNext` 換手或停在關卡。
  - 沒有 `reported`：停在「沒有回報」關卡。
- 關卡期間 session 保持開著（D8）。你和 agent 對話時 activity 會變成 `working`，引擎就把 phase 改回 `running`；它再回報、結束回合後，重新走一次上面的判斷。所以「退回修改」只是把意見送進同一個 session。
- 報告與產出放在 Artifacts，檔名固定：`spec.md`、`plan.md`、`tests.md`、`verify-r<輪>.md`、`pr-triage-<次>.json`、`pr-replies-<次>.json`。交接摘要會告訴 agent 要寫哪個檔，CLI 不需要 `--report` 參數。

### 5. 權限只在換手時用 git 檢查

`stageStartSha` 在每段開始時記下 `HEAD`。檢查內容：

| 階段 | 檢查 |
|---|---|
| 驗收測試 | `stageStartSha..HEAD` 有 commit、`git status --porcelain` 為空；改到的檔案寫進 `locked`。 |
| 實作 | 有 commit、worktree 乾淨、`git diff --name-only stageStartSha..HEAD` 和 `locked` 沒有交集。 |
| 驗收 | 這段改到的檔案都在 `locked` 裡、worktree 乾淨、有判定、`verify-r<輪>.md` 存在。 |
| 規劃 | `spec.md`、`plan.md` 存在，且 spec 有驗收條件（`AC-` 或「驗收條件」段落裡至少一個項目）。 |
| 開 PR | `prStatus(worktree)` 回傳開著的 PR。 |

不加 Claude 的 deny 規則：Codex 沒有對應做法，而且同一件事會變成兩套規則。

### 6. 名額與等空位

換手前，用 `agents:dispatch` 同一套 `assignedCards` 加 `dispatching` 檢查下一個成員的名額：

- 滿額時清掉 `agentId`，phase 設為 `waiting_slot`。
- 每次 `state:changed` 時，引擎檢查等空位的卡片，有名額就開始。檢查依卡片在流程區的順序進行，避免兩張卡搶同一個位子。
- 第一個階段滿額時，卡片留在待辦，只寫入 `pipeline`。

### 7. PR 回饋由 host 監聽

進入 PR 回饋時，結束 session（`teardownTask` 只結束 agent session，不動 worktree），清掉 `agentId`，phase 設為 `watching`，由 `pr-watcher.ts` 執行腳本：

| 事件 | 處理 |
|---|---|
| comments | 用 `review.mjs fetch` 取得未回覆清單，放進驗收成員的交接摘要，開分流 session（`step: 'triage'`）。它寫 `pr-triage-<n>.json`。 |
| 分流有要改的項目 | 開實作 session（`step: 'fix'`）修正並推送，寫 `pr-replies-<n>.json`；接著由驗收成員重新驗收，算一輪。 |
| 不用改，或驗收已通過 | 停在「確認 PR 回覆」關卡。 |
| 你在關卡送出 | host 用 `review.mjs reply <PR>` 送出勾選、編輯過的回覆，再重新開始監聽。 |
| base | 開實作 session（`step: 'rebase'`），交接摘要沿用 pr-watch skill 的 rebase 規則。 |
| checks | 這版不處理，記錄一筆後繼續監聽。spec 沒有包含 CI 失敗的處理。 |
| merged / closed | 流程結束，還原卡片設定。 |
| error | 停在「監聽失敗」關卡，可以重試。 |

腳本的狀態檔放在 `<storeDir>/pipeline/<taskId>/pr-watch.json`。host 重啟時，為所有 `watching` 的卡片重新開始監聽。

### 8. 依階段覆盤

- `runRetro(memberId, taskId, scope?)` 多一個可選的 `scope: { runId, transcripts, stageLabel, signals }`。
- 有 `scope` 時讀 `scope.transcripts`，結果寫進 `pipeline.history` 對應那一段的 `retro`，不寫 `task.retro`。
- 換手前用 `runTranscripts(task)` 取這一段的對話紀錄，再排進 `queueRetro`。
- `cleanupTask` 遇到有 `pipeline` 的卡片時不排整張卡的覆盤。
- `agents:retro` 加可選的 `runId`，用來重試某一段失敗的覆盤。

### 9. 手動操作與看板

引擎在每次 `state:changed` 時對照流程卡的欄位：

- 流程卡出現在待辦，而 phase 不是 `waiting_slot`：取消流程，清掉 `pipeline` 並還原卡片設定。
- 出現在已完成：結束流程。
- 等空位的待辦卡被人手動啟動：也算取消，變回一般卡片。

這樣不用改看板與拖曳的程式碼。

### 10. 前端

在 Agent 頁加流程區（D5），元件放在 `renderer/components/agent-crew/pipeline/`：

| 元件 | 內容 |
|---|---|
| 流程區 | 列表 |
| 詳細面板 | 一般模式與審閱模式共用的側邊面板 |
| 審閱面板內容 | 依關卡種類切換 |
| 回覆確認清單 | 確認 PR 回覆時使用 |
| 流程派工對話框 | 兩步：選卡片、安排階段 |
| 流程設定對話框 | 每個階段的預設成員與模型，以及輪數上限 |

其他前端改動：

- 「在等你」的數字、右側清單、成員卡的流程標記都加上流程卡。
- Agent 頁籤的數字目前沒有，這次新增。
- 網址的 `task` 在 Agent 頁代表打開中的流程卡。
- Artifacts 的內容用 `task:readArtifact` 讀，`MarkdownContent` 渲染。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
|---|---|---|
| `packages/core/src/pipeline.ts`（新增） | 型別、階段、`decideNext`、交接摘要、關卡文案、`pipelineRow`、Artifacts 檔名；沒有 import | AC-3 至 AC-14 |
| `packages/core/src/pipeline-checks.ts`（新增） | 階段完成條件的 git 與 Artifacts 檢查 | AC-4、AC-5、AC-7 |
| `packages/core/src/pipeline-engine.ts`（新增） | 開始、回報、回合結束、換手、關卡操作、等空位、取消、重啟接續 | AC-3 至 AC-14 |
| `packages/core/src/pr-watcher.ts`（新增） | 以子程序執行 pr-watch 腳本、事件回呼、停止、重啟接續 | AC-7、AC-8、AC-9 |
| `packages/core/src/store.ts` | `Task.pipeline`、`AgentCrewSettings.pipeline` 型別 | AC-2、AC-15 |
| `packages/core/src/service.ts` | 建立引擎並接上 `onUpdate`、`state:changed`、host 啟動；`startTask` 的內部交接摘要參數；`runRetro` 的 `scope`；`cleanupTask` 跳過流程卡；`vibeflow:setSettings` 驗證流程設定；新 handler：`pipeline:start`、`pipeline:report`、`pipeline:decide`、`pipeline:replies`；`agents:retro` 的 `runId` | AC-2 至 AC-14 |
| `packages/core/src/agent-retro.ts` | `RetroInput` 加 `stage`、`signals` | AC-12 |
| `packages/core/src/release.ts` | `holdsSlot`、`dispatchable` 排除流程卡 | AC-1 |
| `packages/core/src/client.ts`、`renderer/lib/api.ts` | 新方法：`startPipeline`、`reportPipelineStage`、`decidePipeline`、`sendPipelineReplies` | AC-3、AC-8 |
| `packages/cli/src/task-command.ts`、`packages/cli/src/main.ts` 說明 | `vibeflow task stage done [--verdict pass\|fail] [--task <id>]` | AC-4 |
| `renderer/lib/pipeline.ts`（新增） | 從 core 再匯出 `pipeline.ts`；`test/core-boundary.test.mjs` 的 `RENDERER_SAFE` 加上 `pipeline.ts` | — |
| `renderer/components/agent-crew/pipeline/*.tsx`（新增） | 流程區、詳細與審閱面板、回覆確認、派工與設定對話框 | AC-2、AC-3、AC-16 至 AC-18 |
| `renderer/components/agent-crew/agent-crew-view.tsx`、`crew-parts.tsx`、`crew-dashboard.tsx`、`card-face.tsx` | 插入流程區；「在等你」與成員卡的流程標記 | AC-16 |
| `renderer/components/ui/view-tabs.tsx`、`renderer/pages/home.tsx` | Agent 頁籤的等你數字；`task` 參數在 Agent 頁打開流程卡 | AC-16、AC-17 |
| `test/pipeline.test.mjs`（新增） | `decideNext`、交接摘要、`pipelineRow` 的純函式測試 | AC-5、AC-6、AC-14 |
| `test/pipeline-engine.test.mjs`（新增） | 用 `createCore`、假 session 與 `makeRepo()` 跑完整流程 | AC-3 至 AC-13 |
| `test/pr-watcher.test.mjs`（新增） | 用假的 watcher 腳本驗證事件處理 | AC-7 至 AC-9 |
| `test/store-migration.test.mjs` | 舊 store 與含 `pipeline` 的 store | AC-15 |
| `e2e/web.e2e.mjs` | 流程派工，到「確認規劃」關卡並放行 | AC-1、AC-3、AC-4、AC-17 |
| `docs/feature-map.md`、`docs/cli-reference.md`、`packages/core/IPC_API_MAP.md`、`AGENTS.md`、`test/README.md` | 新入口 06.12、CLI、handler、不變式、測試對照 | — |

## 實作順序

1. **型別與純函式**：`store.ts` 的型別、`pipeline.ts`、`test/pipeline.test.mjs`、`core-boundary` 清單。驗證：`npx tsc --noEmit -p tsconfig.json`、`node scripts/run-tests.mjs ./test/pipeline.test.mjs ./test/core-boundary.test.mjs`。
2. **檢查與引擎**：`pipeline-checks.ts`、`pipeline-engine.ts`、`service.ts` 接線與 handler、`startTask` 參數、`release.ts` 排除。測試涵蓋規劃、驗收測試、實作、驗收、開 PR 的換手、鎖定檔案退回、輪數、等空位、沒有回報、取消、重啟接續。驗證：`node scripts/run-tests.mjs ./test/pipeline-engine.test.mjs` 與 `npm test`。
3. **依階段覆盤**：`runRetro` 的 `scope`、`agent-retro.ts`、`cleanupTask` 跳過流程卡。驗證：`pipeline-engine` 與 `agent-crew-service` 測試。
4. **PR 回饋**：`pr-watcher.ts`、分流、修正、回覆確認、`review.mjs reply`、merged 與 closed。驗證：`test/pr-watcher.test.mjs`、`npm test`。
5. **CLI 與 client**：`task stage done`、`client.ts`、`api.ts`、`IPC_API_MAP.md`。驗證：`npx tsc --noEmit -p tsconfig.json`、`npm test`。
6. **前端**：流程區、詳細與審閱面板、對話框、「在等你」、頁籤數字、網址。驗證：`npx tsc --noEmit -p renderer/tsconfig.json`、`npm test`（含 `ui-consistency`）、`npm run build:web`。
7. **e2e 與手動驗收**：e2e 走到確認規劃並放行。手動用臨時 store、臨時 repo 與真的 Claude 跑一張小卡，走完 6 個階段；PR 回饋用你指定的測試 repo，沒有就跳過並記錄。完成後清除所有測試資料。
8. **文件**：feature map、CLI 參考、AGENTS.md 不變式、test/README.md，以及這份 plan 的實作紀錄。

## 風險與依賴

- **回合結束的判斷依賴 hook**：Claude 靠 `Stop` hook 事件；Codex 只靠對話紀錄推導，可能晚幾秒或判斷不到。Codex 階段判斷不到時會停在「沒有回報」，你可以按「視為完成」。測試兩種 CLI 各跑一次。
- **agent 回報後又繼續做事**：換手只在回合結束時發生，不會打斷它；回合結束時才檢查 git，所以回報之後的 commit 也會算進這一段。
- **等空位時有人打開工作區按繼續**：卡片會用沒有成員的設定恢復舊 session。這版不攔截，引擎看到它在工作時把 phase 設回 `running`，回合結束後照常判斷。在 plan 的實作紀錄註明。
- **改卡片自己的模型欄位**：流程中途看板顯示的是目前階段的模型；流程結束或停止時還原。host 在流程中當掉時，`cardDefaults` 還在卡片上，重啟後照常還原。
- **PR 監聽腳本是 Library 裡的 skill 檔**：host 從 builtin 路徑（`packages/core/builtin-skills/` 或 npm 版的 `dist/builtin-skills/`）執行，不從使用者的 Library 執行，避免使用者改過的版本行為不同。
- **`review.mjs reply` 送出後不能撤回**：只在你按「送出」後執行，送出的內容就是畫面上勾選、編輯後的文字。
- **測試會啟動真的 agent 與 GitHub**：手動驗收只在臨時 store 與臨時 repo 上進行；PR 回饋需要真的 GitHub repo，沒有指定時不做，並在紀錄中寫明。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
|---|---|---|
| 型別（core） | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| 型別（renderer） | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元與整合測試 | `npm test` | AC-1 至 AC-15、AC-18 |
| 建置 | `npm run build:web` | 工程品質 |
| e2e | `npm run test:e2e` | AC-1、AC-3、AC-4、AC-17 |
| 手動：完整流程 | 臨時 store 與 repo，三個成員，Claude 跑一張小卡：確認規劃、驗收測試鎖檔、實作、驗收失敗一次後通過、開 Draft PR | AC-3 至 AC-7、AC-12 |
| 手動：關卡 | 實作階段故意改鎖定檔案；agent 不回報；第一階段成員滿額；拖回待辦；host 重啟 | AC-5、AC-10、AC-11、AC-13、AC-14 |
| 手動：版面 | 在瀏覽器比對設計稿的流程區、詳細面板、審閱面板、派工與設定對話框，並截圖 | AC-16、AC-17 |
| 手動：PR 回饋 | 需要你指定測試用的 GitHub repo；沒有就跳過並記錄 | AC-8、AC-9、AC-18 |

## 待確認事項

- 無。PR 回饋的手動驗收需要一個可以開 PR 的測試 repo；沒有的話，這部分只靠 `test/pr-watcher.test.mjs` 的假腳本驗證。

## 實作與驗證紀錄

2026-12-14

**實作與 plan 不同的地方**

- 新增 `pipeline:saveSettings` handler，「流程設定」只寫 `settings.agentCrew.pipeline`，不經 `vibeflow:setSettings`。
- 交接摘要拆到 `pipeline-brief.ts`，引擎只負責判斷與換手。
- 一段 run 用卡片的 `launchedAt` 辨識（`PipelineRun.launchedAt`），不用 `runId`：卡片第一次啟動時 `runId` 還是空的。
- tick 的「有人手動啟動就取消流程」只在 `in_progress`、這段還沒跑過、而且在等空位或成員已移除時成立。原本的規則會把第一次啟動就失敗（`launch_failed`）的卡片連流程一起清掉。
- 沒有對話紀錄的 run（例如還沒啟動就停止流程）不覆盤，避免白跑一次 headless agent。
- 等空位時有人在工作區按繼續：照風險一節所寫，不攔截。

**驗證結果**

| 檢查 | 結果 |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | 通過 |
| `npx tsc --noEmit -p renderer/tsconfig.json` | 通過 |
| `npm test` | 917 個全過（含 `pipeline.test.mjs` 7 個、`pipeline-engine.test.mjs` 8 個、`store-migration` AC-15、`task-cli` 的 `task stage done`） |
| `npm run build:web` | 通過 |
| `npm run test:e2e` | 8 個全過（新增流程派工 → 確認規劃 → 交給實作） |
| 手動：版面 | 臨時 store 與種子資料：流程列（確認規劃、決定下一步、等成員空位、實作第 2 輪）、Agent 頁籤與頁首的等你數字、面板（spec、驗收報告、階段紀錄、覆盤重試、等你 i/n）、派工對話框、流程設定寫入、停止流程 |

**沒有驗證的項目**

- 真的 Claude 跑完 6 個階段、在 GitHub 開測試 PR 驗證 PR 回饋（AC-8、AC-9、AC-18 的手動部分）。這些由 `pipeline-engine.test.mjs` 以假 session、假 pr-watch、假 `review.mjs` 驗證。
- Codex 階段的回合結束判斷。
