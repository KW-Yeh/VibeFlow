# Plan：工廠優先

- 對應 Spec：[spec.md](./spec.md)
- 狀態：已合併到 `main`，隨 5.10.1 發布
- 更新日期：2026-12-25
- 分支：`feat/factory-first`，從 `origin/main`（v5.9.0）開出

## 現有程式碼調查

| 檔案 | 事實 |
|---|---|
| `canvas-engine.ts` 的 `onResearchActivity` | 只處理「重新打開」的規劃與已回報的規劃。第一次規劃停下時什麼都不做。 |
| `canvas-engine.ts` 的 `continueResearch` | session 還在而且沒有附文字時，只改狀態，沒有告訴 agent 任何事。 |
| `service.ts` 的 `startSession` | 沒有傳 `onExit`，agent 自己結束時引擎不知道。pty 只在非主動結束時呼叫；tmux 連主動結束也會呼叫，所以引擎要用狀態判斷。 |
| `launch.ts` 的 `claudeResumeOrFresh` | 找不到對話檔時改開新的，但第一則訊息只有接續的那一句。引擎要先確認有對話檔才接續。 |
| `complete()` | 換手檢查沒過就等使用者，只有鎖定檔案會退回。「重試」只重新檢查，沒有告訴 agent。 |
| `deps.pushProblem` | 已經能判斷沒有 remote、沒有登入、沒有權限，只有入夜檢查在用。 |
| `progress:update` | 已經包含工廠的 session，`taskId` 就是 session 金鑰。 |
| `RangeDiffContent` | 已完成任務的 diff 檢視器，吃 `RangeDiff`，可以多一種來源。 |
| `ArtifactsContent` | 看板的產出檢視器，綁定看板的 API，抽出來就能共用。 |
| `stoppedDeps` | 相依的任務不存在時視為被刪除，所以刪除已完成的任務要先從別人的 `after` 拿掉。 |

## 資料

都是既有陣列裡的選填欄位，讀取時當成沒有就好，不升 `CANVAS_STATE_VERSION`。

| 欄位 | 內容 |
|---|---|
| `Research.waiting.kind`、`message`、`request` | 規劃為什麼停下、agent 的回覆、權限請求 |
| `Research.askedAt`、`reminded`、`reopened`、`usage`、`attachments` | 最後一次交代 agent 的時間、提醒過、自動接續次數、確認後保留的用量、附件檔名 |
| `NodeRun.fixes`、`reminded`、`firstReply`、`reopened` | 退回補做的次數、提醒過、提醒前的回覆、自動接續次數 |
| `CanvasTask.parked` | 停止時的流程位置 |
| `CanvasTask.attachments` | 附件檔名，檔案在 `canvas/tasks/<id>/attachments/` |
| `CanvasPlacement.prEvent` | 接手 PR 時要立刻處理的文字 |
| `CanvasPlacement.handoffDirty` | 上一次換手（步驟完成，或使用者送出下一步）時還沒 commit 的檔案，不算在後面的步驟身上 |
| `WaitKind` 新增 `pr_blocked` | 進入「開 PR」時已知開不了 |

動作（`DecideAction`）新增 `go_on`（接著做）、`fix`（請 agent 修正）、`finish`（不開 PR，直接收工）。

## 分工

互相獨立的部分平行進行，不同時改同一個檔案。

| 編號 | 內容 | 主要檔案 | 對應 |
|---|---|---|---|
| A | 引擎、規則、handler、手機接口 | `canvas.ts`、`canvas-engine.ts`、`canvas-adjusting.ts`、`canvas-brief.ts`、`canvas-checks.ts`、`factory-view.ts`、`service.ts`、`client.ts`、`remote/*` | AC-4 至 AC-6、AC-9 至 AC-19、AC-22、AC-23、AC-31 |
| B | 預設入口與交給工廠 | `home.tsx`、`view-persistence.ts`、`view-tabs.tsx`、`app-header-actions.tsx`、`shortcuts.ts`、`inbox-view.tsx`、`github-view.tsx`、`jira-panel.tsx`、`edit-task-dialog.tsx` | AC-1 至 AC-3、AC-29、AC-30 |
| C | 工廠畫面 | `renderer/components/canvas/*`、`canvas-view.ts`、`use-canvas.ts` | AC-7、AC-8、AC-11、AC-20 至 AC-28 |
| D | 手機 App | `packages/mobile/src/*` | AC-31 |
| E | 單元測試、E2E、實機走查、文件 | `test/*`、`e2e/*`、`docs/*` | 全部 |

