# 品味循環（Taste Loop）實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

- 狀態：草稿，待使用者確認
- 對應 Spec：[spec.md](./spec.md)（2026-12-15 版，使用者 2026-12-16 原則核准）
- 版面設計：[VibeFlow 品味循環版面](https://claude.ai/artifact/MeThmBrux7hkofQ1XX6p1q)
- 更新日期：2026-12-16

> **⚠ 待重新對照（2026-12-16）**：本 Spec／Plan 是在落後 `origin/main` 約 260 個 commit 的本機 checkout
> （停在 2026-11-03）上寫的。推上 main 時才發現，main 已經有幾個重疊的功能：
> [agent-team](../agent-team/spec.md) 的「複盤分層」（成員經驗、skill、守則、需要使用者點頭的提議），以及
> [agent-pipeline](../agent-pipeline/spec.md) 的「有輪數上限的驗收迴圈」與各階段覆盤。
> 另外，決策分頁與 spec.md 讀取器已經移除（`db6850e`），launch 也已經會帶入成員的指示與經驗，
> 跟本文 D4「品味不注入 prompt」的前提不同。
> 實作前要先決定：品味循環要併進成員複盤／守則與 pipeline 驗收，還是獨立存在。之後再依目前的程式碼重寫
> 「現有程式碼調查」與各 Task 的檔案和介面。

**Goal：** 在 VibeFlow 加上品味循環：收集候選 → AI 驗收與自動修正（最多 2 輪）→ 完成時 AI 打分與升級提案 →
使用者核准 → 升級卡把品味落實進目標 repo（程式碼／lint／測試／`AGENTS.md`）→ PR merge 後在本機帳本標成已落實，
並量測違反被抓到的時刻是否往前移。

**Architecture：** 純邏輯放在 `packages/core/src/taste/`（不 import 該目錄以外的任何模組，由 `core-boundary`
測試強制），帳本是本機 `<userData>/taste/` 下的 JSON。VibeFlow 的接線放在 `packages/core/src/taste-service.ts`
（驗收迴圈、打分、核准、升級卡），經 handler table → `client.ts` → `renderer/lib/api.ts` → 元件。
所有帳本寫入都經過 host（單一寫入者），CLI 透過 `remote.ts` 呼叫 host。

**Tech Stack：** Node（`--experimental-strip-types`，只用可擦除 TS）、`node:test`、Next.js 16 + React 19 +
Tailwind v4（renderer）、`runAgentPrint`（headless agent run）、`gh`。

**Spec：** `docs/features/taste-loop/spec.md`

## 與 Spec 的落差（實作層級的決定，請確認）

1. **D3「獨立套件 `packages/taste`」改為 `packages/core/src/taste/` 目錄＋隔離測試。** 新 workspace 需要重跑
   `npm install` 建立 `node_modules/@vibeflow/taste` 連結並修改 `build:npm` 的 esbuild 設定；而且
   `core-boundary` 禁止 core 用相對路徑引用 core 以外的原始碼。改成目錄後，可攜性靠一條新的靜態規則保證：
   `taste/` 只能 import `node:*` 與 `taste/` 內的檔案。日後要搬走，複製目錄即可。
2. **升級卡回報落實位置改用 CLI，不解析 PR 描述。** 升級卡的 agent 執行
   `vibeflow taste enforce --layer <l> --where <…> [--command <…>]`，由 host 記成「待生效的落實」；PR merge
   後才轉為 `promoted`。PR 描述仍照常寫給隊友看。
3. **驗收時，第 2、3 層的檢查指令由 VibeFlow 自己執行。** AI 驗收者完全唯讀（Claude `--permission-mode plan`，
   Codex `--sandbox read-only`），只拿檢查結果、diff 和品味清單來判斷，所以「唯讀」可以嚴格成立。
4. **第一輪驗收由使用者觸發**（工作區按鈕或 `task verify`）；之後的輪次照 D7 自動連跑。

## 現有程式碼調查

| 檔案 | 與本計畫相關的現況 |
|---|---|
| `packages/core/src/service.ts` `vibeflow:cleanupTask`（約 1368 行） | 依序：teardown → `captureTaskOutcome` → `usageThroughCurrentRun` → `removeTaskWorktree` → `syncBaseBranch` → `updateTask`。打分要插在移除 worktree 之前。 |
| `service.ts` `createProgressTracker({ onUpdate })`（約 330 行） | `onUpdate(taskId, value)` 已把 `value.activity` 餵給 `notifier.activity`。驗收迴圈用同一個掛點判斷「回合結束」：`activity.state` 轉為 `'waiting'`。Claude 與 Codex 都由 transcript 推得（`progress.ts` 的 `reduceClaudeLine` / `reduceCodexLine`）。 |
| `service.ts` `mailbox` / `frameMessage` | `mailbox.deliver(taskId, frameMessage(null, text))` 是把文字送進卡片 agent 的唯一正規路徑。 |
| `packages/core/src/jev-router.ts` `defaultScout` | 唯讀 headless run 的參數範本：Claude `-p --model X --permission-mode plan`；Codex `exec --model X --sandbox read-only --skip-git-repo-check -`；`SCOUT_TIMEOUT_MS`。 |
| `packages/core/src/agent-print.ts` `runAgentPrint(bin, args, input, { cwd, timeout, maxBuffer })` | prompt 走 stdin；args 只能是固定 token。 |
| `packages/core/src/git.ts` `getWorktreeDiff`、`getPrStatus(worktreePath)` | 驗收需要 diff；打分前可以查 PR 編號。 |
| `packages/core/src/github.ts` `parseGithubRepo`、`GhRunner` | 讀 PR review comment 用使用者自己的 `gh`。 |
| `packages/core/src/specs.ts` `readWorktreeSpecs` | 打分時的 spec.md 決策來源。 |
| `packages/core/src/artifacts.ts` `ensureTaskArtifactDirs` | 驗收結果存成卡片的 artifact。 |
| `packages/core/src/tasks.ts` `createTaskFromInput(CreateTaskInput)` | 升級卡與回溯卡都用它建立（Backlog）。 |
| `packages/core/src/store.ts` `Task`、`OutcomePr.state`（`OPEN`/`MERGED`/`CLOSED`） | 新增 `verify`、`tasteScoring`、`tasteCandidates` 欄位。 |
| `packages/cli/src/task-command.ts`、`remote.ts` | `task start/send` 經 host 的寫法，`taste` 子命令照抄。 |
| `renderer/components/ui/view-tabs.tsx` `BoardView`、`side-menu.tsx` | 頂層頁面目前是 `'board' \| 'workspace' \| 'github' \| 'terminals'`。 |
| `renderer/components/task-workspace-panel.tsx` `TaskTab`、`ACTIVE_TASK_TABS` | 工作區分頁目前是 `'slaves' \| 'task' \| 'spec' \| 'artifacts' \| 'diff'`。 |
| `test/core-boundary.test.mjs` | 新增 `taste/` 隔離規則的地方。 |

## Global Constraints

- `VERIFY_MAX_ROUNDS = 2`（spec D7）。
- `PROPOSAL_THRESHOLD = 4`（三項分數加總 0–6，達 4 才產生提案；spec 留給實作者，這裡定案）。
- `SCORE_TIMEOUT_MS = 5 * 60_000`、`VERIFY_RUN_TIMEOUT_MS = 10 * 60_000`、`VERIFY_TURN_TIMEOUT_MS = 30 * 60_000`。
- 帳本只在本機：`<userData>/taste/personal.json`、`<userData>/taste/projects/<key>.json`。任何程式都不得把帳本
  內容寫進目標 repo，也不得送往外部服務（spec D2）。
- 品味不注入卡片的 launch prompt（spec D4）。驗收與打分是 VibeFlow 自己的 headless run，不屬於卡片 launch。
- `taste approve` / `taste reject` 在 `VIBEFLOW_TASK_ID` 存在時拒絕，錯誤碼 `TASTE_HUMAN_ONLY`（spec §6）。
- 所有 handler 只收 entry id 或 task id；唯一例外是建立回溯卡時的 `projectPath`（此時還沒有卡片）。
- 錯誤一律用 `Object.assign(new Error(msg), { code })`，與既有程式一致。
- renderer 遵守 `docs/DESIGN.md` 與 `ui-consistency` 規則；樣式只用 token class。
- 每個任務結束 commit 一次（conventional commit、英文、含 `Co-Authored-By` trailer），不 push。

## Review Focus

1. **帳本 JSON 被手改壞或版本不認得**：要讀取失敗並報 `TASTE_LEDGER_CORRUPT`，**絕不覆寫**。→ Task 1 測試。
2. **驗收途中卡片被移出 In Progress、刪除，或 session 結束**：迴圈停止，不再 deliver。→ Task 4 測試。
3. **agent 一直沒有結束回合**（Codex transcript 找不到、使用者正在打字）：`VERIFY_TURN_TIMEOUT_MS` 後轉 `stalled`，
   不能永遠卡住。→ Task 4 測試。
4. **驗收者或打分者的輸出不是合法 JSON**：狀態 `failed` 並附原因，不能憑空產生候選或分數。→ Task 2、4、5 測試。
5. **打分還在跑時，卡片又被拖回 In Progress**：背景 cleanup 不得移除正在使用的 worktree，打分結果照常保存。
   → Task 5 測試。

---

### Task 1：品味型別與本機帳本

**Files:**
- Create: `packages/core/src/taste/types.ts`、`packages/core/src/taste/ledger.ts`
- Modify: `test/core-boundary.test.mjs`（加入 `taste/` 隔離規則）
- Test: `test/taste-ledger.test.mjs`

**Interfaces:**
- Produces（`types.ts`）：
  ```ts
  export type TasteLayer = 'code' | 'static' | 'verify' | 'doc'
  export type TasteScope = 'personal' | 'project'
  export type TasteStatus = 'candidate' | 'proposed' | 'approved' | 'promoted' | 'rejected' | 'retired'
  export type CatchMoment = 'production' | 'review' | 'diff' | 'verify' | 'static' | 'structure'
  export type EvidenceKind = 'diff_mark' | 'pr_comment' | 'verify_finding' | 'spec_decision' | 'retro' | 'manual'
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
- Produces（`ledger.ts`）：
  - `PROPOSAL_THRESHOLD = 4`
  - `projectKey(origin: string | null, projectPath: string): string`：16 個 hex 字元
  - `ledgerPaths(userDataDir: string): { dir: string; personal: string; project(key: string): string }`
  - `readLedger(file: string, project: TasteProjectRef | null): TasteLedger`：檔案不存在就回空帳本
  - `writeLedger(file: string, ledger: TasteLedger): void`：先寫 tmp 檔再 rename
  - 純函式，回傳新的 ledger，不改輸入：
    - `addCandidate(l, { statement, why, scope, evidence, moment?, taskId? }, now): { ledger, entry }`
    - `applyScore(l, id, score, proposal | null, now)`
    - `mergeCandidate(l, fromId, intoId, now)`
    - `approve(l, id, { layer?, upgradeTaskId }, now)`、`reject(l, id, reason, now)`
    - `recordPendingEnforcement(l, id, e, now)`、`promote(l, id, now)`、`reopen(l, id, reason, now)`
    - `recordCatch(l, id, c)`、`retire(l, id, now)`

- [ ] **Step 1：寫會失敗的測試**（`test/taste-ledger.test.mjs`）
  - `projectKey normalizes ssh and https origins to the same key`：
    `projectKey('git@github.com:a/b.git','/x') === projectKey('https://github.com/A/b','/y')`
  - `projectKey falls back to the resolved path without an origin`：同一路徑得到同一個 key，不同路徑不同。
  - `readLedger returns an empty ledger for a missing file`：`{ version: 1, entries: [] }`
  - `readLedger refuses a corrupt file and leaves it untouched`：寫入 `'{oops'` → 丟出 `code === 'TASTE_LEDGER_CORRUPT'`，
    檔案內容仍是 `'{oops'`；`version: 2` 也一樣丟錯。
  - `applyScore below threshold keeps a candidate`：分數 `{1,1,1}` → `status === 'candidate'`、沒有 `proposal`。
  - `applyScore at threshold with a proposal makes it proposed`：分數 `{2,1,1}` 加提案 → `'proposed'`。
  - `a proposal below code layer needs whyNotHigher`：`targetLayer: 'static'`、`whyNotHigher: ''` →
    `TASTE_PROPOSAL_INCOMPLETE`；`targetLayer: 'code'` 可以留空。
  - `approve then promote moves pendingEnforcement into enforcement and appends layerHistory`
  - `reject records the reason and the proposed layer`：`decisions[0]` 是
    `{ verdict: 'rejected', reason: '…', proposedLayer: 'static' }`
  - `invalid transitions throw TASTE_BAD_TRANSITION`：例如在 `candidate` 上 `promote`。
  - `mergeCandidate moves evidence and catches and marks mergedInto`
  - core-boundary：`taste/ imports only node builtins and taste/ itself`
- [ ] **Step 2：執行並確認失敗。** `node scripts/run-tests.mjs ./test/taste-ledger.test.mjs ./test/core-boundary.test.mjs`
  → FAIL（找不到模組）。
- [ ] **Step 3：實作 `types.ts`、`ledger.ts`。** `projectKey` 的正規化：去掉 `.git`、host 轉小寫、`git@h:o/r` 轉成
  `h/o/r`，取 `sha256` 的前 16 個 hex；沒有 origin 時對 `path.resolve(projectPath)` 取雜湊。id 用
  `crypto.randomUUID().slice(0, 8)`。
- [ ] **Step 4：執行並確認通過。** 同 Step 2 的指令 → PASS。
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
  export function parseVerifyFindings(stdout: string): VerifyFinding[]
  export function parseScoring(stdout: string): ScoredItem[]
  export function verifierPrompt(i: { entries: TasteEntry[]; checks: CheckResult[]; diff: string }): string
  export function scorerPrompt(i: { candidates: TasteEntry[]; known: TasteEntry[]; prComments: string[]; specs: string[] }): string
  export function upgradeCardText(e: TasteEntry): { title: string; description: string }
  export function retroCardText(errorText: string): { title: string; description: string }
  export function findingsMessage(f: VerifyFinding[], round: number, maxRounds: number): string
  ```
- [ ] **Step 1：寫會失敗的測試**
  - `parseVerifyFindings reads the last fenced json block`：stdout 前面有說明文字，後面接 ```` ```json [...] ``` ```` → 取最後一塊。
  - `parseVerifyFindings rejects output without json`：丟出 `TASTE_BAD_OUTPUT`。
  - `parseVerifyFindings rejects a finding missing problem`：丟出 `TASTE_BAD_OUTPUT`。
  - `parseScoring rejects a score outside 0..2`：丟出 `TASTE_BAD_OUTPUT`。
  - `upgradeCardText asks for the bad example to be caught and for taste enforce`：description 包含
    `badExample` 原文，也包含 `vibeflow taste enforce`。
  - `upgradeCardText never mentions ledger ids in repo-facing instructions`：description 裡要求「不得在 repo
    內寫入品味 id、分數或帳本」（spec 反目標）。
  - `retroCardText tells the agent to add candidates with --moment production`
- [ ] **Step 2：執行並確認失敗。** `node scripts/run-tests.mjs ./test/taste-parse.test.mjs`
- [ ] **Step 3：實作。** 各 prompt 都要求模型「只在最後輸出一個 ```json 區塊」，並附上要回傳的 schema。
  `verifierPrompt` 只放 `status === 'promoted'` 的條目與失敗的檢查。
- [ ] **Step 4：執行並確認通過。**
- [ ] **Step 5：Commit** `feat: parse taste verifier and scorer output`

### Task 3：品味量測

**Files:**
- Create: `packages/core/src/taste/metrics.ts`
- Test: `test/taste-metrics.test.mjs`

**Interfaces:**
- Produces：
  ```ts
  export interface TasteMetrics {
    layerCounts: Record<TasteLayer, number>
    docTrend: { weekStart: number; count: number }[]        // 最近 8 週，由 layerHistory 推得
    agreement: { decided: number; agreed: number; rate: number | null }
    recentCatches: { entryId: string; moments: CatchMoment[] }[]  // 每條最近 5 次，舊 → 新
    staleDoc: { entryId: string; since: number }[]           // 停在 doc 層最久的在前
    measured: CatchMoment[]                                   // ['production','review','diff','verify','static']
    inferred: CatchMoment[]                                   // ['structure']
  }
  export function tasteMetrics(ledgers: TasteLedger[], now: number): TasteMetrics
  ```
- [ ] **Step 1：寫會失敗的測試**
  - `agreement counts an approval at the proposed layer as agreed`；改層級核准或拒絕都算不一致；沒有決定時 `rate === null`。
  - `docTrend counts doc-layer entries per week from layerHistory`：一條在第 1 週進 doc、第 3 週升到 static →
    第 1、2 週算 1，第 3 週之後算 0。
  - `structure is reported as inferred, never measured`
  - `staleDoc orders by time spent at doc layer`
  - `retired, rejected and merged entries are excluded from layerCounts`
- [ ] **Step 2–4：** 先確認失敗，實作，再確認通過。
- [ ] **Step 5：Commit** `feat: compute taste loop metrics`

### Task 4：驗收迴圈（驗收 → 修正 → 自動連跑）

**Files:**
- Create: `packages/core/src/taste-verify.ts`
- Modify: `packages/core/src/store.ts`（`Task.verify`）
- Test: `test/taste-verify.test.mjs`

**Interfaces:**
- Consumes：Task 1、2。
- Produces：
  ```ts
  // store.ts
  export type VerifyStatus = 'checking' | 'reviewing' | 'fixing' | 'passed' | 'needs_you' | 'stalled' | 'failed'
  export interface TaskVerifyState { status: VerifyStatus; round: number; maxRounds: number; findings: number; error?: string; updatedAt: number }
  // Task 新增：verify?: TaskVerifyState

  // taste-verify.ts
  export const VERIFY_MAX_ROUNDS = 2
  export interface VerifyDeps {
    task(id: string): Task | null              // null = 已刪除
    isRunning(id: string): boolean             // 在 In Progress 且 session 活著
    ledger(task: Task): TasteLedger
    saveLedger(task: Task, l: TasteLedger): void
    runChecks(cwd: string, entries: TasteEntry[]): Promise<CheckResult[]>
    runVerifier(task: Task, prompt: string): Promise<string>
    diff(task: Task): Promise<string>
    saveArtifact(task: Task, name: string, content: string): void
    deliver(taskId: string, text: string): Promise<void>
    setState(taskId: string, s: TaskVerifyState): void
    now(): number
    setTimer(fn: () => void, ms: number): () => void   // 回傳取消函式，測試注入假時鐘
  }
  export interface VerifyLoop {
    start(taskId: string): Promise<void>
    activity(taskId: string, a: Activity): void
    stop(taskId: string): void
  }
  export function createVerifyLoop(deps: VerifyDeps, opts?: { maxRounds?: number; turnTimeoutMs?: number }): VerifyLoop
  ```
  `start` 的錯誤碼：`TASK_NOT_RUNNING`、`NOT_A_REPO_CARD`（master 卡）、`VERIFY_BUSY`。
  每一輪：`checking`（runChecks）→ `reviewing`（runVerifier）→ 存 artifact `taste-verify-<round>.json`。
  沒有發現就 `passed`；有發現但 `round < maxRounds` 就 deliver `findingsMessage` 並轉 `fixing`；
  否則轉 `needs_you`。在 `fixing` 時收到 `activity.state === 'waiting'` 就進下一輪。
  帳本副作用：對應到品味的發現 → `recordCatch`，moment 是 `fromCheck ? 'static' : 'verify'`；
  `entryId === null` 的發現 → `addCandidate`，evidence kind 為 `verify_finding`、moment 為 `'verify'`。
- [ ] **Step 1：寫會失敗的測試**（全部用假 deps 與假時鐘）
  - `a clean first round ends passed without delivering`
  - `findings are delivered and the next round starts when the agent turn ends`：第 1 輪有發現 → `deliver`
    被呼叫一次、狀態 `fixing`；送出 `activity({ state: 'waiting' })` → 第 2 輪開始。
  - `round 2 with findings stops at needs_you and does not deliver again`
  - `a working→waiting flap before delivery completes does not start a round`
  - `no turn end within the timeout marks stalled`（Review Focus 3）
  - `moving the card out of In Progress stops the loop`：`isRunning` 回 false 後，再送 `waiting` 也不會
    deliver 或開新一輪（Review Focus 2）。
  - `unparseable verifier output marks failed with the reason`（Review Focus 4）
  - `start refuses a master card / a non-running card / a busy card`，各對應錯誤碼。
  - `findings without a taste become candidates with moment verify; failed checks record static catches`
- [ ] **Step 2–4：** 先確認失敗，實作，再確認通過。
- [ ] **Step 5：Commit** `feat: run the taste verify-and-fix loop`

### Task 5：完成時打分，cleanup 延後到打分結束

**Files:**
- Create: `packages/core/src/taste-service.ts`
- Modify: `packages/core/src/store.ts`（`Task.tasteScoring?: 'running' | 'done' | 'failed' | 'off'`、`Task.tasteCandidates?: number`）、
  `packages/core/src/service.ts`（`vibeflow:cleanupTask`：把現有內容抽成 `finishCleanup(task)`）
- Test: `test/taste-service.test.mjs`

**Interfaces:**
- Consumes：Task 1、2、4。
- Produces：
  ```ts
  export const SCORE_TIMEOUT_MS = 5 * 60_000
  export interface TasteService {
    verify: VerifyLoop
    ledgerForTask(task: Task): { file: string; ledger: TasteLedger }
    /** 卡片進 Done 時呼叫：需要打分時在背景跑，完成後才呼叫 cleanup；回傳是否延後了 cleanup */
    scoreThenCleanup(task: Task, cleanup: () => Promise<void>): boolean
    mark(taskId: string, i: { file: string; excerpt: string; note: string; polarity: 'good' | 'bad' }): TasteEntry
    add(i: { statement: string; why: string; moment: CatchMoment; taskId?: string; projectPath?: string }): TasteEntry
    list(): { project: TasteProjectRef | null; entries: TasteEntry[] }[]
    approve(entryId: string, i: { layer?: TasteLayer; projectPath?: string }): Promise<{ entry: TasteEntry; upgradeTaskId: string }>
    reject(entryId: string, reason: string): TasteEntry
    enforce(upgradeTaskId: string, e: TasteEnforcement): TasteEntry
    refresh(): Promise<void>         // 查升級卡 PR 狀態：MERGED → promote，CLOSED → reopen
    createRetro(projectPath: string, errorText: string): Promise<string>  // 回傳新卡 id
    metrics(): TasteMetrics
  }
  export function createTasteService(deps: TasteServiceDeps): TasteService
  ```
  `TasteServiceDeps` 至少包含：`userDataDir()`、`findTask`、`columnOf`、`updateTask`、`createTask(CreateTaskInput)`、
  `runAgent(task, prompt, timeoutMs)`、`gh: GhRunner`、`readSpecs(task)`、`origin(projectPath)`、`emit(channel, payload)`、`now`。
  `runAgent` 使用與 `defaultScout` 相同的唯讀參數；卡片沒有指定模型時不帶 `--model`。
- [ ] **Step 1：寫會失敗的測試**
  - `a card with no candidates, PR comments or specs cleans up immediately`：`scoreThenCleanup` 回 `false`，cleanup 已被呼叫。
  - `a card with candidates scores in the background and then cleans up`：`tasteScoring` 依序是 `running` → `done`，
    cleanup 在打分結束後才被呼叫一次。
  - `a card dragged back to In Progress while scoring keeps its worktree`：打分結束時 `columnOf` 已經是
    `in_progress` → 不呼叫 cleanup，分數照常寫進帳本（Review Focus 5）。
  - `scoring timeout or bad output marks failed and still cleans up`（Review Focus 4）
  - `tasteScoring off skips scoring`
  - `mark records a diff catch on a new candidate`
  - `approve creates a backlog upgrade card in the entry's project and links upgradeTaskId`
  - `approving a personal entry needs a projectPath and creates a linked project entry`：沒給就丟 `TASTE_PROJECT_REQUIRED`。
  - `refresh promotes on MERGED and reopens on CLOSED`（假的 `gh` runner）
  - `enforce from a non-upgrade card is refused`：丟 `NOT_AN_UPGRADE_CARD`。
- [ ] **Step 2–4：** 先確認失敗，實作，再確認通過，接著跑完整的 `npm test`（`service.test.mjs` 的 cleanup 案例不能壞）。
- [ ] **Step 5：Commit** `feat: score taste candidates before a card's cleanup`

### Task 6：Handler table、client、CLI

**Files:**
- Modify: `packages/core/src/service.ts`（建立 `tasteService`；在 progress 的 `onUpdate` 加上
  `tasteService.verify.activity(taskId, value.activity)`；task 刪除與 teardown 時呼叫 `verify.stop`；新增 handler）、
  `packages/core/src/client.ts`、`renderer/lib/api.ts`、`packages/cli/src/task-command.ts`、`packages/cli/src/main.ts`、
  `packages/core/IPC_API_MAP.md`
- Test: `test/service.test.mjs`、`test/task-cli.test.mjs`

**Interfaces:**
- 新增 handler（參數都要驗證）：`taste:verify`（taskId）、`taste:mark`（taskId, file, excerpt, note, polarity）、`taste:add`、
  `taste:list`、`taste:approve`（entryId, layer?, projectPath?）、`taste:reject`（entryId, reason）、
  `taste:enforce`（taskId, layer, where, command?）、`taste:refresh`、`taste:createRetro`（projectPath, errorText）、
  `taste:metrics`。帳本變動時 emit `taste:changed`。
- `client.ts`：`taste: { verify, mark, add, list, approve, reject, enforce, refresh, createRetro, metrics, onChanged }`。
- CLI：`vibeflow task verify --task <id>`；`vibeflow taste list|show|add|approve|reject|enforce|retro`，全部經 host。
  `approve`／`reject` 在 `VIBEFLOW_TASK_ID` 存在時直接回 `TASTE_HUMAN_ONLY`，不連 host。
- [ ] **Step 1：寫會失敗的測試**
  - service：`taste:verify rejects an unknown task id`、`taste:mark validates its arguments`、
    `progress waiting reaches the verify loop`（fake SessionBackend + 假的 tracker update）。
  - CLI：`taste approve refuses inside a task shell`（設 `VIBEFLOW_TASK_ID` → exit code 非 0、輸出 `TASTE_HUMAN_ONLY`）、
    `unknown taste flags are rejected`。
- [ ] **Step 2–4：** 先確認失敗，實作，再確認通過。另跑 `npx tsc --noEmit -p tsconfig.json`，應該乾淨。
- [ ] **Step 5：Commit** `feat: expose the taste loop over the handler table and CLI`

### Task 7：工作區「驗收」分頁、diff 標記、卡片徽章

依 design 的「工作區：驗收分頁」「diff 標記」「看板卡片」三個畫面實作。

**Files:**
- Create: `renderer/components/verify-panel.tsx`、`renderer/components/taste-mark-dialog.tsx`
- Modify: `renderer/components/task-workspace-panel.tsx`（`TaskTab` 加 `'verify'`，放進 `ACTIVE_TASK_TABS`
  與 In Progress 的分頁；Done 卡片的任務分頁加一行候選摘要）、`renderer/components/board-columns.tsx`（徽章）、
  diff 檢視的檔案標頭（「標記品味」按鈕）
- Test: `test/ui-consistency.test.mjs`（既有規則必須照樣通過）、`e2e/web.e2e.mjs`

**Interfaces:**
- Consumes：`api.taste.verify`、`api.taste.mark`、`Task.verify`、`Task.tasteCandidates`。
- 徽章文案（`VerifyStatus` → 文字）：`checking`／`reviewing` → `驗收中 {round}/{maxRounds}`，`fixing` → `修正中 {round}/{maxRounds}`，
  `passed` → `驗收通過`，`needs_you` → `需要你`，`stalled` → `驗收停住`，`failed` → `驗收失敗`。
- [ ] **Step 1：寫 e2e（先失敗）**：`mark a diff hunk as taste and see it as a candidate`：在 fake agent 改過的卡片
  diff 上標記 → `taste:list` 出現 `status === 'candidate'` 的條目。
- [ ] **Step 2：實作元件。**
- [ ] **Step 3：驗證。** 依序跑 `npx tsc --noEmit -p renderer/tsconfig.json`、`npm test`、`npm run build:web`、
  `npm run test:e2e`，全部應通過。e2e 中「close gaps」「create, start, type, diff」兩個案例在 Windows 的 main 上
  本來就會失敗，不算這次造成的。
- [ ] **Step 4：Commit** `feat: show taste verification in the card workspace`

### Task 8：頂層「品味」頁

依 design 的「品味頁」畫面實作。

**Files:**
- Create: `renderer/components/taste-view.tsx`
- Modify: `renderer/components/ui/view-tabs.tsx`（`BoardView` 加 `'taste'`）、`renderer/components/side-menu.tsx`
  （圖示＋待核准數量徽章）、`renderer/components/kanban-board.tsx`（掛上新 view，維持 `hidden` 切換、不 unmount）、
  view persistence 的合法值清單
- Test: `e2e/web.e2e.mjs`

**Interfaces:**
- Consumes：`api.taste.list/approve/reject/refresh/metrics/createRetro`、`onChanged`。
- 頁面三區：待核准提案（核准／改層級／拒絕且必填理由）、帳本（依專案或個人、層、狀態篩選）、指標
  （推得的時刻要標成「推得」）。另有「回溯卡」按鈕，開啟對話框填入專案與錯誤內容。
- 打開頁面時呼叫一次 `taste:refresh`。
- [ ] **Step 1：寫 e2e（先失敗）**：`approve a proposal creates an upgrade card in Backlog`（測試先以 handler 寫入一條
  `proposed` 條目）；`reject requires a reason`。
- [ ] **Step 2：實作。**
- [ ] **Step 3：驗證。** 同 Task 7 Step 3，再加一次 runtime 檢查：
  `npm start -- --store-path <tmp> --no-open --port 47831`，手動走一遍「標記 → 完成 → 提案 → 核准」。
- [ ] **Step 4：Commit** `feat: add the taste page for proposals, ledger and metrics`

### Task 9：文件同步

**Files:**
- Modify: `AGENTS.md`（新增「Taste loop」小節：帳本只在本機、品味不注入 prompt、`taste/` 隔離規則、CLI）、
  `docs/README.md`、`test/README.md`（新增的 suite）、`README.md`（使用者看到的「品味」頁一段）、
  spec.md 與 plan.md 的狀態欄
- [ ] **Step 1：更新文件。**
- [ ] **Step 2：完整驗收。** `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`、`npm test`
  全部通過。
- [ ] **Step 3：Commit** `docs: describe the taste loop`

## 自我檢查紀錄

- Spec 涵蓋：§1 帳本 → T1；§2 候選來源：diff 標記 T5/T7，PR comment 與 spec.md 在打分時讀取 T5，驗收發現 T4，
  回溯卡 T5/T8；§3 驗收 → T4/T6/T7；§4 打分與升級 → T5/T6/T8；§5 量測 → T3/T8；§6 介面 → T7/T8；
  反目標「repo 裡不出現帳本痕跡」→ T2 的 prompt 測試；「核准限本人」→ T6。
- 刻意不做（spec 非目標）：觸發器、自動升級、跨機器同步、錯誤收集服務串接、TUI 的品味頁。
