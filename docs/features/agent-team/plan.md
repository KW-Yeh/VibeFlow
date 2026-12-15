# Plan：Agent 團隊成員與自我成長

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：spec.md 2026-12-14 已確認（D1–D12）；2026-12-15 已確認（複盤分層 D17–D29）
- 更新日期：2026-12-15
- 確認紀錄：2026-12-14 使用者確認 Plan 並授權開始實作；commit、push 另依專案規則處理。2026-12-14 使用者確認追加的方案 9 與 Phase 8–9。2026-12-15 使用者確認追加的複盤分層（方案 10–17、Phase 10–17），P1 採用建議（不用 `--dangerously-bypass-hook-trust`），授權開始實作。

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
|---|---|
| `packages/core/src/store.ts:218` | `AgentSeat` 有 `kind`、`agentCli`、`model`、`effort`、`projectPath`、`avatar`、`maxConcurrent`、`masterTaskId`。席位存在 `VibeFlowState.agents`，`listAgents()` / `setAgents()` 讀寫。`migrateStore`（:638）依欄位是否存在做遷移，`STATE_VERSION = 6`。`Task.agentId` 已存在。 |
| `packages/core/src/agent-crew.ts` | 純函式、renderer 可用：`seatKind`、`seatLimit`、`assignedCards`、`captainOfMaster`、`slaveLimitProblem`、`seatStatus` / `captainStatus` / `slaveSummary`、`crewDashboard`。隊長相關的有 5 個函式。 |
| `packages/core/src/service.ts:2586-2800` | `agents:create/update/remove/dispatch/restartCaptain/compactCaptain/restyle`。`agents:dispatch` 用 `dispatching` Map 在同一段同步程式裡檢查名額並預留，避免兩次派工同時搶到最後一個名額，新派工沿用這個模式。`startTask`（:738）只接受待辦卡片，移到進行中後呼叫 `startTaskSession`，失敗時退回待辦。 |
| `service.ts` 隊長相關 | `startCaptain`（:1543）、`checkFreedSlots` / `slavesSeen` / `notifier.slotFreed`（:1567-1600）、`captainOptions`（:1143，用於啟動與分岔）、`startTask` 裡的 `SLAVE_LIMIT`（:742）、`carryOnAfterDone` 裡的 `SLAVE_LIMIT`（:1221）、`agents:restyle` 的 `CAPTAIN_NOT_ALLOWED`。 |
| `service.ts:1095-1140`、`forkCommand`（:1149） | 卡片的啟動指令都由 `buildAgentCommand(task, settings.systemPrompt, { library, captain, masterContext, … })` 組成；啟動與分岔是兩個呼叫點，成員內容要兩邊都帶。 |
| `packages/core/src/launch.ts:780-839` | `buildAgentCommand` 把 Library prompt、使用者系統 prompt 和角色 prompt（master / skin / slave）組成 `sys`。`assembleCommand` 裡，Claude 用 `--append-system-prompt` 和一個 `--plugin-dir`；Codex 把 `sys` 併進 prompt，skill 靠 `CODEX_HOME` 帶入。 |
| `packages/core/src/library.ts:561-600、756-817` | `buildPluginDir` 每次啟動都重建一個所有卡片共用的 plugin（註解寫明不能隨卡片變動）；`buildCodexHome` 重建共用的 `codex-home`。已啟用的 Library skill 本來就會帶給每一張卡片。 |
| `claude --help` | `--plugin-dir` 可以重複（`--plugin-dir A --plugin-dir B`），所以成員 skill 可以另外放一個 plugin，不必改動共用的那個。 |
| `service.ts:456-467` | progress tracker 的 `codexHomes()` 列出要掃描 Codex rollout 的目錄；改用成員自己的 `CODEX_HOME` 時要把它加進來，否則讀不到 Codex 卡片的進度。 |
| `packages/core/src/agent-print.ts`、`service.ts:890-900` | `runAgentPrint` 以 stdin 傳 prompt 做非互動執行；週報敘述用 `claude -p --permission-mode dontAsk --no-session-persistence` / `codex exec --skip-git-repo-check --ephemeral --sandbox read-only`。`createCore({ agentRunner })` 可注入假的 runner，測試與 e2e 都能用。 |
| `service.ts:2484-2513` `vibeflow:cleanupTask` | 卡片完成時的收尾：拆 session、擷取 `outcome`（commit 與 diff 統計）、結算 `usage`、移除 worktree、`carryOnAfterDone`。覆盤要在這裡觸發，對話紀錄的路徑要在移除 worktree 之前取得。 |
| `packages/core/src/progress-tracker.ts` | 依卡片找出 Claude 的 `~/.claude/projects/<cwd>/<session>.jsonl` 與 Codex 的 rollout，已經知道每張卡有哪些對話紀錄檔。 |
| `packages/core/src/skins.ts` | 每份造型存在 `<storeDir>/skins/<name>/`，有驗證、大小限制和上傳處理。成員資料夾照同樣方式放在 `<storeDir>/agents/<id>/`。 |
| `packages/cli/src/skin-command.ts` | `vibeflow skin …` 直接讀寫 store 目錄、不需要 host，`vibeflow agent …` 照這個模式寫。 |
| `renderer/components/agent-crew/` | `seat-dialog.tsx`（新增與編輯，含類型、CLI、模型、effort、專案）、`dispatch-dialog.tsx`（新建卡片的表單）、`seat-detail.tsx`（側欄）、`agent-crew-view.tsx`、`card-face.tsx`、`crew-dashboard.tsx`、`restyle-dialog.tsx`（可選執行者），其中 6 個檔案有隊長相關的程式。 |
| `e2e/web.e2e.mjs:1420` | Agent 頁的 e2e 是用 `agents:create({ projectPath })` 加上派工表單新建卡片，要改寫成選既有卡片。 |
| 測試 | `test/agent-crew.test.mjs`（純函式）、`test/agent-crew-service.test.mjs`（handler 與啟動指令）、`test/store-migration.test.mjs`、`test/claude.test.mjs`、`test/master-cards.test.mjs`（啟動指令）。 |
| 文件 | `AGENTS.md` 的 Agent page 段落寫了隊長的不變式（`captainSystemPrompt`、`SLAVE_LIMIT`、`slot_freed`）；`docs/feature-map.md` 06.1、06.2、06.5、06.6；`docs/cli-reference.md:297`；`packages/core/IPC_API_MAP.md`。 |

## 方案與取捨

### 1. 成員資料分兩處存

store 裡的 `AgentSeat` 只留清單層級的欄位：`id`、`name`、`avatar`、`maxConcurrent`、`createdAt`，另外新增 `librarySkills?: string[]`、`retro?: { state: 'running' | 'failed'; taskId: string; error?: string }`、`seenVersion?: number`、`retroUsage?: TokenUsage`（覆盤累計的 token）。內容放在 `<storeDir>/agents/<id>/`：

```
instructions.md        使用者的指示
experience.md          目前的經驗
versions/<n>.json      { n, at, source: { kind: 'retro' | 'user' | 'rollback' | 'import', taskId?, title? }, summary, experience, skills: { [name]: string } }
skills/<name>/SKILL.md 成員自己的 skill
plugin/                啟動時產生（.claude-plugin/plugin.json + skills/），不打包
codex-home/            啟動時產生，不打包
```

理由：內容可能很長，又有版本歷史，放在 store JSON 裡會讓每次 `state:changed` 都把它推給所有前端。資料夾也讓匯出只是讀這個目錄。替代做法是全部放進 store，比較簡單，但會讓 state 越來越大，不採用。

`Task` 新增 `retro?: { at: number; version?: number }`，記錄這張卡已覆盤過（`version` 不存在表示「沒有更新」），供手動覆盤判斷。

### 2. 遷移

依資料形狀判斷，不升版號，與 `migrateStore` 現有寫法一致：

- 席位有 `kind: 'captain'` 時移除這個席位，它的 master 卡片拿掉 `agentId`，旗下 slave 不動；寫入 `agentCrewNotice: 'captains_removed'`，Agent 頁顯示一次後清除。
- 其餘席位刪掉 `kind`、`agentCli`、`model`、`effort`、`projectPath`、`masterTaskId`。
- 成員資料夾不在遷移時建立，第一次讀取時檔案不存在就當作空的。

