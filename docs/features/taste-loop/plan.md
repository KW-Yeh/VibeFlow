# 品味循環（Taste Loop）實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

- 狀態：草稿，待使用者確認
- 對應 Spec：[spec.md](./spec.md)（2026-12-16 版：維持獨立，D9–D12）
- 版面設計：[VibeFlow 品味循環版面](https://claude.ai/artifact/MeThmBrux7hkofQ1XX6p1q)
- 程式碼基準：`origin/main` @ `8ad7224`（2026-12-16）
- 更新日期：2026-12-16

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
| `renderer/components/ui/view-tabs.tsx` | `BoardView = 'board' \| 'workspace' \| 'github' \| 'terminals' \| 'agents'`；各頁頁首都會渲染 `<ViewTabs>`；Agent 分頁的徽章透過 `AgentWaitingContext` 傳入。 |
| `renderer/components/task-workspace-panel.tsx` | `TaskTab = 'slaves' \| 'task' \| 'artifacts' \| 'diff'`；`TASK_TABS`（約 109 行）。 |
| `renderer/components/diff-file.tsx` `DiffFileModal` | 單一檔案的 diff 視窗（`DialogShell`），標記按鈕放在這裡。 |
| `renderer/components/done-task-sheet.tsx` | 已完成卡片的面板，候選摘要加在這裡。 |
| `renderer/components/board-columns.tsx` | 看板卡片，驗收徽章加在這裡。 |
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
- `taste approve`／`taste reject` 在 `VIBEFLOW_TASK_ID` 存在時拒絕，錯誤碼 `TASTE_HUMAN_ONLY`。
- handler 只收 entry id 或 task id。唯一例外是 `taste:createRetro` 的 `projectPath`，因為那時還沒有卡片。
- 錯誤一律寫成 `Object.assign(new Error(msg), { code })`。
- renderer 遵守 `docs/DESIGN.md` 與 `ui-consistency`。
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
export interface TasteDecision { verdict: 'approved' | 'rejected'; reason?: string; proposedLayer: TasteLayer; layer?: TasteLayer; at: number }
export interface TasteEnforcement { layer: TasteLayer; where: string; command?: string }
export interface TasteEntry {
  id: string; statement: string; why: string; scope: TasteScope
  layer: TasteLayer | null; status: TasteStatus
  score?: TasteScore; proposal?: TasteProposal
  evidence: TasteEvidence[]; catches: TasteCatch[]; decisions: TasteDecision[]
  enforcement?: TasteEnforcement; pendingEnforcement?: TasteEnforcement
  upgradeTaskId?: string; personalId?: string; mergedInto?: string
  layerHistory: { layer: TasteLayer; at: number }[]
  createdAt: number; updatedAt: number
}
export interface TasteProjectRef { key: string; path: string; origin: string | null }
export interface TasteLedger { version: 1; project: TasteProjectRef | null; entries: TasteEntry[] }
```

`ledger.ts`：

- 常數：`PROPOSAL_THRESHOLD = 4`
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
  - `recordCatch(l, id, c)`、`retire(l, id, now)`

- [ ] **Step 1：寫會失敗的測試**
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
  - core-boundary：`taste/ imports only node builtins and taste/ itself`
- [ ] **Step 2：確認測試失敗。**
  執行 `node scripts/run-tests.mjs ./test/taste-ledger.test.mjs ./test/core-boundary.test.mjs`，預期 FAIL。
- [ ] **Step 3：實作。**
  - `projectKey`：去掉 `.git`、host 轉小寫、`git@h:o/r` 轉成 `h/o/r`，取 `sha256` 的前 16 碼。
    沒有 origin 時，改對 `path.resolve(projectPath)` 取雜湊。
  - entry id 用 `crypto.randomUUID().slice(0, 8)`。
- [ ] **Step 4：確認測試通過。** 同 Step 2 的指令，預期 PASS。
- [ ] **Step 5：Commit** `feat: add local taste ledger model`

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

- [ ] **Step 1：寫會失敗的測試**
  - `parseVerifyFindings reads the last fenced json block`
  - `parseVerifyFindings rejects output without json`：丟出 `TASTE_BAD_OUTPUT`。
  - `parseVerifyFindings rejects a finding missing problem`：丟出 `TASTE_BAD_OUTPUT`。
  - `parseScoring rejects a score outside 0..2`：丟出 `TASTE_BAD_OUTPUT`。
  - `upgradeCardText asks for the bad example to be caught and for taste enforce`
    - description 要含 `badExample` 原文，以及 `vibeflow taste enforce`。
  - `upgradeCardText forbids ledger ids, scores and ledger references in repo changes`
  - `retroCardText tells the agent to add candidates with --moment production`
  - `scorerPrompt includes the user's messages as correction signals`
- [ ] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
  每個 prompt 都要求模型只在最後輸出一個 ```` ```json ```` 區塊，並附上 schema；
  `verifierPrompt` 只放入 `status === 'promoted'` 的條目。
- [ ] **Step 5：Commit** `feat: parse taste verifier and scorer output`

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
  staleDoc: { entryId: string; since: number }[]
  measured: CatchMoment[]                                     // ['production','review','diff','verify','static']
  inferred: CatchMoment[]                                     // ['structure']
}
export function tasteMetrics(ledgers: TasteLedger[], now: number): TasteMetrics
```

- [ ] **Step 1：寫會失敗的測試**
  - `agreement counts an approval at the proposed layer as agreed`
    - 改了層級再核准，或直接拒絕，都算不一致。
    - 沒有任何決定時，`rate === null`。
  - `docTrend counts doc-layer entries per week from layerHistory`
  - `structure is reported as inferred, never measured`
  - `staleDoc orders by time spent at doc layer`
  - `retired, rejected and merged entries are excluded from layerCounts`
- [ ] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
- [ ] **Step 5：Commit** `feat: compute taste loop metrics`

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
  export interface TaskTasteVerify { status: TasteVerifyStatus; round: number; maxRounds: number; findings: number; error?: string; updatedAt: number }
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

- [ ] **Step 1：寫會失敗的測試**（全部用假的 deps 與假時鐘）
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
- [ ] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
- [ ] **Step 5：Commit** `feat: run the taste verify-and-fix loop`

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
- PR review comment 在打分時才用 `gh api repos/<repo>/pulls/<n>/comments` 抓，所以不需要 worktree。
- 執行打分：`agentRunner(agent, retroArgs(agent, model), prompt, { cwd: os.tmpdir(), timeout: SCORE_TIMEOUT_MS })`
  → `readRetroOutput` → `parseScoring`。
- [ ] **Step 1：寫會失敗的測試**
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
  - `the taste service never reads member experience, guards or pipeline state`
    - 檢查 `taste-service.ts` 與 `taste-verify.ts` 的 import 中沒有 `agent-members`、`agent-guards`、`pipeline`。
- [ ] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
- [ ] **Step 5：Commit** `feat: score taste candidates in the background after a card's cleanup`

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
  - `taste:mark`（taskId, file, excerpt, note, polarity）
  - `taste:add`
  - `taste:list`
  - `taste:pendingCount`
  - `taste:approve`（entryId, layer?, projectPath?）
  - `taste:reject`（entryId, reason）
  - `taste:enforce`（taskId, layer, where, command?）
  - `taste:refresh`
  - `taste:createRetro`（projectPath, errorText）
  - `taste:metrics`

  帳本有變動時 emit `taste:changed`。
- `client.ts`：`taste: { verify, mark, add, list, pendingCount, approve, reject, enforce, refresh, createRetro, metrics, onChanged }`
- CLI：
  - `vibeflow task verify --task <id>`
  - `vibeflow taste list|show|add|approve|reject|enforce|retro`

  全部都經過 host。`approve`／`reject` 在 `VIBEFLOW_TASK_ID` 存在時直接回 `TASTE_HUMAN_ONLY`，不連 host。
- [ ] **Step 1：寫會失敗的測試**
  - `taste:verify rejects an unknown task id`
  - `taste:verify rejects a pipeline card`
  - `taste:mark validates its arguments`
  - `progress waiting reaches the taste verify loop`
  - `cleanup captures taste material before the worktree is removed`
    - 用假的 `removeTaskWorktree` 順序斷言：capture 一定發生在 remove 之前。
  - `cleanup of a member card still queues its member retro`（回歸測試）
  - CLI：`taste approve refuses inside a task shell`、`unknown taste flags are rejected`
- [ ] **Step 2–4：** 先確認測試失敗，再實作，最後確認通過。
  接著執行 `npx tsc --noEmit -p tsconfig.json` 與完整的 `npm test`，預期都通過，包含既有的 agent-crew 與 pipeline 測試。
- [ ] **Step 5：Commit** `feat: expose the taste loop over the handler table and CLI`

### Task 7：任務詳情「驗收」分頁、diff 標記、看板徽章、已完成摘要

依 design 的「工作區：驗收分頁」「diff 標記」「看板」三個畫面實作。

**Files:**
- Create: `renderer/components/taste-verify-panel.tsx`、`renderer/components/taste-mark-dialog.tsx`
- Modify:
  - `renderer/components/task-workspace-panel.tsx`：`TaskTab` 加入 `'verify'`，放進 `TASK_TABS`；pipeline 卡片不顯示這個分頁。
  - `renderer/components/diff-file.tsx`：`DiffFileModal` 的標頭加上「標記品味」。
  - `renderer/components/board-columns.tsx`：加上徽章。
  - `renderer/components/done-task-sheet.tsx`：加上候選摘要。
- Test: `test/ui-consistency.test.mjs`（既有規則照樣要過）、`e2e/web.e2e.mjs`

**Interfaces:**
- 徽章文案：

  | `TasteVerifyStatus` | 文案 |
  |---|---|
  | `checking`、`reviewing` | `驗收中 {round}/{maxRounds}` |
  | `fixing` | `修正中 {round}/{maxRounds}` |
  | `passed` | `驗收通過` |
  | `needs_you` | `需要你` |
  | `stalled` | `驗收停住` |
  | `failed` | `驗收失敗` |

- [ ] **Step 1：寫 e2e，先確認失敗**：`mark a diff file as taste and see it as a candidate`
- [ ] **Step 2：實作元件。**
- [ ] **Step 3：驗證。**
  依序執行 `npx tsc --noEmit -p renderer/tsconfig.json`、`npm test`、`npm run build:web`、`npm run test:e2e`，預期全部通過。
- [ ] **Step 4：Commit** `feat: show taste verification in the task view`

### Task 8：頂層「品味」頁

依 design 的「品味頁」畫面實作。

**Files:**
- Create: `renderer/components/taste-view.tsx`
- Modify:
  - `renderer/components/ui/view-tabs.tsx`：`BoardView` 加入 `'taste'`；`VIEWS` 加入 `{ id: 'taste', label: '品味' }`；
    新增 `TasteWaitingContext`，作法同 `AgentWaitingContext`。
  - `renderer/components/kanban-board.tsx`：掛上新的 view，切換時用 `hidden`，不 unmount。
  - view persistence 的合法值清單。
- Test: `e2e/web.e2e.mjs`

**Interfaces:**
- 頁面三區：
  - 待核准提案：可以核准、改層級、拒絕（必填理由）。
  - 帳本：依專案或個人、層級、狀態篩選。
  - 指標：推算出來的時刻要標成「推得」。
- 另有「開回溯卡」按鈕。
- 開啟頁面時呼叫一次 `taste:refresh`。
- [ ] **Step 1：寫 e2e，先確認失敗**：`approve a proposal creates an upgrade card in 待辦`、`reject requires a reason`
- [ ] **Step 2：實作。**
- [ ] **Step 3：驗證。**
  先跑 Task 7 Step 3 的所有指令。再做一次 runtime 檢查：
  執行 `npm start -- --store-path <tmp> --no-open --port 47831`，實際走一遍「標記 → 完成 → 提案 → 核准」。
- [ ] **Step 4：Commit** `feat: add the taste page for proposals, ledger and metrics`

### Task 9：文件同步

**Files:**
- Modify：`docs/feature-map.md`、`docs/cli-reference.md`、`test/README.md`、`README.md`，以及 spec 與 plan 的狀態欄。
  - 要寫清楚三件事：帳本只在本機、品味不注入 prompt、與成員覆盤和 pipeline 的分工。
- [ ] **Step 1：更新文件。**
- [ ] **Step 2：最終驗收。**
  執行 `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`、`npm test`，預期全部通過。
- [ ] **Step 3：Commit** `docs: describe the taste loop`

## 自我檢查紀錄

**Spec 涵蓋對照：**

| Spec 章節 | 對應的 Task |
|---|---|
| §1 帳本 | T1 |
| §2 候選來源：diff 標記 | T5、T7 |
| §2 候選來源：PR comment、使用者訊息 | T5 |
| §2 候選來源：驗收發現 | T4 |
| §2 候選來源：回溯卡 | T5、T8 |
| §3 驗收 | T4、T6、T7 |
| §4 打分與升級 | T5、T6、T8 |
| §5 量測 | T3、T8 |
| §6 介面 | T7、T8 |
| D10–D12 共存 | T4、T5、T6 |

**刻意不做（spec 列為非目標）：** 觸發器、自動升級、跨機器同步、串接錯誤收集服務、TUI 的品味頁。
