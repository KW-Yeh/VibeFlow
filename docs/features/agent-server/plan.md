# Plan：Agent Server

規格：[spec.md](spec.md)。七段都已實作；沒有驗證到的部分見「已知限制」。

## 套件與邊界

```
packages/agent-server/src/
  types.ts, words.ts  型別與畫面用字；client.ts：前端 API（三個都可以給瀏覽器用）
  server.ts           createAgentServer(deps)：handler 表、觸發、送工作單、啟動與關閉
  engine.ts           目標、對話與聊天室的狀態，每一次執行，重啟後的接手
  store.ts            state.json 與每個 thread 一份的 JSONL
  queue.ts, triggers.ts, permissions.ts, input.ts   純函式：下一個做誰、cron、允許的範圍、檢查輸入
  verify.ts, review.ts, memory.ts   檢查條件、做完後的回顧、記憶與版本
  processes.ts        找出並結束一次執行留下的程序
  files.ts, shared.ts 工作資料夾與聊天室共用的檔案
  scope.ts            agent 可以使用的資料夾裡有哪些專案、工作單是給哪一個
  prompts.ts          給 agent、驗證者、回顧者的文字
  from-habitat.ts     搬移棲地原本的 agent
  executors/          claude.ts、codex.ts、lines.ts
packages/cli/src/
  agent-host.ts       把 Server 接上 core；agent-phone.ts：手機看得到與能做的事
  agent-command.ts    vibeflow agent …；autostart.ts：開機自動啟動
renderer/components/habitat/   goal-panel、automation-panel、agent-panel …；lib/agent-view.ts、lib/use-agents.ts
```

- `agent-server` 只能 import core 裡列在清單上的模組（`json-store`、`effort`、`heartbeat`，其他由主程式傳入）。core 不 import `agent-server`。用 `test/agent-server-boundary.test.mjs` 檢查，做法同 `core-boundary`。
- `packages/cli/src/host.ts` 是接線的地方，像現在接 `createRemote`：把 handler 併入表中、共用 `EventBus`、提供 `FactoryPort`、通知與防止睡眠。
- handler 名稱用 `agentServer:*`；參數一律檢查，只收 id。更新 `IPC_API_MAP.md`。
- 套件一樣只用可直接移除型別的 TypeScript，並加入 `build:npm`。

## 資料

```
<store>/agent-server/
  state.json                 agent、thread、goal、run、佇列、排程、webhook（密鑰只存雜湊）
  events/<threadId>.jsonl    { seq, at, type, runId?, … }
  outputs/<threadId>/        長的工具輸出
  agents/<id>/MEMORY.md      與 history/
  USER.md                    與 history/
  goals/<id>/work/           目標的工作資料夾；goal.md、report.md 在外層
  shared/<threadId>/         聊天室共用資料夾
```

寫入順序：先原子寫入 `state.json`（含 fsync），裡面的 `outbox` 帶著這次要新增的事件，再把事件附加到 JSONL。中途結束時，啟動後把 `outbox` 裡還沒寫進去的補上，序號已經有的略過，所以狀態與事件不會對不上。工具輸出這類細節只附加到 JSONL。最後一行不完整就截掉，中間有壞行則停用該 thread 並回報，不猜內容。資料夾權限 0700。

### 狀態

```
goal: draft → queued → running → verifying → done
                 ↑         │  ↑        │
                 └─ waiting ┘  └────────┘ 沒通過
      任何未結束的狀態 → stopped；到上限 → incomplete（提高上限可回到 queued）
waiting 的原因：question │ permission │ quota │ time │ factory │ error
```

只有 `engine.ts` 能改目標的狀態，每次轉換都有對應的事件。

## 執行者介面

```ts
interface Executor {
  start(options: TurnOptions, on: (e: TurnEvent) => void): Turn   // 一個 step = 一個程序
}
interface Turn {
  done: Promise<TurnResult>                       // done │ interrupted │ quota │ error
  steer(id: string, text: string): Promise<boolean>   // false = 改成排隊
  answer(requestId: string, decision: 'once' | 'goal' | 'deny'): boolean
  interrupt(): void
}
```

| | Claude | Codex |
|---|---|---|
| 啟動 | `claude -p --input-format stream-json --output-format stream-json --verbose --replay-user-messages` | `codex app-server --listen stdio://`，初始化後 `thread/start` |
| 接續 | `--resume <id>` | `thread/resume` |
| 插話 | stdin 再寫一則 user 訊息，以重播的訊息確認已讀 | `turn/steer`（要帶目前的 turn id） |
| 中斷 | 控制訊息 `interrupt`，指令會跟著停 | `turn/interrupt`，**但指令會繼續跑**，所以接著結束程序並清理 |
| 權限 | `--permission-prompt-tool stdio` 的 `can_use_tool` 請求 | `item/*/requestApproval` |
| 驗證者 | `--tools Read,Glob,Grep --json-schema …` | `sandbox: read-only`、`outputSchema` |