## 選擇的做法

| 決定 | 理由 | 沒有採用 |
|---|---|---|
| 規劃的停下用跟任務一樣的「問題＋選項」形狀 | 同一個決定卡元件、同一個手機接口 | 另外做一套規劃專用的卡片 |
| 是不是在問問題，看回覆結尾有沒有問號或請求的語句 | 判斷錯只會多一次提醒，或照舊等使用者，不會漏掉 | 請模型判斷，會多花時間與額度 |
| 提醒前的回覆保留下來，和後來的回覆一起顯示 | 第二次回覆常常只寫「如上」 | 只留最後一則 |
| session 結束由 `onExit` 通知，再加每 15 秒一次的檢查 | tmux 在 host 重開後沒有附著的 client，收不到 `onExit` | 只靠其中一種 |
| 沒有動靜用時間判斷，當成看不到內容的對話框 | 信任與登入畫面沒有 transcript 也沒有 hook，內容也不能替使用者回答 | 解析終端機畫面的文字，會隨 CLI 版本改變 |
| session 結束後等 3 秒才判斷 | 電腦關機時 agent 會比 host 先結束，立刻記成中斷的話，開機後全部停下等人，不會自動接續 | 立刻判斷 |
| 改動算誰的，用「什麼時候改的」加檔案內容判斷：agent 停下時記下 worktree（`left`），再開始前比對，差異算使用者的（`theirs`） | 鎖定檔案的檢查會自動要 agent 還原，算錯就會改掉使用者的內容。記內容而不只記檔名，agent 之後再改同一個檔案就算 agent 的 | 每個入口各自記一次換手。模糊測試找到 5 個漏掉的入口，而且停止再接著做會放行 agent 的改動 |
| 建立 worktree 失敗時，只收回這次自己建立的資料夾與分支 | 原本就在的 worktree 可能有別人沒 commit 的內容 | 失敗就強制移除同名資料夾 |
| 移除 `canvas:task:unplace` | 沒有按鈕會呼叫，而且檢查與移除之間 agent 可能剛好 commit | 補上鎖 |
| 自動接續只在 host 重開後與夜班 | 使用者可能是自己在 Terminal 結束 agent，馬上重開會跟人對抗 | 任何時候都自動重開 |
| 停止保留 `parked`，狀態仍是 `confirmed` | 相依判斷、夜班、改流程都看 `placement`，語意不變 | 新增一種任務狀態 |
| 等待數量放在模組層的 store，用 `useSyncExternalStore` 讀 | 頁籤與標題要用，但 `HomePage` 不該因為工廠每次變動而重畫 | 把狀態提升到 `HomePage` |
| 收件匣交給工廠只預填輸入框 | 使用者看過內容才送出，也能補充 | 直接送出 |
| 交給工廠時，原本的草稿先收起來 | 接在後面會把兩件工作規劃成一件，PR 連結也會因為不在開頭而失效 | 接在現有文字後面 |
| 使用者對規格的修改放在模組層，卡片與側邊欄共用 | 兩邊會同時出現在畫面上，各自保存時，從一邊確認會丟掉另一邊的修改 | 各元件自己保存 |
| 自動重試的次數只在使用者操作後歸零 | agent 自己醒來也會變成「執行中」，夜間沒有人能停下重複的補做 | 一恢復執行就歸零 |

## 驗證

1. 每個引擎行為先寫會失敗的測試，再實作（`test/canvas-autonomy.test.mjs`、`test/canvas-engine.test.mjs`、`test/canvas-view.test.mjs`、`test/canvas-service.test.mjs`、`test/remote-gateway.test.mjs`）。
2. 型別、`npm test`、`npm run build:web`、`npm run test:e2e`。
3. 實機走查：拋棄式 store 加假 agent，重走 spec 的每一張表；包含強制結束 host 後重開，以及 375、768、1024、1440 px。
4. 沒看過這段程式碼的 agent 獨立審查 diff。

## 驗證紀錄（2026-12-25）

自動測試，都在 Windows 上跑：

