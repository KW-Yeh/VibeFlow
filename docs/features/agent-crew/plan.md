# Plan：Agent 協作頁（實驗性）

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：spec.md 2026-12-13 已確認（D1–D4、D6–D15；D5 由 D7、D8 取代）
- 更新日期：2026-12-13
- 確認紀錄：2026-12-13 使用者對 Q6–Q8 採用建議並要求定稿 Plan。可依本 Plan 實作，但方案 7 的設計稿審閱仍是 Phase 3（renderer）之前的關卡；commit、push 另需授權。2026-12-13 追加 D12–D15（隊長類型、slave 上限、手動壓縮／重開、同時任務上限）後，使用者採用全部建議，Plan 依此定稿

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
|---|---|
| `packages/core/src/store.ts` | `Task` 已有多個可選欄位（`role`、`masterId`、`usage`…），新增可選欄位不需 migration。`VibeFlowState.terminals` 是「頁面專屬持久清單」的先例；`AppSettings` 是全域設定。 |
| `packages/core/src/service.ts` | `vibeflow:createTask` → `createTaskFromInput`；`vibeflow:startTask` 做「移到 In Progress＋`startTaskSession`」，失敗時依既有規則退回 Backlog 並寫 `launchError`。`task:summaries` 已整理 running／activity／todos。`watchStore()` 監看 store 目錄並推 `state:changed`。 |
| `packages/core/src/progress.ts` | `Activity`：`working`／`waiting`（`input`／`permission`）／`unknown`；`TaskProgress.totalUsage` = 歷次 run + 本次。Codex 不回報 permission。 |
| `packages/core/src/client.ts` | `onProgressUpdate`（`progress:update`）、`onStateChanged` 已推到前端；renderer 的 `home.tsx` 已持有 `board` 與 `progress` map，所以席位狀態可在前端即時推導，不必輪詢。 |
| `packages/core/src/artifacts.ts` | 圖片以 `data:<mime>;base64,…` 經 WebSocket 傳給前端（`readArtifact`）——造型資產沿用，不必在 `web-server.ts` 開新的 HTTP 路由，也不用碰 token／cookie 檢查。 |
| `packages/core/src/library-builtins.ts`、`builtin-skills/` | 內建 skill 會同步進使用者的 Library；但 Library 自 2026-10-20 起**不投遞給 agent**（`docs/features/builtin-skills/spec.md`），所以 skill 本身不足以讓 Agent 知道造型格式。 |
| `packages/cli/src/main.ts`、`task-command.ts` | `task` 子命令有獨立的 `runTaskCommand`；`resolveStorePath(--store-path, --profile)` 與 `VIBEFLOW_STORE_DIR` 決定 store。`skin` 子命令照此模式新增。 |
| `renderer/components/ui/view-tabs.tsx`、`renderer/lib/view-persistence.ts` | 頂層頁籤 `BoardView` 與 URL 保存清單；新增一頁要改這兩處。 |
| `renderer/pages/home.tsx` | 各頁用 `hidden` 切換、不卸載；`TerminalGrid` 是「另一個頂層頁」的最近先例。 |
| `renderer/components/new-task-dialog.tsx`、`project-folder-picker.tsx`、`task-effort-slider.tsx`、`task-form-layout.tsx` | 派工表單可重用專案選擇、effort、附件與表單版型。 |
| `test/core-boundary.test.mjs` | `RENDERER_SAFE = ['launch.ts','client.ts','ws-transport.ts','effort.ts']`：renderer 只能在執行期 import 這些 core 模組。 |
| `isMasterTask` 呼叫點（`service.ts`、`tasks.ts`、`cli/task-command.ts`，共 19 處） | master 是目前唯一「沒有 repo」的卡片，git 操作都靠它跳過。造型卡同樣沒有 repo，但不能拿 master 的 prompt 與派工權限。 |
| `packages/core/src/launch.ts` | `masterSystemPrompt()`／`slaveSystemPrompt()` 是「launch 只送 system prompt + 卡片」規則的既有例外；造型卡的格式說明照同樣方式加入。 |
| `test/ui-consistency.test.mjs` | 掃 renderer 原始碼檢查圓角階梯、`focus-visible:ring-[3px]`、`DialogShell`。新頁面自然被涵蓋。 |

## 方案與取捨

### 1. 資料模型

```ts
// store.ts
interface AgentSeat {
  id: string            // 'agent_<8 chars>'
  name: string          // 1–24 字，不重複（忽略大小寫）
  agentCli: AgentCliId
  model?: string        // 空 = 交給 Jev（與卡片相同）
  effort?: AgentEffort  // 預設 'auto'
  projectPath?: string  // 派工表單的預設專案
  avatar?: string       // 造型中的形象變體 id；找不到時用造型的第一個
  maxConcurrent?: number // 同時任務上限 1–4；缺省 = 工作者 1、隊長 3（D15）
  createdAt: number
}
VibeFlowState.agents?: AgentSeat[]
Task.agentId?: string                      // 這張卡是哪個席位派的
AppSettings.agentCrew?: { enabled?: boolean; skin?: string }  // 缺省 = 開啟、預設造型
```

