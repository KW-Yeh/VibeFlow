# Plan：工廠（原白板；規劃區、閉環執行與成品區）

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：spec.md 2026-12-16 版本；使用者 2026-12-16 確認整份 Spec（「確認 spec，開始寫 plan」）
- 更新日期：2026-12-18
- 確認紀錄：2026-12-16 實作中加入 D21／AC-21（白板任務收工時跑品味評分，使用者說「我認為需要有品味的部分」）。2026-12-16 使用者確認 Plan 與三個待確認事項（造型卡移除、依序做、不加新套件），並改為單一 PR、分 commit（「確認 plan，全部依序做，分 commit 就好最終只要有一個 PR」）
- 設計稿：[VibeFlow 白板閉環設計稿](https://claude.ai/artifact/9GW4nDcFeGSMSyT8fh9pNb)（畫板 1 白板總覽，可互動；畫板 2 閉環樣板編輯）

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
|---|---|
| `packages/core/src/session-backend.ts`、`sessions.ts` | `SessionBackend.start(key, { cwd, command })` 以任意字串 key 開 session，tmux 與 pty 都一樣。白板的 session 不需要是卡片，只要有自己的 key。 |
| `packages/core/src/service.ts:2588`（`pty:start`）、`:2640`（`terminal:start`）、`requireSessionKey` | `pty:start` 只接受卡片；`terminal:start` 接受 `terminal_<uuid>` 的獨立 terminal，`pty:input`／`resize`／`scroll-*` 用 `requireSessionKey` 檢查 key 屬於已知卡片或獨立 terminal。白板的 key 要加進這個檢查。`agents:openSession`（`:3602`）是「不是卡片的 agent session」的前例。 |
| `renderer/components/task-terminal.tsx` | 以 `taskId` 和 `sessionKey` 掛載；`termStart` 走 `pty:start`。白板需要一個只 attach、不由前端啟動的模式。 |
| `packages/core/src/launch.ts`（`assembleCommand`、`buildAgentCommand`、`buildClaudeSettings`） | 組 Claude／Codex 指令、模型、effort、`--settings`、`--plugin-dir`、`CODEX_HOME`、session id 固定。`assembleCommand` 是內部函式，`buildAgentCommand` 綁定 `Task`。需要抽出一個不依賴 `Task` 的入口給白板用。 |
| `packages/core/src/progress-tracker.ts` | `ProgressTarget` 只要 `taskId`、`agent`、`worktreePath`、`sessionId`，可以拿白板的 session key 當 `taskId` 追蹤 transcript、用量、活動與回合結束。 |
| `packages/core/src/pipeline-engine.ts`、`pipeline.ts`、`pipeline-checks.ts`、`pipeline-brief.ts`、`pr-watcher.ts` | 現行階段流程：回報後等回合結束才檢查、換手開新 session、輪數、鎖定檔案（`lockedDrift`）、這段的 git 事實（`stageGitFacts`）、PR 監看（`createPrWatcher`）。依賴全部經過 `PipelineDeps` 注入，可以照同樣的結構寫白板引擎。`pipeline-checks.ts` 與 `pr-watcher.ts` 跟卡片無關，保留並重用；其他三個隨 Agent 頁移除。 |
| `packages/core/src/git.ts` | `provisionWorktree`、`removeWorktree`、`deleteBranch`、`getPrStatus`、`collectDiffEntries` 都以路徑為參數，白板任務可以直接用。 |
| `packages/core/src/taste-service.ts`、`taste/ledger.ts` | `addCandidate` 寫品味候選；復盤節點透過 `vibeflow taste add` 寫入（D17）。收工評分（`captureForScoring`／`queueScoring`）目前吃 `Task`，要改成吃「標題、專案、diff、對話檔」這組材料，讓白板任務收工時也能評分（D21）。 |
| `packages/core/src/notifier.ts` | `NoteKind` 目前是 `launch_failed`、`all_done`；要加白板的等你與收工。 |
| `renderer/lib/attention.ts`、`attention-context.tsx`、`components/decision-bar.tsx`（#142） | `AttentionItem` 以 `taskId` 字串為鍵，`registerAttentionSource` 可以加新來源。`DecisionBar` 依 `taskId` 過濾，可以直接給白板任務 id。`AttentionActions.openTerminal` 等動作要能導到白板側邊欄。 |
| `packages/core/src/store.ts`（`STATE_VERSION = 6`、`migrateStore`、`agents`、`pipeline`、`settings.agentCrew`） | Agent 頁的資料都在主 store。白板改存獨立檔案，主 store 只做移除用的 migration。 |
| Agent 頁現況 | core 約 5,000 行（`agent-crew`、`agent-members`、`agent-retro`、`agent-bundle`、`agent-guards`、`agent-print`、`skins`、`skin-template`、`pipeline*`、`pr-panel`）；renderer `components/agent-crew/`（26 個檔案）、`handoff-overlay.tsx`、`lib/agent-crew.ts`、`lib/use-agent-skin.ts`，以及 `home.tsx`、`done-task-sheet.tsx`、`task-workspace-panel.tsx`、`lib/api.ts`、`lib/types.ts` 的引用；CLI `agent-command.ts`、`skin-command.ts`、`task stage done`；測試 15 個檔案。`isRepolessTask` 在 core 有 19 處、`role: 'skin'` 有 13 處。 |
| `e2e/web.e2e.mjs` | 用假的 claude CLI 跑真的 host，可以加白板流程。 |
| `package.json` | 沒有 canvas 或 graph 套件；`@hello-pangea/dnd` 是沒在用的舊依賴。 |

## 方案與取捨

### 1. 白板任務不是卡片，但走同一套 session 與 git 底層

白板任務、研究、閉環樣板存在獨立的 `<store>/canvas-state.json`（`JsonStore`，自己的版本號），研究與節點的產出放在 `<store>/canvas/`。看板的 `vibeflow-state.json` 不知道白板存在（D4）。

- session key：研究用 `canvas_r_<id>`，節點用 `canvas_n_<taskId>_<runSeq>`。`requireSessionKey` 接受白板正在使用的 key。
- 啟動：從 `launch.ts` 抽出 `buildLaunchCommand({ agent, model, effort, systemPrompt, prompt, cwd, sessionId, library, settings, allowedTools, disallowedTools })`，`buildAgentCommand` 改成呼叫它，卡片行為不變。白板引擎只用這個入口。
- 追蹤：每個節點 run 用 `progressTracker.track({ taskId: <session key>, ... })`，回合結束、等權限、額度用盡都從既有的 `Activity` 與通知取得。

替代方案是把白板任務存成隱藏的卡片，重用 `ensureProvisioned`、`continueTask`。這樣寫得比較少，但每一處讀看板的程式（看板、任務詳情、下班派工、晨報、CLI `task list`）都要加過濾，違反 D4，也容易漏。不採用。

### 2. 引擎照 pipeline-engine 的結構重寫

- `canvas.ts`：型別、內建閉環、節點範本、樣板驗證、`nextStep(state, event)` 這類純函式。所有前進、退回、停下的規則都在這裡，方便單元測試。
- `canvas-engine.ts`：依賴注入（`CanvasDeps`），處理 session 開關、回合結束、完成檢查、PR 監看、排隊與同時執行上限、相依。
- `canvas-brief.ts`：組節點第一則訊息，只放節點勾選的產出（AC-9）。
- `canvas-checks.ts`：完成檢查。重用 `pipeline-checks.ts` 的 `stageGitFacts`、`lockedDrift`，加上寫入權限（唯讀、只改測試）的 diff 檢查。

### 3. 工具與權限

- Claude：唯讀節點用 `--disallowedTools Edit,Write,NotebookEdit`；節點設定的工具清單轉成 `--allowedTools`；研究用 `--settings` 的 `permissions.deny` 擋掉專案資料夾的寫入，只允許寫研究目錄。
- Codex：研究以研究目錄為 cwd、`--sandbox workspace-write` 執行，只能寫研究目錄。節點的寫入限制只靠 prompt，加上換手時的 diff 檢查（spec 限制與依賴已寫明）。
- 「只改測試」的判斷用節點設定的路徑樣式，預設 `**/*.test.*`、`**/*.spec.*`、`test/**`、`tests/**`、`__tests__/**`、`e2e/**`，可以在節點設定裡改。

### 4. 畫板不加新套件

閉環是一列一列的節點，不是自由連線的圖，用 CSS `transform: translate() scale()` 做平移縮放、原生 HTML5 拖曳就夠，設計稿畫板 1 已經用這個做法跑起來。這樣不用加 `@xyflow/react`，也不動 lock 檔。

### 5. 分三個階段，單一 PR

三個階段依序做，每個階段分成幾個 commit，最後開一個 PR（2026-12-16 使用者決定）。

1. 移除 Agent 頁與 store migration（v6 → v7）。這是單向的：migration 會刪檔案。單獨一個 PR 比較好檢查。
2. 白板 core：資料、引擎、CLI、handler、client 與 api 包裝，加單元與 service 測試。沒有 UI，不影響使用者。
3. 白板 UI：頁面、側邊欄、編輯器、通知，加 e2e。

## 預計修改

### PR 1：移除 Agent 頁

| 檔案 | 修改內容 | 對應驗收條件 |
|---|---|---|
| `packages/core/src/agent-crew.ts`、`agent-members.ts`、`agent-retro.ts`、`agent-bundle.ts`、`agent-guards.ts`、`agent-print.ts`、`skins.ts`、`skin-template.ts`、`pipeline.ts`、`pipeline-engine.ts`、`pipeline-brief.ts`、`pr-panel.ts`（刪除） | 移除 Agent 頁、造型、階段流程。`pipeline-checks.ts`、`pr-watcher.ts` 保留給白板。`pr-panel.ts` 先確認是否只服務 Agent 頁，若看板也在用就保留。 | AC-14 |
| `packages/core/src/service.ts` | 移除 `agents:*`、`skins:*`、`pipeline:*` handler、成員 session、覆盤佇列、night shift 對成員與流程卡的分支、`agentCrewEnabled` 相關檢查。 | AC-14 |
| `packages/core/src/store.ts` | `STATE_VERSION = 7`。`migrateStore`：移除 `agents`、`pipeline`、`settings.agentCrew`、`settings.agentCrew.skin`；卡片拿掉 `pipeline`、`agentId`，有流程或成員的進行中卡片在描述最後加一行「原本的 Agent 流程已移除」；`role: 'skin'` 的卡片從看板移除。刪除 `<store>/agents/`、`<store>/skins/`。 | AC-14 |
| `packages/core/src/launch.ts`、`client.ts`、`tasks.ts`、`board-cli.ts` 等引用處 | 拿掉 `memberSystemPrompt`、`skinSystemPrompt`、`masterPipelineSystemPrompt`、`member` 啟動選項、`isRepolessTask` 裡的 skin 分支。 | AC-14 |
| `packages/cli/src/agent-command.ts`、`skin-command.ts`（刪除）、`main.ts`、`task-command.ts` | 移除 `vibeflow agent`、`vibeflow skin`、`vibeflow task stage done`。 | AC-14 |
| `renderer/components/agent-crew/`、`handoff-overlay.tsx`、`lib/agent-crew.ts`、`lib/use-agent-skin.ts`（刪除）、`pages/home.tsx`、`done-task-sheet.tsx`、`task-workspace-panel.tsx`、`more-menu.tsx`、設定頁實驗功能、`lib/api.ts`、`lib/types.ts` | 移除 Agent 頁入口、開關、流程卡標示與交接畫面。 | AC-14 |
| `test/agent-*.test.mjs`、`pipeline*.test.mjs`、`skin*.test.mjs`、`skins.test.mjs`（刪除）；`test/store.test.mjs`（或既有 migration 測試） | 刪除對應測試；新增 v6 → v7 migration 測試：成員、流程卡、造型卡、檔案目錄。`agents.test.mjs`、`agent-models.test.mjs`、`agent-command.test.mjs` 先確認測的是否為 CLI 清單或模型目錄，是的話保留。 | AC-14 |
| `docs/feature-map.md`（06 節）、`AGENTS.md`（Agent page、Stage pipeline 兩段）、`docs/cli-reference.md`、`packages/core/IPC_API_MAP.md`、`docs/README.md`、`test/README.md` | 移除或標註已移除。舊 spec 目錄保留當歷史，在 README 標「已由 agent-canvas 取代」。 | AC-14 |

### PR 2：白板 core

| 檔案 | 修改內容 | 對應驗收條件 |
|---|---|---|
| `packages/core/src/canvas.ts`（新增） | 型別（`CanvasState`、`Research`、`CanvasTask`、`LoopTemplate`、`LoopNode`、`NodeRun`）、4 個內建閉環、10 種節點範本、樣板驗證、版本、恢復內建、前進／退回／停下規則、相依與排隊、同時執行上限（預設 5，`null` = 不限）。 | AC-4、AC-6、AC-7、AC-17、AC-19 |
| `packages/core/src/canvas-store.ts`（新增） | `<store>/canvas-state.json` 的讀寫（延遲建構，同 `getStore()` 的規則）、版本與 migration 入口、研究與任務的檔案目錄。 | AC-12 |
| `packages/core/src/canvas-research.ts`（新增） | 研究的開始、類型判斷、依類型的產出檢查（新功能、Bug、重構、調查）、確認與拆任務、轉成任務、接手既有 PR。 | AC-1、AC-2、AC-15、AC-18 |
| `packages/core/src/canvas-engine.ts`（新增） | 放進起點、建 worktree、開節點 session、回報、回合結束後檢查、退回、停下等你、拖回規劃區、停止、收工（移除 worktree，保留 branch）、PR 監看到 merge、復盤寫品味候選。 | AC-3、AC-5、AC-7、AC-8、AC-13、AC-16 |
| `packages/core/src/canvas-brief.ts`、`canvas-checks.ts`（新增） | 節點第一則訊息；完成檢查與寫入權限檢查。 | AC-8、AC-9、AC-16 |
| `packages/core/src/launch.ts` | 抽出 `buildLaunchCommand`；`buildAgentCommand` 改用它，卡片指令不變（以既有 `agent-command`、`launch` 測試確認）。加入 `--allowedTools`／`--disallowedTools`、研究用的 `permissions.deny`。 | AC-9 |
| `packages/core/src/service.ts` | `canvas:*` handler：`state`、`research:create|confirm|continue|setType|toTasks|end`、`research:fromPr`、`task:place|unplace|stop|continue|rerun|goBack`、`template:save|restore|create|delete`、`settings:save`、`node:attach`。全部只收 id 與驗證過的欄位，路徑只出現在建立研究時的專案資料夾（同 AGENTS.md 規則）。`requireSessionKey` 接受白板的 key。事件 `canvas:changed`。 | 全部 |
| `packages/core/src/taste-service.ts` | 收工評分改吃材料而不是 `Task`；看板卡片照舊傳入，白板收工時傳任務的 diff 與所有節點的對話檔。 | AC-21 |
| `packages/core/src/notifier.ts` | 加 `canvas_waiting`、`canvas_done`，payload 帶白板任務 id。 | AC-20 |
| `packages/cli/src/canvas-command.ts`（新增）、`main.ts` | `vibeflow canvas research done`、`vibeflow canvas node done [--verdict pass\|fail] [--report <檔案>]`。靠啟動時匯出的 `VIBEFLOW_CANVAS_KEY` 找到研究或節點。需要 host 在執行。 | AC-2、AC-7 |
| `packages/core/src/client.ts`、`renderer/lib/api.ts`、`renderer/lib/types.ts` | 型別化的 `canvas` API 與 no-op 包裝。 | 全部 |
| `packages/core/IPC_API_MAP.md` | 列出新 handler。 | — |
| `test/canvas.test.mjs`、`test/canvas-engine.test.mjs`、`test/canvas-research.test.mjs`、`test/canvas-service.test.mjs`（新增） | 純函式規則、引擎（假的 deps）、研究產出檢查、handler 驗證與 `createCore` 搭配假的 `SessionBackend`。 | AC-2 至 AC-9、AC-13、AC-15 至 AC-19 |

### PR 3：白板 UI

| 檔案 | 修改內容 | 對應驗收條件 |
|---|---|---|
| `renderer/components/canvas/canvas-page.tsx`（新增） | 畫板：平移、縮放（40% 到 160%）、符合畫面、規劃區與執行區兩個區塊、「N 張在等你 · 跳過去」。 | AC-10、AC-12 |
| `renderer/components/canvas/planning-region.tsx`、`research-card.tsx`、`research-drawer.tsx`、`new-research-dialog.tsx`（新增） | 研究卡、寬版研究側邊欄（對話 terminal、spec／plan／驗收條件分頁、確認區）、新增研究與接手既有 PR。 | AC-1、AC-2、AC-15、AC-18 |
| `renderer/components/canvas/loop-lane.tsx`、`loop-node.tsx`、`task-token.tsx`（新增） | 閉環泳道、節點區塊、退回虛線、任務標記、拖放到起點與拖回規劃區。 | AC-3、AC-4、AC-5 |
| `renderer/components/canvas/node-drawer.tsx`（新增） | 節點側邊欄：進度、`DecisionBar`、terminal（attach 模式）、節點設定、前面節點的產出、歷程、操作。 | AC-7、AC-8、AC-10、AC-11 |
| `renderer/components/canvas/loop-editor.tsx`（新增） | 樣板編輯：插入與移除節點、節點範本、節點設定、退回規則、鎖定、恢復內建、同時執行上限。 | AC-6、AC-17、AC-19 |
| `renderer/components/task-terminal.tsx` | 加 attach 模式：不帶 launch，session 由 core 啟動；切換分頁與關掉側邊欄不卸載。 | AC-11 |
| `renderer/lib/attention.ts`、`attention-context.tsx` | 加白板的 `AttentionSource`；`openTerminal` 等動作導到白板側邊欄。 | AC-10 |
| `renderer/pages/home.tsx`、`components/ui/view-tabs.tsx`、`lib/view-persistence.ts` | 頂列「白板」頁籤；`view=canvas`、`task=<id>`；視角存在 `localStorage`（只是畫面狀態，不需要 migration）。通知點擊打開白板與側邊欄。 | AC-12、AC-20 |
| `e2e/web.e2e.mjs` | 新增白板流程：新增研究（假 agent 回報）→ 確認 → 拖到起點 → 節點跑完 → 退回 → 等你 → 決定列 → 收工。 | AC-1 至 AC-5、AC-7、AC-10 至 AC-13 |
| `docs/feature-map.md`、`AGENTS.md`、`docs/cli-reference.md`、`test/README.md` | 新增白板的路徑、規則與 CLI。 | — |

## 實作順序

1. PR 1 移除 Agent 頁：先寫 v6 → v7 migration 測試（含刪除目錄），再刪 core、CLI、renderer、測試、文件。每刪一層跑 typecheck 與 `npm test`。
2. PR 2 core：`canvas.ts` 純函式與測試 → `canvas-store.ts` → 抽出 `buildLaunchCommand`（跑既有 launch 測試確認卡片指令不變）→ `canvas-research.ts` → `canvas-checks.ts`、`canvas-brief.ts` → `canvas-engine.ts` → handler、CLI、client、api → service 測試。
3. PR 3 UI：畫板與區塊 → 規劃區、研究側邊欄、新增研究 → 泳道、節點、拖放 → 節點側邊欄與 terminal attach → 樣板編輯器 → attention 與通知 → URL 與視角 → e2e → 文件。

每個階段結束時跑完整的 DoD（見驗證計畫）。

## 風險與依賴

- **migration 刪檔案無法還原**（D16）。只在 v6 → v7 跑一次，刪之前確認路徑在 store 目錄內。PR 1 的描述要寫清楚。
- **`isRepolessTask` 與 skin 牽涉 19 處**：移除 skin 分支時要逐一確認 master 卡的行為不變（master 也是 repoless）。以 master 相關測試確認。
- **`buildAgentCommand` 重構**會影響所有卡片的啟動指令。先抽出、跑既有測試，確認輸出字串完全相同，再加白板用的選項。
- **回合結束的判斷**沿用 progress tracker；Codex 沒有 hook，只靠 transcript 輪詢，換手會比 Claude 慢幾秒。這跟現行 pipeline 一樣。
- **Codex 的節點權限只靠 prompt 與 diff 檢查**，唯讀節點改了檔案要到換手時才抓到（AC-8 的行為）。
- **tmux session 比 host 活得久**：host 重啟後，白板引擎要從 `canvas-state.json` 與 `sessions.list()` 重新接上正在跑的節點。plan 的引擎測試要包含這個情況。
- **「只改測試」的路徑樣式**猜錯時會誤判。預設樣式寫在節點範本，可以在節點設定裡改。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
|---|---|---|
| core 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元與 service 測試 | `npm test`（含新的 `canvas*.test.mjs` 與 v7 migration 測試） | AC-2 至 AC-9、AC-13 至 AC-19 |
| Web UI build | `npm run build:web` | 工程品質 |
| e2e | `npm run test:e2e`（新增白板流程） | AC-1 至 AC-5、AC-7、AC-10 至 AC-13 |
| 舊 store 升級 | 複製一份含成員、流程卡、造型的 v6 store 到暫存目錄，`npm start -- --store-path <tmp> --no-open --port 47831`，確認頂列沒有 Agent、卡片變回一般卡片、`agents/`、`skins/` 已刪除 | AC-14 |
| 白板實際操作 | 同上的暫存 store，`workstationPath` 指到暫存資料夾，用真的 Claude 跑一個小專案的 Bug 閉環；用 `visual-parity` 比對設計稿畫板 1、2，並檢查 1440 寬度 | AC-1 至 AC-13、AC-16、AC-20 |
| 清理 | 刪除暫存 store、暫存 repo、worktree、branch、`tmux -L vibeflow` 的 `canvas_*` session、截圖 | — |

## 待確認事項

- 無（造型卡在 migration 時從看板移除；不加 `@xyflow/react`；2026-12-16 使用者確認）

## 實作與驗證紀錄

### 階段 1：移除 Agent 頁（2026-12-16）

- 刪除 core 的 Agent 頁、成員、覆盤、守則、成員包、造型與階段流程模組，CLI 的 `vibeflow agent`、`vibeflow skin`、`vibeflow task stage done`，renderer 的 `agent-crew/`、交接畫面與設定開關，以及對應測試與 e2e。
- 保留給白板：`pipeline-checks.ts`（拿掉 `planProblem`）、`pr-watcher.ts`、`agent-print.ts`、`usage:*`。品味服務用到的一次性 agent 輸出讀取搬到 `headless-answer.ts`。
- store v6 → v7（`retireAgentCrew`）：以欄位判斷，舊版 binary 寫回的 store 也會再清一次。刪除 `<store>/agents|skins|skin-cards|pipeline/`；成員 session 的 terminal 紀錄一併移除，但對應的 tmux session 不會被關掉。
- 內建 skill `agent-skin` 從 repo 移除；`retireBuiltinSkills` 在 host 啟動時收回使用者 Library 裡沒改過的副本。
- 舊網址 `view=agents` 打開看板。
- 驗證：`npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` 無錯誤；`npm test` 958 通過；`npm run build:web` 成功；`npm run test:e2e` 9 通過。實機：以含成員、流程卡、造型卡與 `agents/`、`skins/`、`pipeline/` 的 v6 臨時 store 啟動 host，確認 store 升到 v7、流程卡加上說明、造型卡與資料夾已移除、「更多」沒有 Agent、`view=agents&task=p1` 打開看板。
- 發現：方案用量原本只顯示在 Agent 頁，目前沒有畫面。

### 階段 2：白板 core（2026-12-17）

- 新增 `canvas.ts`（型別、內建閉環、節點範本、樣板驗證、判定與退回、鎖定、寫入權限、排隊規則、研究產出檢查、輸入驗證）、`canvas-store.ts`（`<store>/canvas-state.json`、`<store>/canvas/`）、`canvas-brief.ts`、`canvas-checks.ts`、`canvas-engine.ts`，`launch.ts` 抽出 `buildLaunchCommand`（卡片的 `buildAgentCommand` 輸出不變），`taste-service.ts` 加 `captureMaterial`。
- handler `canvas:*`、client 的 `canvas` API、renderer `canvasApi()`、CLI `vibeflow canvas research kind|done`、`vibeflow canvas node done`。
- 跟 plan 不同的地方：
  - 系統通知走 bus 事件 `canvas:notify`，沒有改 `notifier.ts`（那是 master 卡收訊息用的，跟前端通知無關）。
  - 研究的 session 在研究資料夾裡跑（Claude 加 `--add-dir <專案>` 唯讀），不是在專案資料夾裡：hook 與對話檔都留在研究資料夾，專案不會多出任何檔案。
  - 研究回報完成時當場檢查並把缺的項目回給 CLI，不等回合結束；節點仍然等回合結束才檢查。
  - 接手既有 PR 用新的 `provisionExistingBranch`：本機已有那個 branch 時直接 checkout，失敗也不刪它（`adoptRemoteBranch` 失敗時會 `branch -D`）。
  - 判定節點與唯讀節點的報告用 `--report -` 從 stdin 交（唯讀節點的 Claude 沒有 Write 工具）。
- 還沒做：白板 session 的額度用盡自動繼續（spec「額度用盡」那列）。白板 session 停在額度時，現有的 heartbeat 不會處理它，要人在 terminal 裡繼續。
- 驗證：`npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` 無錯誤；`npm test` 982 通過（新增 `canvas*.test.mjs` 24 個），連跑兩次。

### 階段 3：白板 UI（2026-12-17）

- 新增 `renderer/components/canvas/`（畫板、規劃區、研究卡與研究側邊欄、新增研究對話框、泳道與節點、任務標記、節點側邊欄、決定列、terminal 池、樣板編輯器）、`lib/canvas-view.ts`（標記與色調、等你清單、決定列項目、視角存取與符合畫面）、`lib/use-canvas.ts`。頂列加「白板」頁籤，網址 `view=canvas&task=<研究或任務 id>`。
- `TaskTerminal` 加 `attach` 模式：呼叫 `canvas:attach`，不送 launch；卸載時不呼叫 `pty:kill`（那會拆掉 core 的 session）；session 結束時不重開 shell；不接受檔案拖放。白板的 terminal 由 `CanvasTerminals` 保管，開過就一直掛著、用 `hidden` 切換。
- `canvas.ts` 加進 `test/core-boundary` 的 renderer-safe 清單（只有 type import），renderer 直接用它的標籤、`validateTemplate`、`makeNode` 與 session key。
- 跟 plan 不同的地方：
  - 沒有把白板接進看板的 `AttentionProvider`／`attention-context.tsx`。D4 要求白板的任務不出現在看板的等你；白板的決定列由 `canvas-view.ts` 的 `canvasAttentionItem` 產生同形狀的項目，交給同一個 `AttentionItemView` 畫，外觀與看板一致。`attention.ts` 只把白板的等待種類標籤併進 `KIND_LABELS`。
  - 節點側邊欄沒有「繼續閉環」按鈕：等你時決定列的主要選項做的是同一件事；停止之後任務回到規劃區，要再拖一次到起點。
  - 不可逆的操作（停止閉環、刪除任務、刪除研究、刪除樣板、恢復內建）都用按住才執行的按鈕。
  - toast 加 `canvas` 旗標，點了打開白板而不是看板；系統通知也一樣（AC-20）。
- 實作時修掉的問題：畫板的平移會吃掉從 portal 冒泡上來的 pointer 事件（下拉選單點不到），改成只處理 DOM 上真的在畫板裡的目標；視角延遲 200ms 寫入，重新整理前沒寫到，加上 `pagehide` 時立即寫入。
- 還沒做：白板 session 額度用盡自動繼續（同階段 2）。
- 驗證：`npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` 無錯誤；`npm test` 982 通過；`npm run build:web` 成功；`npm run test:e2e` 10 通過（新增白板流程：研究 → 確認 → 自訂閉環（執行 → 驗收退回執行 → 等我確認）→ 拖到起點 → 退回一次 → 跳過去 → 重新整理 → 通過收工，worktree 移除、branch 保留）。實機：1440 寬，以假 agent 跑完內建新功能閉環（驗收、審查各退回一次）到開 PR 的檢查失敗，與設計稿的畫板總覽、樣板編輯對照。

## 追加：節點停下來問人（D22，2026-12-17）

### 調查

| 位置 | 現況 |
|---|---|
| `canvas-engine.ts` `onActivity` | 回合結束（`waiting`／`input`、沒有背景工作）且沒有 `reportedAt` 時一律 `wait({ kind: 'no_report' })`，不看 agent 說了什麼。 |
| `canvas-engine.ts` `ACTIONS`、`decide` | `no_report` 只有 `remind`／`treat_done`／`stop`。`decide` 已經接受 `note`（`deny` 用它送文字進 session）。 |
| `progress.ts`、`progress-tracker.ts` | 追蹤中的 session 的 `snapshot(key).lastReply` 已經是 agent 最後一則回覆（Claude 排除 sidechain，Codex 取 `agent_message`／`last_agent_message`），截在 2000 字。 |
| `service.ts` 的 canvas deps | `deliver(key, text)` 走 `mailbox.deliver`；`usage`／`pendingTool` 都從 `progress` 取。 |
| `renderer/components/canvas/canvas-decision-bar.tsx` | 用 compact 的 `AttentionItemView`，compact 時不顯示 `details`，所以連 `report` 都看不到。`open-terminal` 只在權限等待時出現。 |
| `canvas.ts` `STOCK.watch_pr`、`canvas-engine.ts` `onPrEvent` | 提示只說「處理 comment，commit 並 push 後回報」，加上「用 address-review skill」。skill 會停下來問，提示沒說問了之後怎麼辦。 |

### 做法

1. `canvas.ts`：`WaitKind` 加 `question`；`CanvasWaiting` 加 `message?`（agent 最後一則回覆）。白板狀態檔多一個可選欄位與一個值，舊資料照讀，不需要 migration。
2. `canvas-engine.ts`：
   - `CanvasDeps` 加 `lastReply(key)`。回合結束沒回報時，有回覆內容 → `question`（帶 `message`），沒有 → `no_report`。
   - `DecideAction` 加 `reply`，`question` 與 `no_report` 都可用。`reply` 要有文字；session 已經結束時拒絕（`SESSION_LOST`），不把文字送進一個空的 shell。送出前先清掉等待，跟 `remind` 一樣。
   - agent 又開始動（使用者在 terminal 裡直接回答）時，`question` 跟 `no_report` 一樣自動解除。
   - `REMIND_MESSAGE` 加一句：在等使用者回答就把問題寫在最後的回覆停下，不要回報完成。
3. `canvas.ts` `STOCK.watch_pr` 與 `onPrEvent` 的提示：要使用者確認的事（PR 回覆草稿）完整寫在最後的回覆停下，不先回報；回答後照答覆發出再回報。只改新放進閉環的任務（樣板節點是建立時複製的），內建閉環「恢復內建」後也會拿到。`onPrEvent` 的事件說明每次都會帶上，所以已經在跑的 PR 照護任務下一個事件就會生效。
4. `service.ts`：`lastReply: (key) => progress.isTracking(key) ? progress.snapshot(key)?.lastReply : undefined`。handler 不變：`canvas:task:decide` 已經驗證並截斷 `note`。
5. renderer：`canvas-view.ts` 加 `question` 的標籤、動作、主要動作（`reply`），`reply` 用文字輸入；`question` 也提供「在終端機裡處理」。`CanvasDecisionBar` 加 `message`，在原因下面顯示 agent 的回覆全文（保留換行、最高約 12 行可捲動）。
6. 測試：`test/canvas-engine.test.mjs` 加：有回覆時等 `question` 並帶 `message`；沒有回覆時仍是 `no_report`；`reply` 把文字送進同一個 session 並清掉等待；`reply` 沒文字、session 已結束時拒絕；agent 再動起來時 `question` 自動解除。
7. 文件：`IPC_API_MAP.md` 的 `canvas:task:decide` 列出 `reply`；`feature-map.md` 02b.5 寫等你回覆與回覆。

### 不做

- 不判斷回覆「是不是問句」。只要回合結束沒回報又有話，就給人看，讓人決定是回答、提醒還是視為完成。
- 不處理 `pr-watch.json` 的 `seen`。comment 在事件送出時就標成看過；這次的修正讓節點在使用者回答前不會結束，所以不會再發生「沒回覆就略過」。

### 實作與驗證紀錄（2026-12-17）

- 照上面的做法實作。跟做法不同的地方：決定列的 agent 回覆用 `AttentionItemView` 新的 `body`（可選）顯示，看板的決定列不受影響；e2e 的假 agent 加了「標題含 問問題 的任務第一回合只問問題不回報，收到回答才做事並回報」。
- 驗證：`npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` 無錯誤；`npm test` 985 通過（`canvas-engine.test.mjs` 新增 3 個）；`npm run build:web` 成功；`npm run test:e2e` 11 通過（新增 AC-22：等你回覆 → 決定列顯示問題全文 → 回覆… 送出 → 同一個 session 做完並收工）。實機：拋棄式 `--store-path` host、假 agent，決定列顯示「等你回覆」、agent 的問題、「回覆…」（主要）與「在終端機裡處理」，送出後任務走到收工。
- 沒驗到：真的 Claude 跑 address-review skill 的整段流程（需要真的 PR 與 review comment）。

## 追加：白板的 PR 膠囊（D23，2026-12-17）

### 調查

| 位置 | 現況 |
|---|---|
| `renderer/components/pr-status-panel.tsx`（`PrChip`、`PrDetails`）、`lib/use-pr-panel.ts` | 任務詳情的 PR 膠囊。`usePrPanel(taskId)` 固定呼叫 `github:prPanel`（看板卡片），60 秒輪詢；`PrDetails` 的 Ready for review 固定呼叫 `github:markPrReady(taskId)`。 |
| `packages/core/src/github.ts`（`prPanel`、`markPrReady`、`loadPanel`） | 吃看板的 `Task`：repo 從 `task.github` 或專案路徑來，PR 依編號或 branch 找，快取 30 秒。 |
| `canvas-engine.ts` `startWatch` | `watcher.start` 會先停掉舊的 pr-watch 再重開；`pr-watch.mjs` 開始時先查一次 PR，所以重開等於立刻檢查。 |

### 做法

1. `github.ts`：把「找 repo、依編號或 branch 抓 PR、快取」抽成吃 `{ key, projectPath, number?, branch? }` 的 `prPanelFor` / `markPrReadyFor`，看板卡片的 `prPanel` / `markPrReady` 改成呼叫它們，行為不變。
2. `canvas-engine.ts`：`checkPrNow(taskId)`。任務停在 `watch_pr`、狀態是執行中、沒有節點 run 時重開監看，回傳有沒有重開。
3. handler：`canvas:task:prPanel`（`{ taskId, force? }`）、`canvas:task:markPrReady`、`canvas:task:checkPr`；client 的 `canvas` 與 `canvasApi()` 各加三個方法。
4. renderer：`usePrPanel` 加可選的 loader（預設照舊走 `github:prPanel`）；`PrDetails` 加可選的 `onMarkReady`。節點側邊欄標題區放 `PrChip` + `PrDetails`，刷新同時呼叫 `checkPr`。
5. 測試：`test/canvas-engine.test.mjs` 加 `checkPrNow`（停在監看時重開，跑節點時不動）；`test/github.test.mjs` 或新測試確認 `prPanelFor` 依編號抓 PR。e2e 用 fake gh 看膠囊與 Ready for review。
6. 文件：`IPC_API_MAP.md`、`feature-map.md` 02b.6。


### 實作與驗證紀錄（2026-12-17）

- 照上面的做法實作，新元件 `renderer/components/canvas/canvas-pr.tsx`（`CanvasPrChip`），只在側邊欄打開時掛載，所以關著時不輪詢。跟做法不同的地方：已讀紀錄用 `canvas:<id>` 當 key，`pruneSeenPrComments` 保留這個前綴（看板不認得白板任務，原本會把它們清掉）。
- 驗證：兩個 `tsc` 無錯誤；`npm test` 988 通過（`canvas-engine` 加 `checkPrNow`、`pr-panel` 加 `prPanelFor`、`canvas-service` 加 handler 拒絕與沒 PR 的情況）；`npm run build:web` 成功；`npm run test:e2e` 11 通過（AC-22 那個案例加上 AC-24：側邊欄出現 PR #105、展開看到 CI、Ready for review 後按鈕消失）。實機：拋棄式 host 加假 gh，側邊欄標題下方出現 PR 膠囊，展開後有 CI、留言、已讀、Ready for review，按下後變成「Ready for review」。
- 沒驗到：真的 PR 監看在實機按刷新後立刻開 session（`checkPrNow` 有單元測試，實機需要真的 PR 與 review comment）。

## 追加：鎖定檢查只看上一次換手之後（D24，2026-12-17）

### 調查

| 位置 | 現況 |
|---|---|
| `pipeline-checks.ts` `lockedDrift` | `git diff --name-only <鎖定時的 commit> -- <鎖定檔案>`，比的是工作目錄跟鎖定時的差異，鎖定之後任何一次執行改過都算。 |
| `canvas-checks.ts` `checkNode` | 每個鎖（自己節點的除外）都呼叫 `lockedDrift(worktree, lock.sha, lock.files)`；`startSha` 已經傳進來，只用在 `stageGitFacts`。 |
| `canvas-engine.ts` `complete` | 只有鎖定問題、而且有退回規則時退回同一個節點，訊息要它 `git checkout <鎖定時的 commit> -- <檔案>`；沒有退回規則（例如監看 PR）時停在 `check_failed`。退回與重試的新 run 從目前的 HEAD 開始，HEAD 已經含有被拒絕的改動。 |

### 做法

1. `placement.handoffSha`（可選）：`complete` 在檢查通過或使用者「略過檢查，繼續」時記下當下的 HEAD。白板狀態檔多一個可選欄位；舊任務沒有它時退回用這次 run 的 `startSha`，不需要 migration。
2. `checkNode` 多一個 `lockBase`（`handoffSha ?? run.startSha`），`lockedDrift(worktree, lockBase ?? lock.sha, files)`。`git diff <base> -- <檔案>` 比的是工作目錄，所以 commit 了、還沒 commit 的都會抓到，改了又還原的不算。不用 run 的 `startSha` 當主要基準：被退回或重試的 run 從含有違規改動的 HEAD 開始，用它當基準重試不還原也會過。
3. 退回訊息改成 `git checkout <lockBase> -- <檔案>`。
4. 測試：新檔 `test/canvas-checks.test.mjs`（`makeRepo`）測 `checkNode`：基準之前的改動不算、基準之後 commit 或沒 commit 的改動算、改了又還原不算。`canvas-engine` 測：AC-16 退回的訊息帶換手時的 commit，退回後沒還原的重試再次被抓；「略過檢查，繼續」接受的鎖定改動，之後的節點換手照常通過。

### 實作與驗證紀錄（2026-12-17）

- 照上面的做法實作。換手時記下的 HEAD 也直接當新鎖的 commit，不再多跑一次 `rev-parse`。
- 驗證：兩個 `tsc` 無錯誤；`npm test` 992 通過（新檔 `canvas-checks.test.mjs` 3 個；`canvas-engine` 的 AC-16 加上「退回訊息帶換手時的 commit」「沒還原的重試再被退回」，新增「略過檢查接受的鎖定改動不影響之後的節點」）。把 `lockBase` 拿掉時這 3 個新案例都失敗。`npm run build:web` 成功；白板 e2e 2 個通過。
- 沒驗到：在實機上重現 1e6509b2 的情境（需要那張任務的 worktree）。已經在跑的任務沒有 `handoffSha`，下一次換手前用這次 run 的 `startSha` 當基準。

## 追加：改名工廠與成品區（D25、D26，2026-12-18）

- 對應：spec.md 2026-12-18 版本（D25、D26、AC-26 至 AC-30），使用者確認（「確認，寫 plan」）
- 狀態：已確認，已實作
- 分支：`feat/factory-output`（worktree `~/Desktop/workspaces/VibeFlow/factory-output`；主資料夾正被 header 5 小時額度的 session 使用）

### 調查

| 檔案 | 現況 |
|---|---|
| `renderer/components/canvas/loop-lane.tsx:55` | 收工清單只取 `isToday(t.doneAt)`，隔天起收工的任務在畫面上沒有入口。資料仍在 `canvas-state.json`：`finish()` 保留 `placement`、`branch`、`baseSha`、`pr`、`runs`，只清 `worktreePath`（`canvas-engine.ts:785`）。 |
| `renderer/components/canvas/node-drawer.tsx` | 收工的任務也打開這個側邊欄，預設分頁是空的 Terminal。`History`、`Outputs`（spec、plan、驗收條件、報告）可以直接沿用；`Outputs` 的 diff 是整段文字。 |
| `packages/core/src/service.ts:2769`（`canvas:task:diff`） | 只從 worktree 取 `git diff <baseSha>`，收工後 worktree 已移除，回傳 `null`。 |
| `packages/core/src/commit-diff.ts` | `CommitDiff`（`git` 給 `DiffEntry[]`、`github` 給 `PatchFile[]`、`none` 給原因）、`parseGithubCommitFiles`、`readEntryFile`、`collectCommitEntries` 是完成卡片看 diff 的底層；渲染在 `renderer/components/commit-diff.tsx`（`FileList`、`PatchFileItem`、`useFileModal`，目前沒有 export）與 `diff-file.tsx`（`DiffEntryRow`、`DiffFileModal`）。 |
| `packages/core/src/taste-service.ts:203`（`setTaskField`） | 評分狀態只寫看板卡片（`deps.findTask`），工廠任務的「排隊中、評分中、完成、失敗」都被丟掉。`capture()` 回傳 `false`（沒有材料）時也沒有紀錄。評分本身對工廠任務有跑（`runAgent(null, …)` 用 Claude）。 |
| `renderer/components/done-task-sheet.tsx:238`（`TasteRow`）、`renderer/lib/taste-attention.ts` | 依 `entry.evidence[].taskId` 找這個任務的候選，依 attention item 的 `taskId` 找提案。工廠任務用同一個 id 就能沿用。品味頁是「更多」裡的 `TasteProposalsDialog`，沒有單筆的深連結。 |
| `DiffFileModal` 的 `markTaskId` | 標記品味只接受看板卡片（`requireProjectTask`），成品的 diff 不傳這個參數。 |
| 「白板」字樣 | UI：`view-tabs.tsx:14,24`、`canvas-page.tsx:189`、`loop-editor.tsx:225,327`。給 agent 的提示：`canvas-brief.ts:65,71,161,192`。錯誤訊息：`canvas-engine.ts:178,636`、`service.ts:2765,2820`（測試 `canvas-service.test.mjs:82-96`、`canvas-engine.test.mjs:398` 以 regex 比對這些字）。e2e：`web.e2e.mjs:1755,1798,1891`。文件：`feature-map.md:19,75,77,88,118`、`AGENTS.md:120,255`。 |

### 做法

1. **改名（D25）**：上表的 UI、提示、錯誤訊息、測試、e2e、feature-map、AGENTS.md 的「白板」改「工廠」。`canvas` 識別名稱、`canvas:*` 頻道、`canvas-state.json`、`view=canvas` 不動。`docs/features/header-usage/` 是另一個 session 正在改的檔案，不碰；`docs/plans/` 與 agent-canvas 的決策紀錄保留原文。
2. **評分狀態記在工廠任務上**：
   - `CanvasTask` 加選填欄位 `tasteScoring?: 'queued' | 'running' | 'done' | 'failed' | 'skipped'` 與 `tasteCandidates?: number`。舊資料沒有這兩個欄位，畫面上顯示「沒有紀錄」，不用 migration。
   - `TasteServiceDeps` 加 `updateOtherTask?(id, patch)`：`setTaskField` 找不到看板卡片時改呼叫它。`service.ts` 把它接到工廠的 `patchTask`（只寫這兩個欄位）。
   - `CanvasDeps.scoreTaste` 改成回傳 `Promise<boolean>`（是否有材料送去評分）。`finish()` 拿到 `false` 時寫 `tasteScoring: 'skipped'`。
3. **成品的 git diff**：`commit-diff.ts` 加 `getRangeDiff({ projectPath, baseSha, branch, prUrl, runGh })`，回傳既有的 `CommitDiff` 形狀。
   - 本機專案還有 `branch` 而且 `baseSha` 解得到：`git diff --name-status`／`--numstat` `baseSha..branch` → `source: 'git'`。
   - 否則有 PR：`gh api repos/<repo>/pulls/<n>/files --paginate`，用 `parseGithubCommitFiles` 的同一套欄位 → `source: 'github'`。
   - 都沒有：`source: 'none'` 加原因。
   - 另外加 `getRangeFile(...)` 讀單一檔案的前後內容（`readEntryFile`）。
   - handler 加 `canvas:task:rangeDiff`（taskId）與 `canvas:task:rangeFile`（taskId、path），只接受 `status === 'done'` 的工廠任務，路徑從任務解析，不接受前端給的路徑或 ref。`client.ts`、`renderer/lib/api.ts`、`IPC_API_MAP.md` 跟著加。
4. **成品區**：新檔 `renderer/components/canvas/output-region.tsx`，放在 `canvas-page.tsx` 的執行區之後。
   - 分組與排序是純函式 `groupProducts(tasks)`，放在 `renderer/lib/canvas-view.ts`：以 `projectPath` 分組，組依最新 `doneAt` 排序，組內 `doneAt` 由新到舊。
   - 每組預設 5 個，「顯示全部 N 個」；組的收合狀態存在 `localStorage`（`vibeflow.canvas.outputs.collapsed`，新 key，不影響其他資料）。
   - 每列：名稱、`loopLabel(placement.templateName)`、收工時間、PR 編號與狀態（`task.pr`）、品味狀態。點列呼叫既有的 `onSelect(task.id)`，網址的 `task=` 不變。
   - 「符合畫面」以 `worldRef` 量整個畫板，成品區自動算進去；需實測確認。
5. **成品側邊欄**：新檔 `renderer/components/canvas/output-drawer.tsx`；`canvas-page.tsx` 在 `task.status === 'done'` 時改開它，不開 `NodeDrawer`。
   - 標題區：名稱、專案、閉環與版本、收工時間、branch、`CanvasPrChip`。
   - 分頁：歷程（預設，沿用 `History`）、產出（沿用 `Outputs`，不含 diff 段）、Git diff、品味。
   - `History`、`Outputs` 從 `node-drawer.tsx` export 出來共用。
   - Git diff 分頁：從 `commit-diff.tsx` export `FileList`、`PatchFileItem`、`useFileModal` 重用，不傳 `markTaskId`。
   - 品味分頁：狀態文字加上候選清單（`useTasteEntries` 依 `evidence.taskId` 過濾）與提案（attention item 依 `taskId`）。「打開品味頁」打開 `TasteProposalsDialog`。
   - 收工節點的「今天收工」清單點下去也開成品側邊欄。

### 不做

- 成品轉成看板卡片、出現在報告或發版（D26）。
- 成品的刪除、封存、搜尋、重新進入閉環。
- 在成品的 diff 裡標記品味（`taste mark` 只支援看板卡片）。
- 品味頁單筆深連結。

### 風險

- 工廠任務的 `projectPath` 可能已經不存在，或 branch 已被 PR merge 後刪除：`getRangeDiff` 先檢查資料夾，失敗就走 PR，不拋錯。
- `gh` 沒登入或不是 GitHub remote：顯示 `gh` 的錯誤原因，跟完成卡片相同。
- 成品很多時畫板變長：每組先顯示 5 個；確認 `fit` 縮放後還看得清楚。
- 主資料夾的另一個 session 改了 `docs/feature-map.md` 第 23 行；這次只改 19、75 至 118 行，合併時預期不衝突，若衝突手動解。

### 驗證計畫

- `test/commit-diff.test.mjs`（或新的 `test/canvas-range-diff.test.mjs`，用 `makeRepo()`）：branch 在 → `git` 來源與檔案清單；刪 branch、有 PR → 假的 `runGh` 回傳 PR files → `github`；都沒有 → `none` 與原因。
- `test/canvas-engine.test.mjs`：`scoreTaste` 回傳 `false` 時任務收工後 `tasteScoring === 'skipped'`。
- `test/taste-service.test.mjs` 或 `test/service.test.mjs`：工廠任務 id 的評分狀態經 `updateOtherTask` 寫回工廠任務（AC-30 的 core 部分）。
- `test/canvas-service.test.mjs`：`canvas:task:rangeDiff` 拒絕未知 id 與未收工的任務；錯誤訊息改「工廠」（AC-26）。
- `renderer/lib/canvas-view.ts` 的 `groupProducts` 單元測試（AC-27 排序、分組）。
- e2e `web.e2e.mjs`：頁籤名稱改「工廠」；在既有的工廠流程最後讓任務通過「等我確認」走到收工，檢查成品區出現該專案的組與任務，點開後重新整理側邊欄還在，Git diff 分頁有檔案（AC-26、AC-27、AC-28、AC-29 的 git 部分）。
- 實機（暫存 store，port 47831，暫存 workstationPath）：兩個專案各收工一個任務，看成品區分組、5 個以上的「顯示全部」、隔天的情境用改 `doneAt` 模擬、刪本機 branch 後看 diff 的原因文字；截圖比對畫板與側邊欄。
- DoD：兩個 tsc、`npm test`、`npm run build:web`、`npm run test:e2e`；結束後清掉暫存 store、repo、worktree、tmux session。

### 實作順序（單一 PR、分 commit）

1. `docs`：spec 與 plan（本次）。
2. `refactor`／`feat`：改名工廠（UI、提示、錯誤訊息、測試、e2e、文件）。
3. `feat(core)`：評分狀態寫回工廠任務、`getRangeDiff` 與 handler、測試。
4. `feat(renderer)`：成品區、成品側邊欄、收工清單接上、e2e。
5. `docs`：feature-map 加 02b 的成品區路徑，plan 補實作與驗證紀錄。

### 實作與驗證紀錄（2026-12-18）

- 改名：UI、給 agent 的提示、錯誤訊息、測試、e2e、feature-map、AGENTS.md。`docs/feature-map.md` 第 23 行（頁首那列）留著「白板頁」，因為 header 5 小時額度的 session 正在改同一行，合併後再改。
- core：`CanvasTask.tasteScoring`／`tasteCandidates`、`TasteServiceDeps.updateOtherTask`、`canvas.setTasteScoring`，`scoreTaste` 回傳是否送評，沒有材料寫 `skipped`。`collectRangeEntries`（git.ts）、`getRangeDiff`／`getRangeFile`（commit-diff.ts）、`canvas:task:rangeDiff`／`rangeFile`（只收已收工的任務，路徑與 branch 由 core 從任務取）。
- renderer：`output-region.tsx`、`output-drawer.tsx`、`lib/canvas-products.ts`；`commit-diff.tsx` 加 `RangeDiffContent`；`node-drawer.tsx` export `History`、`Outputs`（不給 diff 時不顯示 diff 段）。收工時打開中的節點側邊欄直接換成成品側邊欄。
- 跟 plan 不同的地方：
  - 品味分頁的提案直接在分頁裡處理（同看板完成卡片的 `TasteRow`），不打開品味提案對話框。
  - 成品列只顯示 PR 編號，PR 狀態看側邊欄的 PR 膠囊。
  - 「找不到資料夾」的組標題沒做，記進 spec 待確認事項。
- 驗證：
  - `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` 乾淨。
  - `npm test` 997／997（新增 `test/canvas-products.test.mjs`；`canvas-engine`、`canvas-service`、`taste-service` 加案例）。
  - `npm run build:web` 成功；`npm run test:e2e` 11／11（工廠流程延伸到成品區：收工後側邊欄換成成品側邊欄、成品區有該專案的組、符合畫面後點開、重新整理、Git diff 來源本地 git、品味狀態）。
  - 實機（暫存 store，port 47831，pty）：兩個專案 8 個成品，分組、排序、「顯示全部 7 個」、符合畫面含成品區、歷程／Git diff（開檔案看 diff）／品味分頁；刪掉 branch 又沒有 PR 的成品回傳「branch 已刪除，也沒有 PR，看不到 diff。」。測試完已 `vibeflow shutdown` 並刪除暫存資料夾。

## 已確認研究的清理（D28、AC-35、AC-36，2026-12-18）

- `Research.sessionClosed`（選填，舊資料不需要 migration）：`confirmResearch` 建好任務後由 `closeResearchSession` 關閉 Claude 的 session 並設定；`continueResearch` 以 `--resume` 重開後清掉。關閉與重開都經過 `guarded`，不會交錯。關閉失敗時不設定，下次啟動再試。
- `resume()`：host 啟動時關閉已確認、沒有在工作的 Claude 研究 session，也處理升級前留下的。
- 追問重開的 session 不會在回合結束後自動關閉，留到下次啟動 host 或研究被刪除。
- renderer：`live` 不含已關閉的研究，terminal 因此卸載，追問後重新掛載並 attach。
- 驗證：兩個 tsc 乾淨；`npm test` 1010／1010（`canvas-engine` 加 3 個案例）；`npm run build:web` 成功；`npm run test:e2e` 11／11（工廠流程加：確認後對話關閉、追問接回可輸入、按住刪除、任務保留且沒有「回到研究追問」），並看過兩個畫面的截圖。沒驗到：真的 Claude 以 `--resume` 接回（e2e 用假 agent）、tmux 後端的實機重啟。