可以重複執行，舊版程式讀到新 store 時只會看到缺少的可選欄位。

### 3. 派工

`agents:dispatch` 改收 `{ agentId, taskId }`。可派卡片的條件寫成純函式 `dispatchableCards(board)`，放在 `agent-crew.ts`，前端用它列清單，handler 用同一個函式再檢查一次（D2）。名額的預留沿用 `dispatching` Map。通過檢查後 `updateTask(taskId, { agentId })`，再呼叫 `startTask(taskId)`；`startTask` 會再確認卡片仍在待辦，失敗時沿用既有的退回待辦流程。

### 4. 啟動時帶上成員

`LaunchOptions` 新增 `member?: { name; instructions; experience; pluginDir?; codexHome? }`。

- `buildAgentCommand` 在 `sys` 最後附上成員段落：先寫「你是團隊成員 {name}」，接著是指示，最後是經驗並註明「與指示衝突時以指示為準」。指示和經驗都空時不附加。master、造型卡不會有 `agentId`，所以不必另外判斷。
- Claude 多帶一個 `--plugin-dir <member>/plugin`，內容是成員 skill，加上勾選但沒有全域啟用的 Library skill。
- Codex 只能有一個 `CODEX_HOME`，所以為有 skill 的成員產生 `<member>/codex-home`：內容是共用 `codex-home` 加上成員 skill，同名時成員的優先。這個目錄要加進 progress tracker 的 `codexHomes()`。
- 啟動和分岔的兩個呼叫點都由 `memberLaunchInfo(task)` 取得資料。
- 同一個成員的兩張卡片同時啟動時，plugin 和 codex-home 可能被同時重建，所以先寫到暫存目錄再 rename，而且內容 hash 沒變就不重建。

替代做法是把成員 skill 合併進共用 plugin，但共用 plugin 被所有卡片共用，不能隨成員改變，不採用。

### 5. 覆盤

新增 `packages/core/src/agent-retro.ts`，分成純函式和執行兩部分：

- 輸入整理：`condenseTranscript(files)` 從對話紀錄取出使用者訊息（全部保留）和 agent 的文字回覆，略過工具輸出；從後往前截到約 60,000 字元。另外附上卡片標題、描述、`outcome`（commit 與 diff 統計）、目前的指示、經驗和 skill 清單與內容。
- 輸出格式：要求 agent 只回一段 JSON：`{ "changed": boolean, "summary": string, "experience": string, "skills": [{ "name", "content" }], "removeSkills": [name] }`。`parseRetro` 驗證格式，`experience` 不得超過 4,000 字，skill 名稱只允許 `[a-z0-9-]`，內容須有 frontmatter `name` 與 `description`。檔案由 host 寫入，agent 不直接碰檔案系統。
- 執行：用卡片的 CLI 和模型。Claude 是 `-p --permission-mode dontAsk --no-session-persistence --output-format json`，從結果讀出 `usage`；Codex 是 `exec --skip-git-repo-check --ephemeral --sandbox read-only --json`，從事件讀出 usage。cwd 為成員資料夾，逾時 5 分鐘。
- 佇列：每個成員一條 promise 鏈，依序執行。
- 觸發：`vibeflow:cleanupTask` 在移除 worktree 之前用 progress tracker 取得對話紀錄的檔案清單。卡片有 `agentId` 和 `launchedAt`，而且成員還在時，把覆盤排進佇列，不 await。
- 結果：成功時寫入 `experience.md` 與 skill，新增一筆 `versions/<n>.json`，`Task.retro` 記下版本，並把覆盤的 usage 累加到成員（`AgentSeat.retroUsage`）。失敗時 `AgentSeat.retro = { state: 'failed', … }`。兩種情況都會 emit `state:changed`。
- 手動與重試：`agents:retro({ agentId, taskId })` 只接受屬於這個成員、已完成而且沒有 `Task.retro` 的卡片。手動覆盤時 worktree 已經不在，Claude 用 `claudeProjectDir(home, 原 worktreePath)` 找對話紀錄，所以 `cleanupTask` 改成保留 `worktreePath` 的最後值，放在 `Task.retro.transcripts`，存檔案路徑清單。

替代做法是讓卡片的 agent 在結束前自己寫心得，但 spec D5 已排除。

### 6. 檢視、編輯、版本

新增 handler（全部只收 `agentId`，不收路徑）：

- `agents:profile(agentId)`：回傳指示、經驗、目前版本、skill（名稱、內容、最後修改來源）、版本清單（不含全文）。
- `agents:version({ agentId, n })`：回傳一個版本的全文，給差異檢視用。
- `agents:setInstructions`、`agents:setExperience`（後者會產生 `user` 版本）、`agents:rollback({ agentId, n })`（產生 `rollback` 版本，經驗和 skill 都還原）。
- `agents:saveSkill`、`agents:deleteSkill`（使用者編輯成員 skill，也會留版本）。
- `agents:markSeen(agentId)`：更新 `seenVersion`。

差異檢視沿用 `react-diff-viewer-continued`。

### 7. 成員包

新增 `packages/core/src/agent-bundle.ts`，全是純函式：

- `buildBundle(members)` 產生 `{ schemaVersion: 1, kind: 'vibeflow-agents', exportedAt, members: [{ name, instructions, experience, versions, skills: { [name]: { files: { [relPath]: string } } }, librarySkills }] }`。
- `parseBundle(text)` 檢查版本、大小（整包 5 MB 上限）、skill 檔案路徑不得跳出資料夾、只收文字檔；回傳預覽資料與問題清單，並標出含腳本的 skill（副檔名不是 `.md`）。

Handler 有三個：`agents:export({ agentIds | all })` 回傳 JSON 字串，前端用 Blob 下載；`agents:importPreview(text)` 回傳預覽；`agents:import({ text, picks: [{ index, name, overwrite }] })` 建立或覆蓋成員。

CLI 新增 `packages/cli/src/agent-command.ts`，提供 `vibeflow agent export|import`，直接讀寫 store 目錄，與 `skin` 相同。`import` 會在終端機印出預覽，要求輸入 `y` 確認，`--yes` 可略過確認。

不用 zip：Node 沒有內建 zip，加套件要另外徵得同意；成員內容都是文字，JSON 就夠用。

### 8. 移除隊長，調整造型卡

刪除 `startCaptain`、`checkFreedSlots`、`notifier.slotFreed`、`captainOptions`、`captainSystemPrompt`、`slaveLimitProblem`、`captainStatus`、`slaveSummary`、`captainOfMaster`、`agents:restartCaptain`、`agents:compactCaptain`，以及兩處 `SLAVE_LIMIT`。`assignedCards` 只剩「進行中而且 `agentId` 相符」。`agents:restyle` 不再收 `agentId`（D12）。儀表板拿掉隊長的「協調／執行」分段，每個成員多一欄「覆盤」token。

### 9. 成員 session（D13–D16）

現況：分岔對話（`forkConversation`，`service.ts`）已經是「在一個獨立 Terminal 跑 agent 指令」：它存一筆 `StandaloneTerminalEntry`，用 `buildAgentCommand` 組指令，`sessions.start(key, { cwd, command })`，指令結尾 `exec "$SHELL" -l`，agent 結束後畫面保留、留下一個 shell。成員 session 照這個做。

- **資料**（兩個都是選填欄位，舊版程式會忽略，不需要遷移）：
  - `StandaloneTerminalEntry.memberId`：這個 Terminal 是哪個成員的 session。成員卡片的連結就是「`listTerminals()` 裡 `memberId` 等於它的那一筆」，不另外存狀態，關掉 Terminal（`removeTerminals`）連結自然消失。
  - `AgentSeat.sessionDefaults`：`{ projectPath, agentCli, model? }`，上次開 session 的選擇（D16）。不放進成員包。