- **指派卡片**：`board.in_progress` 中 `agentId === seat.id` 的卡片，可以有多張（D15）。不另存「目前任務」，狀態和名額永遠由看板推導，所以卡片被拖到 Done／Backlog、被刪除時名額自然釋出（AC-5），不會有兩份真相不同步。
- 移除席位：刪 `agents` 中那一筆，並清掉所有卡片的 `agentId`（D1：卡片保留、不停 session）。

### 2. 狀態與儀表板在前端推導

新增 `packages/core/src/agent-crew.ts`，**沒有任何 import**（與 `effort.ts` 同類），列入 `RENDERER_SAFE`：

- `seatStatus(seat, inProgressCards, progressById, runningIds)` → `{ status, waitingFor?, running, limit, hasSlot }`。多張卡片時取最需要注意的狀態：錯誤 ＞ 等待權限 ＞ 工作中 ＞ 等待輸入 ＞ 已停止；沒有指派卡片才是 `idle`；但席位最近派出的卡片若在 Backlog 且帶 `launchError`、之後沒有成功派工，顯示 `error`（輸入要多帶 Backlog 中 `agentId` 相符的卡片）。`hasSlot` = 指派卡片數 < 上限，派工按鈕只看它。
- `crewDashboard(seats, board, progressById)` → 各狀態數、每席位 token（Done 卡的 `usage` + 進行中卡的 `totalUsage`）、每席位完成卡片數、等待你的清單。造型卡沒有 `agentId`（由臨時 Agent 執行）時，token 與完成數歸到「臨時」一行（D11）。

理由：`home.tsx` 已經即時收到 `state:changed` 與 `progress:update`，在前端用純函式推導即可，不加輪詢、不加新事件；同一函式也被 core 測試直接測。
「session 是否存活」renderer 目前從哪裡得知，實作 Phase 1 時確認；若沒有現成來源，新增一個 `agents:runningIds` 查詢並在 `state:changed` 時重查。

替代方案：在 core 加 `agents:snapshot` handler 並由 core 推事件——多一條事件管線，前端又已有全部資料，捨棄。

### 3. 派工

`agents:dispatch` handler：驗證席位存在且還有空位（D15）→ `createTaskFromInput`（帶 `agentId`，模型／effort 預設取自席位）→ 呼叫從 `vibeflow:startTask` 抽出的共用函式 `startBacklogTask(task)`。
啟動失敗沿用既有規則（卡片退回 Backlog＋`launchError`），名額因此自動釋出；回傳錯誤讓前端顯示一次提示。
滿額時以 `SEAT_FULL` 拒絕（UI 已停用按鈕，這是 WebSocket 端的防線）。名額計算與檢查在同一個同步區段內完成，連點兩次也不會超額。

### 4. 造型系統

存放：`<storeDir>/skins/<name>/skin.json` + 資產。`name` 限 `[a-z0-9-]{1,32}`。

`skin.json`（`schemaVersion: 1`，未知欄位一律拒絕）：

```jsonc
{
  "schemaVersion": 1,
  "name": "sheep", "title": "牧場", "unit": "綿羊",         // 文字皆有長度上限，純文字呈現
  "states": {                                             // 文案；缺的用預設
    "idle": { "label": "吃草中", "hint": "可以派工" }, "working": {…}, "waiting": {…}, "stopped": {…}, "error": {…}
  },
  "avatars": [                                            // 形象變體，至少 1 個、最多 12 個
    { "id": "white", "label": "白羊",
      "sprites": { "idle": "img/white-idle.png", "working": "img/white-run.gif", … },  // 只有 idle 必填，其餘退回 idle
      "animation": { "idle": "bob", "working": "wander", "waiting": "pulse", "stopped": "sleep" } }
  ],
  "scene": { "background": "img/meadow.webp", "layout": "scatter" },   // grid | scatter | list
  "palette": { "accent": "#7cc35a", "surface": "#1f2a1c", "idle": "#9fd88a", "working": "#f2c14e", "waiting": "#e07a5f" },
  "dashboard": [ { "widget": "status-counts", "title": "羊群狀態" }, { "widget": "tokens-by-seat" }, { "widget": "waiting-list" }, { "widget": "done-by-seat" } ]
}
```

`packages/core/src/skins.ts`：

- `validateSkinDir(dir)` → `{ ok, skin?, errors: { path, message }[] }`。檢查：未知欄位、字串長度、enum、`#rrggbb` 色碼、資產路徑（相對、`path.resolve` 後必須在造型資料夾內、不得是 symlink 逃逸、不得含 `://`）、副檔名＋**magic bytes** 必須是 PNG／WebP／GIF／SVG、單檔 ≤ 512 KB、總和 ≤ 5 MB；色彩與背景 token 的對比 ≥ 4.5（WCAG AA），不過的色彩**不算錯誤**，以警告回報並在載入時退回預設。
- `loadActiveSkin(storeDir, name)` → 解析後的造型（資產轉 data URL），或 `{ fallback: DEFAULT_SKIN, error }`。
- `initSkin(storeDir, name)` 產生骨架：中性預設圖（內建 SVG）、所有欄位、`GUIDE.md`。
- `DEFAULT_SKIN`：中性機器人形象＋現有 token 配色，內建於程式，不寫進磁碟。