- 一個 step 一個 CLI 程序，做完就結束。清理不能靠程序群組：Claude 把每個指令放進自己的群組，整組結束後指令還活著（已實測）。改用兩個線索一起找：每個 CLI 帶一個只屬於這次執行的環境變數，子程序都會繼承；再加上從 CLI 的 pid 往下的程序樹。清理前比對 pid 與啟動時間，不符就不碰。
- Linux 從 `/proc/*/environ` 找標記，macOS 用 `ps -E`，Windows 沒有標記可查，只靠父子關係。macOS 與 Windows 還沒實測。
- 每個 step 結束都清一次，所以 agent 在背景啟動的程式不會留到下一步。
- Claude 的系統提示與設定寫進暫存檔，用 `--append-system-prompt-file` 與 `--settings <檔案>` 傳入，做完就刪。Windows 的 `claude.cmd` 經過 cmd.exe，命令列遇到換行就會被截斷，也有長度上限。
- 看到不認得的事件就記下類型並略過；缺少 `end` 或格式不符則視為執行者錯誤，重試一次後變成「等你」。

### 回報指令

agent 用 `vibeflow agent report <continue|done|ask|wait>`、`plan`、`handoff` 回報，兩家 CLI 用同一套，做法沿用 `vibeflow canvas`。環境變數帶 run 的憑證與主程式位址。一個 step 只收一個最終回報，重送同一個不會重複生效。

### 工廠

`factory-orders.ts` 只提供 `submit` 與 `find(origin)`，Server 定時查結果。工廠的 `SubmitInput`、`Research` 與 `CanvasTask` 多一個選填的 `origin`（Server 的動作編號），重啟時才能查出是否已經送過。一張工作單可能拆成多個任務，全部結束才回報。

### 手機

`agent-phone.ts` 把目標與聊天變成手機原有的「項目」：同樣的請求、按鈕與輸入框，所以手機端只多一個分頁。每個動作都重新比對請求的編號，過期的不執行。core 不認得 Agent Server，由主程式把這一組功能（`AgentsPort`）放進手機的閘道。

## 分段

依序實作，放在同一個 PR。

| 段 | 內容 | 完成的判斷 |
|---|---|---|
| **0. 補完實驗** | 真的 Codex：接續、插話、中斷、權限、終端機接手；Claude：中斷、額度滿的事件、`ANTHROPIC_API_KEY`、中斷後的程序（含 Windows）、長時間不關的程序 | 結果寫進下面的實驗記錄；不成立的回頭改規格 |
| **1. 核心閉環** | 套件、儲存、事件、Claude 執行者、迴圈、驗證、接手、對外動作記錄、`vibeflow agent goal …`。只有一個固定的執行名額 | AC 1 至 6、20 |
| **2. 佇列與對話** | 佇列、插話、額度等待、單獨聊天與聊天室、Codex 執行者、通知 | AC 7 至 9、14、15、17 |
| **3. 棲地改接** | 資料搬移、棲地的聊天與狀態改用 Server、目標分頁、終端機接手、移除 `habitat-rooms.ts` 與 `habitat-service.ts` 裡 agent session 的部分 | AC 18、19；e2e 全過 |
| **4. 隨時觸發** | 排程、稍後再做、webhook、開機自動啟動、防止睡眠 | AC 10、11 |
| **5. 工廠與手機** | `FactoryPort` 與 `origin`、手機畫面與指令 | AC 16；手機 e2e |
| **6. 記憶與回顧** | 使用者層、版本、回顧、提案與比例統計 | AC 12、13 |

回顧放最後，因為要有足夠的執行記錄才知道該學什麼。第 1 段就要記下它需要的資料：驗證沒過的原因、使用者的糾正、記憶版本。

### 棲地資料搬移（第 3 段）

- `habitat-state.json` 的 agent 拆成兩半：角色設定（名字、CLI、個性等）到 Server，各主題的角色造型留在棲地，用同一個 id 對應。
- `MEMORY.md`、`shared/`、聊天記錄複製過去；`HabitatAgent.sessionId` 沿用，Claude 的對話接得上。Claude 依資料夾找對話，所以 agent 聊天的工作資料夾維持原本的路徑。
- 搬移前先停下還在執行的棲地 session。先複製、檢查數量與內容，最後才寫下「已搬移」；中途失敗就從頭再做，舊檔案不刪。