- **handler `agents:openSession({ agentId, projectPath, agentCli, model? })`**：
  1. 驗證成員存在、資料夾是存在的絕對路徑、CLI 已安裝（`detectAgents`）。
  2. 已有 `memberId` 相同的 Terminal → 回 `SESSION_OPEN` 和它的 `sessionKey`，不開第二個（D14）。同一個成員兩次快速點擊用 in-flight 標記擋掉，跟 `dispatching` 一樣。
  3. 組指令：把 `memberLaunchInfo(task)` 拆成 `memberLaunchFor(seat, agentCli, cwd)`，派工和 session 共用。`buildAgentCommand` 傳一個只有 `agentCli`、`model`、`projectPath` 的假卡片，`includeTaskPrompt: false`（不送卡片內容，也沒有第一則訊息），帶 Library、使用者的 System Prompt 和 `member`。不帶 `boardCli`：session 不屬於任何卡片，`VIBEFLOW_TASK_ID` 沒有意義，看板對它是唯讀。Claude 不帶 `--session-id`。
  4. `saveTerminal({ sessionKey, title: '<成員> · <資料夾名>', projectPath, memberId })`、`recordRecentProject`、`sessions.start`。
  5. 存 `sessionDefaults`，emit `state:changed`，回 `{ sessionKey }`。
- **重新整理或 host 重啟**：`terminal:start` 對已存在的 entry 照現狀處理（tmux 會重新接上；pty 重啟後是同資料夾的 shell）。spec 的「顯示原本的結束畫面」在 tmux 成立；pty 重啟時畫面沒了，這是現有獨立 Terminal 的限制，記在風險。
- **不覆盤**（D15）：`cleanupTask` 只處理卡片，Terminal 關閉走 `teardownSession`，兩者無關，不需要改。
- **移除成員**：`agents:remove` 把該成員 Terminal 的 `memberId` 清掉，Terminal 留著。
- **Codex**：用 `memberLaunchFor` 產生成員的 `CODEX_HOME`；cwd 是選的資料夾，`buildCodexHome` 的專案 skill 從那裡讀。
- **Renderer**：
  - `member-session-dialog.tsx`：專案（`ProjectFolderPicker`）、CLI（已安裝的）、模型（`listAgentModels`，可留預設），預帶 `sessionDefaults`。
  - 成員卡片（`agent-crew-view.tsx` 的 `SeatCard` 與卡牌版面的按鈕列）和成員面板：沒有 session 時是「開啟 session」，有的話是一個連結按鈕（Terminal 標題）。點連結 → `home.tsx` 已有的 `showGridTerminal(sessionKey)`（切到終端機頁、捲到並聚焦那個 Terminal）。Terminal 由 core 啟動，跟分岔一樣經 `state:changed` 的 `terminals` 進到頁面，renderer 不自己建 pending entry。
  - 開啟成功後同樣切過去並聚焦。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
|---|---|---|
| `packages/core/src/store.ts` | `AgentSeat` 新欄位、刪除舊欄位；`Task.retro`；`agentCrewNotice`；`migrateStore` 遷移席位與隊長 | AC-12 |
| `packages/core/src/agent-crew.ts` | 刪除隊長函式；`dispatchableCards`；`assignedCards` 簡化；儀表板加覆盤 usage | AC-2、AC-3 |
| `packages/core/src/agent-members.ts`（新增） | 成員資料夾讀寫、版本、skill、plugin 與 codex-home 產生（暫存目錄加 rename、hash 判斷） | AC-1、AC-6、AC-7、AC-9 |
| `packages/core/src/agent-retro.ts`（新增） | 對話紀錄整理、prompt、輸出解析與驗證、執行參數與 usage 解析 | AC-4、AC-5、AC-8 |
| `packages/core/src/agent-bundle.ts`（新增） | 成員包產生與解析 | AC-10、AC-11 |
| `packages/core/src/launch.ts` | `LaunchOptions.member`；成員系統 prompt；第二個 `--plugin-dir`；Codex 使用成員的 `CODEX_HOME`；刪除 `captainSystemPrompt` | AC-1、AC-5、AC-6、AC-9 |
| `packages/core/src/service.ts` | 新派工；啟動與分岔帶上成員；`cleanupTask` 觸發覆盤與佇列；新 handler；`codexHomes()` 加入成員目錄；移除隊長；`agents:restyle` 不再收 `agentId` | AC-1 到 AC-13 |
| `packages/core/src/notifier.ts` | 刪除 `slotFreed` | 工程品質 |
| `packages/core/src/client.ts`、`renderer/lib/api.ts` | 新方法、刪除隊長方法；`SeatInput` / `DispatchInput` 型別 | 全部 |
| `packages/core/IPC_API_MAP.md` | 更新 handler 表 | 工程品質 |
| `packages/cli/src/agent-command.ts`（新增）、`packages/cli/src/main.ts` | `vibeflow agent export|import`、`--help` | AC-11 |
| `renderer/components/agent-crew/seat-dialog.tsx` | 只留名稱、形象、上限、指示、Library skill | AC-1 |
| `renderer/components/agent-crew/dispatch-dialog.tsx` | 改寫成卡片挑選（篩選、空狀態、唯讀預覽） | AC-2、AC-3 |
| `renderer/components/agent-crew/seat-detail.tsx` | 分頁：指派卡片、指示、經驗、skill、成長紀錄（差異、回滾、手動覆盤） | AC-4、AC-6、AC-7、AC-8 |
| `renderer/components/agent-crew/member-import-dialog.tsx`（新增） | 匯入預覽、改名、覆蓋確認、警語 | AC-10 |
| `renderer/components/agent-crew/agent-crew-view.tsx`、`card-face.tsx`、`crew-dashboard.tsx`、`restyle-dialog.tsx`、`crew-parts.tsx` | 移除隊長；頁首匯出與匯入；成員卡顯示版本、未讀、覆盤中或失敗；儀表板覆盤欄；隊長移除的一次性提示；造型卡不能選執行者 | AC-4、AC-12、AC-13 |
| `test/agent-crew.test.mjs`、`test/agent-crew-service.test.mjs`、`test/store-migration.test.mjs`、`test/claude.test.mjs`、`test/master-cards.test.mjs` | 改寫隊長與派工案例，新增遷移、成員啟動指令案例 | 全部 |
| `test/agent-members.test.mjs`、`test/agent-retro.test.mjs`、`test/agent-bundle.test.mjs`、`test/agent-command.test.mjs`（新增） | 新模組與 CLI | AC-4 到 AC-11 |
| `e2e/web.e2e.mjs` | Agent 頁測試改成選既有卡片派工；新增覆盤（假 runner）、成長紀錄、匯出後匯入 | AC-1、AC-4、AC-10 |
| `AGENTS.md`、`docs/feature-map.md`、`docs/cli-reference.md`、`test/README.md` | 移除隊長不變式，加上成員與覆盤的不變式；06.x 路徑；`vibeflow agent`；新測試檔 | 工程品質 |

成員 session 另外修改：`store.ts`（兩個選填欄位）、`service.ts`（`agents:openSession`、`memberLaunchFor`、`agents:remove`）、`client.ts`、`renderer/lib/api.ts`、`agent-crew-view.tsx`、`seat-detail.tsx`、新增 `member-session-dialog.tsx`、`home.tsx`（把聚焦 Terminal 的函式傳給 Agent 頁）、`IPC_API_MAP.md`、`feature-map.md`（06.x）。終端機頁版面見 [terminal-page-columns](../terminal-page-columns/plan.md)。

## 實作順序

每個階段結束都跑 `npx tsc --noEmit -p tsconfig.json` 和受影響的測試檔。