呈現的安全界線（AC-9、AC-10）：

- 圖片只透過 `<img src="data:…">` 呈現：SVG 在 `<img>` 中不執行腳本、不載入外部資源。
- 文字只當 React 文字節點，不經 markdown、不用 `dangerouslySetInnerHTML`。
- 調色盤只映射到本頁容器上的固定幾個 CSS 變數（`--crew-accent` 等），不能碰全域 token。
- 按鈕、對話框、確認、錯誤、`aria-label` 的文字寫死在元件裡，不從造型讀。
- 動畫是本頁預先寫好的 CSS class，造型只能選名字；`motion-reduce:` 一律關閉（AC-11）。

### 5. 造型怎麼被 Agent 知道、怎麼套用

- **CLI**（新增 `packages/cli/src/skin-command.ts`）：
  - `vibeflow skin init <name>`：產生骨架，印出資料夾路徑。
  - `vibeflow skin validate <name|dir>`：逐欄位列錯，非 0 結束碼。
  - `vibeflow skin apply <name>`：先 validate，通過才寫 `settings.agentCrew.skin`。
  - `vibeflow skin reset`、`vibeflow skin list`。
  - `vibeflow skin schema`：印出完整格式說明。

  store 決定方式同 `task`：`--store-path`、`--profile`、`VIBEFLOW_STORE_DIR`。都只動檔案，不需要 host 在跑。
- **即時更新**：host 監看 `<storeDir>/skins/`，用 debounce 300 ms 推 `skins:changed`；`apply` 改的是 store，現有 `watchStore` 已推 `state:changed`。前端收到後重抓 `skins:getActive`（AC-8：不需重新整理）。
- **讓 Agent 知道格式**：因為 Library 不投遞給 agent，主要管道是**自我說明的 CLI**，也就是 `skin schema` 和骨架內的 `GUIDE.md`。任何 agent 只要被告知「用 vibeflow skin 換造型」就能完成。
  另外照 Spec 在 `builtin-skills/agent-skin/SKILL.md` 放同一份說明，使用者可以從 Library 匯出給自己的 agent 用。

### 5a. 上傳圖片（D7）

- handler `skins:uploadAsset { skin, slot, fileName, dataBase64 }`。`slot` 是 `avatar:<id>:<state>`、`avatar:new:idle` 或 `background`。
  - core 端用 `validateAsset` 檢查：magic bytes、大小、整份上限。這段與 `validateSkinDir` 共用。
  - 通過後寫到 `img/<slot>-<短 hash>.<ext>`，再改寫 `skin.json` 並對整份重新驗證，失敗就整個回滾。
  - 舊檔若沒有別處引用就刪除。
  - WebSocket 單則訊息大小要確認容得下 512 KB 的 base64（約 700 KB）。
- handler `skins:fork { from, name }`：把內建預設造型實體化成一份資料夾。在預設造型下上傳時，前端直接呼叫它建立「我的造型」，不先詢問命名，之後可改名（D10）。改名用 `skins:rename`：同時改資料夾名稱與 `settings.agentCrew.skin`，也要更新引用這份造型的造型卡的 `skinName` 與 `workDir`。造型卡執行中時拒絕改名。
- handler `skins:removeAvatar`、`skins:clearSlot`：清除與刪除變體。都是改 `skin.json` 再重新驗證。
- 上傳不經 CLI，但寫的是同一份檔案，Agent 之後看得到。

### 5b. 造型卡（D8）

- `Task.role` 新增 `'skin'`，`Task.skinName` 記錄要改哪一份造型。
- 新增 `isRepolessTask(task)`（master 或 skin），把 19 個 `isMasterTask` 呼叫點逐一分類：
  - **git／provision 類**（跳過 branch、worktree、diff、PR、cleanup）改用 `isRepolessTask`。
  - **master 專屬語意**（master prompt、`masterId` 關係、`sendMessage` 權限、notifier）維持 `isMasterTask`。

  每一處都要有測試覆蓋到造型卡的行為。
- 工作目錄 = `<storeDir>/skins/<name>/`，用既有的 `workDir` 欄位。完成或刪除時**不刪**這個資料夾，跟 master 的 `--work-dir` 一樣。
- launch prompt：使用者的 system prompt 加上 `skinSystemPrompt()`，內容是格式說明（與 `skin schema` 同一份文字來源）、資料夾路徑、`VIBEFLOW_CLI` 的呼叫方式，最後接卡片描述。造型卡啟動時一定有 `VIBEFLOW_CLI`；沒有的話（唯讀環境）拒絕啟動並說明原因。
- handler `agents:restyle { description, skin: name | { new: name }, agentId? , attachments }`：
  - 建立造型卡（`agentId` 有值時掛到該席位），再呼叫 `startBacklogTask`。
  - 可選任一閒置席位，或臨時 Agent（D9）。臨時 Agent = 不帶 `agentId`，用新卡片的預設 CLI 和模型。
  - 新建造型時先 `initSkin`，讓 agent 從骨架開始改。
