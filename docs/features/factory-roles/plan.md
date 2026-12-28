# Plan：工廠分工

- 狀態：[spec.md](spec.md) 已確認，四個階段都已實作。全部放在同一個 PR，分多個 commit
- 更新日期：2026-12-28

## 現有程式碼調查

| 檔案 | 現況與可以重用的部分 |
|---|---|
| `packages/core/src/canvas.ts` | `LOOP_FOR_KIND` 只用類型選流程。`researchProblems` 依類型檢查產出，`scopeSize`、`gatePass` 已經能算範圍與關卡。`refreshBuiltins` 會補上缺少的內建流程，並更新沒人改過的流程，所以新增流程只要加進 `BUILTIN_LOOP_IDS` 並提高 `BUILTIN_REVISION`。 |
| `CanvasPlacement.nodes` | 每張任務帶著自己的步驟清單。`cloudNodes` 已經有「放進流程時改寫步驟」的先例，角色的模型設定用同一個時機套用。 |
| `canvas-engine.ts` `launchResearch`、`researchDone`、`planTurnEnded`、`resumePlan`、`bringPlanBack` | 一份規劃一個 session，key 是 `canvas_r_<id>`。等待、提醒、權限、額度、接續都已經做好，但直接讀 `Research` 上的欄位（`sessionId`、`askedAt`、`reminded`、`reopened`…）。 |
| `isCanvasKey`、`parseCanvasKey` | `canvas_r_[A-Za-z0-9-]+`，不接受底線。service、mailbox、attach 都靠它認 session。 |
| `canvas-brief.ts` | `researchPrompt` 每次都送出四種類型的格式。`nodeBrief` 把規格全文放進第一則訊息，審查也是。`scopeLines`、`criteriaContract` 已經用任務的 `note` 與 `criteria` 限定範圍，一個 story 一張任務可以直接用。 |
| `canvas-scope.ts` `scopeViolations` | 只有自動通過的小任務會檢查檔案數。「小改動」要不分誰通過都檢查。 |
| `canvas-adjusting.ts` | 換流程用 `LOOP_FOR_KIND`。小改動升級成一般流程可以沿用。 |
| `canvas-store.ts` `mutateCanvas` | 只寫回列出的頂層欄位；本案新欄位都放在 `Research`、`CanvasTask` 與 `settings` 裡。提高 `CANVAS_STATE_VERSION` 時會自動備份舊檔。 |
| `scripts/build-npm.mjs` | `builtin-skills` 用整個資料夾複製，角色照同樣方式。 |
| `canvas-command.ts` | `canvas research kind|done` 會把 host 的回應印給 agent，可以用來在回報規模後立刻給它下一步。 |
| 測試 | `test/canvas-engine.test.mjs` 的 harness 使用真的 worktree 與假 session；`test/support/canvas-fuzz.mjs` 可以加進多角色與批次；`e2e/fake-canvas-agent.mjs` 扮演規劃與步驟。 |

BMad 的調查：`skills/method` 約 0.5 MB 的方法內容，依賴 `_bmad/scripts/render_skill.py`（Jinja 樣板）、`tickets.py` 與 `uv`。能用的是文字，不是檔案本身。

## 方案與取捨

### 內容放哪裡

`packages/core/builtin-roles/`：

```
LICENSE-BMAD          原始 MIT 全文
SOURCES.md            參考的 commit，每個檔案的原始來源
analyst.md  pm.md  ux.md  architect.md  po.md  dev.md  reviewer.md
methods/              quick-spec、slicing、readiness、debug、refactor、implement、verify、review、retro
```

- 用繁體中文改寫，和現有的 prompt 一致。每個檔案不超過 6 KB，拿掉人設、選單、ticket 指令、專案設定與互動分支。
- 由 `packages/core/src/roles.ts` 讀取並組成文字；`PlatformServices.builtinRolesDir` 比照 `builtinSkillsDir`。角色 id、名稱、預設設定放在 renderer 可以用的 `canvas-roles.ts`。
- 不放進 Library：Library 的 skill 要 agent 自己決定載入，同名的使用者 skill 還會取代它。角色方法必須每次都送到。
- 接單時只給規模的判斷規則。agent 執行 `VF canvas research route <規模>` 後，VibeFlow 把該路線的方法與格式寫進研究資料夾的 `guide.md`，指令輸出請它讀這個檔案。提示比現在短，對話壓縮後也讀得回來。無法使用 CLI 時照舊一次給全部格式。