- `npm test`：1361 項，1349 過、12 略過、0 失敗。其中 `canvas-checks.test.mjs` 是改用新參數後單獨重跑的結果。
- `npm run test:e2e`：16 項全過（網頁 14、手機 2）。工廠主流程的案例單獨跑要 145 至 156 秒，v5.9.0 也是 145 秒，離原本 180 秒的上限太近，所以放寬到 300 秒。
- 三份 `tsc` 與 `npm run build:web`、`build:mobile` 都沒有錯誤。

用拋棄式 store、三個專案資料夾與假 agent 實際走過：

- 5.9.0 寫出的 store 直接給新版接手：兩份原本卡住、畫面沒有提示的規劃自己接回並完成。
- 強制結束 host 後重開：執行中的 3 個步驟與 1 份規劃接回同一個對話，執行次數不變；沒有留下孤兒行程。
- agent 中途當掉：從啟動算起 7.6 秒出現「session 中斷了」，其中約 3 秒是刻意等待；按「繼續規劃」後完成。
- agent 停在信任畫面：約 95 至 105 秒後請使用者到終端機處理，回答後自動恢復。
- 三張任務互相等待：畫面指出是哪幾張，卡片與側邊欄的確認按鈕都停用，取消一個後恢復。
- 一直留著沒 commit 的中文檔名：退回補做兩次後停下，卡片顯示原本的檔名；略過後，後面的唯讀步驟沒有被怪罪；不開 PR 直接收工後 worktree 保留，列上與側邊欄都有標示，diff 打得開。
- 忘記 commit、忘記回報的步驟都自己補好，沒有打擾使用者。
- 決定卡回覆、逐題改答案、不開 PR 直接收工、產出、搜尋、快捷鍵、停止後接著做、附件、初始化 Git。
- 375、768、1024、1440 px 沒有水平捲動。

審查：引擎與畫面各由一個沒看過這段程式的 agent 獨立審查，之後又重讀一次引擎的 diff。成立的問題都已修正並補測試。會讓使用者有損失的有三個：

- 全自動關卡可能建立兩份任務。確認時會讀用量，讀到的新紀錄又觸發一次確認。
- git 讀不到狀態時被當成乾淨，刪除任務或移出流程會丟掉還沒 commit 的內容。
- 使用者停下任務、自己修好被鎖定的測試，再接著做或排進夜班，agent 會被自動要求還原。

### 模糊測試

`test/support/canvas-fuzz.mjs` 用固定種子隨機混合使用者、agent、PR、重啟與各種失敗，在記憶體裡的 Git 與真的引擎上執行，並檢查 10 類不能發生的事。`npm test` 只跑 40 組（約 2 秒）。要多跑一些：

```
node --experimental-strip-types test/support/canvas-fuzz.mjs --seeds 1-2000 --steps 10-130
node --experimental-strip-types test/support/canvas-fuzz.mjs --seeds 42 --steps 10-130 --shrink
```

第一輪由 subagent 執行，約 95,000 組引擎操作、54,700 次 handler 與手機指令、87,000 次解析、1,100 次頁面點擊，回報 22 項。全部重現並處理，正式測試在 `test/canvas-races.test.mjs`。重讀時另外找到一項最嚴重的：PR 的分支還在別的 worktree 時再交辦一次，那裡沒 commit 的內容會被刪掉，看板卡片的 worktree 也會。

修正後又跑了約 27,000 組。最後兩輪各 1,400 組：一輪沒有發現，一輪剩兩個沒有處理的：

- tmux 上，評估調整的 session 重新接回後停在登入畫面，又剛好重啟 VibeFlow，不會提醒。
- Git 讀取失敗後的一個內部記號沒有清掉，下次檢查時會補上，沒有看得到的影響。

## 還沒驗證

- **電腦關機的順序**：agent 比 host 先結束時應該由下次開機接續，只用測試模擬過，沒有真的關機。
- **真的 Claude 與 Codex**：收到「還缺什麼」「接著做」後的實際反應、一路跑到 Draft PR、夜班跑一整晚。全新的資料夾會跳出信任提示，這個提示要由使用者決定，所以沒有代為執行。
- **tmux**：session 比 host 活得久時的接續與結束偵測只用假的 session 測過，這次的實機走查都在 Windows 的 pty 上。
- **手機實機**：e2e 走過手機瀏覽器的流程，規劃的提問與中斷只用單元測試確認按鈕與指令。