- 席位狀態推導不用改：造型卡帶 `agentId`，跟一般卡片一樣算指派卡片。
- 看板和工作區：卡片顯示「造型」標籤，隱藏 Diff、決策、PR 分頁。沿用 master 隱藏這些分頁的條件，改成 `isRepolessTask`。
- TUI：把 `role: 'skin'` 當成沒有 repo 的卡片，只做顯示。

### 5c. 隊長（D12）

隊長 = 席位 + 一張常駐的 master 卡片，盡量沿用 master-cards 的既有機制：

- **資料**：`AgentSeat.kind?: 'worker' | 'captain'`（缺省 = worker）、`masterTaskId?`；slave 上限用共用的 `maxConcurrent`（隊長預設 3）。master 卡片帶 `agentId` = 席位。slave 不另外寫 `agentId`，從 `masterId` → 席位反查，避免兩個欄位不一致。
- **新增**：`agents:create { kind: 'captain' }`。先用 `createTaskFromInput({ role: 'master', … })` 建 master 卡片，再呼叫 `startBacklogTask` 啟動；host 沒在跑時拒絕（`HOST_NOT_RUNNING`）。
- **提示詞**：隊長的 master 在 `masterSystemPrompt()` 之後再加 `captainSystemPrompt()`，說明三件事：任務會從 Agent 頁送進來、slave 有上限且滿了要排在 Backlog、重開後要先跑 `task list` 讀回現況。這是 `launch.ts` 既有 master 例外的延伸，`AGENTS.md`「What a launch sends」要同步更新。
- **派工**：`agents:dispatch` 遇到隊長時：
  - 檢查 master 是「可接任務」狀態（session 存活，activity = waiting/input）。
  - 附件放進 master 工作資料夾的 `attachments/`。
  - 用 `mailbox.deliver(masterId, …)` 送進一段固定格式的任務文字：`<vibeflow from="agent-page">` 標頭，加上標題、描述、專案路徑、base branch、附件路徑。沿用 mailbox 的規則：不打斷權限對話、等使用者停止打字。
- **slave 上限**：`vibeflow:startTask` 與 `createTaskFromInput(status: in_progress)` 在卡片的 master 是隊長時，計算旗下所有 In Progress 的 slave 數（含做完一輪在等你審的，D13），達上限就拒絕（`SLAVE_LIMIT`）。
- **名額空出**：`notifier.ts` 新增 `slot_freed`。`setBoard` 偵測到隊長旗下的 slave 離開 In Progress 時通知 master，沿用既有的批次通知與暫緩規則。
- **重開與壓縮**：「重開隊長」沿用 `vibeflow:resetTaskRun`（master 分支只清這次執行的產物，不動資料夾），再呼叫 `startBacklogTask` 等效的重新啟動；「壓縮」沿用 `chat:compact`。上下文用量取 `TaskProgress.contextTokens`。不自動重開（D14）。
- **移除**：先 `vibeflow:deleteTask(masterTaskId)`，它本來就會清掉 slave 的 `masterId`，再刪除席位。
- **狀態推導**：`agent-crew.ts` 加 `captainStatus(master, progress, running)` 與 `slaveSummary(slaves, progress)`（執行中、等你審、等權限）。造型的 5 種狀態直接對應，不用另外畫。
- **儀表板**：隊長的 token 分「協調」（master 本身）與「執行」（slave 加總）兩段，完成數算 slave。
- **造型卡**：隊長不會出現在「調整風格」的執行者清單裡。

### 6. 前端

- 頁籤：`BoardView` 加 `'agents'`，標籤「Agent」加「實驗」小標；`settings.agentCrew.enabled === false` 時不顯示，URL 指到它則退回看板。
- 新元件放在 `renderer/components/agent-crew/`：
  - `agent-crew-view.tsx`：頁面骨架。上方是標題、造型選單、新增按鈕；中間是場景（席位）；側邊或下方是儀表板，依設計稿決定。
  - `seat-avatar.tsx`：形象圖片、動畫和狀態標籤。
  - `seat-detail.tsx`：點擊席位後的側欄。
  - `seat-dialog.tsx`：新增與編輯席位。
  - `dispatch-dialog.tsx`：重用 `task-form-layout`、`project-folder-picker`、`task-effort-slider`。
  - `crew-dashboard.tsx`：widget 目錄，用固定的 4 種 widget 對應造型的選擇。
  - `skin-menu.tsx`：切換造型、還原預設、「編輯圖片」、顯示造型無效的提示。
  - `skin-editor.tsx`：形象變體 × 狀態的圖片格與背景格，可點擊選檔、拖放、貼上。
  - `restyle-dialog.tsx`：調整風格對話框，重用附件元件。
  - `seat-dialog.tsx` 的形象選擇列加「上傳圖片」格；最上方加類型選擇（工作者／隊長），選隊長時多出 slave 上限欄位。
  - 隊長的席位卡片多顯示：slave 摘要、上下文用量，以及「壓縮」「重開隊長」選單。