1. **資料與遷移**：修改 `store.ts`、`agent-crew.ts`，新增 `agent-members.ts`，刪除 core 裡的隊長程式。驗證：`store-migration`、`agent-crew`、`agent-members` 測試，加上 `npm test`，確認刪除隊長後其他測試沒有壞。
2. **派工既有卡片**：改寫 `agents:dispatch`，加上 `dispatchableCards`。驗證：`agent-crew-service` 的派工案例（成功、滿額、卡片已移走、啟動失敗、競爭）。
3. **啟動帶上成員**：修改 `launch.ts`、`memberLaunchInfo`、plugin 與 codex-home、`codexHomes()`。驗證：啟動指令測試（Claude 和 Codex、有無 skill、分岔），以及在暫存 store 實際啟動一張 Claude 卡片和一張 Codex 卡片，確認 skill 看得到。
4. **覆盤**：新增 `agent-retro.ts`，接到 `cleanupTask`，加入佇列、手動覆盤與重試、usage。驗證：用假 `agentRunner` 測成功、沒有更新、格式錯誤、逾時、兩張卡片依序覆盤；再用真的 Claude 在暫存 store 跑一次 AC-5。
5. **檢視、編輯與成員包**：新增 profile、版本、回滾、skill、匯出匯入的 handler，`agent-bundle.ts`，以及 CLI。驗證：`agent-bundle`、`agent-command` 測試，CLI 匯出後在另一個暫存 store 匯入。
6. **Renderer**：依「預計修改」改元件。驗證：renderer tsc、`npm test`（ui-consistency）、`npm run build:web`、`npm run test:e2e`，再到 dev Web UI 實際走過 06.x 的路徑。
7. **文件**：更新 AGENTS.md、feature-map、cli-reference、IPC_API_MAP、test/README，並在本 Plan 記錄實作結果。

開始 Phase 6 前，先讓你看成員詳細面板與派工對話框的畫面草稿，因為這兩個畫面是全新的。

追加（2026-12-14）：

8. **終端機頁固定兩欄**：依 [terminal-page-columns/plan.md](../terminal-page-columns/plan.md)。先做，因為成員 session 要開在這一頁。
9. **成員 session**：core（`memberLaunchFor`、`agents:openSession`、移除成員時清 `memberId`）→ renderer（對話框、卡片與面板的按鈕或連結、跳到終端機頁）→ 文件。驗證：`agent-crew-service` 加案例（開 session 的指令含成員 prompt 與 skill、不帶卡片內容與 board CLI、第二次回 `SESSION_OPEN`、`sessionDefaults`、移除成員後 Terminal 留著）、`npm test`、`npm run test:e2e`（加一段開 session 並看到連結），再在暫存 store 實際開一個 Claude 和一個 Codex 的 session。

## 風險與依賴

- **覆盤品質**：覆盤可能寫進錯的心得，或越寫越長。處理方式：指示優先於經驗、每次留版本可回滾、經驗有長度上限；AC-5 用一個明確的導正驗證效果。
- **覆盤成本**：每張完成的卡片都要多跑一次模型，用的是卡片自己的模型（D11）。對話紀錄截到約 60,000 字元以控制成本。
- **CLI 輸出格式**：`claude -p --output-format json` 與 `codex exec --json` 的 usage 欄位要在 Phase 4 實際跑一次確認。取不到 usage 時覆盤照常寫入，只是不計 token，並在 Plan 記錄這個限制。
- **對話紀錄的位置**：Claude 的對話紀錄以 worktree 路徑命名，worktree 刪除後檔案仍在 `~/.claude/projects/`，但路徑要事先保存（方案 5）。Codex 的 rollout 改由成員的 `CODEX_HOME` 寫入，所以 progress tracker 和覆盤都要掃到那裡。
- **成員的 CODEX_HOME**：Codex 的登入資料在使用者的 `~/.codex`，共用 `codex-home` 目前是用 link 帶入（`buildCodexHome`）。成員的 codex-home 要用同樣的方式，Phase 3 要實測 Codex 是否仍是登入狀態。
- **匯入的內容等同系統 prompt**：一份惡意的成員包可以操縱 agent。處理方式：匯入前顯示全文預覽與警語，標出含腳本的 skill，CLI 也要求確認。覆盤產生的 skill 只能是文字，不能帶腳本。
- **刪除隊長的範圍**：會動到 notifier、master 卡片的 prompt 和 6 個 renderer 檔案。既有隊長的 master 卡片會變成一般 master 卡片，之後拿到的是一般 master 的 prompt，不再有隊長的限制。
- **契約變動**：handler table、`client.ts` 型別、`AgentSeat` 形狀、CLI 新指令都會變，TUI 也要確認沒有讀到被刪除的欄位（Phase 1 用 grep 檢查 `packages/tui`）。
- **新增相依套件**：不需要。

- **成員 session 的權限**：session 直接在使用者選的資料夾執行，不像卡片有 worktree 隔離；權限與一般獨立 Terminal 的 agent 相同。Claude 第一次進入沒信任過的資料夾會出現信任提示，要使用者自己按。
- **pty 重啟**：用 node-pty（沒有 tmux）時 host 重啟後 session 消失，Terminal 變成同資料夾的 shell，連結仍在。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
|---|---|---|
| core 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元與 handler 測試 | `npm test`（迭代時用 `node scripts/run-tests.mjs ./test/<file>.test.mjs`） | AC-2 到 AC-12 |
| Web UI 建置 | `npm run build:web` | 工程品質 |
| E2E | `npm run test:e2e` | AC-1、AC-4、AC-10 |
| 實際啟動 | 暫存 store（`--store-path`，`workstationPath` 指到暫存目錄）＋暫存 repo：成員有指示和一個 skill，派一張 Claude 卡片和一張 Codex 卡片，確認系統 prompt 與 skill | AC-1、AC-9 |
| 覆盤實測 | 同一個暫存環境，在卡片上送一句導正，拖到已完成，確認經驗新版本含導正；再派一張，確認新 session 帶著它 | AC-4、AC-5 |
| 匯出匯入實測 | 頁面匯出，在第二個暫存 store 匯入；CLI 也做一次 | AC-10、AC-11 |
| 遷移實測 | 準備含一個工作者和一個隊長的舊 store，用新版開啟 | AC-12 |
| 畫面 | dev Web UI 走過 06.x 路徑並截圖 | AC-1 到 AC-13 |
| 清理 | 刪除暫存 store、repo、worktree、`tmux -L vibeflow` 的 `vf-*` session、截圖 | 專案規則 |

## 待確認事項

- 無

## 實作與驗證紀錄

2026-12-14，branch `feat/agent-team`（worktree `.claude/worktrees/agent-team`）。

| Phase | Commit | 內容 |
|---|---|---|
| 1+2 | 7f6ecbd | `AgentSeat` 改成成員、`retireCaptains` 遷移、`agent-members.ts`、派工改成挑既有待辦卡片，刪除隊長 |
| 3 | afcb356 | `memberSystemPrompt`、成員 plugin（第二個 `--plugin-dir`）、成員的 `CODEX_HOME` |
| 4 | 28abc40 | `agent-retro.ts`、清理時保存對話紀錄、每個成員一條佇列、`agents:retro` |
| 5 | 0f3f06e | profile／版本／回滾／skill 的 handler、`agent-bundle.ts`、`vibeflow agent list\|export\|import` |
| 6 | 7b32930 | Renderer：派工對話框、成員對話框、成員面板、匯入匯出、遷移通知、e2e |
| 7 | 本次 | AGENTS.md、feature-map、cli-reference、IPC_API_MAP、test/README |

與方案不同的地方：

- `AgentSeat` 多了 `version`。頁面要判斷「新」，需要知道最新版本號；讀成員資料夾要多一次 IPC，所以改在寫版本時一起存進 store。使用者自己的修改與匯入直接算已看過。
- 覆盤寫入前會再檢查一次版本號。覆盤期間如果經驗被改過（例如回滾），這次結果不寫入並標為失敗，可以重試。
- 派工對話框依 2026-12-14 確認的畫面草稿，master、造型卡、slave、前置未完成的卡片仍列在清單中，但停用並寫出原因，沒有直接隱藏（spec AC-2 原本寫「不出現」）。
- 版本只提供展開檢視（經驗全文、skill 清單、這版改了哪些 skill），沒有做逐行差異檢視。

驗證（皆在 worktree 內執行）：

