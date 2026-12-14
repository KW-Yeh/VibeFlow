# Plan：階段流程（實驗性）

- 狀態：v1、v2 已確認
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

## v2：驗收測試併入規劃、master 流程、夜班、子卡 branch

對應 spec v2（D9 至 D14、AC-19 至 AC-26），2026-12-14。使用者 2026-12-14 確認 v2，授權直接實作，決策有變再告知，完成後合併 main 並發布。

### 現有程式碼調查（v2）

- **tests 階段**：`pipeline.ts:11` 的 `PIPELINE_STAGES`、`STAGE_LABELS.tests`、`PIPELINE_FILES.tests`；鎖定在 `pipeline-engine.ts:369-376`（tests 的完成檢查寫入 `locked`／`lockedSha`），之後實作的 `lockedDrift`（`:379-390`）、驗收的鎖定範圍（`:354`、`:414-420`）、`replan` 清除鎖定（`:654`）都只讀 `locked`，與是哪個階段寫的無關。交接摘要在 `pipeline-brief.ts:55-61`。流程列與派工表格都迴圈 `PIPELINE_STAGES`，沒有 tests 專屬的程式碼；對話框只有 `pipeline-dialogs.tsx:186` 一句提示。
- **master**：`createTaskFromInput`（`tasks.ts:164`）建 master 與子卡；子卡的 `masterId`／`after` 檢查在 `assertMasterRef`／`assertDependencies`（`tasks.ts:97-133`）。master 的系統提示 `masterSystemPrompt`（`launch.ts:329-385`）要 agent 自己用 `VF task create --master …` 建卡；`projects` 以 `--add-dir` 交給 agent（`launch.ts:836`）。前置完成後的接力在 `carryOnAfterDone`（`service.ts:1391-1414`，經 `readyDependents`），只看看板的已完成欄。成員派工用的 `dispatchProblem` 擋掉 master 卡（`agent-crew.ts:62`）與子卡（`:64`），`pipeline:start`（`service.ts:3033`）也沿用它。
- **夜班**：`release.ts` 的 `holdsSlot`（`:10-14`）與 `isReady`（`:30-32`）整張排除流程卡與 master。`dispatchCard`（`service.ts:898-911`）待辦卡用 `startTask`，第一次啟動時由 `service.ts:1278-1281` 注入 `nightShiftBrief`。`settleIdleDispatched`（`service.ts:959-976`）把「回合結束卻沒標狀態」的派出卡改成「待你確認」——流程卡每次換手都會結束回合，必須排除。晨報列（`report.ts:68-131`）只有狀態、PR、用量與事件。「準備開工」不是建卡參數，CLI 建卡後用 `setTaskStatus(…, 'ready')`（`task-command.ts:441-443`）。
- **branch**：建卡時由標題產生名稱（`tasks.ts:211-217`），建 worktree 時 `resolveBranchName`（`git.ts:348-369`）遇到既有 branch 或資料夾才加 `-<id>`。`ensureProvisioned` 只防同一張卡重複建立（`service.ts:1452` 的 `provisioning` Map），同一個專案的兩張卡可以同時 `fetch` 與 `worktree add`。

### 方案（v2）

**1. 驗收測試併入規劃（D9）**

- `PIPELINE_STAGES` 改為 `plan, implement, verify, pr, feedback`；`'tests'` 只留在讀舊資料的轉換裡。
- 規劃的完成檢查改為：`spec.md`（至少一條驗收條件）、`plan.md`、`tests.md` 都在，worktree 乾淨；這段有 commit 時，`facts.changed` 成為 `locked`、HEAD 成為 `lockedSha`（把原本 tests 分支的程式搬過來）。沒有 commit（`tests.md` 說明沒有測試方式）就沒有鎖定檔案。鎖定在進「確認規劃」關卡之前就算好；退回修改後重新檢查時以 `stageStartSha` 重算。
- 規劃的交接摘要合併原本兩段的要求；「不改產品程式碼」仍只靠指示（和 v1 的驗收測試階段相同，系統分不出哪些是測試檔）。
- **讀到舊資料**：新增 `migratePipeline(p)`，在 host 啟動與每次 tick 讀流程時套用：`stages` 拿掉 `tests`；目前停在 `tests` 的卡開新關卡 `flow_updated`（動作「繼續到實作」「停止流程」）。「繼續到實作」照原本 tests 的完成檢查算鎖定後換手。