- `renderer/lib/use-agent-skin.ts`：抓取並快取目前造型，監聽 `skins:changed` 與 `state:changed`。
- 設定對話框加一個開關：「Agent 協作頁（實驗）」。

### 7. 設計審閱關卡（使用者要求，2026-12-13）

Plan 確認後、任何 renderer 實作前，先產出**設計稿**（可互動的靜態頁面）供使用者審閱，內容：

1. 預設造型的完整頁面（多個席位涵蓋 5 種狀態＋儀表板）。
2. 同一頁套用另一個題材的造型（示範可替換的範圍：形象、文案、配色、場景、版面、儀表板組成），以及造型**不能**改動的部分。
3. 空狀態（沒有任何席位）。
4. 新增席位對話框、派工對話框、席位詳情側欄。
5. 造型無效時的提示。
6. 編輯圖片面板（上傳、錯誤、背景）與「請 Agent 調整風格」對話框、看板上的造型卡（D7、D8）。
7. 隊長的席位卡片（master 狀態、slave 摘要、上下文用量、壓縮／重開），以及「x / 上限」的同時任務顯示與新增對話框的類型、上限欄位（D12–D15）。

設計稿確認後才進入 Phase 3；確認結果與修改點記錄回本文件。

- 設計稿（2026-12-13 使用者確認，無修改點）：<https://claude.ai/artifact/8RRSfw6MF7NtYuVqsHqZLn>，涵蓋上列 1–7 的內容。Core 的 Phase 1–2 與 UI 無關，可在設計審閱期間先做。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
|---|---|---|
| `packages/core/src/store.ts` | `AgentSeat`、`VibeFlowState.agents`、`Task.agentId`、`AppSettings.agentCrew` | AC-2、AC-12 |
| `packages/core/src/agent-crew.ts`（新增） | 無 import 的純函式：席位驗證規則、`seatStatus`、`crewDashboard` | AC-1、AC-4、AC-5、AC-7 |
| `packages/core/src/skins.ts`（新增） | schema、`validateSkinDir`、`loadActiveSkin`、`initSkin`、`DEFAULT_SKIN`、對比度計算 | AC-8、AC-9、AC-10 |
| `packages/core/src/store.ts`（續）、`packages/core/src/tasks.ts`、`packages/cli/src/task-command.ts` | `role: 'skin'`、`skinName`、`isRepolessTask`，以及 19 個呼叫點的分類 | AC-15 |
| `packages/core/src/notifier.ts` | `slot_freed` 通知 | AC-18 |
| `packages/core/src/launch.ts` | `captainSystemPrompt()`；`skinSystemPrompt()`，與 `skin schema` 共用同一份文字 | AC-15 |
| `packages/core/src/service.ts` | handler：`skins:uploadAsset`／`skins:fork`／`skins:rename`／`skins:clearSlot`／`skins:removeAvatar`／`agents:restyle`；`agents:create`／`agents:update`／`agents:remove`／`agents:dispatch`、`skins:list`／`skins:getActive`／`skins:apply`；抽出 `startBacklogTask`；監看 skins 目錄 | AC-2、AC-3、AC-6、AC-8 |
| `packages/core/src/client.ts` | 對應方法與 `onSkinsChanged` | 同上 |
| `packages/core/IPC_API_MAP.md` | 新 channel | 工程品質 |
| `packages/cli/src/skin-command.ts`（新增）、`packages/cli/src/main.ts` | `vibeflow skin …` 子命令與 USAGE | AC-8、AC-9 |
| `packages/core/builtin-skills/agent-skin/SKILL.md`（新增） | 造型格式說明 | AC-8 |
| `packages/tui/src/index.ts` | 確認忽略新欄位；必要時不顯示 `agentId` | AC-12 |
| `renderer/components/ui/view-tabs.tsx`、`renderer/lib/view-persistence.ts` | 新頁籤與 URL 保存 | AC-1 |
| `renderer/pages/home.tsx` | 掛載新頁、傳 board／progress、開關頁籤 | AC-1 |
| `renderer/components/agent-crew/*`（新增） | 見方案 6 | AC-1–AC-11、AC-13–AC-15 |
| `renderer/components/kanban-board.tsx`、`task-workspace-panel.tsx` | 造型卡的「造型」標籤，並隱藏 git 分頁 | AC-15 |
| `renderer/lib/api.ts`、`renderer/lib/use-agent-skin.ts`（新增） | 包裝與造型 hook | AC-8 |
| `renderer/components/settings-dialog.tsx` | 實驗開關 | AC-1 |
| `test/core-boundary.test.mjs` | `RENDERER_SAFE` 加 `agent-crew.ts` | 工程品質 |
| `test/agent-crew.test.mjs`、`test/skins.test.mjs`、`test/skin-command.test.mjs`（新增）；`test/service.test.mjs` | 見驗證計畫 | AC-2–AC-10、AC-12 |
| `e2e/web.e2e.mjs` | 席位、派工、造型套用流程 | AC-1、AC-3、AC-5、AC-8 |
| `AGENTS.md`、`docs/README.md`、`test/README.md` | 架構說明、索引、測試對照 | 工程品質 |