- `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`：沒有錯誤。
- `npm test`：885 個通過。基準時 `test/service.test.mjs:434`（Jev routing 時序）偶發失敗過一次，重跑通過，與這次改動無關。
- `npm run build:web -- --webpack`：成功。worktree 的 `node_modules` 是 symlink，Turbopack 拒絕，所以改用 webpack。
- `npm run test:e2e`：7 個通過，Agent 頁那段改成新增成員（含指示）並派一張既有待辦卡片。
- 實際 Web UI（暫存 `--store-path`，`workstationPath` 與 repo 都在暫存目錄）：
  - 舊 store（一個工作者、一個隊長）開啟後，工作者成為成員，隊長消失，通知出現一次，按 × 後不再出現（AC-12）。
  - 從成員卡派一張 CLI 建立的待辦卡片（haiku）：卡片移到進行中並啟動，沿用 haiku（AC-1）。
  - 完成並清理後，真的用 `claude -p --model haiku` 跑了一次覆盤：`retro.at` 寫入，用量記在成員上（約 6.5 萬 token，其中 cache 寫入約 3.9 萬）。這次沒有對話內容，所以回答沒有更新，沒有產生版本。
  - 編輯經驗、新增 skill、回滾到 v1，各產生一個版本（AC-7 的版本部分）。
  - 用 `vibeflow agent export` 匯出，再從頁面匯入：預覽顯示指示與經驗，同名時預設「老王 (2)」，匯入後版本歷史完整，多了一個「從成員包匯入」版本（AC-10、AC-11）。

沒有驗到的部分：

- **AC-5 的實際導正與 AC-9 的實際啟動。** 卡片上的 Claude 停在「信任這個資料夾嗎？」的提示，這要使用者自己按，所以 agent 沒有真的工作，也就沒有對話可以覆盤。Codex 卡片也沒有實際啟動。這兩項只有單元測試涵蓋：假的 agentRunner 確認導正會進到下一張卡的系統 prompt；啟動指令測試確認成員 skill 的 `--plugin-dir` 與 `CODEX_HOME`。
- **AC-7 的差異檢視。** 沒有做，見上。
- **「新」標記。** 只有單元測試，畫面上沒有實際看到它出現。

成本提醒：`claude -p` 會載入使用者整個 Claude Code 環境，光這樣每次覆盤就要寫入約 4 萬 cache token。使用者的 Codex 預設模型在 ChatGPT 帳號下不支援，沒設模型的 Codex 卡片覆盤會失敗，失敗原因會顯示在成員面板。

清理：暫存 store、demo repo、對照用的 origin/main worktree、`vf-96c694e3` tmux session、`app/`、`renderer/.next` 都已刪除。

### 追加：成員 session（Phase 9，2026-12-14）

實作：`agents:openSession`（`service.ts`）、`memberLaunchFor`（派工與 session 共用）、`StandaloneTerminalEntry.memberId`、`AgentSeat.sessionDefaults`、`terminal:start` 重新接上時保留 `memberId`、`agents:remove` 清掉 `memberId`；renderer 新增 `member-session-dialog.tsx`（`MemberSessionButton`、`MemberSessionDialog`），接到成員卡與成員面板。

和 plan 不同的地方：
- core 不檢查 CLI 是否安裝。對話框只列出偵測到的 CLI；從 WebSocket 直接送一個沒裝的 CLI，Terminal 會顯示找不到指令後回到 shell。這樣測試不必依賴機器上有沒有 claude／codex。
- session 用 `autoMode: false`：它在使用者自己的資料夾、沒有 worktree 隔離，agent 每一步照常請求權限。
- 模型只接受 `[A-Za-z0-9._:-]`，因為啟動指令裡的模型沒有加引號。卡片的 `model` 也是同樣沒加引號、沒有驗證，這是既有問題，這次沒動。
- Codex 沒有系統 prompt 參數，成員內容會成為第一則訊息，所以 Codex session 一開始就會回應它。這跟卡片的 Codex 啟動一樣。

驗證：
- `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`：無錯誤。
- `npm test`：883 個全過（刪掉 5 個終端機頁版面測試，新增 3 個）。
- `npm run build:web -- --webpack` 成功；`npm run test:e2e` 7 個全過，Agent 測試新增「開 session → 切到終端機頁 → 卡片連結 → 聚焦那個 Terminal」。
- 實際 Web UI（暫存 store、port 47833、真的 claude）：開 session 後切到終端機頁，Terminal「阿明 · proj」半寬、640px 高；tmux 裡的指令有 `--append-system-prompt`、`--model haiku`、成員與 Library plugin，沒有 `VIBEFLOW_*` 環境變數，結尾回到 shell；重新整理後卡片連結還在；關掉 Terminal 後變回「開啟 session」；再開時選單預帶上次的專案、CLI、模型。

沒驗：
- **AC-14 的後半段。** agent 停在 Claude 的信任資料夾提示，不能代按，所以沒看到 agent 依成員指示回答；Codex 只有單元測試（`CODEX_HOME` 與 skill），沒有實際開。
- 第一次在畫面上按「開始」時對話框關掉了卻沒開 session，之後用同樣的步驟重試三次都正常，沒能重現，原因不明。

清理：暫存 store、示範 repo、我開的兩個 tmux session（其餘由 UI 關閉）、`app/`、`renderer/.next` 都已刪除。tmux 裡另有一個 11:12 建立、不是我開的 session，沒動。

## 追加：複盤分層（D17–D29，2026-12-15）

對應 spec 的「複盤分層」一節與 AC-18 到 AC-26。這一段確認前不實作。

### 現有程式碼調查

| 檔案 | 現況與依據 |
|---|---|
| `packages/core/src/agent-retro.ts` | `retroPrompt` 要 agent 回傳經驗全文與 skill 全文；`parseRetro` 只檢查格式與 `contentProblem`，不比對新舊內容。覆盤寫進 skill 時只保留 `SKILL.md`。 |
| `packages/core/src/agent-members.ts` | `EXPERIENCE_MAX = 4000`。`contentProblem` 由 `commitVersion` 呼叫，使用者編輯、回滾、匯入、覆盤都走同一個檢查。`MemberVersion` 存經驗與 skill 的完整快照，`source` 有 `retro`、`user`、`rollback`、`import` 四種。`buildMemberPlugin` 依 skill 內容的 signature 決定要不要重建，只放 `skills/`。 |
| `packages/core/src/service.ts:1325-1350` | `memberLaunchFor` 是卡片與成員 session 共用的入口。沒有 skill 時直接回傳，不建 plugin 也不建 codex-home。Codex 的成員 `CODEX_HOME` 由 `buildCodexHome` 產生。 |
| `packages/core/src/service.ts:1862-1935` | `queueRetro` 每個成員一條 promise 鏈；`runRetro` 讀現有內容、呼叫 `agentRunner`、`parseRetro`，確認期間版本沒變才 `commitVersion`；失敗寫進 `seat.retro`。階段流程用 `runEntryId` 走同一個函式。 |
| `packages/core/src/service.ts:2962-3078` | `agents:retro`、`agents:profile`、`agents:setExperience`、`agents:rollback`、`agents:saveSkill`、`agents:deleteSkill`、匯出匯入的 handler。`commitMemberEdit` 在覆盤進行中拒絕使用者編輯（`RETRO_RUNNING`）。 |
| `packages/core/src/launch.ts:603` | `memberSystemPrompt` 依序放指示與經驗。 |
| `packages/core/src/launch.ts:233` | `buildClaudeSettings` 的 hook 只在有 worktree 時加上，成員 session 沒有 worktree，所以守則的攔截不能放這裡，要放成員 plugin。 |
| `packages/core/src/library.ts:662-690` | `buildCodexHome` 把使用者的 `auth.json`、`config.toml` 以連結帶進 codex-home。 |
| `packages/core/src/agent-bundle.ts` | `BUNDLE_VERSION` 檢查：比目前新的版本拒絕，較舊的照常解析。 |
| `renderer/components/agent-crew/seat-detail.tsx` | 成員面板是一頁分段（指派卡片、指示、經驗、版本、skill），不是分頁。版本清單顯示 `summary`，點開看全文。 |
| `renderer/components/agent-crew/agent-crew-view.tsx:570`、`card-face.tsx` | 成員卡顯示「經驗 v{n}」與覆盤中、覆盤失敗。 |
| `renderer/components/agent-crew/member-transfer.tsx` | 匯入預覽列出指示、經驗、skill。 |
| 測試 | `test/agent-retro.test.mjs`、`test/agent-members.test.mjs`、`test/agent-bundle.test.mjs`、`test/agent-crew-service.test.mjs`（假 `agentRunner`）、`e2e/web.e2e.mjs` 的 Agent 段。 |
| 使用者的成員資料 | 3 位成員；一位有 26 個版本，第 11 版起經驗在 2,800 到 3,850 字之間，沒有任何成員 skill。這份資料是 D29 實跑整理的對象，只複製到暫存 store 使用，不改原檔。 |

