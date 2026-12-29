# VibeFlow｜功能地圖與驗證路徑

**範圍：** Web UI（4 個頁面與頂列入口）、TUI、CLI、手機 App。**盤點日期：** 2026-12-04（v4.20.1）。

從使用者能操作的畫面出發。每條路徑寫入口、操作與預期；後面附上相關的 spec 與元件，給設計或修改時用來找起點。設計任何畫面之前，先用這份地圖找到受影響的路徑，在 dev UI 實際走一遍，再動手。

## 怎麼用

1. 用頁面名稱或功能詞找到條目。先準備好測試環境：一個臨時 store，以及指向臨時資料夾的 `settings.workstationPath`（做法見 [AGENTS.md › Runtime verification](../AGENTS.md#runtime-verification-how-this-repo-is-tested)）。
2. 先走一條會碰到這次修改的路徑，再走一條對照路徑：空狀態、失敗、不同卡片狀態（待辦／進行中／已完成，一般卡／Master）。
3. 測完刪除所有測試用的資料夾和內容：臨時 store、臨時 repo、worktree、`tmux -L vibeflow` 裡的 `vf-<id>` session，以及 `~/Desktop` 底下這次產生的東西。

**盤點與實測分開：** 標 ✅ 的路徑在盤點當天的 dev UI 實際打開過；其他路徑是從程式碼整理的，主要是需要先啟動 agent 的流程（進行中卡片、派工、分岔）。「預期」是驗收目標，不代表已經驗證通過。

**快速定位：** 新增／編輯卡片 → 01.2＋01.3＋02.1；卡片狀態顯示 → 01.5＋02.2；終端機與版面 → 02.2＋02.7＋04；收件匣交給工廠或轉卡片 → 03.2＋02b.1＋01.2；工廠停下等人 → 02b.5＋02b.15；在雲端執行 → 02b.18；夜間流程 → 05；卡片之間傳資訊 → 04.2；手機遠端 → 07.2 至 07.5＋10。

## 頂列（每個頁面都有）

頁籤：**工廠**｜**看板**／**任務詳情**／**更多 ▾**。工廠是預設頁面，看板與任務詳情是備援，中間有分隔線（[factory-first](features/factory-first/spec.md)）。工廠頁籤顯示「等你決定」的件數，看板頁籤顯示等你處理的卡片數，瀏覽器分頁標題寫成 `(3) VibeFlow`（只算工廠）；沒有時都不顯示。看板上等你的事不另開頁面，在卡片上處理（看板置頂、決定列）。「更多」的選單是：收件匣、終端機、下班派工 (N)、晨報，有沒有卡片可放的品味提案時多一項「品味提案 (n)」，以及「Agent 棲地」（實驗，預設開啟，可在設定關掉，見 04a）；目前在收件匣、終端機或棲地時，「更多」顯示該頁名稱。網址會記錄 `?view=board|workspace|canvas|github|terminals|habitat&task=<id>`（工廠的 `task` 是打開側邊欄的規劃或工廠任務），重新整理後仍停在同一個畫面；工廠沒有打開側邊欄時網址不帶參數，只有 `task=<id>` 時打開任務詳情；舊的 `view=queue`、`view=agents` 打開工廠（[view-persistence](features/view-persistence/spec.md)、[attention-queue](features/attention-queue/spec.md)）。右側按鈕：

| 頁面 | 右側按鈕 |
|---|---|
| 所有頁面 | 夜班進行中時的狀態膠囊與「停止派工」（夜班沒開時不出現）、手機連線中的標示（沒有手機連線時不出現，見 07.5）、方案額度（Claude／Codex 分兩格，各一個 5 小時剩餘比例的小圓餅，滑鼠移上去看百分比；點開看 5 小時與每週額度，規格：[header-usage](features/header-usage/spec.md)）、設定、新增任務。在工廠、收件匣、終端機頁，「新增任務」切到工廠並聚焦輸入框，⌄ 選單有「新增看板卡片…」；在看板、任務詳情頁，它打開看板表單，⌄ 選單有「交辦給工廠…」；兩邊都有「開回溯卡…」。終端機頁另有「新增 Terminal」；工廠頁另有「流程設定」 |

元件：`renderer/components/ui/view-tabs.tsx`、`app-header-actions.tsx`、`pages/home.tsx`。

**快捷鍵**（每個頁面，[ux-improvements](features/ux-improvements/spec.md)、[factory-first](features/factory-first/spec.md)）：在工廠、收件匣、終端機頁，`/` 聚焦工廠搜尋、`n` 聚焦工廠輸入框；在看板、任務詳情頁，`/` 切到看板並聚焦搜尋框、`n` 打開看板的新增任務。正在輸入、焦點在終端機、輸入法組字、按著修飾鍵，或有對話框、選單打開時不觸發。元件：`lib/shortcuts.ts`。

頁籤上方可能出現兩條提示：

- **更新提示**：npm 有新版時出現，按「更新 VibeFlow」開系統終端機執行更新，只在安裝目錄不可寫入時加 `sudo`。**預期：** 安裝完成後 host 自動重新啟動成新版，頁面自動重新整理。規格：[npm-update-notice](features/npm-update-notice/spec.md)、[tmux-prompt-and-update-sudo](features/tmux-prompt-and-update-sudo/spec.md)。
- **tmux 提示**：host 用 pty 時出現（Windows 除外）。沒有 tmux 時說明影響；macOS 有 Homebrew 時有「安裝 tmux」，開系統終端機執行 `brew install tmux`。tmux 已裝但 host 還在用 pty 時，改成提示重新啟動。「不再提示」寫入 `settings.tmuxPromptDismissed`，右邊的關閉按鈕只隱藏到下次載入。**預期：** 選「不再提示」後重新整理、重新啟動都不再出現。2026-12-14 實測「tmux 已裝、host 用 pty」與「不再提示」；「沒有 tmux」那一版沒有實測。規格：[tmux-prompt-and-update-sudo](features/tmux-prompt-and-update-sudo/spec.md)。元件：`tmux-notice.tsx`。

## 01｜看板

**入口：** 頂列「看板」。三欄：待辦、進行中、已完成（名稱來自 `column-labels.ts`）。

- **01.1｜搜尋與篩選** ✅：在搜尋框輸入標題、描述、分支、id 或 PR，再用「專案篩選」「標籤篩選」做多選。**預期：** 三欄同時套用篩選；篩選條件在重新整理後保留（搜尋文字不保留）。被篩空的欄位寫「沒有符合的卡片」；畫面上一張都不剩時，欄位上方有「清除篩選」一次清掉搜尋、專案、標籤；符合的卡片在收合的已完成欄時，窄欄寫「n 張符合」，並可按「展開查看」。規格：[board-filters](features/board-filters/spec.md)、[ux-improvements](features/ux-improvements/spec.md)。元件：`board-columns.tsx`。
- **01.2｜新增任務** ✅：按頂列或待辦欄底部的「新增任務」→ 選「一般任務」或「Master」→ 填標題、描述（可以直接拖檔案進來當附件）→ 選專案資料夾（從最近使用的清單、資料夾選擇器，或輸入路徑後按 Enter）→「建立分支」開關、Agent、Model（不指定時由 Jev 選擇）、推理強度、Auto Mode → 按「建立任務」。**預期：** 卡片出現在待辦欄最上方，顯示分支名稱，並標註「（開始時建立）」；這時還不會建立 worktree。規格：[task-form-layout](features/task-form-layout/spec.md)、[no-branch-cards](features/no-branch-cards/spec.md)、[jev-routing](features/jev-routing/spec.md)、[master-cards](features/master-cards/spec.md)。元件：`new-task-dialog.tsx`、`task-form-layout.tsx`、`project-folder-picker.tsx`。
- **01.2a｜品味評分開關**：新增任務、編輯待辦卡的「執行」區有「品味評分」開關（預設開）；進行中卡的任務頁籤與已完成卡的描述頁籤也有，按下立即生效。**預期：** 關閉後這張卡完成時不打分；已排隊但還沒開始的材料被丟掉，正在打的那次跑完。master／造型卡沒有這個開關。規格：[taste-loop](features/taste-loop/spec.md)。元件：`taste-scoring-toggle.tsx`、`task-form-layout.tsx`。
- **01.3｜開啟待辦卡** ✅：點擊待辦卡 → 右側出現 sheet，可以修改標題、描述、專案、分支、Agent、Model、推理強度、Auto Mode →「儲存變更」或「開始執行」；按住垃圾桶可以刪除。「交給工廠」把標題、描述與專案帶到工廠的輸入框，卡片保留（Master 卡沒有）。**預期：** 只有待辦卡可以編輯；開始後卡片移到進行中，agent 開始執行。規格：[task-sheet](features/task-sheet/spec.md)。元件：`edit-task-dialog.tsx`。
- **01.4｜卡片選單** ✅：點卡片上的「⋯」，選項有：編輯任務、排進今晚／取消排進今晚、標籤…、按住刪除（會清理 worktree）。在派工中的進行中卡片上，還會多出「改方向重派…」。**預期：** 排進今晚後卡片出現「準備開工」標籤；完成卡片不會有標籤。按住刪除後（任一入口），看板卡片與工作區清單顯示「刪除中」並不能操作，直到 host 回應；失敗時跳 toast。規格：[time-cost-ux](features/time-cost-ux/spec.md)、[card-tags-reorder](features/card-tags-reorder/spec.md)、[night-shift](features/night-shift/spec.md)。元件：`board-columns.tsx`、`task-tags.tsx`。
- **01.5｜拖曳與換欄**：抓住卡片的把手，在同一欄內拖曳排序，或拖到其他欄。拖到進行中會建立分支與 worktree，然後啟動 agent；拖到已完成會先跳確認（列出還沒 commit 的檔案數與還沒推送的 commit 數，讀不到就明說；Master 與直接在資料夾執行的卡片沒有數字），確認後清理 PTY 與 worktree。**預期：** 欄內順序和任務詳情頁的清單一致；拖到已完成的卡片在清理期間顯示「收尾中」、不能開啟，清理失敗時跳 toast；建立失敗的卡片退回待辦，並在卡片上顯示原因。允許哪些移動：`renderer/lib/board-moves.ts`。規格：[lazy-branch-provisioning](features/lazy-branch-provisioning/spec.md)。
- **01.6｜在專案目錄開 Terminal** ✅（按鈕）：點卡片上的「>_」。**預期：** 在卡片的專案目錄開一個獨立的 Terminal（到終端機頁可以看到）。元件：`board-columns.tsx`、`terminal-grid.tsx`。
- **01.7｜已完成卡**：點擊已完成卡 → sheet 有「描述／成果」兩個頁籤，還有位置、所屬 Master、用量，以及按 commit 分組的 Git diff。**預期：** 卡片唯讀；diff 先讀本機的 base，讀不到時改用 PR（`gh`），再讀不到就顯示原因。規格：[commit-diff](features/commit-diff/spec.md)。元件：`done-task-sheet.tsx`、`commit-diff.tsx`。
- **01.8｜Master 卡**：Master 卡在看板上會列出它的 Slave 卡片；它的所有卡片都完成後，把 Master 拖到已完成，會依序清理每張卡片。規格：[master-cards](features/master-cards/spec.md)。
- **01.2b｜驗收狀態與驗收紀錄**：進行中卡片的驗收狀態（`驗收中 n/2`、`修正中 n/2`、`需要你`）和卡住、已停下共用看板卡片的狀態行、任務詳情清單第二行與接續摘要的 pill；`驗收通過` 只在接續摘要。任務頁籤第四個圖示「驗收紀錄」列出每一輪的檢查與發現，並有「開始驗收／再驗收一次」；流程卡、master、造型卡沒有。**預期：** 看板上只有一行琥珀色狀態，沒有徽章；紀錄頁沒有主要按鈕。元件：`card-state.ts`、`taste-verify-log.tsx`。
- **01.2c｜標記品味**：Git diff 頁籤打開單一檔案 → 標頭「標記品味」→ 底部展開表單（引用片段、一句意見、好／壞品味）→ 送出。**預期：** 同一個視窗出現「已加入候選」。元件：`diff-file.tsx`。
- **01.9｜開回溯卡**：按「新增任務」旁的 ⌄ →「開回溯卡…」→ 選專案資料夾、填錯誤描述 →「建立回溯卡」。**預期：** 待辦欄最上方出現「回溯：<錯誤第一行>」，描述要 agent 找出原因並修正，再用 `vibeflow taste add --moment production` 記下能更早抓到它的品味。2026-12-16 在臨時 store 實測。規格：[taste-loop](features/taste-loop/spec.md)。元件：`app-header-actions.tsx`、`retro-card-dialog.tsx`。

- **01.10｜已完成欄收合** ✅：已完成欄預設是一條窄欄（欄名、張數、「展開」）；拖卡片進窄欄就是完成。按「展開」恢復完整欄，「收合」再收起；選擇記在這個瀏覽器，重新整理後保留。規格：[attention-queue](features/attention-queue/spec.md)。元件：`board-columns.tsx`。
- **01.11｜等你的卡置頂** ✅：進行中欄裡，等你的卡排在最上面，欄名寫「n 張等你」，卡片底部用琥珀色寫原因；置頂只是顯示順序，處理完回到原位，置頂的卡不能在欄內拖曳。點這些卡會打開卡片詳情，最上方是決定列；其他進行中的卡直接到任務詳情。元件：`board-columns.tsx`、`lib/attention.ts`。

## 02｜任務詳情（工作區）

**入口：** 頂列「任務詳情」，或在看板點進行中、沒有等你的事的卡片（有等你的事時先打開卡片詳情，見 01.11）。左側是可以收合的清單：上半是進行中，下半是待辦，從待辦往上拖就會開始執行。

- **02.1｜選一張待辦卡** ✅：在清單點擊待辦卡。**預期：** 右側顯示描述、專案、基準分支、分支（標註「開始時建立」）、Agent，以及「編輯」「開始」按鈕。沒有進行中的卡片時，主區域會顯示空狀態，並提供「新增任務」。元件：`workspace-task-rail.tsx`、`backlog-task-pane.tsx`。
- **02.2｜進行中卡片的工作區**：點擊進行中的卡片 → 左邊是終端機（上方有一行接續摘要，顯示目前狀態和原因），右邊是可以停靠或收合的 inspector。一般卡的頁籤是「任務／Artifacts／Git diff」，Master 是「Slaves／任務／Artifacts」。任務頁籤裡有 todo 進度、用量和 PR 狀態（CI、留言、合併狀態、Ready for review、手動刷新）。**預期：** 卡片狀態分成執行中、卡住、等待額度、已停止四種；PR 狀態每 60 秒更新一次。規格：[workspace-layout](features/workspace-layout/spec.md)、[workspace-hub](features/workspace-hub/spec.md)、[task-progress](features/task-progress/spec.md)、[pr-status-panel](features/pr-status-panel/spec.md)、[commit-diff](features/commit-diff/spec.md)。元件：`task-workspace-panel.tsx`、`resume-summary.tsx`、`task-progress.tsx`、`pr-status-panel.tsx`。
- **02.3｜按住新 Session 接續**：在工作區長按「新 Session 接續」。**預期：** 結束目前的 agent，改開一個新 session，只帶卡片內容、分支與 PR 狀態、todo 和上一次的最後回覆；程式碼和用量都保留。agent 正在工作時會被拒絕。規格：[fresh-session-continuation](features/fresh-session-continuation/spec.md)。
- **02.4｜分岔對話**：在 Claude 卡片上選「分岔對話」。**預期：** 終端機旁多出一格分岔出來的 session（每張卡最多三格），可以移動或關閉；分岔不計入卡片用量。Codex 卡片或還沒執行過的卡片會說明為什麼不能分岔。規格：[side-chat-fork](features/side-chat-fork/spec.md)、[terminal-quadrants](features/terminal-quadrants/spec.md)。元件：`workspace-terminals.tsx`、`quadrant-grid.tsx`。
- **02.5｜終端機裡的檔案路徑與網址**：在終端機輸出中點擊本機檔案路徑或網址。**預期：** 圖片和文字檔會在預覽中打開；網址開新分頁，後面緊接全型字或被換行切開時，仍連到完整、正確的網址。規格：[terminal-file-preview](features/terminal-file-preview/spec.md)。元件：`terminal-file-preview.tsx`。

- **02.9｜決定列** ✅：進行中卡有等你的事時，琥珀色的決定列（種類、標題、依據、按鈕）出現在兩處：在看板點卡片打開的卡片詳情最上方，以及任務詳情終端機上方。多件時右側「下一件（i/n）」輪換。卡片詳情裡，已停下的卡顯示 agent 的完整回覆，游標直接在回覆欄，Enter 送出後關掉卡片詳情；送不出去時文字留著並寫出原因。agent 用選擇題問人時寫「卡住：等你回答：<問題>」。終端機上方不顯示「打開終端機」與回覆全文；卡片詳情裡按會離開的動作（打開終端機、看留言、看這段 diff）會關掉卡片詳情並切到任務詳情。送出失敗時下方一行寫原因與「重試」。**預期：** 處理完決定列消失，終端機不重新掛載。元件：`decision-bar.tsx`、`edit-task-dialog.tsx`、`attention-failure-line.tsx`。

## 02a｜等你的事（不另開頁面）

「等你」頁已在 2026-12-16 拿掉：卡住、驗收需要你、已停下未讀、PR 新留言都在那張卡上處理（01.11 置頂、02.9 決定列）。排序照舊：卡住 → 驗收需要你 → 已停下未讀 → PR 新留言 → 品味提案。

- **02a.1｜品味的兩種項目**：`驗收需要你` 在決定列，依據是第一筆發現、檔案、對應的品味（或「新候選」）與「還有 n 項」，按鈕為 `看這段 diff`（打開該卡的 diff 並捲到該檔）、`交給 agent 再修一次`、`接受現況`，有對應品味時多一個「這條不對？」→ 一句理由 → `廢除這條品味`。`品味提案` 的依據是為什麼、落實在哪層與為何不能更高、必須抓到的錯誤；按鈕為 `核准並建立升級卡`、`改層級…`（四選一）、`拒絕…`（理由必填）。提案來自已完成卡時，在那張卡右側欄的「品味」列直接處理；來自進行中卡時在決定列；沒有卡時在「更多 › 品味提案」對話框。元件：`taste-attention.ts`、`attention-item-view.tsx`、`done-task-sheet.tsx`、`taste-proposals-dialog.tsx`。
- **02a.2｜通知** ✅：點系統通知 → 打開那張卡。

規格：[attention-queue](features/attention-queue/spec.md)。元件：`attention-item-view.tsx`、`decision-bar.tsx`、`more-menu.tsx`；項目與排序在 `lib/attention.ts`，PR 留言每 60 秒由 `lib/use-pr-comments.ts` 輪詢。

## 02b｜工廠

**入口：** 打開 VibeFlow 就是工廠；其他頁面按頂列「工廠」。由上往下是輸入框、搜尋與專案篩選、昨晚的結果、等你決定、夜班、進行中、已完成；沒有內容的區塊不顯示。工廠的任務不是看板的卡片：看板、任務詳情與看板的等你都不會出現它們。資料在 `<store>/canvas-state.json` 與 `<store>/canvas/`。

- **02b.1｜交辦任務** ✅：在「要完成什麼？」寫描述，選專案、類型（預設自動判斷）與「通過後現在開始／排進夜班」（記在 `localStorage` 的 `vibeflow:canvas-schedule`）→「開始規劃」或 ⌘／Ctrl＋Enter。可以貼上截圖、拖放或選檔附上檔案（最多 10 個、每個 10 MB）。還沒有任何任務時，下方說明規劃、你確認、自動執行、Draft PR 四個階段，並有三個可點的範例。**預期：** 還沒送出的文字、專案與類型重新整理後還在（附件不保留）；不是 Git repo 時說明並提供「初始化 Git」，沒有 GitHub remote 時說明會停在開 PR 之前；送出後下方寫「已交辦…」並可「打開」。「進行中」多一列；規劃 session 在自己的資料夾裡跑，對專案唯讀，不建 branch。agent 判斷類型並交出 spec、plan、tasks.json、scope.json（調查交 conclusion.md）後移到「等你決定」；流程的關卡是「小任務自動通過」或「全自動」且符合條件時，直接開始並標示「規格自動通過」。規劃用的 CLI 在流程設定的「共用設定」改。
- **02b.19｜規模** ✅：輸入框的「規模」（預設自動判斷），或規劃側邊欄概覽的「改規模」。**預期：** agent 先判斷並寫出理由。小改動只寫一份短規格，流程是實作、驗收、開 PR；做起來超過小改動時停下，可以升級成一般。一般照原本的方式。大型見 02b.20。先釐清時由分析師寫簡報，停在「等你決定」，可以「照這個規劃」或「到此為止」。
- **02b.20｜大型訂單的角色** ✅：接單判斷 → 產品經理 → UX 設計師、架構師（需要時）→ 產品負責人，每個角色一個新的 session，只拿到訂單與前面的文件。**預期：** 側邊欄列出每個角色的文件、時間與用量；產品負責人發現缺口時退回給負責的角色，最多兩次，再來就問你。第一次確認一定停下來，不受關卡設定影響；回覆修改意見時可以選由誰處理。
- **02b.21｜批次** ✅：大型訂單的側邊欄「批次」。**預期：** 確認後第一批的每個 story 是一張任務、一個 branch、一個 Draft PR；其他批顯示在等什麼，等的批次收工後自動細拆，和一般規劃一樣走關卡。訂單在「進行中」保留一列「第 1／3 批進行中」，任務列寫出屬於哪張訂單。「取消這一批」後，等它的批次停在原地，按「直接開始」才細拆。
- **02b.2｜確認規格** ✅：「等你決定」的卡片列出待確認事項（每題可以直接改答案）、範圍、選這個流程的理由，「驗收條件與 N 張任務」可以展開看；可以直接按「確認並開始 N 張任務」或「確認並排進夜班 N 張」；「看完整規格或調整」打開側邊欄。**預期：** 改過答案時按鈕換成「送出答案，更新規格」，規劃更新規格後再請你確認。側邊欄可以改流程、任務標題、base、相依、範圍，以及拆成多張時各自負責的驗收條件（沒有任務負責的條件會列出來）；任務互相等待時說明是哪幾張，不能確認；流程選「先不開始」的任務在「進行中」顯示「待開始」。在「追加或調整」或 Terminal 補充會回到規劃，那一回合結束後自動重新檢查，也可以按「重新檢查」。調查以結論收尾，可「轉成任務」。確認後規劃的對話關閉，從任務側邊欄「看原本的規劃」→「追問」接回；按住「刪除規劃」移除它，任務保留。
- **02b.3｜接手自己的 PR**：在輸入框貼上 PR 連結（要在開頭）→「開始規劃」。**預期：** 不做規劃，直接進入 PR 照護；連結後面寫的文字立刻交給 agent 處理。連結在文字中間時照一般任務規劃。別人的 PR、不屬於所選專案的 PR、已經有任務在處理的 PR 會說明原因，不開始。
- **02b.4｜進行中** ✅：每一列是標題、類型、目前狀態、agent 正在做的事與待辦進度、用量，以及從「規劃」開始的所有步驟（窄畫面改成分段的進度條）；有 PR 時顯示連結。**預期：** 任務開始時才建 branch 與 worktree，branch 以標題命名（`feature/…`、`fix/…`，重複時加任務代號），每個步驟各開一個新 session；超過同時執行上限時排「等空位」（等你、等額度、等 PR 的任務不占名額）；同一個 CLI 額度用盡時排「等額度恢復」，恢復後接著原本的 session 做；相依沒完成時等著。「待開始」的任務可以按「開始」，停止過的按「接著做」。
- **02b.5｜等你決定** ✅：等最久的在最前面（寬畫面兩欄），每張寫出要決定什麼、等了多久、原因與按鈕；主要按鈕在最前面，「停止」在最後。處理完一件後焦點移到下一件。**預期：** 規劃與任務用同一種卡片。規劃發問、停下還沒寫完、要權限、沒有動靜（可能停在信任或登入畫面，到終端機處理）、session 中斷、啟動失敗、專案資料夾有變動，以及任務的退回次數用完、同一條驗收條件連續兩次沒過、改動超出規格範圍、檢查沒過、權限、沒回報、等你回覆、等我確認、調整後的新版規格、啟動失敗（可重試或刪除）、入夜檢查沒過都在這裡處理。「等你回覆」顯示 agent 那則回覆的全文，直接在卡片上輸入，Enter 送進同一個對話，session 已經結束也送得到。「開不了 PR」與開 PR 失敗時可以「不開 PR，直接收工」，分支保留。側邊欄最上方有同樣的決定列。
- **02b.6｜任務側邊欄** ✅：按任一列或卡片的標題。分頁是概覽、Terminal、Git diff、產出、歷程，已完成的多一個品味，左右鍵可以切換。內容寬度 1180 px 以上時和清單並排，較窄時蓋在清單上。**預期：** 標題下方有交辦時間、執行多久與用量合計（包含規劃）。Git diff 用檔案檢視器，執行中包含還沒 commit 的變更並每 5 秒更新；「產出」直接看 agent 留下的截圖、影片與檔案。概覽有目前的待辦清單、流程與理由、改用其他流程（分支有變動時說明不能改的原因）、追加或調整、規格版本、步驟與交付物（每一步的時間與用量，展開看報告與這一步的設定），固定在底部的是開始、從停下的步驟接著做、排進夜班、重跑這一步、退回到…、開 shell、按住停止、按住刪除（已完成的是「刪除紀錄」；分支與 PR 都不動，有還沒 commit 的變動時拒絕）。有 PR 或 branch 時，標題下方是跟任務詳情相同的 PR 膠囊；在「監看 PR review」等下一輪時按刷新，監看會立刻檢查一次。Esc 關閉並把焦點還給原本那一列；焦點在 Terminal 時 Esc 送給 agent。
- **02b.7｜Terminal** ✅：進行中每一列的「Terminal」，或側邊欄的分頁。**預期：** 顯示目前步驟（包含規劃）的 session，可以直接輸入；側邊欄加寬到最多 960 px（並排時不超過 60%），可以展開全螢幕。換步驟時自動切到新的 session；切分頁、關閉側邊欄、改寬度都不重開。正在評估調整時，被暫停的步驟只能看，可以切到評估的 session。排隊中、已完成時說明為什麼沒有 session。在這裡輸入不更新規格。
- **02b.12｜追加或調整** ✅：側邊欄概覽的「追加或調整」輸入框（⌘／Ctrl＋Enter 送出）。**預期：** 目前的步驟暫停、session 保留，任務顯示「正在評估調整」。沒有改到規格時，文字送進原本的 session 接著做；改到規格時列出差異、從哪裡重做與會保留的部分，照流程的關卡停下或自動套用，新版生效後回到寫程式的步驟，分支與 PR 沿用。按鈕依結果有「確認新版」「另開一張任務」「併入這張」「放棄調整」「重試」。已完成任務的同一個位置是「以這張為基礎開新任務」。
- **02b.13｜夜班** ✅：有任務排進夜班、開了每天自動開始，或夜班進行中時才出現。任務來自輸入框的「排進夜班」、「確認並排進夜班」與側邊欄的「排進夜班」（執行中是「做完這一步後排進夜班」）。**預期：** 排進時立刻做入夜檢查，這時還沒有 branch；沒過的任務停在「等你決定」，可以「重新檢查」「現在開始」「移出夜班」。清單可以調整順序、現在開始、移出，也會提醒相依與可能衝突的檔案。「開始夜班」或設定的自動開始（預設關閉，22:00 到 07:00）後依序執行，預設最多同時 2 張；需要決定的任務放一邊並換下一張；review 留言留到夜班結束。看板的下班派工開著時不能開始，反過來也一樣。
- **02b.14｜昨晚的結果** ✅：夜班結束後出現在輸入框下方。**預期：** 列出已開的 PR、等你決定、其他任務的狀況、沒有開始的原因與等待額度的時間，按「看完了」才收起；開始時間 VibeFlow 沒開而整晚略過時也在這裡說明。
- **02b.8｜流程設定** ✅：頂列「流程設定」。**預期：** 左邊是流程與判斷訊號、「新增流程」、「共用設定」（規劃用的 agent、同時執行上限、雲端環境、夜班）；右邊是判斷訊號、關卡、步驟與選中步驟的設定。「角色」可以改每個角色的 CLI、模型、推理強度與補充說明，或停用選用的角色。每個步驟可以改準則（最多 3 條，空白不儲存，可「恢復內建準則」）、交付物段落、CLI、模型、effort、權限、讀取、檢查與退回規則；按 ＋ 插入步驟。「儲存為 vN」存新版本，執行中的任務繼續用開始時的版本；關卡選了就生效。內建流程可按住「恢復內建」，自訂流程可按住刪除；自訂流程沒寫判斷訊號時，agent 不會選到它。
- **02b.11｜已完成** ✅：最近 10 張，可以顯示全部。**預期：** 每列有 PR、停下與退回的次數、執行多久與用量；包含有結論的調查。點開是同一個側邊欄：歷程、產出、Git diff（本機 branch 還在用 git，刪了改讀 PR 的檔案，都沒有時寫原因）、品味（評分狀態、這個任務的候選與提案）。完成時 worktree 移除、branch 保留；有內容沒進分支時保留 worktree，列上標示「有內容沒進分支」，側邊欄最上面寫位置並可以「開 shell」。
- **02b.9｜網址與斷線** ✅：重新整理後 `view=canvas` 與打開的側邊欄（`task=<id>`）都還在。**預期：** 和 VibeFlow 斷線時畫面停在最後收到的狀態，不能操作；恢復後重新讀取。
- **02b.10｜通知**：規格寫好、調查有結論、規劃或任務停下來等你、任務完成時跳通知（尊重通知設定；工廠就在眼前時不跳）。**預期：** 點 toast 或系統通知打開工廠與那張任務的側邊欄。

- **02b.15｜自己先處理** ✅：agent 忘了 commit、push 或回報時，工廠把缺的項目送回同一個對話補做，最多兩次；停下卻沒回報時先提醒一次。**預期：** 補好就換手，不打擾使用者；歷程寫出補做幾次。
- **02b.16｜中斷後接續** ✅：強制結束並重新啟動 VibeFlow。**預期：** Claude 的規劃、步驟與評估接回同一個對話，執行次數不變，同一次執行最多自動接續 3 次；等你回答的維持等待。agent 自己結束時幾秒內出現「session 中斷了」，可以「接著做」或「重跑這一步」（Codex 只能重跑）。agent 停在信任資料夾或登入畫面、90 秒沒有動靜時，請你到終端機處理，處理完自動恢復。
- **02b.17｜搜尋與篩選** ✅：`/` 聚焦搜尋；比對標題、分支、PR 編號、專案與類型，有兩個以上專案時可以選專案。**預期：** 同時套用到所有清單並寫出找到幾張；沒有符合時可以「清除條件」。上下鍵在各清單的項目間移動。
- **02b.18｜雲端執行** ✅（用假的 CLI 與 `gh` 走過）：先在「流程設定 → 共用設定 → 雲端環境」加入環境：「從 Claude 帳號加入」在內嵌終端機開 Claude Code 自己的環境清單、「加入 Claude Code 目前的預設環境」，或用 ID 加入（Claude、Codex）；同一處有建立、編輯環境的連結。輸入框、確認規格的每張任務、停止中的任務（還沒有 PR）可以選執行位置；輸入框記住上次的選擇（`localStorage` 的 `vibeflow:canvas-cloud`）。**預期：** 規劃在本機；通過後開一個雲端 session 做到 Draft PR，不占同時執行上限。執行中的列有「雲端」連結，側邊欄可以打開 session、傳訊息、貼上 PR 連結、「重開雲端 session」。找到 PR 後分支帶回本機，接著 PR 照護。2 小時沒有 PR 時在「等你決定」詢問。停止只是不再等待，雲端 session 要到網頁停止。規格：`docs/features/cloud-tasks/`。

規格：[agent-canvas](features/agent-canvas/spec.md)、[factory-autopilot](features/factory-autopilot/spec.md)、[factory-first](features/factory-first/spec.md)、[factory-roles](features/factory-roles/spec.md)（衝突時以最後一份為準）。元件：`renderer/components/canvas/*`、`lib/canvas-view.ts`、`lib/use-canvas.ts`；CLI 回報見 [cli-reference › CLI canvas](cli-reference.md#cli-canvas-agent-canvas)。

## 03｜收件匣

**入口：** 頂列「更多」→「收件匣」。三個頁籤：Jira、Issues、Pull Requests。資料來自使用者自己登入的 `gh` 和 `acli`，所以內容是使用者帳號下的真實資料，截圖或寫進文件前要先去識別化。

- **03.1｜瀏覽與篩選** ✅：切換頁籤 → Issues 和 PR 依 repo 分欄（Jira 分成四欄），可以用專案、指派對象、作者篩選 → 按「重新整理」強制重新抓取。**預期：** 快取 5 分鐘；沒有登入時提示到設定的「帳號連線」。規格：[github-issues-prs](features/github-issues-prs/spec.md)、[github-filters](features/github-filters/spec.md)、[jira-inbox](features/jira-inbox/spec.md)、[jira-board-scope](features/jira-board-scope/spec.md)、[work-order-page](features/work-order-page/spec.md)。元件：`github-view.tsx`、`github-filter-menu.tsx`、`jira-panel.tsx`、`inbox-view.tsx`。
- **03.2｜交給工廠或轉成卡片** ✅：點擊項目 → 詳情 modal →「交給工廠」，或「建立看板卡片」。**預期：** 「交給工廠」切到工廠，輸入框帶好標題、連結與專案，不會直接送出；原本還沒送出的文字先收起來，送出後放回來；自己開的 PR 只帶連結，別人的 PR 沒有這個按鈕；工廠已經有的項目改成「在工廠查看」。「建立看板卡片」打開已經預先填好內容的新增任務表單（只引用該項目，也可以建成 Master）；建立後，卡片會連結到那個 Issue 或 PR。規格：[factory-first](features/factory-first/spec.md)、[task-sheet](features/task-sheet/spec.md)。

## 04｜終端機

**入口：** 頂列「終端機」。

- **04.1｜獨立終端機** ✅（空狀態）：「新增 Terminal」→ 選專案或資料夾。**預期：** 在那個目錄開一個不屬於任何卡片的 shell；每個 Terminal 固定半寬、640px 高，依開啟順序兩個一排（頁面窄時一排一個），不能拖曳或改大小；關掉一個，後面的往前補；重新整理後還在。分岔和成員的 session 也排在這裡。沒有開任何 Terminal 時顯示「尚未開啟 Terminal」。規格：[terminal-grid](features/terminal-grid/spec.md)、[terminal-page-columns](features/terminal-page-columns/spec.md)。元件：`terminal-grid.tsx`、`standalone-terminal.tsx`、`terminal-host.tsx`。
- **04.2｜拖曳文字到另一個 Terminal**：在一個 Terminal 選取文字 → 按住選取區拖到另一個 Terminal 放開（全螢幕 Claude 要先按住 Shift 才能選取）。**預期：** 文字以貼上（bracketed paste）的方式進入目標，不會自動按 Enter；拖回同一個 Terminal 沒有作用；只點一下選取區會取消選取。規格：[text-drag-and-pane-identity](features/text-drag-and-pane-identity/spec.md)。元件：`task-terminal.tsx`、`terminal-text-drag.ts`。

## 04a｜Agent 棲地（實驗）

**入口：** 頂列「更多」›「Agent 棲地」，網址 `?view=habitat`。預設開啟；到設定 › 實驗功能可以關掉，關掉過的人維持關閉。關閉只藏起頁面，agent 的目標、排程與 `vibeflow agent` 照常；關閉時選單沒有這一項，`?view=habitat` 打開工廠；agent 與主題都保留。

- **04a.1｜第一次使用**：還沒有 agent 時進入 → 在「這裡還沒有人住」用左右箭頭翻看九個建議的角色（一次三個，頭尾相接），按「建立」，或「自己設定一個…」。**預期：** 可以建立好幾個；角色出現在場景與名冊，狀態是「閒晃」。之後從名冊的「＋」新增，那裡的「從建議的角色挑選」會再打開這一塊。
- **04a.2｜跟一個 agent 單獨聊天**：點左側名冊的名字，或場景裡的角色、名牌 → 「對話」→ 輸入後按 Enter。**預期：** 只有它聽得到，接續上次的對話；名冊的狀態（閒晃／工作中／等你／終端機中）跟著變；回應到一半又說話時它會接著讀到，也可以選「停下並改做這個」或「停止」；要允許的動作直接顯示在對話裡，可以允許一次或拒絕。Claude 的 agent 有「在終端機接手」，按「關閉並交還」後接回來；終端機裡說的話不會出現在「對話」。
- **04a.3｜設定與記憶**：在 agent 的對話切到「設定」改名字、角色、代表色、個性、性情、專長、固定指示、專案、CLI／模型／推理強度 →「儲存」；「記憶」看與改 `MEMORY.md`，展開「版本」可以看與還原。**預期：** 角色、顏色與性情在儲存前就能在場景看到；有未儲存的變更時，切換分頁或聊天室會先詢問；「按住刪除」會說明記憶一起刪除；回顧後的提案列在記憶分頁，按接受才會寫入，拒絕後不再提。
- **04a.4｜共用的記錄與資源**：任何聊天室或 agent 的「資源」分頁 →「加入檔案」，或點檔名打開。**預期：** `LOG.md` 是自動更新的對話記錄，不能刪除；agent 寫進共用資料夾的檔案幾秒內出現；文字、Markdown、圖片可以直接看，其他的可以下載；同名的檔案會另取名字；單檔上限 10 MB。
- **04a.5｜主題**：場景左上角的主題名稱 → 選主題（內建農場、辦公室、和室）；或「用 Agent 設計新主題」→ 填名稱、想要的樣子、底稿與 CLI →「開始設計」。**預期：** 換主題時 agent 與狀態不變；設計者每存一次檔畫面更新一次，可以繼續告訴它要改什麼、打開它的終端機、停止或刪除主題；檔案有問題時畫面停在上一個可用的版本並列出問題。右上角的 ✕ 或 Escape 回到剛才的聊天室。
- **04a.6｜視角與退路**：在場景上左右拖曳，或聚焦後按方向鍵。**預期：** 只能旋轉，位置與遠近固定（第一人稱與質感調整暫時拿掉）；沒有 WebGL2 或場景出錯時說明原因，聊天室與設定都還能用；窄視窗改成上方場景、下方聊天室。
- **04a.7｜聊天室**：進入棲地就停在「全體聊天室」→ 輸入後按 Enter；輸入框下方選討論幾輪。在輸入框打 `@` 會列出這個聊天室的成員，繼續打字過濾，↑↓ 移動，Enter、Tab 或點一下插入「@名字 」（不送出），Escape 只關清單；單獨聊天沒有清單。**預期：** 所有 agent 回應，再把彼此的話交給對方接著討論，直到沒有人補充或到了輪數；「停止討論」後正在回答的會說完；VibeFlow 重啟後從中斷的那一輪繼續；沒能加入的 agent 會寫出原因；用 `@名字` 點名的 agent 一定要回覆，沒回覆時聊天室會寫出名字。「把結論變成目標」打開新增目標並帶入內容。沒在看的聊天室有新訊息時，清單上有圓點。
- **04a.8｜自己的聊天室**：左側「聊天室」旁的「＋」→ 填名稱、勾選成員 →「建立」；切到它的「設定」改名稱與成員，或「按住刪除」。**預期：** 只有勾選的成員聽得到；刪除會清掉訊息與共用檔案，agent 還在；全體聊天室沒有設定。
- **04a.9｜交給 agent 一個目標**：agent 的「目標」→「新增目標」→ 寫想要的結果 → 自己加完成條件後「開始」，或留空按「草擬完成條件」→ 看過、修改 →「確認並開始」。**預期：** 草擬的條件確認前不會開始；執行中看得到狀態、用量、計畫、產出的檔案與記錄，可以補充或改方向、「停下並改做這個」、停止；全部條件通過後是「完成」，並有逐條證據的報告；到了上限是「未完成」，可以提高上限接著做；關掉再開 VibeFlow 會自己接著做。
- **04a.10｜等你處理**：agent 有問題、要允許、要確認條件或停在錯誤時，棲地左側最上面出現「等你」，頂列「更多」與「Agent 棲地」顯示件數，並依通知設定發通知 → 點進去回答。**預期：** 開到那個目標或對話；在 CLI 或手機上先回答了，這裡的請求就消失。
- **04a.11｜排程與 webhook**：左側「排程與 webhook」→「新增排程」（一次、每天、平日、每週或 cron）或「新增 webhook」→ 選開始一個目標或說一句話 →「建立」。**預期：** 自動開始的目標一定要先寫好完成條件；清單顯示下次時間與上次結果；VibeFlow 沒開時錯過的，回來後補做一次；webhook 的網址與密鑰只顯示一次，只收這台電腦送來的請求；agent 自己約的時間也在清單裡，可以刪除。
- **04a.12｜關於你與執行設定**：左側「關於你」看與改所有 agent 都會讀的 `USER.md`；「執行設定」改同時執行幾個、做完後要不要回顧、新目標的上限、登入時自動啟動 VibeFlow（全域 npm 安裝的 macOS 與 Windows）。**預期：** agent 不能直接改「關於你」，只能提案；設定頁寫明 agent 能碰到什麼。
- 規格：[agent-habitat](features/agent-habitat/spec.md)（畫面）、[agent-server](features/agent-server/spec.md)（agent 做的事）。元件：`components/habitat/`、`lib/habitat-view.ts`、`lib/agent-view.ts`、`lib/use-agents.ts`、`lib/use-habitat.ts`；場景在 `lib/habitat/`。

## 05｜下班派工與晨報

**入口：** 頂列「更多」選單的「下班派工 (N)」「晨報」，以及卡片選單的「排進今晚」。夜班進行中時，狀態膠囊與「停止派工」留在每一頁的頂列右側。

- **05.1｜排進今晚** ✅：卡片選單 →「排進今晚」。**預期：** 卡片加上「準備開工」標籤，頂列的 N 加一。
- **05.2｜下班派工／停止派工**：按「下班派工」。**預期：** 在並行上限內依序派出卡片，按鈕顯示「執行中名額／並行上限」；按「停止派工」後不再派出新卡片，並產生晨報。沒有準備開工的卡片時，會提示怎麼排卡片。⚠️ 會真的啟動 agent，只在臨時 store 上測試。
- **05.3｜晨報** ✅（空狀態）：按「晨報」。**預期：** 顯示報告列表和內容（需要你處理／等你驗收／已完成／沒有派出）；品味帳本有紀錄時，事實部分最後多一段「品味」，是一行程式算出的品味摘要；還沒有報告時說明停止派工後才會產生。
- **05.4｜改方向重派**：在派工中的進行中卡片選「改方向重派…」→ 填寫修正方向。**預期：** 卡片帶著這段修正開一個新 session 繼續工作。
- 規格：[night-shift](features/night-shift/spec.md)、[autonomous-run](features/autonomous-run/spec.md)。元件：`autonomous.tsx`。

## 06｜Agent（已移除）

Agent 頁、成員、階段流程與造型已移除，由工廠取代（[agent-canvas](features/agent-canvas/spec.md)）。升級時 store 從 v6 轉成 v7：成員、流程、覆盤與造型卡消失，`<store>/agents|skins|skin-cards|pipeline/` 刪除，原本由成員或流程執行中的卡片變回一般卡片，描述最後加一行「原本的 Agent 流程已移除。」；網址的 `view=agents` 打開看板。`vibeflow skin`、`vibeflow agent`、`vibeflow task stage done` 已移除。方案用量（原 06.8）目前沒有畫面，core 的 `usage:*` 保留。

## 07｜設定

**入口：** 頂列齒輪。左側導覽列有 9 個分類：

| 分類 | 內容 | 規格 |
|---|---|---|
| 一般 | 版本與更新提示、Auto Mode 預設、工作站資料夾、System Prompt | [npm-update-notice](features/npm-update-notice/spec.md) |
| 外觀 | 背景圖與玻璃效果 | [settings-glass](features/settings-glass/spec.md) |
| 通知 | 卡片到哪些階段時提醒 | [task-progress](features/task-progress/spec.md) |
| 手機遠端 | 開關、中繼網址與註冊碼、不要睡眠、配對與撤銷手機、操作紀錄 | [mobile-remote](features/mobile-remote/spec.md) |
| 下班派工 | 並行數、額度等待、晨報的 agent、model、effort | [night-shift](features/night-shift/spec.md) |
| 模型與 Agent | Claude Code 全螢幕開關、Jev 自動選擇、各 CLI 的 model 清單與重新整理 | [claude-fullscreen](features/claude-fullscreen/spec.md)、[agent-model-catalog](features/agent-model-catalog/spec.md) |
| 帳號連線 | GitHub CLI 與 Atlassian（Jira）登入 | [jira-inbox](features/jira-inbox/spec.md) |
| Library | skill／prompt／script 的新增、編輯、匯入，以及還原內建版本 | [builtin-skills](features/builtin-skills/spec.md) |
| 實驗功能 | Agent 棲地（預設開啟，見 04a） | [agent-habitat](features/agent-habitat/spec.md) |

- **07.1｜Claude Code 全螢幕**：設定 › 模型與 Agent → 打開「Claude Code 全螢幕」→ 儲存設定 → 啟動或 resume 一張 Claude 卡片。**預期：** 預設是關閉；開啟後下一次啟動的 Claude 使用全螢幕畫面（輸入框固定在底部，對話要用滑鼠滾輪捲動 Claude 自己的畫面，終端機右側的捲軸看不到對話）；關閉後的下一次啟動回到一般模式。執行中的卡片不受影響，Codex 也不受影響。
- **07.2｜開啟手機遠端**：設定 › 手機遠端 → 填「中繼網址」與「註冊碼」→「儲存中繼」（或「儲存設定」）→ 打開「手機遠端」開關。**預期：** 預設關閉，沒有任何對外連線；網址與註冊碼都儲存後開關才能按。開關立即生效，下方顯示「正在連線到中繼…」「已連線到中繼」或沒連上的原因。儲存過的註冊碼不會再顯示，只能輸入新的取代。「不要睡眠」在手機遠端開啟時讓電腦閒置也不自動睡眠（Windows、macOS），螢幕仍會關閉；闔上筆電或使用電池時仍可能睡眠。
- **07.3｜配對手機**：連上中繼後，設定 › 手機遠端 →「配對手機」→ 手機掃描 QR code 或輸入 8 碼配對碼 → 比對兩邊的六位數 → 手機按「數字相同」，電腦按「相符，允許」（不同時按「不相同」與「不相符」）。**預期：** 配對碼 10 分鐘內有效、只能用一次，畫面有倒數和 iPhone 要先加到主畫面的步驟。數字出現時焦點不在「相符，允許」上。允許後顯示「已配對」；不相符或過期時寫出原因並提供「重新產生配對碼」。中途關閉對話框就取消配對。
- **07.4｜管理手機與操作紀錄**：設定 › 手機遠端 →「已配對的手機」列出名稱、是否連線中、上次連線、配對時間、通知是否開啟；「撤銷」→「確定撤銷」。**預期：** 被撤銷的手機立刻斷線並從清單消失，其他手機不受影響。「操作紀錄」由新到舊列出時間、手機、操作、對象與結果，失敗的寫出原因，不含訊息全文。
- **07.5｜頂列的手機標示**：有手機連線時，頂列右側出現手機圖示與數量 → 點開看到手機名稱、「手機遠端設定」與「立刻中斷」。**預期：** 「立刻中斷」會關閉手機遠端，標示消失；配對保留，可以在設定重新開啟。

07.2 至 07.4 由 `e2e/mobile.e2e.mjs` 走過（本機的中繼與手機尺寸的瀏覽器）；07.5 只用模擬的中繼回應走過。

元件：`settings-dialog.tsx`、`settings-nav.tsx`、`appearance-settings.tsx`、`notification-settings.tsx`、`library-panel.tsx`、`update-check-section.tsx`、`remote-settings.tsx`、`remote-pairing-dialog.tsx`、`remote-indicator.tsx`（頂列）；手機遠端的狀態在 `lib/use-remote.ts`。

## 08｜TUI

**入口：** `vibeflow tui`（或 `npm start -- tui`）。按 `?` 打開說明。

- **08.1｜看板操作**：`h/l` 切換欄、`j/k` 選擇卡片、`H/L` 移動卡片（待辦 → 進行中會啟動 agent；→ 已完成會清理 worktree）。
- **08.2｜卡片**：`Enter` 進入卡片的終端（tmux 用 `Ctrl+b d` 回到看板，pty 用 `Ctrl+]`）、`n` 新增、`e` 編輯、`d` 看 diff、`w` 在瀏覽器開啟 Web UI。
- 元件：`packages/tui/src/index.ts`、`task-form.ts`。

## 09｜CLI

沒有畫面的入口。完整說明在 [AGENTS.md](../AGENTS.md) 的 Commands 各節和 `vibeflow --help`：`task create|update|start|list|show|send|fork|tag|move|status|artifact|verify`、`tag …`、`dispatch`、`report …`、`taste list|show|metrics|add|approve|reject|retire|enforce|scoring|retro`（品味循環：[cli-reference](cli-reference.md#cli-taste-taste-loop)）、`status|stop|shutdown|open|doctor|update|tui`。驗證 CLI 時，確認看板（01）上看到的結果和 CLI 印出的一致。

## 10｜手機 App（PWA）

**入口：** 手機打開中繼的網址。iPhone 要先在 Safari 加到主畫面，再從主畫面打開。底部是「現在」「Agent」「工廠」「看板」四個分頁和「新增」（電腦上沒有 agent 時沒有「Agent」）；標題列顯示電腦名稱與連線狀態，配對多台電腦時從這裡切換。10.1、10.3 至 10.6、10.8、10.9 與 10.11 的主要流程由 `e2e/mobile.e2e.mjs` 走過；通知、安裝與鍵盤要在實機上確認。

- **10.1｜配對**：從主畫面打開 → 輸入電腦上的 8 碼配對碼 → 比對六位數，按「數字相同」或「不相同」→ 等電腦按「相符，允許」→ 選擇是否開啟通知。**預期：** iPhone 在 Safari 打開時只顯示加到主畫面的步驟，不提供配對；數字不同時配對作廢並說明原因；略過通知也能使用。
- **10.2｜現在**：第一個分頁。上半是「等你決定」，下半是「進行中」，看板與工廠合在一起。**預期：** 每一項寫出要決定什麼、依據與按鈕，等最久的在前；沒有事時寫「沒有事要你處理」。在電腦上處理掉的項目會自動移除。
- **10.3｜回答權限**：等你決定裡的權限請求 →「允許一次」或「拒絕並說明」。**預期：** 顯示完整指令與專案，長指令要看到結尾才能允許。選擇題或看不到內容時不提供允許，改成「打開終端機畫面」。請求已經換過或處理過時不執行，並說明。
- **10.4｜工廠的決定與規格**：等你決定裡的工廠規劃與任務，按鈕與電腦相同，規劃的提問可以直接回答；規格可以閱讀後「確認並開始」或「確認並排進夜班」。**預期：** 停止、略過檢查、視為完成、不開 PR 直接收工要按住。改流程、拆分任務或相依關係要在電腦上處理。
- **10.5｜傳訊息**：卡片或任務詳情 → 下方輸入框。**預期：** 顯示 agent 已收到，或忙碌中、下一步會讀到；agent 沒有在執行時提供「恢復 session」；等權限時要先處理權限；工廠任務會先說明目前的步驟會暫停。待辦與已完成的卡片沒有輸入框。
- **10.6｜終端機畫面**：卡片詳情 → 打開終端機畫面。**預期：** 唯讀，只有 Enter、Esc、↑、↓、1、2、3 可以按；電腦上的終端機尺寸不變。
- **10.7｜看板與工廠**：看板切換待辦、進行中、已完成，可以依專案篩選並開始待辦卡；工廠可以看 agent 正在做的事、待辦進度、步驟、規格與報告，讓停止的任務接著做，開始或結束夜班。**預期：** 只看得到專案名稱，看不到電腦的路徑。沒有完成、刪除、commit、push 與合併。
- **10.8｜新增**：底部「新增」→ 工廠任務或看板卡片 → 選電腦最近使用的專案 → 送出。**預期：** 停在新項目的詳情；離線時草稿保留。
- **10.9｜斷線**：手機沒有網路，或電腦離線、睡眠、VibeFlow 沒開。**預期：** 保留最後的畫面與更新時間，會改變狀態的按鈕停用；輸入的文字保留，不會自動送出；送出後才斷線時顯示「確認中」，重新連線後查結果，不重複執行。
- **10.10｜通知**：停下來等你超過 30 秒、工廠任務完成、夜班結束。**預期：** 點通知打開那一張；通知沒有允許或拒絕按鈕；可以分別關閉，也可以隱藏標題。
- **10.11｜被撤銷**：在電腦上撤銷這支手機。**預期：** 立刻斷線，回到配對畫面並清除本機資料；當時離線的話，下次打開時清除。
- **10.12｜Agent**：「Agent」分頁列出進行中的目標、每個 agent 與聊天室的對話、結束的目標；要處理的也在「現在」。**預期：** 可以確認完成條件、回答問題、允許一次或這個目標都允許、拒絕並說明、說話、按住停止、看報告；新增目標、排程、記憶與檔案在電腦上做。規格：[agent-server](features/agent-server/spec.md)。

規格：[mobile-remote](features/mobile-remote/spec.md)。元件：`packages/mobile/src/`；中繼在 `packages/relay/`，電腦端在 `packages/core/src/remote/`。

## 維護方式

- 路徑 ID 不改號。新增或改變畫面、入口、按鈕名稱時，在同一個 PR 更新對應條目（前置、步驟、預期、規格連結）。
- 新功能加在它所屬的頁面底下；新頁面新增一個章節。
- 實際在 dev UI 走過的路徑才標 ✅，並更新盤點日期；沒有實測過就不標。
- 這份文件只寫使用者看得到的導覽和結果；資料流和 handler 寫在 `packages/core/IPC_API_MAP.md`，設計 token 寫在 `DESIGN.md`。