## 實作順序

0. ~~**設計稿 → 使用者審閱**~~（2026-12-13 已確認，見方案 7）。
1. **Core：席位與派工**。store 欄位、`agent-crew.ts`、handler、`startBacklogTask` 抽取、`client.ts`。驗證：`test/agent-crew.test.mjs` 狀態表逐列覆蓋；`service.test.mjs` 用假 backend 測派工、忙碌拒絕、啟動失敗後席位回到閒置、移除後卡片保留。
2. **Core：造型與 CLI**。`skins.ts`、`skin-command.ts`、skins 目錄監看、`skins:*` handler、內建 skill。驗證：`test/skins.test.mjs` 涵蓋合法造型、各類非法造型（未知欄位、外部 URL、`../` 逃逸、symlink、超大檔、副檔名與內容不符、SVG 內含 script 仍只能經 `<img>` 呈現）、對比不足的退回；CLI 測 `init` 的骨架能通過 `validate`、`apply` 會拒絕無效造型。
2a. **Core：上傳與造型卡**。`skins:uploadAsset`／`fork`／`clearSlot`／`removeAvatar`、`role: 'skin'`、`isRepolessTask` 分類、`agents:restyle`。驗證：上傳的合法、非法、回滾案例；造型卡不建 branch、不刪資料夾、prompt 內容正確，用 `service.test.mjs` 搭配假 backend。19 個呼叫點的分類列在實作紀錄裡。
2b. **Core：隊長**。`kind: 'captain'`、建立與啟動 master、`captainSystemPrompt`、送任務進 master、`SLAVE_LIMIT`、`slot_freed`、重開、移除，以及 `captainStatus`／`slaveSummary`。驗證：`service.test.mjs` 用假 backend 測建立、派工送進 mailbox、上限拒絕、空出名額的通知、重開後 slave 不受影響、移除後 slave 保留；`agent-crew.test.mjs` 涵蓋隊長狀態表。
3. **Renderer：頁面**（設計稿確認後）。頁籤、頁面、對話框、儀表板、造型 hook、設定開關。驗證：兩份 `tsc`、`ui-consistency`、`build:web`。
4. **E2E 與文件**。`web.e2e.mjs` 新流程；`AGENTS.md`、`IPC_API_MAP.md`、`docs/README.md`、`test/README.md`。
5. **完整驗證**。依 Definition of Done 跑全部檢查，在實際 Web UI 手動走過 AC，並用兩種題材的造型截圖存證。

## 風險與依賴

- **Agent 不知道造型格式**：Library 不投遞，所以靠 `vibeflow skin schema` 和 `GUIDE.md` 讓任何 agent 都能自行發現；SKILL.md 是輔助。實作後實際讓一張卡片的 agent 只憑一句指示去換造型，驗證這條路可行。
- **大型造型拖慢 WebSocket**：上限 5 MB，以 data URL 一次傳送；只在切換或檔案變更時重抓，並由前端快取。
- **`fs.watch` 遞迴監看的平台差異**：Node 20 以上在 Windows、macOS、Linux 都支援 `recursive`。若在某平台失效，退回只監看 `skin.json` 加上手動重新整理按鈕。
- **SVG 安全性**：只走 `<img>`，絕不 inline；測試要鎖住這一點，在 `ui-consistency` 加規則禁止 `agent-crew/` 使用 `dangerouslySetInnerHTML`。
- **session 存活資訊**：renderer 可能還沒有 running 清單（見方案 2），Phase 1 先確認，需要時補一個查詢。
- **隊長的行為不夠穩定**：master 會不會照提示詞排隊、照格式回報，取決於模型；上限由系統強制，但「怎麼拆任務」無法強制。第一版接受這一點，實際操作時記錄觀察結果。
- **成本**：隊長每個任務多一層協調。儀表板把「協調」token 分開顯示，讓使用者看得到這筆成本。
- **`isRepolessTask` 分類出錯**：分錯的話，造型卡可能被當成一般卡片去跑 git，或被當成 master 拿到派工權限。逐一分類並以測試鎖住，是本功能風險最高的部分。
- **上傳寫入時與 Agent 同時改 `skin.json`**：用「讀取 → 修改 → 驗證 → 原子寫入（寫到暫存檔再 rename）」，衝突時以後寫的為準。上傳只改它自己那一格的路徑，盡量縮小影響範圍。
- **舊版程式讀新 store**：新欄位都是可選，舊版忽略；不需要 release note 以外的處理。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
|---|---|---|
| Core 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| Renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元與 service 測試 | `npm test`（迭代時用 `node scripts/run-tests.mjs ./test/agent-crew.test.mjs` 等） | AC-2–AC-7、AC-9、AC-10、AC-12 |
| Renderer 建置 | `npm run build:web` | 工程品質 |
| E2E | `npm run test:e2e` | AC-1、AC-3、AC-5、AC-8 |
| 實際操作 | `npm start -- --store-path <tmp> --no-open --port 47831`，在瀏覽器走過：新增席位、派工、等待、Done、移除、`vibeflow skin init/validate/apply` 兩種題材、把 `skin.json` 改壞、開啟減少動態；截圖存到 task Artifacts | AC-1–AC-11 |
| 同時任務上限 | 實際操作：工作者上限設 2，派兩張、確認第三次被擋，收尾一張後再派 | AC-20 |
| 隊長 | 實際操作：新增隊長、派一個會拆成兩張 slave 的任務、把上限設 1 觀察排隊與空出名額、重開隊長、移除隊長 | AC-16–AC-19 |
| 上傳與造型卡 | 實際操作：在預設造型下上傳、上傳不合格的檔案、新增 Agent 時上傳；按「調整風格」讓一個閒置 Agent 把造型改成另一個題材 | AC-13、AC-14、AC-15 |
| TUI 相容 | 用含席位的 store 開 `npm start -- tui --store-path <tmp>` | AC-12 |