## 測試

- `test/agent-server-*.test.mjs`：用假的執行者、假時鐘與暫存 store。佇列、狀態轉換與上限是純函式，逐條測。
- **中斷測試**：在每個寫入點（事件後、狀態前、準備做之後、動作之後、結果之前）結束 Server 再啟動，檢查結果相同且動作不重複。
- **程序測試**：假的 CLI 啟動一個持續寫檔的子程序，強制結束主程式，確認重做前寫檔已停止。
- **協定測試**：錄下兩家 CLI 真實的事件當固定資料，測解析；`e2e/fake-claude-print.mjs` 是用同一套協定回話的假 CLI。
- `e2e/`：用假的 CLI 走過建立目標、確認條件、等你、回答、重新整理、完成。
- 用真的 Claude 跑小目標並記錄在下面。

## 實驗記錄

2026-12-29，Linux，Claude Code 2.1.358，使用小型模型，不載入使用者設定。各做一次，用來判斷做法是否可行，不代表穩定度。

| 項目 | 結果 |
|---|---|
| 執行中插話 | 可行。指令執行到一半時送出第二則訊息，指令結束後 agent 立刻讀到，跳過剩下的兩個指令，整段只有一個 `result` |
| 權限確認 | 可行。`--permission-prompt-tool stdio` 送出 `can_use_tool` 請求，用 stdin 回覆允許後繼續執行 |
| 用 `--resume` 接續 | 可行，換了程序仍記得先前的內容 |
| 指令執行到一半時 SIGKILL，再接續 | 對話接得上，agent 知道自己沒看到結果 |
| 被 SIGKILL 的 CLI 所啟動的指令 | **繼續執行到結束並寫入檔案**。所以有 D5 |
| 唯讀驗證者與 `--json-schema` | 可行。逐條回傳通過與否和證據，在 `structured_output` 欄位 |

### 第 0 段（2026-12-29）

Codex CLI 0.180.0 沒有登入，用本機的假模型端點驅動真的 `codex app-server`，所以協定與程序行為是真的，模型的反應不是。

| 項目 | 結果 |
|---|---|
| Codex 插話、接續、權限確認、`outputSchema` | 可行。`turn/steer` 的內容在指令結束後送進模型；`requestApproval` 回覆 `accept` 後繼續；換程序用 `thread/resume` 接續 |
| Codex `turn/interrupt` | 這一輪立刻結束，**但執行中的指令繼續寫檔案** |
| Codex 被 SIGKILL | 沙盒裡的指令跟著結束 |
| Codex 協定型別 | `codex app-server generate-ts` 可以產生，之後升級時用來比對 |
| Claude `interrupt` 控制訊息 | 立刻停下，指令也停；同一個程序可以繼續對話 |
| Claude 對整個程序群組送 SIGKILL | **指令還活著**；用環境變數標記找得到它的每個子程序 |
| Claude 額度 | `rate_limit_event` 帶有狀態與恢復時間。額度滿的實際事件沒有觸發過，以欄位推定 |

### 用做好的 Server（2026-12-29）

| 項目 | 結果 |
|---|---|
| 真的 Claude：建立目標、執行、驗證、報告 | 完成 |
| 執行到一半對主程式 SIGKILL 後重開 | 自動接著做完，殘留的指令先被結束 |
| 真的 Claude：插話、權限、中斷、對話遺失後重建 | 可行 |
| 真的 `codex app-server` 加假的模型端點 | 同一條流程走完 |
| 用檔案傳系統提示 | 可行 |

## 已知限制

- 沒有測：已登入的 Codex、`ANTHROPIC_API_KEY`、真的額度滿、真的 Windows 與 macOS 上的程序清理和開機自動啟動。這些目前只有用假資料的自動測試。
- Windows 沒有環境標記可查，殘留程序只靠父子關係找；CLI 被強制結束後才脫離父程序的指令可能找不到，此時目標變成「等你」。
- 雲端主機、Slack 與從網際網路進來的 webhook 不在這次範圍。

文件來源：[Claude Code headless](https://code.claude.com/docs/en/headless)、[CLI reference](https://code.claude.com/docs/en/cli-reference)、[Codex app-server](https://learn.chatgpt.com/docs/app-server)。`turn/steer`、`turn/interrupt` 與核准請求在 Codex 文件中沒有標成實驗性。