#### Codex hook 實測（D27）

- 本機 codex-cli 0.174.0：`codex features list` 顯示 `hooks` 為 stable、`plugin_hooks` 已移除。執行檔裡有 `PreToolUse` 事件與「Command blocked by PreToolUse hook」訊息，表示 Codex 支援用 PreToolUse 擋下指令。
- hook 要先被信任才會執行。信任紀錄寫在 `config.toml` 的 `[hooks.state."<來源>"] trusted_hash`，或在啟動時加 `--dangerously-bypass-hook-trust`。
- 實際跑一次的結果：在暫存 `CODEX_HOME` 放 `hooks.json` 後執行 `codex exec`，Codex 回「workspace is out of credits」，模型沒有執行任何指令，所以 hook 會不會觸發、需不需要信任，都還沒得到結果。暫存目錄已刪除。
- 第二次實測（2026-12-15，額度恢復後）：暫存 `CODEX_HOME` 放 `hooks.json`（PreToolUse，比對到測試字串就 exit 2），沒有信任紀錄，`codex exec` 執行被禁止的 `echo` 指令照常成功，hook 一次都沒被呼叫；加 `-c features.codex_hooks=true` 結果相同。未信任的 hook 會被直接略過，不會報錯。
- 信任紀錄無法由 VibeFlow 產生：依 openai/codex 原始碼（`codex-rs/hooks/src/engine/discovery.rs` 的 `hook_hash`），`trusted_hash` 是 Codex 把「事件名稱、matcher、handler」序列化成它內部的 TOML 後算出的版本雜湊，key 是 `<hooks.json 路徑>:<事件>:<群組序號>:<handler 序號>`。CLI 沒有寫入信任紀錄的子指令，只有 TUI 與 app-server 在使用者核准時寫入。自己重算這個雜湊等於複製 Codex 的內部格式，Codex 一改版就會默默失效，所以不做。結論：維持 P1，Codex 只提示（`codexEnforced: false`）。
- 另外注意：在你的 shell 裡，`codex` 是一個函式，會先執行 `codex remote-control start`。實測時開出的 daemon 已用 `codex remote-control stop` 關掉。之後的實測一律用 `command codex`。

### 方案與取捨

#### 10. 經驗條目與上限

- 經驗仍存成 `experience.md`，每一行非空白文字算一條（`experienceEntries(text)`）。現有成員的經驗本來就是一行一條，不需要轉檔。
- 新增常數 `RETRO_EXPERIENCE_MAX = 1500`、`SKILL_COUNT_MAX = 10`、`PROPOSAL_MAX = 10`。
- `EXPERIENCE_MAX = 4000` 保留，當作儲存上限，套用在使用者編輯、回滾、匯入。1,500 字只檢查覆盤與整理的結果。這樣舊成員包、回滾到舊版、使用者手動貼一段較長的經驗都不會失敗（D24、AC-25、AC-26）。成員卡依 `experience.length > 1500` 顯示「經驗待整理」。
- 取捨：另一個做法是全面改成 1,500 字，但匯入舊成員包和回滾都會失敗，違反 D24。

#### 11. 覆盤回傳變更清單（D18）

覆盤回傳的 JSON 改成：

```json
{
  "changed": true,
  "summary": "一句話",
  "changes": [
    { "op": "addEntry", "text": "…", "reason": "…" },
    { "op": "editEntry", "from": "原本那條全文", "text": "…", "reason": "…" },
    { "op": "removeEntry", "from": "原本那條全文", "reason": "…" },
    { "op": "saveSkill", "name": "…", "content": "SKILL.md 全文", "reason": "…" },
    { "op": "removeSkill", "name": "…", "reason": "…" },
    { "op": "mergeIntoSkill", "name": "…", "content": "SKILL.md 全文", "entries": ["…"], "skills": ["…"], "reason": "…" }
  ],
  "proposals": [
    { "kind": "guard", "guard": { "type": "command", "match": "pr-watch", "reason": "…" }, "quote": "對話原文", "instructionLine": "指示裡對應的那句（選填）" },
    { "kind": "promote", "entry": "經驗原文", "text": "要加進指示的句子", "reason": "…" }
  ]
}
```

- 新的純函式 `applyRetro(answer, current)` 放在 `agent-retro.ts`，取代 `parseRetro`。它依序套用每項變更，不認得的 `op` 一律判為不合格；`from`、`entries` 要逐字對到現有條目（先去頭尾空白）；`skills` 要對到現有 skill；合併後移除來源條目與來源 skill。最後檢查經驗不超過 1,500 字、skill 不超過 10 個、`skill` 格式（沿用 `contentProblem` 的 skill 檢查）。回傳新經驗、新 skill、變更清單、整理過的提議、被丟掉的提議數。
- 現有 skill 已超過 10 個時，只要這次沒有讓數量變多就合格（D24 遷移列）。
- 提議的處理：去掉與待處理提議或已拒絕提議重複的（`guard` 以 `type + match` 比對，`promote` 以 `text` 比對）；待處理加上新的超過 10 個時，多的丟掉，數量記在版本的 `droppedProposals`。
- `MemberVersion` 加選填欄位 `changes`（變更清單，含理由）與 `droppedProposals`；`MemberVersionSource` 加 `{ kind: 'tidy' }`。舊版本沒有 `changes`，面板照舊只顯示摘要（D24）。
- `retroPrompt` 改寫判斷規則（spec「覆盤時的判斷規則」那列），並帶入生效中的守則、待處理與已拒絕的提議、經驗是否超過 1,500 字。經驗超過上限時，prompt 要求先移進 skill、刪重複，再加這張卡學到的東西。
- 取捨：考慮過讓經驗每條帶 id，比對比較穩，但現有資料與成員包都是純文字，加 id 要轉檔，覆盤 agent 也得照抄 id。逐字比對失敗時整份不合格、可重試，代價可以接受。

#### 12. 整理（D19）

- `runRetro(memberId, taskId, runEntryId)` 改成 `runRetro(memberId, target)`，`target` 是 `{ kind: 'card', taskId, runEntryId? }` 或 `{ kind: 'tidy' }`。整理不讀卡片與對話紀錄，prompt 用 `tidyPrompt`，套用與檢查共用 `applyRetro`，版本來源為 `tidy`。
- 整理沒有卡片，用新卡片的預設 CLI 與模型，和造型卡的臨時 agent 相同（D12）；實作時沿用 `agents:restyle` 取預設值的同一段程式。
- 新 handler `agents:tidy(agentId)`，排進同一條 `retroQueues`。`seat.retro` 的 `taskId` 改為選填，整理時記 `{ state: 'running', tidy: true }`，失敗時面板顯示「整理失敗」並可重試。

#### 13. 守則與提議的儲存（D21、D22）