## 待確認事項

- 無

## 實作與驗證紀錄

2026-12-13，branch `claude/agent-crew-ae916f`（Windows 11，pty 後端，Git Bash）。

### Commit

- `feat(core): agent crew seats, captains, skins and the skin CLI`（Phase 1、2、2a、2b）
- `feat(web): experimental Agent page with seats, captains and skins`（Phase 3、4）
- `fix: agent crew live-check fixes`（實際操作時找到的問題，見下）

### 自動檢查

| 檢查 | 結果 |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | 通過 |
| `npx tsc --noEmit -p renderer/tsconfig.json` | 通過 |
| `npm test` | 822 個測試：812 通過、0 失敗、10 略過（之後新增的 AC-12 測試單檔執行通過） |
| `npm run build:web` | 通過 |
| `npm run test:e2e` | 7 個測試：6 通過、1 失敗。新增的「Agent page adds a seat, dispatches to it, follows a skin and hides when switched off」通過。失敗的「board cards close gaps after completing or deleting in the workspace」（從 Done 拖回進行中按「重新執行」後卡片仍在 Done）在 main 的 13b2572（本功能之前）以同一台 Windows 機器重跑也一樣失敗，是既有問題，不在本功能範圍。 |

### 實際操作（拋棄式 store，port 47831）

本機的 Claude CLI 沒有登入（「Login expired · Please run /login」），卡片裡的 Codex 用的是 Library 的 `CODEX_HOME`，也沒有登入；依規定不代為登入。所以 **agent 真正跑完一回合的行為都無法實測**，下表標「受阻」的只有單元／service 測試覆蓋。