**2. 子卡 branch 不撞名（D14）**

- `ensureProvisioned` 加上依專案排隊：`Map<projectPath, Promise>` 串起同一個專案的 provision，`resolveBranchName` 因此一定看得到前一張剛建立的 branch。這也修好一般卡片在夜班同時啟動時的同一個競態。
- 拆分檢查時，`split.json` 指定的 branch 要通過 `check-ref-format`，而且在同一份拆分、看板上同專案的卡片（`task.branch`）、本地與 origin 都不存在；建卡時標成 `branchExplicit`。
- 沒指定的子卡在建卡時就避開：同一份拆分與看板上同專案的卡片已用的名稱，加 `-<id>`。

**3. master 流程（D10、D11、D12）**

- `TaskPipeline` 新增可選欄位：`kind: 'master'`、`master: { confirmSplit, child: { config, confirmPlan, maxRounds }, items?, childIds? }`；子卡新增 `child: { template }`。master 的階段 id：`split, dispatch, children, integrate`，`pipelineRow` 依 `kind` 選階段清單。
- 新增 `pipelineStartProblem`（`pipeline.ts`，renderer 與 `pipeline:start` 共用）：待辦的 master 卡可以走流程；子卡、造型卡、noBranch／inPlace 照樣拒絕；其餘沿用 `dispatchProblem`。
- **拆分**：照一般階段 launch，成員在 master 的資料夾工作。`buildAgentCommand` 遇到 `task.pipeline?.kind === 'master'` 時不用 `masterSystemPrompt`，改用新的 `masterPipelinePrompt`：只寫 `spec.md` 與 `split.json`，不建卡、不啟動卡片。
- **拆分檢查**：`parseSplit`（`pipeline.ts`，純函式）檢查格式與流程範本、`after` 只指向同一份拆分的 key 且沒有循環；`pipeline-checks.ts` 再檢查專案是 git repo 與 branch（見第 2 點）。master 沒有 repo，跳過所有 git 檢查。
- **確認拆分**：新關卡 `confirm_split`；`pipeline:decide` 多一個可選參數 `templates`（key → `full`／`implement`），放行時寫回。
- **派出子卡**：host 依拓撲順序呼叫 `createTaskFromInput`（帶 `masterId`、`after` 對應到新卡 id、base branch、branch），每張子卡寫入 `pipeline`：沒有前置的直接 `start`；有前置的寫成新 phase `waiting_deps`，tick 時檢查前置。
- **前置怎樣算完成**：前置子卡的流程結束（PR merge／關閉，或沒有開 PR 階段而結束），或者前置在**另一個專案**且已進入 PR 回饋。同一個專案的前置要等它的 PR merge，因為後一張子卡的 branch 從 base 開出，沒有 merge 就拿不到前置的程式碼。子卡不走 `carryOnAfterDone`：`readyDependents` 排除帶 `pipeline` 的卡。
- **等子卡**：master phase `waiting_children`，沒有 session。tick 計算子卡狀態：全部已開 PR 或流程已結束就進整合驗收；有子卡被停止流程或拖回待辦時開關卡 `child_dropped`（動作「重新派這張」「不等它」）。
- **整合驗收**：master 的新 session（`continueWith`，整合驗收成員）；`buildAgentCommand` 的 `readDirs` 加上子卡的 worktree，讓 agent 唯讀看各子卡的變更。交接摘要列出每張子卡的專案、branch、PR、Artifacts 路徑。檢查 `integration.md` 與 verdict。失敗開 `integration_failed` 關卡：「開修正卡」讓拆分成員在新 session 把修正卡加進 `split.json`（新的 key），重新檢查、建卡、回到等子卡；「仍然結束」；停止流程。
- 停止 master 流程：master 回到一般 master 卡，子卡的流程不動。

**4. 夜班（D13）**

