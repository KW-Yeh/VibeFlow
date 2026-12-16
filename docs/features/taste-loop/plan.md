# 品味循環（Taste Loop）實作計畫

> 依序執行各 Task，步驟用 checkbox（`- [ ]`）追蹤。每個 Task 結束時 commit。

- 狀態：已確認（2026-12-16 使用者說「開始實作」）；Task 1–6、Task 8 的晨報與回溯卡入口、Task 9 已實作，Task 7 與 Task 8 的「等你」空狀態等 attention-queue
- 對應 Spec：[spec.md](./spec.md)（2026-12-16 版：維持獨立 D9–D12、注意力層級 D13、「等你」佇列 D14、不做品味頁 D15）
- 版面設計：[VibeFlow 品味循環版面](https://claude.ai/artifact/MeThmBrux7hkofQ1XX6p1q)
- 程式碼基準：`origin/main` @ `8ad7224`（2026-12-16）
- 更新日期：2026-12-16
- 修訂紀錄：2026-12-16 依實際 Web UI 重排 Task 7、8（D13）：驗收狀態併進 `card-state`，不新增徽章；
  驗收分頁改成 inspector 的圖示分頁；diff 標記改在同一個視窗內展開；品味頁沿用 Agent 頁版面，提案一次一張。
  2026-12-16 改採方案 B（D14）：要你動手的事都進「等你」佇列（另一個功能 attention-queue），Task 7、8 依賴它；
  inspector 分頁降為「驗收紀錄」；品味頁只剩帳本與指標，收進「更多」，不再需要實驗功能開關。
  2026-12-16 第一版不做品味頁（D15）：Task 1、3、5、6 加入自動重新提案與廢除；Task 8 改成品味摘要（等你清空時、晨報、CLI）與回溯卡入口。

**Goal：** 在 VibeFlow 加上一套獨立的品味循環，流程是：

1. 收集候選。
2. AI 驗收，自動送回修正，最多 2 輪。
3. 卡片完成後，在背景打分並產生升級提案。
4. 使用者核准。
5. 升級卡把品味落實進目標 repo（程式碼、lint、測試、`AGENTS.md`）。
6. PR merge 後，在本機帳本標成「已落實」。

同時量測違反被抓到的時刻，看是否往前移。

**Architecture：**

- **純邏輯** 放在 `packages/core/src/taste/`：只 import `node:*` 與這個目錄自己的檔案，由 `core-boundary` 測試強制。
- **帳本** 是本機 `<userData>/taste/` 底下的 JSON 檔。
- **VibeFlow 的接線** 放在 `packages/core/src/taste-verify.ts`（驗收迴圈）與 `packages/core/src/taste-service.ts`
  （打分、核准、升級卡、回溯卡），照 handler table → `client.ts` → `renderer/lib/api.ts` → 元件的順序接上。
- **與既有功能的共存：** 驗收迴圈仿照 pipeline 的 `onActivity` 偵測回合結束；打分仿照成員覆盤
  「cleanup 前擷取材料、之後排入背景佇列」的作法。兩者都不讀取成員或 pipeline 的資料（D9–D11）。

**Tech Stack：** Node（`--experimental-strip-types`，只用可擦除 TS）、`node:test`、Next.js 16 + React 19 + Tailwind v4、
注入式的 `agentRunner`（預設 `runAgentPrint`）、使用者自己的 `gh`。

**Spec：** `docs/features/taste-loop/spec.md`

## 現有程式碼調查（origin/main @ 8ad7224）

| 位置 | 與本計畫相關的現況 |
|---|---|
| `packages/core/src/service.ts` `vibeflow:cleanupTask`（約 2902 行） | 依序：`teardownTask` → `captureTaskOutcome` → 若是 pipeline 卡就 `pipelines.closeOnDone` → 成員卡用 `runTranscripts(task)` 擷取 transcript → `usageThroughCurrentRun` → `removeTaskWorktree` → `updateTask` → `queueRetro` → `carryOnAfterDone` → `scheduleRelease`。品味材料要在 `removeTaskWorktree` 之前擷取。 |
| `service.ts` progress `onUpdate`（約 572 行） | 已經在呼叫 `pipelines.onActivity(taskId, value.activity)`；`tasteVerify.onActivity` 接在它旁邊。 |
| `service.ts` `queueRetro` / `enqueueRetro`（約 1890 行） | 每個成員一條 promise 佇列。品味打分照這個模式，改成每個專案 key 一條佇列。 |
| `service.ts` 成員覆盤的執行（約 1986 行） | `agentRunner(agent, retroArgs(agent, model), prompt, { cwd, timeout: 5 * 60_000, maxBuffer })` → `readRetroOutput(agent, stdout)`；用 `taskAgent(task)` 與 `launchModel(task, settledRoute(task))` 決定 CLI 與模型。品味的打分者與驗收者照用同一套。 |
| `service.ts` `mailbox.deliver(taskId, frameMessage(null, text))` | 把驗收發現送進卡片 agent 的正規路徑。 |
| `packages/core/src/agent-retro.ts` | `retroArgs`、`readRetroOutput`、`readTurns(files): Turn[]`（`Turn = { role: 'user' \| 'agent'; text }`）、`condenseTurns`。用來取出 transcript 中使用者的訊息。 |
| `packages/core/src/git.ts` | `getWorktreeDiff`（約 1196 行）、`captureTaskOutcome`（約 1301 行，含 `pr`）、`getPrStatus(worktree, timeoutMs?)`。 |
| `packages/core/src/github.ts` | `parseGithubRepo`、`GhRunner`；`createCore` 接受注入的 `ghRunner`。 |
| `packages/core/src/store.ts` `Task` | 已有 `agentId`、`inPlace`、`retro`、`pipeline`、`tags`。`ColumnId` 仍是 `backlog`／`in_progress`／`done`，介面上的名稱是 待辦／進行中／已完成（`column-labels.ts`）。 |
| `packages/core/src/tasks.ts` `createTaskFromInput` | 用來建立升級卡與回溯卡。 |
| `renderer/lib/card-state.ts` | `cardState(task, progress)` 是 UI 讀卡片狀態的唯一入口（看板卡片、任務詳情清單、接續摘要都用它）；pipeline 的交接（`pipelineHandoff`）就是這樣併進來的。品味驗收照同一模式。 |
| `renderer/components/resume-summary.tsx` | 終端機上方的接續摘要：狀態 pill ＋ 說明 ＋ PR chip。 |
| `renderer/components/workspace-task-rail.tsx` | 任務詳情左側清單，每列第二行顯示狀態。 |
| `test/core-boundary.test.mjs` `RENDERER_SAFE` | renderer 在 runtime 只能 import 這些 core 模組（只准 import 型別）。 |
| `renderer/components/ui/view-tabs.tsx` | `BoardView = 'board' \| 'workspace' \| 'github' \| 'terminals' \| 'agents'`；各頁頁首都會渲染 `<ViewTabs>`；Agent 分頁的徽章透過 `AgentWaitingContext` 傳入。 |
| `renderer/components/task-workspace-panel.tsx` | `TaskTab = 'slaves' \| 'task' \| 'artifacts' \| 'diff'`；`TAB_LABEL`、`TAB_ICON`、`TASK_TABS`（約 100–160 行）。inspector 的分頁是右側的 **直式圖示列**（任務／Artifacts／Git diff），`tabBadge` 給數字徽章。 |
| `renderer/components/diff-file.tsx` `DiffFileModal` | 單一檔案的 diff 視窗，浮在 inspector 上：標頭是檔名、狀態與關閉鈕，下面是「整合／左右對照／收合未變更」。標記按鈕放在標頭。 |
| `renderer/components/done-task-sheet.tsx` | 已完成卡片的面板：左邊是描述與成果，右側欄是「位置」等資訊。候選摘要加在右側欄。 |
| `renderer/components/board-columns.tsx` | 看板卡片：專案列、標題、分支、路由行，底部一行狀態說明（`statusNote`）。驗收狀態經 `card-state` 出現在這一行，不另加徽章。 |
| `docs/cli-reference.md`、`docs/feature-map.md`、`packages/core/IPC_API_MAP.md`、`test/README.md` | 需要同步的文件。 |

## Global Constraints

- `VERIFY_MAX_ROUNDS = 2`（spec D7）。`PROPOSAL_THRESHOLD = 4`：三項分數加總，範圍 0–6。
- 逾時：`SCORE_TIMEOUT_MS = 5 * 60_000`、`VERIFY_RUN_TIMEOUT_MS = 10 * 60_000`、`VERIFY_TURN_TIMEOUT_MS = 30 * 60_000`、
  `CHECK_TIMEOUT_MS = 5 * 60_000`（每條檢查指令）。
- 帳本與待打分材料只存在本機：`<userData>/taste/personal.json`、`<userData>/taste/projects/<key>.json`、
  `<userData>/taste/pending/<taskId>.json`。不得寫進目標 repo，也不得送往外部服務（D2）。
- 品味不注入卡片的 launch prompt（D4）。驗收與打分都是 VibeFlow 自己的 headless run。
- pipeline 卡片（`task.pipeline`）啟動驗收一律拒絕，錯誤碼 `TASTE_PIPELINE_CARD`（D10）。
  品味程式碼不讀寫成員的經驗、守則、skill，也不碰 pipeline 的狀態（D11、D12）。
- `taste approve`／`taste reject`／`taste retire` 在 `VIBEFLOW_TASK_ID` 存在時拒絕，錯誤碼 `TASTE_HUMAN_ONLY`。
- handler 只收 entry id 或 task id。唯一例外是 `taste:createRetro` 的 `projectPath`，因為那時還沒有卡片。
- 錯誤一律寫成 `Object.assign(new Error(msg), { code })`。
- 會留存的資料：store 只新增 optional 欄位（`Task.tasteVerify`、`Task.tasteScoring`、`Task.tasteCandidates`），
  不升 `STATE_VERSION`。舊 store 讀起來就是「沒有品味資料」，不需要 migration。
  帳本是新檔案，有自己的 `version: 1`；不認得的版本一律回 `TASTE_LEDGER_CORRUPT`，不覆寫（Task 1）。
- renderer 遵守 `docs/DESIGN.md` 與 `ui-consistency`。
- 介面遵守 spec 的注意力預算（D13）：
  - 每個畫面同時要你判斷或動手的事最多 3 件。
  - 品味狀態不新增徽章，一律經 `card-state` 進既有的狀態格。
  - 使用者看到的驗收狀態只有 進行中／`驗收通過`／`需要你` 三種。
  - 「在等你」一律用琥珀色（`warning`）。
  - 要你動手的事只進「等你」佇列與卡片的決定列（D14）；inspector 不放主要按鈕；第一版不做品味頁（D15）。
- 每個 Task 結束時 commit：英文的 conventional commit，加上 `Co-Authored-By` trailer，不 push。

## Review Focus

1. **帳本 JSON 被手動改壞，或版本號不認得**：回報 `TASTE_LEDGER_CORRUPT`，絕不覆寫原檔。→ Task 1
2. **驗收途中卡片離開進行中、被刪除，或 session 結束**：迴圈停止，不再 deliver。→ Task 4
3. **agent 遲遲沒有結束回合**（例如 Codex 找不到 transcript，或使用者正在打字）：超過
   `VERIFY_TURN_TIMEOUT_MS` 就轉為 `stalled`。→ Task 4
4. **驗收者或打分者的輸出不是合法 JSON**：標成 `failed` 並附上原因，不能憑空產生候選或分數。→ Task 2、4、5
5. **pipeline 卡片，或卡片完成後又被拖回進行中**：
   - pipeline 卡片不能啟動驗收；
   - 卡片已排進打分佇列後又被重開，打分仍只用當初擷取的材料，且不影響重開後的 worktree。
   → Task 4、5

---

### Task 1：品味型別與本機帳本

**Files:**
- Create: `packages/core/src/taste/types.ts`、`packages/core/src/taste/ledger.ts`
- Modify: `test/core-boundary.test.mjs`（新增 `taste/` 的隔離規則）
- Test: `test/taste-ledger.test.mjs`

**Interfaces（Produces）:**

`types.ts`：

```ts
export type TasteLayer = 'code' | 'static' | 'verify' | 'doc'
export type TasteScope = 'personal' | 'project'
export type TasteStatus = 'candidate' | 'proposed' | 'approved' | 'promoted' | 'rejected' | 'retired'
export type CatchMoment = 'production' | 'review' | 'diff' | 'verify' | 'static' | 'structure'
export type EvidenceKind = 'diff_mark' | 'pr_comment' | 'user_message' | 'verify_finding' | 'retro' | 'manual'
export interface TasteScore { recurs: 0 | 1 | 2; notDerivable: 0 | 1 | 2; costly: 0 | 1 | 2 }
export interface TasteEvidence { kind: EvidenceKind; taskId?: string; ref?: string; excerpt?: string; polarity?: 'good' | 'bad'; at: number }
export interface TasteCatch { at: number; moment: CatchMoment; taskId?: string }
export interface TasteProposal { targetLayer: TasteLayer; whyNotHigher: string; change: string; badExample: string; at: number }
export interface TasteDecision { verdict: 'approved' | 'rejected' | 'retired'; reason?: string; proposedLayer?: TasteLayer; layer?: TasteLayer; at: number }
export interface TasteEnforcement { layer: TasteLayer; where: string; command?: string }
export interface TasteEntry {
  id: string; statement: string; why: string; scope: TasteScope
  layer: TasteLayer | null; status: TasteStatus
  score?: TasteScore; proposal?: TasteProposal
  evidence: TasteEvidence[]; catches: TasteCatch[]; decisions: TasteDecision[]
  enforcement?: TasteEnforcement; pendingEnforcement?: TasteEnforcement
  upgradeTaskId?: string; personalId?: string; mergedInto?: string
  repropose?: { at: number; outcome: 'proposed' | 'doc_is_max'; reason?: string }   // 最近一次自動重新提案
  withdrawTaskId?: string                                                           // 廢除已落實條目時建立的撤回卡
  layerHistory: { layer: TasteLayer; at: number }[]
  createdAt: number; updatedAt: number
}
export interface TasteProjectRef { key: string; path: string; origin: string | null }
export interface TasteLedger { version: 1; project: TasteProjectRef | null; entries: TasteEntry[] }
```

`ledger.ts`：

- 常數：`PROPOSAL_THRESHOLD = 4`、`REPROPOSE_CATCHES = 3`、`REPROPOSE_WINDOW_MS = 8 * 7 * 86_400_000`
- 路徑與讀寫：
  - `projectKey(origin: string | null, projectPath: string): string`：回傳 16 個 hex 字元。
  - `tastePaths(userDataDir: string): { dir: string; personal: string; project(key: string): string; pending(taskId: string): string }`
  - `readLedger(file: string, project: TasteProjectRef | null): TasteLedger`：檔案不存在時回傳空帳本。
  - `writeLedger(file: string, ledger: TasteLedger): void`：先寫 tmp 檔再 rename。
- 狀態轉換（皆為純函式，回傳新的 ledger）：
  - `addCandidate(l, { statement, why, scope, evidence, moment? }, now): { ledger, entry }`
  - `applyScore(l, id, score, proposal | null, now)`
  - `mergeCandidate(l, fromId, intoId, now)`
  - `approve(l, id, { layer?, upgradeTaskId }, now)`、`reject(l, id, reason, now)`
  - `recordPendingEnforcement(l, id, e, now)`、`promote(l, id, now)`、`reopen(l, id, reason, now)`
  - `recordCatch(l, id, c)`
  - `needsRepropose(entry, now): boolean`：`promoted`、`layer === 'doc'`、近 8 週 `catches` ≥ 3，
    且 `repropose.at` 不在近 8 週內。
  - `repropose(l, id, proposal | null, reason, now)`：有提案 → `promoted` 改 `proposed`，保留 `enforcement`；
    沒有提案 → 狀態不變，記 `repropose.outcome = 'doc_is_max'`。
  - `reject` 在條目已有 `enforcement` 時（重新提案被拒）回到 `promoted`，不變成 `rejected`。
  - `retire(l, id, reason, now)`：任何非 `retired`、非 `mergedInto` 的狀態都可廢除；理由必填，記進 `decisions`。

- [x] **Step 1：寫會失敗的測試**
  - `projectKey normalizes ssh and https origins to the same key`
    - `projectKey('git@github.com:a/b.git','/x') === projectKey('https://github.com/A/b','/y')`
  - `projectKey falls back to the resolved path without an origin`
  - `readLedger returns an empty ledger for a missing file`
  - `readLedger refuses a corrupt file and leaves it untouched`
    - 內容 `'{oops'` 與 `version: 2` 都要丟出 `TASTE_LEDGER_CORRUPT`，且原檔不變。
  - `applyScore below threshold keeps a candidate`：分數 `{1,1,1}` → 狀態仍是 `candidate`。
  - `applyScore at threshold with a proposal makes it proposed`：分數 `{2,1,1}` 加提案 → `proposed`。
  - `a proposal below code layer needs whyNotHigher`
    - `static` 層、`whyNotHigher` 為空 → `TASTE_PROPOSAL_INCOMPLETE`。
    - `code` 層可以留空。
  - `approve then promote moves pendingEnforcement into enforcement and appends layerHistory`
  - `reject records the reason and the proposed layer`
  - `invalid transitions throw TASTE_BAD_TRANSITION`
  - `mergeCandidate moves evidence and catches and marks mergedInto`
  - `needsRepropose fires on the third doc-layer catch within 8 weeks and not again for 8 weeks`
  - `rejecting a re-proposal returns the entry to promoted at the doc layer`
  - `retire needs a reason and records it as a decision`
  - core-boundary：`taste/ imports only node builtins and taste/ itself`
- [x] **Step 2：確認測試失敗。**
  執行 `node scripts/run-tests.mjs ./test/taste-ledger.test.mjs ./test/core-boundary.test.mjs`，預期 FAIL。
- [x] **Step 3：實作。**
  - `projectKey`：去掉 `.git`、host 轉小寫、`git@h:o/r` 轉成 `h/o/r`，取 `sha256` 的前 16 碼。
    沒有 origin 時，改對 `path.resolve(projectPath)` 取雜湊。
  - entry id 用 `crypto.randomUUID().slice(0, 8)`。
- [x] **Step 4：確認測試通過。** 同 Step 2 的指令，預期 PASS。
- [x] **Step 5：Commit** `feat: add local taste ledger model`

### Task 2：AI 輸出解析與 prompt 產生

**Files:**
- Create: `packages/core/src/taste/parse.ts`、`packages/core/src/taste/prompts.ts`
- Test: `test/taste-parse.test.mjs`

**Interfaces:**
- Consumes：Task 1 的型別。
- Produces：

  ```ts
  export interface CheckResult { entryId: string; command: string; ok: boolean; output: string }
  export interface VerifyFinding { entryId: string | null; file?: string; problem: string; fix: string; fromCheck: boolean }
  export interface ScoredItem { id: string | null; statement: string; why: string; scope: TasteScope
    score: TasteScore; mergeInto?: string; proposal?: Omit<TasteProposal, 'at'> }
  export interface ScoringMaterial { taskTitle: string; diffSummary: string; userMessages: string[]; prComments: string[] }
  export function parseVerifyFindings(answer: string): VerifyFinding[]
  export function parseScoring(answer: string): ScoredItem[]
  export function verifierPrompt(i: { entries: TasteEntry[]; checks: CheckResult[]; diff: string }): string
  export function scorerPrompt(i: { candidates: TasteEntry[]; known: TasteEntry[]; material: ScoringMaterial }): string
  export function upgradeCardText(e: TasteEntry): { title: string; description: string }
  export function retroCardText(errorText: string): { title: string; description: string }
  export function findingsMessage(f: VerifyFinding[], round: number, maxRounds: number): string
  ```

- [x] **Step 1：寫會失敗的測試**
  - `parseVerifyFindings reads the last fenced json block`
  - `parseVerifyFindings rejects output without json`：丟出 `TASTE_BAD_OUTPUT`。
  - `parseVerifyFindings rejects a finding missing problem`：丟出 `TASTE_BAD_OUTPUT`。
  - `parseScoring rejects a score outside 0..2`：丟出 `TASTE_BAD_OUTPUT`。
  - `upgradeCardText asks for the bad example to be caught and for taste enforce`
    - description 要含 `badExample` 原文，以及 `vibeflow taste enforce`。
  - `upgradeCardText forbids ledger ids, scores and ledger references in repo changes`
  - `retroCardText tells the agent to add candidates with --moment production`
  - `scorerPrompt includes the user's messages as correction signals`
- [x] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
  每個 prompt 都要求模型只在最後輸出一個 ```` ```json ```` 區塊，並附上 schema；
  `verifierPrompt` 只放入 `status === 'promoted'` 的條目。
- [x] **Step 5：Commit** `feat: parse taste verifier and scorer output`

### Task 3：品味量測

**Files:**
- Create: `packages/core/src/taste/metrics.ts`
- Test: `test/taste-metrics.test.mjs`

**Interfaces（Produces）:**

```ts
export interface TasteMetrics {
  layerCounts: Record<TasteLayer, number>
  docTrend: { weekStart: number; count: number }[]          // 最近 8 週
  agreement: { decided: number; agreed: number; rate: number | null }
  recentCatches: { entryId: string; moments: CatchMoment[] }[]  // 每條取最近 5 次，舊 → 新
  measured: CatchMoment[]                                     // ['production','review','diff','verify','static']
  inferred: CatchMoment[]                                     // ['structure']
}
export function tasteMetrics(ledgers: TasteLedger[], now: number): TasteMetrics
/** 一行品味摘要，例：品味：程式碼 4 · 靜態 6 · 驗證 3 · 文件 2｜文件層近 8 週 5 → 2｜AI 與你一致 7/9；帳本是空的回 null */
export function metricsLine(m: TasteMetrics): string | null
```

- [x] **Step 1：寫會失敗的測試**
  - `agreement counts an approval at the proposed layer as agreed`
    - 改了層級再核准，或直接拒絕，都算不一致。
    - 沒有任何決定時，`rate === null`。
  - `docTrend counts doc-layer entries per week from layerHistory`
  - `structure is reported as inferred, never measured`
  - `metricsLine is null for an empty ledger and keeps three parts otherwise`
  - `metricsLine omits the agreement part while nothing has been decided`
  - `retired, rejected and merged entries are excluded from layerCounts`
- [x] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
- [x] **Step 5：Commit** `feat: compute taste loop metrics`

### Task 4：驗收迴圈（驗收 → 修正 → 自動連跑）

**Files:**
- Create: `packages/core/src/taste-verify.ts`
- Modify: `packages/core/src/store.ts`（新增 `Task.tasteVerify`）
- Test: `test/taste-verify.test.mjs`

**Interfaces:**
- Consumes：Task 1、2。
- Produces：

  ```ts
  // store.ts
  export type TasteVerifyStatus = 'checking' | 'reviewing' | 'fixing' | 'passed' | 'needs_you' | 'stalled' | 'failed'
  export interface TaskTasteVerify { status: TasteVerifyStatus; round: number; maxRounds: number; findings: number; error?: string; acceptedAt?: number; updatedAt: number }
  // Task 新增欄位：tasteVerify?: TaskTasteVerify

  // taste-verify.ts
  export const VERIFY_MAX_ROUNDS = 2
  export interface VerifyDeps {
    task(id: string): Task | null
    isRunning(id: string): boolean                 // 在進行中，且 session 還活著
    ledger(task: Task): TasteLedger
    saveLedger(task: Task, l: TasteLedger): void
    runChecks(cwd: string, entries: TasteEntry[]): Promise<CheckResult[]>
    runVerifier(task: Task, prompt: string): Promise<string>   // 回傳 readRetroOutput 之後的 answer
    diff(task: Task): Promise<string>
    saveArtifact(task: Task, name: string, content: string): void
    deliver(taskId: string, text: string): Promise<void>
    setState(taskId: string, s: TaskTasteVerify): void
    now(): number
    setTimer(fn: () => void, ms: number): () => void
  }
  export interface VerifyLoop { start(taskId: string): Promise<void>; onActivity(taskId: string, a: Activity): void; stop(taskId: string): void }
  export function createVerifyLoop(deps: VerifyDeps, opts?: { maxRounds?: number; turnTimeoutMs?: number }): VerifyLoop
  ```

- `start` 的錯誤碼：
  - `TASK_NOT_RUNNING`
  - `NOT_A_REPO_CARD`：master、skin 等沒有專案的卡。
  - `TASTE_PIPELINE_CARD`：`task.pipeline` 存在。
  - `VERIFY_BUSY`
- 每一輪的流程：
  1. `checking`：執行 `runChecks`。
  2. `reviewing`：執行 `runVerifier`。
  3. 存 artifact `taste-verify-<round>.json`。
  4. 依結果決定下一步：
     - 沒有發現 → `passed`。
     - 有發現且 `round < maxRounds` → deliver `findingsMessage`，轉為 `fixing`；
       等到 `onActivity` 收到 `state === 'waiting'` 才開始下一輪。
     - 其他情況 → `needs_you`。
- 帳本的副作用：
  - 發現能對應到品味時 → `recordCatch`；`fromCheck` 為真記成 `'static'`，否則記成 `'verify'`。
  - `entryId === null` 時 → `addCandidate`，`evidence.kind = 'verify_finding'`，moment 記成 `'verify'`。

- [x] **Step 1：寫會失敗的測試**（全部用假的 deps 與假時鐘）
  - `a clean first round ends passed without delivering`
  - `findings are delivered and the next round starts when the agent turn ends`
  - `round 2 with findings stops at needs_you and does not deliver again`
  - `a waiting reading before delivery completes does not start a round`
  - `no turn end within the timeout marks stalled`
  - `moving the card out of In Progress stops the loop`
  - `unparseable verifier output marks failed with the reason`
  - `start refuses a pipeline card with TASTE_PIPELINE_CARD`
  - `start refuses a master card, a non-running card and a busy card`
  - `findings without a taste become candidates; failed checks record static catches`
- [x] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
- [x] **Step 5：Commit** `feat: run the taste verify-and-fix loop`

### Task 5：打分（cleanup 前擷取材料、背景執行）、核准與升級卡

**Files:**
- Create: `packages/core/src/taste-service.ts`
- Modify: `packages/core/src/store.ts`
  - `Task.tasteScoring?: 'queued' | 'running' | 'done' | 'failed' | 'off'`
  - `Task.tasteCandidates?: number`
- Test: `test/taste-service.test.mjs`

**Interfaces:**
- Consumes：Task 1–4。
- Produces：

  ```ts
  export const SCORE_TIMEOUT_MS = 5 * 60_000
  export interface TasteService {
    verify: VerifyLoop
    /** cleanup 移除 worktree 之前呼叫：擷取材料存到 pending/<taskId>.json；回傳是否有東西可打分 */
    captureForScoring(task: Task, transcripts: string[]): Promise<boolean>
    /** cleanup 之後呼叫：排進該專案的打分佇列 */
    queueScoring(taskId: string): Promise<void>
    mark(taskId: string, i: { file: string; excerpt: string; note: string; polarity: 'good' | 'bad' }): TasteEntry
    add(i: { statement: string; why: string; moment: CatchMoment; taskId?: string; projectPath?: string }): TasteEntry
    list(): { project: TasteProjectRef | null; entries: TasteEntry[] }[]
    pendingCount(): number
    approve(entryId: string, i: { layer?: TasteLayer; projectPath?: string }): Promise<{ entry: TasteEntry; upgradeTaskId: string }>
    reject(entryId: string, reason: string): TasteEntry
    enforce(upgradeTaskId: string, e: TasteEnforcement): TasteEntry
    refresh(): Promise<void>            // 升級卡的 PR：MERGED → promote，CLOSED → reopen
    createRetro(projectPath: string, errorText: string): Promise<string>
    /** 廢除；已落實的條目另建撤回卡，回傳它的 id */
    retire(entryId: string, reason: string): Promise<{ entry: TasteEntry; withdrawTaskId?: string }>
    metrics(): TasteMetrics
  }
  export function createTasteService(deps: TasteServiceDeps): TasteService
  ```

- `TasteServiceDeps` 至少要有：`userDataDir()`、`findTask`、`columnOf`、`updateTask`、`createTask(CreateTaskInput)`、
  `agentRunner`、`taskAgent`、`launchModel`、`gh: GhRunner`、`origin(projectPath)`、`readTurns`、`emit(channel, payload)`、`now`。
- 材料的內容：
  - `diffSummary`：由 `getWorktreeDiff` 取得，截到 20,000 字。
  - `userMessages`：只取 `readTurns(transcripts)` 中 `role === 'user'` 的部分。
  - PR 的 repo 與編號：來自 `captureTaskOutcome` 的 `pr`。
- 自動重新提案：`recordCatch` 之後檢查 `needsRepropose`，符合就排進同一個打分佇列，prompt 帶條目、
  最近 3 次抓到的證據，要求提出比文件層更高的落實，或說明為何文件層已是最高（`parseScoring` 共用）。
- PR review comment 在打分時才用 `gh api repos/<repo>/pulls/<n>/comments` 抓，所以不需要 worktree。
- 執行打分：`agentRunner(agent, retroArgs(agent, model), prompt, { cwd: os.tmpdir(), timeout: SCORE_TIMEOUT_MS })`
  → `readRetroOutput` → `parseScoring`。
- [x] **Step 1：寫會失敗的測試**
  - `capture with no marks, user messages or PR stores nothing and queues nothing`
  - `capture stores material that survives the worktree being removed`
    - 擷取之後刪掉 worktree，`queueScoring` 仍能完成，且帳本有分數。
  - `scoring runs one card at a time per project`
  - `a card reopened after capture is scored from the captured material only`
  - `scoring timeout or bad output marks failed and keeps candidates unscored`
  - `tasteScoring off skips capture`
  - `mark records a diff catch with its polarity on a new candidate`
  - `approve creates a backlog upgrade card in the entry's project and links upgradeTaskId`
  - `approving a personal entry needs a projectPath and creates a linked project entry`
    - 缺少 `projectPath` 時丟出 `TASTE_PROJECT_REQUIRED`。
  - `refresh promotes on MERGED and reopens on CLOSED`（用假的 gh runner）
  - `enforce from a non-upgrade card is refused`：丟出 `NOT_AN_UPGRADE_CARD`。
  - `a third doc-layer catch queues a re-proposal that lands as a proposed entry`
  - `a re-proposal answered doc_is_max is not retried for 8 weeks`
  - `retiring a promoted entry creates a backlog withdrawal card; retiring a candidate does not`
  - `the taste service never reads member experience, guards or pipeline state`
    - 檢查 `taste-service.ts` 與 `taste-verify.ts` 的 import 中沒有 `agent-members`、`agent-guards`、`pipeline`。
- [x] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
- [x] **Step 5：Commit** `feat: score taste candidates in the background after a card's cleanup`

### Task 6：接上 host、handler table、client 與 CLI

**Files:**
- Modify:
  - `packages/core/src/service.ts`
    - 建立 `tasteService`；在 progress 的 `onUpdate` 加上 `tasteService.verify.onActivity(taskId, value.activity)`；
      teardown 與刪除卡片時呼叫 `verify.stop`。
    - `vibeflow:cleanupTask`：在 `removeTaskWorktree` 之前呼叫 `captureForScoring(task, runTranscripts(task))`；
      `updateTask` 之後若回傳 true，就呼叫 `queueScoring`。
    - 新增 handler。
  - `packages/core/src/client.ts`、`renderer/lib/api.ts`
  - `packages/cli/src/task-command.ts`（`task verify`、`taste …`）
  - `packages/core/IPC_API_MAP.md`、`docs/cli-reference.md`
- Test: `test/service.test.mjs`、`test/task-cli.test.mjs`

**Interfaces:**
- Handler（每個參數都要驗證）：
  - `taste:verify`（taskId）
  - `taste:dismissVerify`（taskId）：使用者在決定列選「接受現況」。只在 `needs_you`／`stalled`／`failed` 時接受，
    狀態改 `passed` 並記 `acceptedAt`，發現留在紀錄；其他狀態回 `TASTE_VERIFY_NOT_WAITING`。
  - `taste:mark`（taskId, file, excerpt, note, polarity）
  - `taste:add`
  - `taste:list`
  - `taste:pendingCount`
  - `taste:approve`（entryId, layer?, projectPath?）
  - `taste:reject`（entryId, reason）
  - `taste:enforce`（taskId, layer, where, command?）
  - `taste:refresh`
  - `taste:createRetro`（projectPath, errorText）
  - `taste:metrics`（回 `TasteMetrics` 與 `metricsLine`）
  - `taste:retire`（entryId, reason）

  帳本有變動時 emit `taste:changed`。
- `client.ts`：`taste: { verify, dismissVerify, mark, add, list, pendingCount, approve, reject, enforce, refresh, createRetro, retire, metrics, onChanged }`
- CLI：
  - `vibeflow task verify --task <id>`
  - `vibeflow taste list|show|metrics|add|approve|reject|retire|enforce|retro`（`metrics` 印一行摘要，`--json` 給 agent）

  全部都經過 host。`approve`／`reject`／`retire` 在 `VIBEFLOW_TASK_ID` 存在時直接回 `TASTE_HUMAN_ONLY`，不連 host。
  這只擋住 agent 不小心呼叫，不是安全邊界；`docs/cli-reference.md` 要照實寫。
- [x] **Step 1：寫會失敗的測試**
  - `taste:verify rejects an unknown task id`
  - `taste:verify rejects a pipeline card`
  - `taste:dismissVerify only accepts a verify that is waiting for you`
  - `taste:mark validates its arguments`
  - `progress waiting reaches the taste verify loop`
  - `cleanup captures taste material before the worktree is removed`
    - 用假的 `removeTaskWorktree` 順序斷言：capture 一定發生在 remove 之前。
  - `cleanup of a member card still queues its member retro`（回歸測試）
  - CLI：`taste approve refuses inside a task shell`、`unknown taste flags are rejected`
- [x] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
  接著執行 `npx tsc --noEmit -p tsconfig.json` 與完整的 `npm test`，預期都通過，包含既有的 agent-crew 與 pipeline 測試。
- [x] **Step 5：Commit** `feat: expose the taste loop over the handler table and CLI`

### Task 7：內圈介面（卡片狀態、決定列項目、驗收紀錄、diff 標記、已完成面板）

依 spec §6.1–6.5 與 design 方案 B 的「任務詳情：決定列」實作。

**前置條件：** attention-queue（`docs/features/attention-queue/`）已合併，提供「等你」佇列、決定列元件，
以及登記項目來源的介面。Task 1–6 不受影響，可先做。

**Files:**
- Create:
  - `packages/core/src/taste-display.ts`：使用者看到的驗收狀態，以及兩種佇列項目的內容（標題、依據、動作）。
    只 import 型別，加進 `core-boundary` 的 `RENDERER_SAFE`。
  - `renderer/lib/taste.ts`：re-export `taste-display.ts`，同 `renderer/lib/pipeline.ts`。
  - `renderer/components/taste-verify-log.tsx`：inspector 的「驗收紀錄」分頁。
- Modify:
  - `renderer/lib/card-state.ts`：把驗收狀態併進 `cardState`，同 `pipelineHandoff` 的做法。
    看板卡片、任務詳情清單、接續摘要因此自動顯示，不改這三個元件的版面。
  - attention-queue 的項目來源：登記「驗收需要你」與「品味提案」兩種項目（介面依 attention-queue 的 plan）。
  - `renderer/components/task-workspace-panel.tsx`：`TaskTab` 加入 `'verify'`，`TAB_LABEL` 是「驗收紀錄」，
    在 `TAB_ICON` 加圖示，放在 `TASK_TABS` 的最後。pipeline、master、skin 卡不放。圖示上不加點或數字：
    需要你的事已在決定列。
  - `renderer/components/diff-file.tsx`：`DiffFileModal` 標頭加「標記品味」，按下後在同一個視窗底部展開表單；
    接受一個可選的起始位置，從決定列開啟時捲到該發現。
  - `renderer/components/done-task-sheet.tsx`：右側欄加 `品味` 一列，連到「等你」。
  - `test/core-boundary.test.mjs`：`RENDERER_SAFE` 加入 `taste-display.ts`。
- Test：`test/taste-display.test.mjs`、`test/ui-consistency.test.mjs`（既有規則照樣要過）、`e2e/web.e2e.mjs`

**Interfaces:**

```ts
// taste-display.ts
export type VerifyTone = 'active' | 'passed' | 'needs_you'
export interface VerifyDisplay { tone: VerifyTone; label: string; detail?: string }
export function verifyDisplay(v: TaskTasteVerify | undefined): VerifyDisplay | null

export interface TasteQueueItem {
  kind: 'taste_verify' | 'taste_proposal'
  id: string               // 驗收：task id；提案：entry id
  title: string
  facts: string[]          // 最多 3 項，第 2 層的依據
  more?: string            // 「還有 n 項」，沒有就省略
}
export function verifyQueueItem(task: Task): TasteQueueItem | null
export function proposalQueueItem(entry: TasteEntry, sourceTitle?: string): TasteQueueItem
```

| `TasteVerifyStatus` | `tone` | `label` | `detail` |
|---|---|---|---|
| `checking`、`reviewing` | `active` | `驗收中 {round}/{maxRounds}` | — |
| `fixing` | `active` | `修正中 {round}/{maxRounds}` | — |
| `passed` | `passed` | `驗收通過` | — |
| `needs_you` | `needs_you` | `需要你` | `驗收 {round}/{maxRounds}：{findings} 項待你決定` |
| `stalled` | `needs_you` | `需要你` | `驗收停住：agent 沒有結束回合` |
| `failed` | `needs_you` | `需要你` | `驗收失敗：{error}` |

`cardState` 的優先順序：`stuck` / `quota` / `stopped` > 交接 > 驗收 `needs_you` > 驗收 `active` > `working` / `background`。
`passed` 不改變卡片狀態，只在接續摘要的說明顯示 `驗收通過`。

兩種項目的動作（呼叫既有 handler，不新增 channel）：

| 項目 | 動作 | handler |
|---|---|---|
| 驗收需要你 | `看這段 diff`（主要） | 開 `DiffFileModal`，捲到第一筆發現 |
| | `交給 agent 再修一次` | `taste:verify`（重新開一輪，輪數重算） |
| | `接受現況` | `taste:dismissVerify`（Task 6） |
| | 依據裡的「這條不對？」→ 一句理由 →`廢除這條品味` | `taste:retire`；該發現一併視為已處理。只在發現對應到品味時出現 |
| 品味提案 | `核准並建立升級卡`（主要） | `taste:approve` |
| | `改層級…` | 展開四格層級後 `taste:approve` 帶 `layer` |
| | `拒絕…` | 展開必填理由後 `taste:reject` |

diff 標記表單只有三件事：引用片段、一句意見、好／壞。送出後呼叫 `taste:mark`，在 diff 上方顯示一行「已加入候選」。

- [ ] **Step 1：寫會失敗的測試**
  - `test/taste-display.test.mjs`
    - `verifyDisplay maps the seven statuses onto three tones`
    - `needs_you, stalled and failed all read 需要你 with their reason in detail`
    - `no verify state shows nothing`
    - `queue items carry at most three facts and fold the rest into more`
  - core-boundary：`taste-display.ts` 只 import 型別。
  - e2e：
    - `mark a diff file as taste and see it as a candidate`（fake agent 改一個檔 → 開 diff 視窗 → 標記品味 → 送出 → 看到「已加入候選」）
    - `a verify needing you shows once in 等你 and in the card's decision bar, and clears from both`
    - `retire the cited taste from a verify item with a reason`
- [ ] **Step 2：實作。**
- [ ] **Step 3：驗證。**
  - 依序執行 `npx tsc --noEmit -p renderer/tsconfig.json`、`npm test`、`npm run build:web`、`npm run test:e2e`，預期全部通過。
  - runtime 檢查：
    - 看板卡片、任務詳情清單、接續摘要三處的驗收狀態文字一致。
    - 卡片在 `needs_you` 時，看板上只有一行琥珀色狀態，沒有多出的徽章；inspector 沒有主要按鈕。
- [ ] **Step 4：Commit** `feat: route taste verification and proposals into the attention queue`

### Task 8：品味摘要與回溯卡入口（取代品味頁）

依 spec §5、§6.6 實作。第一版不做品味頁（D15）。

**Files:**
- Modify:
  - `packages/core/src/report.ts`：晨報產生時，帳本不是空的就在末尾加 `## 品味` 一段，內容是 `metricsLine`。
    報告的表格只寫事實（既有規則），這一行也是程式算的，不交給 agent 寫。
  - attention-queue 的空狀態：佇列沒有項目時，「沒有等你的事」下面顯示 `taste.metrics()` 的 `metricsLine`；
    是 null 就不顯示。
  - 頁首 `＋ 新增任務`：旁邊加下拉選單，項目「開回溯卡…」。開一個只有兩個欄位的小對話框（專案、錯誤描述），
    送出呼叫 `taste:createRetro`。專案選擇沿用 `project-folder-picker.tsx`。
- Test：`test/report.test.mjs`（既有 suite 加案例）、`e2e/web.e2e.mjs`

前置條件：佇列空狀態那一項要等 attention-queue 合併；晨報與回溯卡入口不用等，可以先做。

- [ ] **Step 1：寫會失敗的測試**
  - `test/report.test.mjs`
    - `the morning report ends with a taste line when the ledger has entries`
    - `the morning report has no taste section for an empty ledger`
  - e2e：
    - `an empty 等你 shows the taste line and no button`
    - `open a retro card from the new-task menu`：送出後待辦出現標著「回溯」的卡。
- [ ] **Step 2：實作。**
- [ ] **Step 3：驗證。**
  先跑 Task 7 Step 3 的所有指令。再做一次 runtime 檢查：
  執行 `npm start -- --store-path <tmp> --no-open --port 47831`，實際走一遍「標記 → 完成 → 提案進等你 → 核准 → 等你清空」。
  確認三件事：
  - 「等你」一次只有一件；清空後只出現一行品味摘要，沒有按鈕。
  - 有事要處理時，品味摘要不出現。
  - 「這條不對？」廢除一條已落實的品味後，待辦出現撤回卡。
- [ ] **Step 4：Commit** `feat: show the taste digest and add a retro card entry`

### Task 9：文件同步

**Files:**
- Modify：`docs/feature-map.md`、`docs/cli-reference.md`、`test/README.md`、`README.md`，以及 spec 與 plan 的狀態欄。
  - 要寫清楚三件事：帳本只在本機、品味不注入 prompt、與成員覆盤和 pipeline 的分工。
- [x] **Step 1：更新文件。**
- [x] **Step 2：最終驗收。**
  執行 `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`、`npm test`，預期全部通過。
- [x] **Step 3：Commit** `docs: describe the taste loop`

## 自我檢查紀錄

**Spec 涵蓋對照：**

| Spec 章節 | 對應的 Task |
|---|---|
| §1 帳本 | T1 |
| §2 候選來源：diff 標記 | T5、T7 |
| §2 候選來源：PR comment、使用者訊息 | T5 |
| §2 候選來源：驗收發現 | T4 |
| §2 候選來源：回溯卡 | T5、T8（入口） |
| §4 自動重新提案、廢除與撤回卡 | T1、T5、T6、T7 |
| §3 驗收 | T4、T6、T7 |
| §4 打分與升級 | T5、T6、T8 |
| §5 量測與品味摘要 | T3、T8 |
| §6 介面（含 D13 注意力預算、D14 等你佇列） | T7、T8（依賴 attention-queue） |
| D10–D12 共存 | T4、T5、T6 |

**刻意不做（spec 列為非目標）：** 觸發器、自動升級、跨機器同步、串接錯誤收集服務、品味頁（D15）。

## 實作紀錄（2026-12-16）

分支 `feat/taste-loop`。已做：Task 1–6、Task 8 的晨報 `## 品味` 段與回溯卡入口、Task 9。
Task 7 與 Task 8 的「等你」空狀態在 `feat/taste-loop-ui`（疊在 attention-queue 之上）完成，見下方〈內圈介面〉。

**和計畫不同的地方：**

- `taste:mark` 改成 async：它自己解析專案的帳本位置，不依賴先跑過驗收。
- 打分材料的「使用者訊息」略過第一則（卡片的 prompt 本身）和 VibeFlow 自己送的驗收發現，只留真正的修正訊號；
  否則幾乎每張卡都會被排進打分。
- 驗收的拒絕順序：流程卡（`TASTE_PIPELINE_CARD`）與 master／造型卡先擋，再看卡片是否在進行中。
- 晨報的 `## 品味` 放在程式寫的事實部分最後、`## 敘述` 之前；帳本讀不到時省略這段，不讓晨報失敗。
- 流程卡完成時照樣擷取材料、打分（D11），cleanup 因此對每張卡都讀一次 transcript。
- `test/agent-crew-service.test.mjs` 的假 runner 對品味打分的 prompt 直接回空結果，讓覆盤次數的斷言只算覆盤。
- `taste:refresh` 除了手動呼叫，也在每次 cleanup 後執行一次。

**驗證（實際執行）：**

- `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`：通過。
- `npm test`：1028 項全過。
- `npm run build:web`：成功。
- `npm run test:e2e`：11 項全過，含新的 `Web UI: open a retro card from the new-task menu`。
- Runtime：臨時 store 的 host 上打開頁首 ⌄ 選單與「開回溯卡」對話框；`vibeflow taste metrics|add|approve` 對 host 實際執行，
  `approve` 在 `VIBEFLOW_TASK_ID` 下回 `TASTE_HUMAN_ONLY`。

**沒驗證：** 真的 Claude／Codex 跑驗收與打分（測試都用假 runner）；`gh api` 抓 PR review 留言；
「標記 → 完成 → 提案進等你 → 核准」整條在 UI 上走一遍（沒有佇列 UI）。


## 實作紀錄：卡片上的評分開關（2026-12-16）

分支 `feat/taste-loop-scoring-toggle`。開關與進度拆成 `Task.tasteScoringOff` 與 `Task.tasteScoring`（不再有 `'off'`）；
`taste:setScoring`、`vibeflow taste scoring`、`task create --no-taste-scoring`；新增與編輯表單的「執行」區、進行中卡的任務頁籤、已完成卡的描述頁籤各有一個開關（`taste-scoring-toggle.tsx`）。
驗證：兩個 tsc、`npm test`（1054 項）、`npm run build:web -- --webpack`、`npm run test:e2e`（11 項）全過；臨時 store 上用 CLI 與編輯表單實測切換。
沒驗：進行中卡與已完成卡面板上的開關（只在編輯表單實測）；e2e 沒有新增開關的案例。

### 內圈介面（Task 7、Task 8 的空狀態，2026-12-16）

分支 `feat/taste-loop-ui`，疊在 `feat/attention-queue`（#137）之上。

**做了：** `taste-display.ts`（驗收三種語氣、兩種佇列項目）；`card-state` 併入驗收狀態；`taste-attention.ts` 用
`registerAttentionSource` 登記兩種項目；項目動作支援行內輸入（理由、四選一層級）；任務頁籤「驗收紀錄」；
`DiffFileModal` 的「標記品味」表單；已完成卡右側欄的「品味」列。空狀態的品味摘要在 attention-queue 時已接上。

**和計畫不同的地方：**

- `TaskTasteVerify` 多一個 `items`（最近一輪最多 5 筆發現的問題、檔案、對應品味），決定列才有東西可顯示；
  `taste-verify.ts` 在 `fixing`、`needs_you`、`stalled` 時寫入。舊資料沒有 `items` 時依據只列原因。
- 「還有 n 項」放在三項依據之後，不算進三項。
- 提案的 `改層級…` 是行內四選一，選了就送出。
- 「標記品味」從 Git diff 頁籤打開的檔案才有；已完成卡的 commit diff 沒有。
- 「這條不對？」廢除後，只有該卡只剩這一項發現時才一併「接受現況」；還有其他發現時留著。

**驗證（實際執行）：** 兩個 tsc、`npm test`（1076 項）、`npm run build:web -- --webpack`、`npm run test:e2e`（13 項，含新的品味案例：
驗收項目、看這段 diff、標記品味、驗收紀錄頁籤、接受現況、提案拒絕必填理由）。

**沒驗：** 真 agent 跑驗收與打分；「這條不對？」廢除後出現撤回卡（沒有 e2e，只有 core 的測試）；核准提案後的升級卡；
已完成卡的「品味」列；改層級的四選一；`交給 agent 再修一次`；窄視窗版面。