| AC | 結果 | 說明 |
|---|---|---|
| AC-1 | 通過 | 「Agent（實驗）」分頁出現、頁面載入；關掉開關後分頁消失由 e2e 驗證。 |
| AC-2 | 通過 | 從 UI 新增「阿明」（claude／haiku，上限 2，專案 live-proj）；重名回 `INVALID_NAME`。12 個上限只在單元測試。 |
| AC-3 | 通過 | 派工對話框預填專案、模型、base；卡片進進行中、branch `feature/say-hello`、worktree 在 workstation 下，席位轉工作中 1/2。 |
| AC-4 | 部分 | 卡片一回合結束後席位顯示「等待中・等你輸入」與「前往處理」，仍可派工（D15），儀表板「在等你」列出。等權限的狀態需要 agent 實際請求權限，受阻。 |
| AC-5 | 通過 | 把卡片移到 Done 後 1/2、可再派工，完成數 1。 |
| AC-6 | 通過 | 移除有進行中卡片的席位：確認文字列出影響；席位消失，卡片留在進行中、`agentId` 清空。 |
| AC-7 | 受阻 | token 累計需要真實回合；計算由單元測試覆蓋，畫面顯示 0。 |
| AC-8 | 通過 | `vibeflow skin init/validate/apply` 做了「綿羊牧場」（scatter、自訂配色與儀表板順序、動畫）與「貓咪咖啡館」（list）；apply 後頁面不需重新整理即換上，切換後沒有殘留。 |
| AC-9 | 通過 | 未知欄位、URL 背景、`../` 路徑、假 png、長度上限都在 CLI 列出路徑與原因；把已套用的 `skin.json` 改壞後，頁面退回預設造型並顯示「無法載入」橫幅與錯誤原因。 |
| AC-10 | 通過（修正後） | 惡意造型的標題 `<img src=x onerror=a()>` 與狀態名 `<b>確認移除</b>` 以純文字顯示，沒有元素被插入。**找到問題**：造型的 `unit` 會出現在「新增 {unit}」按鈕與移除確認文字裡，造型因此能改變按鈕文字。已改成固定「新增 Agent」與「不再屬於任何 Agent」，`unit` 只留在標題與空狀態的說明。 |
| AC-11 | 通過（規則檢查） | 已載入的樣式表含 `@media (prefers-reduced-motion: reduce)` 對全部 `crew-anim-*` 關掉動畫；瀏覽器面板無法模擬此偏好，未做視覺確認。 |
| AC-12 | 通過（測試） | 新增 service 測試：沒有 `agents`、`agentCrew` 的 store 開啟無誤、預設造型、可新增席位。TUI 讀含席位的 store 沒有實際開啟（需要互動終端機）。 |
| AC-13 | 通過（修正後） | 預設造型下上傳 → 建立並套用 `my-skin`，該格立刻換圖；600 KB 檔與假 png 各自顯示原因，造型不變。**找到問題**：編輯面板的縮圖全部破圖，因為 `skins:slots` 回傳的是檔案路徑。已改成回傳 data URL（D6：頁面只拿資料），並加測試。 |
| AC-14 | 通過 | 新增 Agent 時上傳圖片，產生新形象 `custom-2`，該 Agent 以此圖出現，其他 Agent 不變。 |
| AC-15 | 部分 | 「調整風格」建立造型卡（`role: 'skin'`，workDir 是 `skins/flock`），看板顯示「造型」標記。**找到問題**：在 Windows 上造型卡與隊長的 session 一啟動就結束（`bash: unexpected EOF while looking for matching '`）。原因是 Git for Windows 的 `bin\bash.exe` 把命令列截在約 8191 字元，而這兩種卡的系統提示讓啟動命令超過（實測 8724）；一般卡片和普通 master 剛好在限制以下。已改成超過 6000 字元的命令經由暫存檔交給 bash（讀取後立即刪除再 eval），並加測試；修正後兩者都能啟動到 Claude 的資料夾信任畫面。Agent 實際改造型受阻。 |
| AC-16 | 部分 | 新增隊長 → 看板出現 master 卡「隊長：…」並啟動，卡片顯示協調中、派工給隊長、開啟隊長工作區、壓縮、重開隊長。拆 slave 需要 agent 回合，受阻。 |
| AC-17、AC-18 | 受阻 | 需要 master 實際建卡；`SLAVE_LIMIT`、`slot_freed` 通知由 service 測試覆蓋。 |
| AC-19 | 部分（修正後） | 「重開隊長」以新 session 啟動 master。**找到問題**：在 Windows 移除隊長時刪 master 資料夾得到 `EPERM`（剛被結束的 agent 子程序還佔著資料夾），整個移除失敗。普通 master 卡從看板刪除也有同樣問題（既有）。已改成卡片先移除、資料夾在被釋放後於背景重試刪除；實測移除成功、資料夾數秒內消失。 |
| AC-20 | 通過 | 上限 2：派兩張後派工鈕停用並顯示原因；第三次經 bridge 得到 `SEAT_FULL`；一張移到 Done 後可再派。 |

### 其他觀察

- 頁面偶爾停在「載入中…」數秒：RPC 本身很快（`getState` 約 33 ms），主要是瀏覽器面板隱藏時被節流；另外加了 `loaded` 才掛載 Agent 頁，以及 `use-agent-skin` 在拿不到造型時重試（最多 10 次、每 500 ms）。沒有完全找到根因。
- 對話框原本用 `className` 設寬度，實際套在外層固定定位容器上，對話框因此靠左；已改用 `contentClassName`。
- 席位詳情側欄的長專案路徑會撐出水平捲軸，已加 `min-w-0`。
- e2e 的 Agent 測試原本把造型寫到自己的暫存資料夾，但 store 在同一個程序裡只建立一次（可能在更早的測試的資料夾），全部一起跑時找不到造型；改成寫到 `getStorePath()` 旁邊。

### `isMasterTask` 呼叫點分類（19 處＋額外 4 處）

改成 `isRepolessTask`（skin 卡和 master 一樣沒有 repo）：service `outcomeCommit`、`gitWorktree`、Jev scout、`resetTaskRun`、`updateTask` 的 nextProject、`terminal:start` 的 provisioning 與 cwd、`deleteTask` 刪 workspacePath；tasks.ts `provisionTaskWorktree`。另外 release.ts 兩處、pr-panel `canHavePr`、github `hasRealBranch` 也改成 repoless。

維持 `isMasterTask`（只有 master 有的行為）：notifier `canReceive`、`continuationFacts`、`updateTask` 的 masterId、projects、nightPrep、`sendMessage` 的 related 兩處、tasks.ts `assertMasterRef`、`updateTaskFromInput`、CLI task-command 的預設 masterId。

### 與 plan 的差異

- 壓縮隊長（D14）沒有用 plan 寫的 `chat:compact`，而是在 master 等輸入時經 `mailbox.userInput` 送出 `/compact`，和人按鍵走同一條路。