- `pipeline:start` 多一個 `tonight`：流程寫在卡片上、phase `scheduled`，卡片留在待辦並標「準備開工」，不啟動。
- `release.ts`：`isReady` 放行 phase 為 `scheduled` 的流程卡與 master；`holdsSlot` 把「這一批派出、phase 為 running／waiting_slot」的流程子卡與一般流程卡算一個名額，master 不算；關卡時狀態改成「待你確認」或「已開 PR」，照既有的 `SLOT_FREEING` 釋出名額。
- `dispatchCard`：流程卡交給引擎的 `launchScheduled` 開第一個階段，不走 `startTask`／`nightShiftBrief`；`service.ts:1278` 的夜班摘要注入跳過流程卡；`settleIdleDispatched` 跳過流程卡。
- 引擎的 `isNight(task)`：卡片有 `dispatch`，而且那一批還開著。夜裡：
  - `confirm_plan`／`confirm_split` 自動放行，記在該段 run 的 `autoApproved`。
  - 開 PR 完成後不進 PR 回饋，開關卡 `night_pr`（動作「開始監聽 PR」「停止流程」），狀態標「已開 PR」。
  - 其他關卡：照常開關卡，另外用 `setTaskStatus` 標「待你確認」，理由是關卡說明。
  - 交接摘要多一段夜班規則：不要停下來問，有疑問寫進待確認事項。
- 夜裡拆出的子卡：建卡後標「準備開工」、phase `scheduled`（有前置的先 `waiting_deps`，前置完成時若那一批還開著就轉 `scheduled`，否則直接開始）。
- 晨報：`ReportRow` 加上可選的 `pipeline` 摘要（走到哪個階段、停在哪個關卡、自動放行過的確認），`reportTable` 與敘述都帶上。

**5. 介面**

- 流程派工：清單改用 `pipelineStartProblem`，master 卡可選；第二步依卡片種類顯示一般流程或 master 設定（拆分與整合驗收的成員、子卡的階段表、拆分確認、子卡的規劃確認）；底部「現在開始／今晚派工」。
- 流程區：master 一列 4 格，目前欄顯示「子卡 2 / 5 已開 PR」「1 張子卡等你」；子卡列縮排在 master 下方。「排進今晚」與「已開 PR（夜班）」用既有狀態樣式。
- 審閱面板：`confirm_split` 左邊 spec.md 與子卡表（流程範本可改），`integration_failed` 讀 integration.md，`child_dropped`、`flow_updated`、`night_pr` 只有按鈕。

### 預計修改（v2）

| 檔案 | 改動 |
|---|---|
| `packages/core/src/pipeline.ts` | 階段清單、master 階段與欄位、新 phase 與關卡、`migratePipeline`、`parseSplit`、`pipelineStartProblem`、流程範本、`pipelineRow` 依 kind |
| `packages/core/src/pipeline-engine.ts` | 規劃鎖定、舊資料轉換、master 四個階段、`waiting_deps`、夜班行為、`launchScheduled` |
| `packages/core/src/pipeline-checks.ts` | 拆分檢查（repo、branch）、master 跳過 git |
| `packages/core/src/pipeline-brief.ts` | 合併後的規劃、拆分、修正卡、整合驗收、夜班段落 |
| `packages/core/src/launch.ts` | `masterPipelinePrompt`；`readDirs` 可加子卡 worktree |
| `packages/core/src/service.ts` | `pipeline:start` 的 `tonight` 與 master、`pipeline:decide` 的 `templates`、依專案排隊 provision、`dispatchCard`／夜班摘要／`settleIdleDispatched` 排除流程卡、建子卡 |
| `packages/core/src/release.ts`、`dependencies.ts`、`report.ts` | 夜班名額與可派出、`readyDependents` 排除流程卡、晨報流程摘要 |
| `packages/core/src/client.ts`、`renderer/lib/api.ts` | `pipeline.start` 的新參數、`decide` 的 `templates` |
| `renderer/components/agent-crew/pipeline/*` | 派工對話框、流程區、面板的新關卡 |
| 測試 | `pipeline.test.mjs`、`pipeline-engine.test.mjs`、release／report 測試、provision 競態測試、e2e |
| 文件 | feature-map 06.12、IPC_API_MAP、cli-reference、AGENTS.md、test/README.md、night-shift 與 master-cards spec 的交叉說明 |

### 實作順序（v2）

1. 驗收測試併入規劃與舊資料轉換（AC-4、AC-5、AC-14、AC-19）。
2. 依專案排隊 provision（AC-26 的競態部分）。
3. master 流程 core：型別、`parseSplit`、拆分檢查、提示詞、四個階段、子卡建立與前置（AC-20 至 AC-23、AC-26）。
4. 夜班（AC-24、AC-25）。
5. 介面。
6. 文件、e2e、完整 DoD。