### 資料

| 欄位 | 內容 |
|---|---|
| `Research.route` | `quick`、`standard`、`large`、`clarify`。沒有 = 升級前的規劃，或 agent 沒有回報，照「一般」處理。 |
| `Research.routeByUser`、`routeHistory` | 和 `kindByUser`、`kindHistory` 相同的做法。 |
| `Research.roles` | 大型訂單要依序經過的角色。 |
| `Research.stages` | 已經開始過的 session：`{ n, role, agent, model, effort, startedAt, endedAt, sessionId, usage, given, note }`。只有換過角色的訂單才有。 |
| `Research.handoff` | 目前的角色交出後，要交給誰、附帶什麼話。這一回合結束才換手。 |
| `Research.sendBacks` | 產品負責人退回的次數。 |
| `Research.batches` | 大型訂單的批次：`{ key, title, goal, after, criteria, researchId?, cancelled? }`。 |
| `Research.parentId`、`batchKey` | 批次自己的規劃指回訂單。 |
| `LoopNode.role` | 步驟的角色。`parseNodes` 必須一起處理，否則存檔會消失。沒有角色的步驟（升級前改過的流程）照舊執行。 |
| `CanvasSettings.roles` | 每個角色的 CLI、模型、effort、補充說明與是否啟用。 |

欄位都是選填，`CANVAS_STATE_VERSION` 升到 3 以保留舊檔。

### 規劃的多個角色

目前角色的狀態仍放在 `Research` 原本的欄位，換角色時把結果收進 `stages`，再清掉這些欄位並換新的 `sessionId`。等待、提醒、額度與接續的程式因此不用認識角色。第二個之後的 session key 是 `canvas_r_<id>_<n>`，第一個維持 `canvas_r_<id>`。id 不含底線，所以可以無歧義地解析。所有呼叫 `researchSessionKey(id)` 的地方改收 `Research`，由型別檢查找出遺漏。

放棄的做法：讓規劃也走 `LoopNode`。它看起來統一，但步驟需要 worktree、commit 與換手檢查，規劃都沒有，兩邊的例外會比共用的多。

### 批次與 story

一個 story 就是一張現有的任務，用現有的 `after`、`criteria` 與 `note`。批次只存在規劃層：`Research.batches` 記住還沒細拆的部分，`pump()` 發現等的批次都收工後，替下一批建立自己的規劃。執行引擎不用認識 story。

`ux.md`、`architecture.md` 在確認時接在任務的 `plan.md` 後面，所以每個步驟、雲端與「追加或調整」都看得到，不用新增讀取的種類。

放棄的做法：

| 做法 | 放棄原因 |
|---|---|
| 一批的 story 共用分支，開一個 PR | 使用者要小的 PR |
| 每個 story 合併到整合分支（BMad 的做法） | 要處理合併、衝突與整合分支的擁有權，工廠現在沒有任何自動合併 |
| 堆疊的 PR | 上游改動後每一層都要 rebase 與 force push，夜班規則禁止 |

代價是相依的 story 要等上游合併。

### 接單

不另開 session 判斷規模。只有大型與先釐清會在回報規模後結束這個 session，因為下一個角色必須從乾淨的對話開始。

### 成本

| 規模 | 規劃的 session 數 | 執行的 session 數（沒有退回） |
|---|---|---|
| 小改動 | 1（同現在，產出較少） | 3：實作、驗收、開 PR |
| 一般 | 1（同現在） | 同現在 |
| 大型 | 3 到 5，之後每批 1 | 每個 story 和一般任務相同 |

大型訂單的用量明顯增加，所以第一次一定等使用者確認，並在確認畫面列出批次與 story 數。

## 實作階段

每一段都能單獨運作，並各自更新 `docs/feature-map.md`、`docs/cli-reference.md`、`IPC_API_MAP.md` 與手機的顯示。

### 1. 角色內容與執行步驟的方法