- `<member>/guards.json`：`[{ id, type: 'command' | 'skill', match, reason, source: { kind: 'user' } | { kind: 'proposal', taskId?, title? }, at }]`。
- `<member>/proposals.json`：`{ pending: Proposal[], rejected: { kind, key, at }[] }`。
- 讀寫函式放在新的 `packages/core/src/agent-guards.ts`，同檔還有守則比對（`guardBlocks(guards, toolEvent)`）和 hook 腳本的原始碼。檢查：`match` 去頭尾空白後至少 3 個字元、不超過 200 字、不含換行；`skill` 類的 `match` 照 skill 名稱規則。
- `AgentSeat` 加 `pendingProposals?: number`，在寫入 `proposals.json` 時一起更新，給成員卡顯示用，不必讀檔。
- 新 handler：`agents:saveGuard({ agentId, guard })`、`agents:deleteGuard({ agentId, id })`、`agents:resolveProposal({ agentId, id, accept, edit?, dropInstructionLine? })`。
  - 核准守則提議：寫進 `guards.json`；`dropInstructionLine` 為 true 時從 `instructions.md` 刪掉逐字相符的那一行，找不到就回錯誤，不刪別的。
  - 核准升格提議：把 `text`（或使用者改過的版本）接到指示最後面，從經驗刪掉 `entry`，用 `commitMemberEdit` 留一個 `user` 版本。
  - 拒絕：從 `pending` 移到 `rejected`。
  - 覆盤進行中時，三種操作都回 `RETRO_RUNNING`，跟現有的使用者編輯一樣。
- `agents:profile` 回傳的內容加上 `guards`、`proposals`。
- 覆盤的變更清單裡不會有守則或指示的操作，只能透過 `proposals`，所以 `applyRetro` 不必另外判斷「覆盤想改守則」；不認得的 `op` 本來就判為不合格（AC-19）。

#### 14. 守則在 Claude 的攔截（D21）

- `buildMemberPlugin` 改成 skill 與守則都可能有：有守則時多寫 `hooks/hooks.json` 與 `guard-hook.mjs`、`guards.json`。signature 也算進守則，守則一改下次啟動就重建。`memberLaunchFor` 在「沒有 skill 但有守則」時也要建 plugin。
- `hooks.json` 只登記一個 `PreToolUse`，matcher 為 `Bash|Skill`，指令是 `node "${CLAUDE_PLUGIN_ROOT}/guard-hook.mjs"`。腳本從 stdin 讀 hook 事件：`Bash` 比對 `tool_input.command` 是否包含 `match`；`Skill` 比對 `tool_input.skill`，名稱去掉 `plugin:` 前綴後相等就擋。擋下時寫「被守則擋下：<理由>」到 stderr 並 `exit 2`；其他情況與任何錯誤都 `exit 0`，壞掉的守則檔不能擋住 agent 的所有動作。
- 這個 hook 不依賴 worktree，所以成員 session 也會攔截。
- `memberSystemPrompt` 在經驗後面加「下列動作會被系統擋下」與每條守則一行（理由加比對文字）。
- 腳本原始碼以字串常數放在 `agent-guards.ts`，由 host 寫進 plugin，不另外放一個要打包的檔案，`build:npm` 不用改。
- 已知的漏洞：agent 用 `Read` 讀 skill 檔再照做時不會經過 `Skill` 工具，擋不到；指令先組字串再用 `eval` 執行也比對不到。守則的定位是擋下「照習慣直接執行」的動作，不是安全邊界，寫進 AGENTS.md。

#### 15. 守則在 Codex 的處理（D27）

- 預設做法：Codex 的成員啟動 prompt 加上同樣的守則清單；`agents:profile` 回傳 `codexEnforced: false`，守則分頁在每條旁標「Codex 只提示」。這個做法不依賴實測。
- 實測（Phase 12，等 Codex 額度恢復）：在暫存 `CODEX_HOME` 放 `hooks.json`，各跑一次「沒有信任紀錄」與「信任紀錄寫在暫存 `config.toml`」。如果有信任紀錄就能擋下，成員 codex-home 的 `config.toml` 要改成「複製使用者的設定再加上信任紀錄」，不能再用連結，否則會寫進使用者自己的 `~/.codex/config.toml`。
- 不採用 `--dangerously-bypass-hook-trust`：它會讓所有已啟用但未信任的 hook 都執行，包括卡片所在 repo 自己帶的 hook，風險比守則失效更大。這點列在待確認。

#### 16. 成員包 v2

- `BUNDLE_VERSION` 從 1 改成 2，每個成員加 `guards`。解析 v1 時 `guards` 為空陣列。待處理的提議不匯出（spec 匯出列）。
- 匯入時守則照 13 的規則檢查，不合格的整包拒絕，並指出是哪個成員的哪條。
- `vibeflow agent import` 的終端機預覽也列出守則。

#### 17. 畫面

- 成員面板（`seat-detail.tsx`）新增兩段：「守則」（清單、新增、編輯、刪除、Codex 只提示標記）、「提議」（每筆可展開對話引文，核准前可改，守則提議有「從指示刪掉這句」勾選，預設不勾）。經驗段加「整理」按鈕，超過 1,500 字時顯示「經驗待整理」與建議樣式。版本清單每版展開後列出變更與理由，「完整差異」沿用既有的全文比較。
- 成員卡：有提議時顯示「{n} 個提議待確認」，經驗超過上限時顯示「經驗待整理」。
- 匯入預覽（`member-transfer.tsx`）列出守則。
- 跟上次一樣，Phase 14 開始前先給你看成員面板的畫面草稿。

### 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
|---|---|---|
| `packages/core/src/agent-members.ts` | 新上限常數、`experienceEntries`、版本的 `changes`／`droppedProposals`、`tidy` 來源；`buildMemberPlugin` 帶守則 hook | AC-18、AC-19、AC-25 |
| `packages/core/src/agent-retro.ts` | `applyRetro` 取代 `parseRetro`；`retroPrompt` 新規則與輸入；`tidyPrompt` | AC-18、AC-19、AC-23 |
| `packages/core/src/agent-guards.ts`（新增） | 守則與提議的讀寫、檢查、比對、hook 腳本原始碼 | AC-20、AC-21、AC-22 |
| `packages/core/src/launch.ts` | `memberSystemPrompt` 加守則清單；`MemberLaunch` 加 `guards` | AC-20、AC-24 |
| `packages/core/src/store.ts` | `AgentSeat.pendingProposals`、`retro.taskId` 選填與 `tidy` | AC-20、AC-25 |
| `packages/core/src/service.ts` | `runRetro` 的 target、`agents:tidy`、守則與提議的 handler、`memberLaunchFor` 有守則就建 plugin、profile 加欄位 | AC-18 到 AC-25 |
| `packages/core/src/agent-bundle.ts` | v2、守則 | AC-26 |
| `packages/core/src/client.ts`、`renderer/lib/api.ts`、`packages/core/IPC_API_MAP.md` | 新方法與型別 | 全部 |
| `packages/cli/src/agent-command.ts` | 匯入預覽列守則 | AC-26 |
| `renderer/components/agent-crew/seat-detail.tsx`、`agent-crew-view.tsx`、`card-face.tsx`、`member-transfer.tsx` | 17 的畫面 | AC-18、AC-20、AC-22 到 AC-26 |
| `test/agent-retro.test.mjs`、`test/agent-members.test.mjs`、`test/agent-bundle.test.mjs`、`test/agent-crew-service.test.mjs`、`test/agent-guards.test.mjs`（新增） | 見驗證計畫 | AC-18 到 AC-26 |
| `e2e/web.e2e.mjs` | 假 runner 回一份含守則提議的覆盤，核准後守則出現在面板 | AC-20 |
| `AGENTS.md`、`docs/feature-map.md`、`test/README.md` | 覆盤只透過變更清單寫入、守則只由使用者或核准建立、守則在成員 plugin、守則不是安全邊界；06.x 路徑加整理、守則、提議；新測試檔 | 工程品質 |

### 實作順序

每個階段結束都跑 `npx tsc --noEmit -p tsconfig.json` 和受影響的測試檔，階段末跑 `npm test`。