### 風險（v2）

- **降版**：v4.27 的程式讀到 master 流程（未知的階段 id）或 v2 的新 phase，行為未定義。實驗功能，plan 只保證新版讀舊資料（AC-19），不保證舊版讀新資料；在紀錄中註明。
- **同專案前置等 merge**：同一個專案裡有先後順序的子卡，要等前一張 PR merge 才開始，可能一整晚只做完第一張。這是 branch 從 base 開出的必然結果；master 拆分時應盡量讓同一個專案的子卡互不依賴，拆分提示詞會寫明。
- **整合驗收讀多個 worktree**：`--add-dir` 只對 Claude 有效；Codex 讀 cwd 以外的檔案依它自己的沙箱設定，整合驗收建議用 Claude，介面提示。
- **夜裡自動放行規劃**：方向錯的規劃會一路做到 PR。這是 D13 的取捨；晨報列出每次自動放行，PR 都是 Draft。

### 驗證計畫（v2）

| 檢查 | 方式 | 驗收條件 |
|---|---|---|
| 規劃寫測試並鎖定、關掉規劃從實作開始 | `pipeline-engine.test.mjs` | AC-4、AC-5、AC-14 |
| 舊流程卡 | 寫入含 `tests` 的流程狀態後重啟 core | AC-19 |
| 拆分格式、循環、branch 衝突 | `pipeline.test.mjs`（`parseSplit`）＋ engine 測試 | AC-20、AC-26 |
| 確認拆分改範本、建子卡、前置 | engine 測試（假 session） | AC-21、AC-22 |
| 整合驗收通過／失敗與修正卡 | engine 測試 | AC-23 |
| 同專案同名子卡同時啟動 | service 測試，兩張卡同時 `pipeline:start` | AC-26 |
| 夜班：排進今晚、名額、自動放行、PR 停下、其他關卡、未排進今晚 | engine＋release 測試 | AC-24、AC-25 |
| 晨報 | report 測試 | AC-24 |
| 介面 | e2e：派工 master 卡到確認拆分；live Web UI 走一次 | AC-20、AC-21 |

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

### v2 實作紀錄

2026-12-14

**實作與 plan 不同的地方**

- 拆分的檢查分兩種：spec.md 缺漏可以「仍然繼續」；split.json 讀不懂、`after` 有循環、專案不存在或 branch 撞名、修正時刪掉原有的卡，一律停在檢查未通過，介面不提供「仍然繼續」。理由：這些情況放行也建不出子卡。
- 子卡的流程設定在派工時一次決定（`master.child`），驗證時要求規劃成員也要有，因為 master 可能把任一張子卡設成「完整」。
- 前置算完成的規則放在 `childDepsDone`（流程卡由引擎判斷），`release.ts` 的 `dependenciesDone` 對流程卡直接放行，否則跨專案、已開 PR 的前置會被夜班擋住。
- 晨報在「原因」欄前面加上流程摘要（目前階段或關卡，以及夜班放行了哪些確認）。
- 舊資料轉換在引擎的 tick 裡做（`migratePipeline`），不在 `migrateStore`：store 版本不變，轉換後立刻寫回。

**驗證結果（v2）**

| 檢查 | 結果 |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | 通過 |
| `npx tsc --noEmit -p renderer/tsconfig.json` | 通過 |
| `npm test` | 925 個全過（新增：舊資料轉換、拆分格式、前置規則、master 起流程的條件；engine 的 master 全流程、同專案同時啟動、夜班、舊流程卡繼續到實作） |
| `npm run build:web` | 通過 |
| `npm run test:e2e` | 9 個全過（流程派工改為新的 5 個階段；新增 master 派工 → 確認拆分改範本 → 建出子卡） |
| 手動：版面 | e2e 中截圖檢查 master 派工對話框、確認拆分面板、master 與子卡的流程列；修掉面板重複的子卡計數 |

沒有驗證：夜班裡 master 拆出的子卡交給下班派工（只有單張卡片的夜班測試），以及 Codex 做整合驗收時讀不到子卡工作目錄的情況。