- 角色資料夾、授權、`roles.ts`、`npm` 打包；流程設定的「角色」。
- `LoopNode.role` 與方法文字；兩段式審查改成只給規格路徑，審查 session 要能讀任務資料夾。
- 一般路線的規劃套用產品經理或開發者的方法。
- 驗收：AC-1、AC-14、AC-16、AC-18、AC-19。

### 2. 規模與「小改動」

- `research route` 指令、handler、規模的紀錄與輸入框選項；`builtin:quick` 流程。
- 小改動的產出檢查、升級，以及開 PR 前的範圍複查。
- 驗收：AC-2、AC-3、AC-4。

### 3. 先釐清與多角色規劃

- `stages`、換手、退回、文件唯讀檢查、角色時間軸、決定卡。大型訂單先產出一批。
- 驗收：AC-5 至 AC-9、AC-13、AC-15、AC-17。

### 4. 批次

- 批次的格式與檢查、共用決策隨任務交付、批次清單。
- 下一批自動細拆、取消與直接開始、共用決策的變更交給之後的批次。
- 驗收：AC-10、AC-11、AC-12、AC-20。

## 風險

| 風險 | 處理 |
|---|---|
| 換角色時，前一個 session 晚到的事件被算在新角色上 | key 帶序號，事件先比對目前的 key。模糊測試加入換手期間的延遲事件、重啟與刪除。 |
| 規模判斷不準 | 選小的那個，並由程式用範圍複核。上線後先看 20 張訂單的升級比例。 |
| 方法文字變長，agent 反而忽略工廠的規定 | 每個角色 6 KB 上限；工廠的規定放在最後；用同一組需求比較加入前後的結果。 |
| 改寫後失去原意 | `SOURCES.md` 逐檔對照，每段發布前由沒看過改寫過程的 agent 比對。 |
| 大型訂單的文件前後不一致 | 產品負責人的獨立檢查；ID 對應（需求、story、驗收條件）由程式檢查，不靠 agent。 |
| 使用者改過內建流程，拿不到新方法 | 沿用「恢復內建」。流程設定標示有新版內容。 |

## 驗證

1. 每段先寫會失敗的測試：`canvas.test.mjs`（純函式）、`canvas-engine.test.mjs`（換角色與批次）、`canvas-fuzz.test.mjs`（多角色的不變條件）、`canvas-cli.test.mjs`、`library-builtins` 之外新增 `canvas-roles.test.mjs`（檔案大小、來源對照、授權存在、沒有 `uv` 或 `_bmad` 字樣）。
2. `AGENTS.md` 的 Definition of Done，加上打包後的 `vibeflow doctor`。
3. 拋棄式 store 加假 agent 走過 spec 的每一張表。
4. 真的 Claude：小改動、一般、大型各一張，記錄時間、用量與停下次數，和現在的流程比較。這一項需要使用者的帳號與額度，由使用者執行或同意後執行。

## 實作與驗證紀錄

四個階段各一個 commit，都已完成。和原本計畫不同的地方：

- 規模的判斷規則直接寫在 `canvas-brief.ts`（`SIZING`），沒有另外的 `sizing.md`。
- 角色與批次的規則放在 `canvas-stages.ts`，畫面、手機與引擎共用同一份。
- 做任務時發現共用決策不成立，寫在步驟報告的「共用決策的變更」；細拆時發現的寫在那一批的規格。兩者都收進下一批的 `previous.md`。
- 批次的規劃或任務被刪除後不會自動重來，側邊欄顯示原因並提供「直接開始」。

驗證方式：

- `test/canvas-roles.test.mjs` 對應驗收條件；`test/support/canvas-fuzz.mjs` 加入規模、角色、退回與批次。
- 端對端測試以假 agent 走過小改動、大型分兩批與第二批自動細拆，並檢查 375、768、1440 px 沒有水平捲動；手機回答產品經理的提問並確認大型規劃。
- 打包後安裝 tarball，`vibeflow doctor` 正常，套件內含角色與授權檔。

還沒做：用真的 Claude 各跑一張小改動、一般與大型，和原本的流程比較時間、用量與停下次數。這需要使用者的帳號與額度。

模糊測試另外遇到四個很少發生、在本案之前的程式碼也會重現的問題（種子 10002、20062、50242、60051），不在這個 PR 處理。
