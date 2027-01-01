# Plan：聊天室交辦

規格：[spec.md](spec.md)。依[分段](#分段)的順序實作。

## 現況（2027-01-01 讀過的程式）

| 已經有的 | 位置 | 怎麼用 |
|---|---|---|
| 聊天室的 agent 可以送工廠訂單，同一張不會送兩次 | `server.ts` 的 `handoff`，`reply` 與 `step` 都允許 | 不變 |
| 訂單結果回到送出的 thread，只交給送出的 agent | `settleOrder` | 不變 |
| 等工廠的 goal 讓出名額，結果回來後繼續 | `waitsForFactory`、`carryOn` | 直接成為多工的基礎 |
| 先決定由誰回答 | `routing.ts` | 多一個「要開始做了」的判斷 |
| 產品負責人的個性與規則 | `renderer/lib/habitat-view.ts` 的 `EXAMPLES` | 只是範本，建立後沒有留下角色，要補 |
| 切分與開工檢查的方法 | `packages/core/builtin-roles/methods/` | 改寫成給棲地用的一份 |
| 工廠目前在哪一步 | `factory-orders.ts` 只回傳 `id` 與 `settled` 文字 | 不夠顯示訂單清單，要擴充 |

## 資料

`state.json` 新增 `assignments`，讀舊檔時視為空的。`ServerState.version` 不變。

```ts
interface Assignment {
  id: string
  threadId: string
  /** The agent that split it, or VIBEFLOW. */
  by: string
  /** The person's message it began with. */
  fromSeq: number
  summary: string
  parts: Part[]
  status: 'draft' | 'running' | 'closing' | 'over' | 'replaced' | 'stopped'
  /** Higher with each change; a confirmation names the one it saw. */
  revision: number
  createdAt: number
  confirmedAt?: number
}
interface Part {
  id: string
  /** Absent once its agent was deleted. */
  agentId?: string
  title: string
  text: string
  criteria: Criterion[]
  /** The project whose code it changes; absent = no order is needed. */
  projectPath?: string
  after: string[]
  /** Set in the commit that makes the goal, so a restart never makes a second. */
  goalId?: string
  cancelled?: true
  returned?: string
  // and over, early, said: see types.ts
}
```

- `ServerAgent.role?: 'po'`，只由「建議的角色」寫入。`Room.lead?: string`；全體聊天室沒有設定頁，指定的人另存在 `settings`。
- `Goal.assignment?: { id: string; part: string }`。
- `CriterionKind` 多一個 `orders`：goal 的訂單 `outcome` 全部是 `done`。只由 Server 加在有 `projectPath` 的項目，不出現在使用者的選單。
- 新事件 `assignment`（id、狀態）。卡片內容從 snapshot 讀，所以對話裡只有一張。

## 指令與權限

- `vf-agent assign --file .assignment.json`：只在 `reply`，而且那一輪是由使用者的訊息開始、又輪到它分工時能用。檢查失敗時列出每一項問題，同一輪可以修正，最多三次。不帶 `--file` 時回答方法與成員，讓被點名的 agent 在需要時才讀，不必每次回覆都放進提示詞。
- `vf-agent report return --text <原因>`：只在屬於某個分工的 `step`，而且它的訂單都已經收工。
- `vf-agent plan --say <文字>`：負責人開始時在聊天室說一句，一個工作一次。
- `vf-agent handoff --replaces <訂單>`：重做沒做完的那一張。不寫明的話，被停止的訂單會讓 `orders` 條件永遠不通過。
- 前端：`agentServer:assignment:request|update|confirm|stop|part`。`confirm` 要帶 `revision`，不符就拒絕，避免確認到剛被換掉的內容。run 的憑證碰不到這些。
- CLI：`vibeflow agent assignment list|show|confirm|stop`。

## 分工的那一輪

- `routing.ts` 的輸出多一個 `start`。是 `true` 時忽略選出的人，改由負責分工的人回答，提示詞換成分工用的。判斷失敗時一律當成討論；「交辦」按鈕不經過它。
- 用 `@` 點名時不經過判斷，被點名的人的提示詞要寫明：使用者請你分工時用 `vf-agent assign`。
- 沒有負責人時，用不屬於任何 agent 的唯讀 session，輸出固定格式的 JSON，做法同決定由誰回答的那一步。
- 方法寫在 `packages/core/builtin-roles/methods/assigning.md`，由主程式讀出來交給 Server（`agent-server` 不能 import core 的這一塊），並在 `SOURCES.md` 加一列。

## 訂單的狀態

`FactoryPort.find` 改回傳：

```ts
{ id: string; title: string; outcome?: 'done' | 'stopped'
  items: { id: string; title: string; stage: string; waits?: true; over?: true; pr?: { url: string; number: number } }[] }
```

結束後的文字另由 `result(origin)` 讀：清單每次更新都會呼叫 `find`，不該每次都去讀報告檔。

工廠把「PR 合併」與「PR 關閉但沒合併」都記成 `done`（`canvas-engine.ts` 的 `onPrEvent`），所以任務的 `pr.over` 記下是 `merged`、`closed`，還是收工時還開著（`left`）；後兩者讓 `outcome` 變成 `stopped`。更新前就收工的任務沒有這個記錄，算 `done`。沒有開 PR 的調查，有結論就是 `done`。

`items` 是這張訂單的任務；還在規劃時只有一項，寫規劃的進度。文字沿用工廠既有的狀態用字，不另外寫一套，但拿掉執行了幾分鐘，因為沒有人會為了時間更新它。Snapshot 多 `orders`：`Effect` 加上這些欄位。`find` 查不到已結束的訂單時，用 `Effect` 存下的標題與結果。

## 分段

| 段 | 內容 | 完成的判斷 |
|---|---|---|
| **1. 看得到多張訂單**（完成） | 擴充 `FactoryPort`、snapshot 的 `orders`、「工作」分頁。「新增工作」這一段先留著 | AC 13、14、16 |
| **2. 分工與確認**（完成） | `assignments`、`vf-agent assign`、角色與負責人、檢查、分工卡、「交辦」按鈕；確認後建立 goal；拿掉「新增目標」與「把結論變成目標」 | AC 1 至 5、8 |
| **3. 執行與收尾**（完成） | 先後關係、`orders` 條件、退回、改派、進度卡、總結 | AC 6、7、9 至 12 |
| **4. 其他介面** | CLI、手機、「等你」與通知 | AC 15（完成） |

第 1 段不依賴後面，可以單獨上線。第 2、3 段的引擎一起做：先後關係和確認寫在同一次寫入裡，分開做要改兩次。

## 要改的檔案

- `packages/agent-server/src/`：`types.ts`、`engine.ts`、`server.ts`、`routing.ts`、`prompts.ts`、`verify.ts`、`words.ts`、`client.ts`、`input.ts`，新增 `assignments.ts`（檢查、先後關係、下一步做哪些；純函式）與 `splitting.ts`（確認、開始、改派、收尾）。
- `packages/core/src/factory-orders.ts`、`canvas.ts`、`canvas-engine.ts`（只記下 PR 是合併還是關閉）、`packages/cli/src/agent-host.ts`、`agent-command.ts`、`agent-phone.ts`。
- `renderer/components/habitat/`：`room-panel.tsx`、`goal-panel.tsx`、`habitat-page.tsx`、`agent-panel.tsx`，新增 `assignment-card.tsx`；`lib/agent-view.ts`、`lib/habitat-view.ts`。
- 文件：`feature-map.md` 的 04a.7、04a.9、04a.10，`IPC_API_MAP.md`、`cli-reference.md`、`code-map.md`，以及 agent-server 與 agent-habitat 規格裡「不包含 agent 之間互相派工」的說明。

## 測試

- `assignments.ts` 逐條測：繞圈、不是成員、資料夾之外、沒有條件、前提沒完成。
- 用假的執行者走過：說「開始」→ 分工 → 改一項 → 確認 → 兩張訂單 → 收工 → 總結。
- 中斷測試加在確認的每個寫入點。
- `e2e/`：分工卡修改與確認、「工作」分頁的多張訂單、窄視窗與很長的標題。
- 用真的 Claude 跑一次三個 agent 的小分工，確認產品負責人不會把同一個功能拆成前後端，並把結果記在這裡。

### 用真的 Claude 分一次的結果（2027-01-01）

一個空的小專案、三個 agent（產品負責人、一個可以改程式碼的、一個寫文件的），一次說出折扣碼、訂單列表與客服說明三件事。分了兩次，各約 25 秒，都一次通過檢查：

- 折扣碼的頁面與伺服器在同一項，沒有拆成前後端；訂單列表自成一項；客服說明等折扣碼完成。
- 沒談到的事（折扣怎麼算、怎麼認出「自己」）寫進那一項，要負責人先問，沒有自己決定。
- 第一次的內容用「A」「B」指別的項目，編號在交出後會換掉。方法改成要求寫標題，第二次就對了。

只試了分工這一步，沒有確認，所以真的 agent 送訂單、收尾總結還沒有實測過。

## 風險

| 風險 | 處理 |
|---|---|
| 把討論誤認成「開始做」 | 誤認只多一張沒確認的卡，不會執行任何事；拿不定主意時當成討論 |
| 產品負責人拆得太細，訂單互相衝突 | 方法寫明只分能單獨交付的；卡片提醒同一個專案同時改；使用者可以合併或排先後 |
| 好幾個工作同時進行，額度很快用完 | 沿用同時執行上限與每個工作的上限；卡片列出會開始幾項 |
| 相依的項目要等 PR 合併，進度看起來停住 | 卡片寫明在等哪一個 PR，並列入「等你」 |