10. **變更清單與上限**：`agent-members.ts`、`agent-retro.ts` 的 `applyRetro` 與新 prompt、`runRetro` 改用它。驗證：`agent-retro` 逐項測每種 `op` 與每種不合格情況（AC-19），`agent-members` 測儲存上限與覆盤上限分開，`agent-crew-service` 用假 runner 跑一次覆盤寫入變更清單。
11. **整理**：`runRetro` 的 target、`tidyPrompt`、`agents:tidy`。驗證：假 runner 跑整理、整理沒有更新、整理與覆盤排同一條佇列。
12. **守則、提議與 Claude 攔截**：`agent-guards.ts`、handler、`buildMemberPlugin`、`memberSystemPrompt`。驗證：`agent-guards` 用子程序執行 hook 腳本，餵 Bash 與 Skill 事件，看 exit code 與 stderr；壞掉的 `guards.json` 一律放行；`agent-crew-service` 測核准、拒絕、`dropInstructionLine`、升格、`RETRO_RUNNING`、啟動指令帶到含 hook 的 plugin。實際驗證：暫存 store 派一張 Claude 卡給有守則的成員，請 agent 執行被禁止的指令與載入被禁止的 skill，確認兩者都被擋下（AC-20、AC-21）。
13. **Codex**：先做預設做法（prompt 帶守則、`codexEnforced: false`），再等額度恢復後做 15 的實測，把結果記在本 Plan。
14. **成員包 v2**：`agent-bundle.ts`、CLI 預覽。驗證：`agent-bundle` 測 v1 與 v2、不合格守則。
15. **畫面**：先給草稿，確認後改元件。驗證：renderer tsc、`npm test`（含 ui-consistency）、`npm run build:web`、`npm run test:e2e`，再到 dev Web UI 走 06.x 的新路徑。
16. **用真實資料整理（D29）**：把三位成員的資料夾複製到暫存 store，按「整理」，檢查經驗是否在 1,500 字內、同主題條目是否變成 skill、變更理由是否看得懂；結果與截圖記在本 Plan，然後刪掉暫存 store。原資料不動，要不要對真的成員跑整理由你決定。
17. **文件**：AGENTS.md、feature-map、IPC_API_MAP、test/README，並在本 Plan 記錄實作結果。

### 風險與依賴

- **逐字比對失敗**：覆盤 agent 抄錯一條經驗就整份不合格。先看 Phase 16 的失敗率，太高再改成條目編號。
- **1,500 字太緊**：如果整理後常常超過，代表主題知識沒有移進 skill，要先調 prompt，不是放寬上限。
- **守則誤擋**：「包含這段文字」可能擋到無關指令（例如 `match` 太短）。處理方式：`match` 至少 3 個字元，擋下時理由會讓 agent 和使用者看得到是哪條。
- **hook 依賴 `node`**：現有的 inbox hook 已經用 `node -e`，條件相同。
- **契約變動**：`agents:profile` 回傳形狀、`AgentSeat.retro`、成員包版本、`MemberVersion` 都會變。renderer 與 CLI 是全部的使用端，Phase 10 用 grep 檢查 `packages/tui` 有沒有讀到這些欄位。
- **會留存的資料**：新增 `guards.json`、`proposals.json`，版本檔多選填欄位，成員包 v2。舊資料都不需要轉檔：缺檔視為空，舊版本沒有 `changes`，v1 成員包照常匯入。舊版程式讀到新資料夾會忽略新檔案（spec D24 遷移列）。
- **Codex 額度**：目前用盡，Phase 13 的實測要等它恢復。
- **新增相依套件**：不需要。

### 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
|---|---|---|
| core 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元與 handler 測試 | `npm test`；迭代時 `node scripts/run-tests.mjs ./test/agent-retro.test.mjs` 等 | AC-19、AC-22、AC-23、AC-25、AC-26 |
| hook 腳本 | `node scripts/run-tests.mjs ./test/agent-guards.test.mjs` | AC-20、AC-21 |
| Web UI 建置 | `npm run build:web` | 工程品質 |
| E2E | `npm run test:e2e` | AC-20 |
| Claude 實際攔截 | 暫存 store 與暫存 repo，`workstationPath` 指到暫存目錄 | AC-20、AC-21 |
| Codex | 暫存 `CODEX_HOME` 實測；額度未恢復時只驗啟動 prompt | AC-24 |
| 真實資料整理 | Phase 16 | AC-18、AC-25 |
| 畫面 | dev Web UI 走 06.x 新路徑並截圖 | AC-18、AC-20、AC-22、AC-23 |
| 清理 | 刪除暫存 store、repo、worktree、`tmux -L vibeflow` 的 `vf-*` session、截圖、暫存 `CODEX_HOME` | 專案規則 |

### 待確認事項

- 無（P1 已決定：不用 `--dangerously-bypass-hook-trust`，擋不住時 Codex 維持「只提示」）

### 實作與驗證紀錄（複盤分層，2026-12-15）

- Phase 10–14 依計畫完成（commit ae9a2e2、fc92acc、a0ad293）。偏離計畫之處：整理沒有卡片，使用成員最新一張卡的 CLI 與模型（`latestMemberCard`），沒有卡時用 claude 的預設模型；設定裡沒有「新卡片預設模型」可用。
- Codex（Phase 13）：實測結果記在上方〈Codex hook 實測〉。未信任的 hook 不會執行，VibeFlow 無法用公開介面寫入信任紀錄，維持 P1「Codex 只提示」。
- 畫面（Phase 15）：先用 Design 畫出成員面板、成員卡、修改後核准守則三張稿並取得確認。新增 `renderer/components/agent-crew/member-rules.tsx`，內含提議、守則與版本變更三段；`seat-detail.tsx` 依設計稿調整順序（提議、指示、經驗、守則、skill、版本），成員卡顯示「{n} 個提議待確認」和「經驗待整理」，匯入預覽列出守則。偏離設計稿之處：「修改後核准」在提議卡片內展開表單，沒有另開對話框，因為面板本身就是對話框，不疊第二層。
- 實作期間發現的 bug：host 啟動時同步 `pendingProposals`／`tidyDue` 的程式寫在 `crewStoreDir` 定義之前，丟出的 ReferenceError 被 `catch` 吞掉，所以成員卡從不顯示標籤。已把同步移到定義之後，並新增測試「D24: a host that starts on member files written elsewhere…」；拿掉修正時這個測試會失敗。
- 真實資料整理（Phase 16）：在暫存 store 用「實作」成員的複本（v30，經驗 3,093 字、17 條、沒有 skill）按「整理」。結果是 v31：經驗剩 155 字 3 條跨主題做法，另外合併出 4 個 skill（vibeflow-card-delivery、pr-feedback-triage、github-actions-docker-ecr、sentry-frontend-events，各 1,000–2,700 字，依主題分段），每項變更都附理由，沒有新的提議，逐字比對一次就通過。抽查原經驗的關鍵詞，除了「A5」這種單張卡的驗收編號之外，都還留在 skill 裡。原資料沒有動。
- Web UI 實際操作：成員卡標籤、提議的「修改後核准」並勾選刪除指示行（守則改為「pr-watch start」、指示少了那一行、proposals 清空）、升格提議的「拒絕」（key 記在 `rejected`）、「整理」、v31 版本展開後的變更清單，以及整理後「經驗待整理」消失，都依預期運作。
- 檢查：`npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json` 乾淨；`npm test` 942 個全過；`npm run build:web` 成功；`npm run test:e2e` 10 個全過。
- 沒做的：計畫裡 AC-20 的 e2e 案例沒有新增，AC-20／AC-21 是用真的 Claude 搭配單元測試驗證的。另外沒有對其他兩位成員（規劃與決策、驗收）跑整理。

### 版本保留（D30，2026-12-15）

- `agent-members.ts`：`VERSIONS_KEPT = 5`，`commitVersion` 寫完後呼叫 `pruneVersions`，刪掉最新 5 個以外的版本檔；編號不重排，所以 `seat.version`、`seenVersion` 與覆盤的 `baseVersion` 比較照常成立。匯入時 `restoreVersions` 先寫回成員包的所有版本，接著的 `commitVersion` 會一併刪到 5 個。
- `service.ts`：host 啟動時對每位成員呼叫 `pruneVersions`，既有超過 5 版的成員在升級後第一次啟動就收斂，不必等下一次存版本。
- `seat-detail.tsx`：版本區預設列最近 3 版，超過時顯示「顯示全部（n）」，展開後可收回。
- 測試：`agent-members.test.mjs` 兩個 D30 案例（存版本時刪舊版、編號不重用；舊資料用 `pruneVersions` 收斂），`agent-crew-service.test.mjs` 一個 host 啟動案例；拿掉啟動時的呼叫，這個案例會失敗。
