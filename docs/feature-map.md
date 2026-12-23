# VibeFlow｜功能地圖與驗證路徑

**範圍：** Web UI（4 個頁面與頂列入口）、TUI、CLI。**盤點日期：** 2026-12-04（v4.20.1）。

從使用者能操作的畫面出發。每條路徑寫入口、操作與預期；後面附上相關的 spec 與元件，給設計或修改時用來找起點。設計任何畫面之前，先用這份地圖找到受影響的路徑，在 dev UI 實際走一遍，再動手。

## 怎麼用

1. 用頁面名稱或功能詞找到條目。先準備好測試環境：一個臨時 store，以及指向臨時資料夾的 `settings.workstationPath`（做法見 [AGENTS.md › Runtime verification](../AGENTS.md#runtime-verification-how-this-repo-is-tested)）。
2. 先走一條會碰到這次修改的路徑，再走一條對照路徑：空狀態、失敗、不同卡片狀態（待辦／進行中／已完成，一般卡／Master）。
3. 測完刪除所有測試用的資料夾和內容：臨時 store、臨時 repo、worktree、`tmux -L vibeflow` 裡的 `vf-<id>` session，以及 `~/Desktop` 底下這次產生的東西。

**盤點與實測分開：** 標 ✅ 的路徑在盤點當天的 dev UI 實際打開過；其他路徑是從程式碼整理的，主要是需要先啟動 agent 的流程（進行中卡片、派工、分岔）。「預期」是驗收目標，不代表已經驗證通過。

**快速定位：** 新增／編輯卡片 → 01.2＋01.3＋02.1；卡片狀態顯示 → 01.5＋02.2；終端機與版面 → 02.2＋02.7＋04；收件匣轉卡片 → 03.2＋01.2；夜間流程 → 05；卡片之間傳資訊 → 04.2。

## 頂列（每個頁面都有）

頁籤：**看板**／**任務詳情**／**工廠**／**更多 ▾**。等你的事不另開頁面，在卡片上處理（看板置頂、決定列）。「更多」的選單是：收件匣、終端機、下班派工 (N)、晨報，有沒有卡片可放的品味提案時多一項「品味提案 (n)」；目前在收件匣或終端機時，「更多」顯示該頁名稱。網址會記錄 `?view=board|workspace|canvas|github|terminals&task=<id>`（工廠的 `task` 是打開側邊欄的研究或工廠任務），重新整理後仍停在同一個畫面；舊的 `view=queue` 打開看板（[view-persistence](features/view-persistence/spec.md)、[attention-queue](features/attention-queue/spec.md)）。右側按鈕：

| 頁面 | 右側按鈕 |
|---|---|
| 所有頁面 | 夜班進行中時的狀態膠囊與「停止派工」（夜班沒開時不出現）、方案額度（Claude／Codex 分兩格，各一個 5 小時剩餘比例的小圓餅，滑鼠移上去看百分比；點開看 5 小時與每週額度，規格：[header-usage](features/header-usage/spec.md)）、設定、新增任務（旁邊的 ⌄ 選單：開回溯卡…）；終端機頁另有「新增 Terminal」；工廠頁另有操作提示與「新增研究」 |

元件：`renderer/components/ui/view-tabs.tsx`、`app-header-actions.tsx`、`pages/home.tsx`。

**快捷鍵**（每個頁面，[ux-improvements](features/ux-improvements/spec.md)）：`/` 切到看板並聚焦搜尋框，`n` 打開新增任務。正在輸入、焦點在終端機、輸入法組字、按著修飾鍵，或有對話框、選單打開時不觸發。元件：`lib/shortcuts.ts`。

頁籤上方可能出現兩條提示：

- **更新提示**：npm 有新版時出現，按「更新 VibeFlow」開系統終端機執行更新，只在安裝目錄不可寫入時加 `sudo`。**預期：** 安裝完成後 host 自動重新啟動成新版，頁面自動重新整理。規格：[npm-update-notice](features/npm-update-notice/spec.md)、[tmux-prompt-and-update-sudo](features/tmux-prompt-and-update-sudo/spec.md)。
- **tmux 提示**：host 用 pty 時出現（Windows 除外）。沒有 tmux 時說明影響；macOS 有 Homebrew 時有「安裝 tmux」，開系統終端機執行 `brew install tmux`。tmux 已裝但 host 還在用 pty 時，改成提示重新啟動。「不再提示」寫入 `settings.tmuxPromptDismissed`，右邊的關閉按鈕只隱藏到下次載入。**預期：** 選「不再提示」後重新整理、重新啟動都不再出現。2026-12-14 實測「tmux 已裝、host 用 pty」與「不再提示」；「沒有 tmux」那一版沒有實測。規格：[tmux-prompt-and-update-sudo](features/tmux-prompt-and-update-sudo/spec.md)。元件：`tmux-notice.tsx`。

## 01｜看板

**入口：** 頂列「看板」。三欄：待辦、進行中、已完成（名稱來自 `column-labels.ts`）。

- **01.1｜搜尋與篩選** ✅：在搜尋框輸入標題、描述、分支、id 或 PR，再用「專案篩選」「標籤篩選」做多選。**預期：** 三欄同時套用篩選；篩選條件在重新整理後保留（搜尋文字不保留）。被篩空的欄位寫「沒有符合的卡片」；畫面上一張都不剩時，欄位上方有「清除篩選」一次清掉搜尋、專案、標籤；符合的卡片在收合的已完成欄時，窄欄寫「n 張符合」，並可按「展開查看」。規格：[board-filters](features/board-filters/spec.md)、[ux-improvements](features/ux-improvements/spec.md)。元件：`board-columns.tsx`。
- **01.2｜新增任務** ✅：按頂列或待辦欄底部的「新增任務」→ 選「一般任務」或「Master」→ 填標題、描述（可以直接拖檔案進來當附件）→ 選專案資料夾（從最近使用的清單、資料夾選擇器，或輸入路徑後按 Enter）→「建立分支」開關、Agent、Model（不指定時由 Jev 選擇）、推理強度、Auto Mode → 按「建立任務」。**預期：** 卡片出現在待辦欄最上方，顯示分支名稱，並標註「（開始時建立）」；這時還不會建立 worktree。規格：[task-form-layout](features/task-form-layout/spec.md)、[no-branch-cards](features/no-branch-cards/spec.md)、[jev-routing](features/jev-routing/spec.md)、[master-cards](features/master-cards/spec.md)。元件：`new-task-dialog.tsx`、`task-form-layout.tsx`、`project-folder-picker.tsx`。
- **01.2a｜品味評分開關**：新增任務、編輯待辦卡的「執行」區有「品味評分」開關（預設開）；進行中卡的任務頁籤與已完成卡的描述頁籤也有，按下立即生效。**預期：** 關閉後這張卡完成時不打分；已排隊但還沒開始的材料被丟掉，正在打的那次跑完。master／造型卡沒有這個開關。規格：[taste-loop](features/taste-loop/spec.md)。元件：`taste-scoring-toggle.tsx`、`task-form-layout.tsx`。
- **01.3｜開啟待辦卡** ✅：點擊待辦卡 → 右側出現 sheet，可以修改標題、描述、專案、分支、Agent、Model、推理強度、Auto Mode →「儲存變更」或「開始執行」；按住垃圾桶可以刪除。**預期：** 只有待辦卡可以編輯；開始後卡片移到進行中，agent 開始執行。規格：[task-sheet](features/task-sheet/spec.md)。元件：`edit-task-dialog.tsx`。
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
- **02.5｜終端機裡的檔案路徑**：在終端機輸出中點擊本機檔案路徑。**預期：** 圖片和文字檔會在預覽中打開。規格：[terminal-file-preview](features/terminal-file-preview/spec.md)。元件：`terminal-file-preview.tsx`。
- **02.6｜單卡／多卡** ✅：任務詳情預設單卡；多卡只能在設定 › 實驗功能開啟（頂列的切換鈕已移除）。**預期：** 每四張進行中的卡片排成一組，每格有自己的 inspector 和版面選單；切換模式時終端機不會重新掛載。規格：[multi-card-workspace](features/multi-card-workspace/spec.md)。元件：`kanban-board.tsx`、`layout-menu.tsx`。
- **02.7｜多卡的 master／slave 辨識**：多卡模式下，master 的標題列有「Master」標籤，它派出的卡有「Master 標題」標籤（點一下切到 master），兩者 pane 頂端有 master 色的細條。元件：`task-workspace-panel.tsx`、`kanban-board.tsx`。規格：[text-drag-and-pane-identity](features/text-drag-and-pane-identity/spec.md)。

- **02.9｜決定列** ✅：進行中卡有等你的事時，琥珀色的決定列（種類、標題、依據、按鈕）出現在兩處：在看板點卡片打開的卡片詳情最上方，以及任務詳情終端機上方。多件時右側「下一件（i/n）」輪換。終端機上方不顯示「打開終端機」；卡片詳情裡按會離開的動作（打開終端機、看留言、看這段 diff）會關掉卡片詳情並切到任務詳情。送出失敗時下方一行寫原因與「重試」。**預期：** 處理完決定列消失，終端機不重新掛載。元件：`decision-bar.tsx`、`edit-task-dialog.tsx`、`attention-failure-line.tsx`。

## 02a｜等你的事（不另開頁面）

「等你」頁已在 2026-12-16 拿掉：卡住、驗收需要你、已停下未讀、PR 新留言都在那張卡上處理（01.11 置頂、02.9 決定列）。排序照舊：卡住 → 驗收需要你 → 已停下未讀 → PR 新留言 → 品味提案。

- **02a.1｜品味的兩種項目**：`驗收需要你` 在決定列，依據是第一筆發現、檔案、對應的品味（或「新候選」）與「還有 n 項」，按鈕為 `看這段 diff`（打開該卡的 diff 並捲到該檔）、`交給 agent 再修一次`、`接受現況`，有對應品味時多一個「這條不對？」→ 一句理由 → `廢除這條品味`。`品味提案` 的依據是為什麼、落實在哪層與為何不能更高、必須抓到的錯誤；按鈕為 `核准並建立升級卡`、`改層級…`（四選一）、`拒絕…`（理由必填）。提案來自已完成卡時，在那張卡右側欄的「品味」列直接處理；來自進行中卡時在決定列；沒有卡時在「更多 › 品味提案」對話框。元件：`taste-attention.ts`、`attention-item-view.tsx`、`done-task-sheet.tsx`、`taste-proposals-dialog.tsx`。
- **02a.2｜通知** ✅：點系統通知 → 打開那張卡。

規格：[attention-queue](features/attention-queue/spec.md)。元件：`attention-item-view.tsx`、`decision-bar.tsx`、`more-menu.tsx`；項目與排序在 `lib/attention.ts`，PR 留言每 60 秒由 `lib/use-pr-comments.ts` 輪詢。

## 02b｜工廠

**入口：** 頂列「工廠」。左邊是規劃區（研究與已確認的任務），中間是執行區（每個閉環樣板一條泳道），右邊是成品區（收工的任務）。工廠的任務不是看板的卡片：看板、任務詳情與看板的等你都不會出現它們。資料在 `<store>/canvas-state.json` 與 `<store>/canvas/`。

- **02b.1｜交給工廠** ✅：「交給工廠」→ 選專案、寫想完成什麼 →「開始」。**預期：** 規劃區多一張研究卡，打開寬版研究側邊欄；研究 session 在研究資料夾裡跑，對專案唯讀，不建 branch。agent 判斷類型（側邊欄顯示理由）並交出 spec、plan、tasks.json、scope.json（調查交 conclusion.md）後，研究變「等你確認」；規格確認設為「小任務自動通過」或「全自動」且符合條件時，直接開始並標示「規格自動通過」。
- **02b.2｜確認研究** ✅：研究側邊欄底部顯示範圍（小／中／大與依據）和待確認事項；改任務標題、base、相依、建議的閉環、範圍（這張負責哪些部分，會交給執行與驗收的 agent）、拆成多張時每張負責的驗收條件（沒有任務負責的條件會列出來）→「確認並開始 N 張任務」。**預期：** 有指定閉環的任務立刻進入該閉環；不指定的留在規劃區「待開始 · 可拖曳」（按鈕變成「確認，產出 N 張任務」），之後可拖曳，或在側邊欄按「開始」進入建議的閉環。「繼續研究」或在對話裡補充會把研究送回研究中，agent 那一回合結束後自動重新檢查，通過就回到等你確認；研究中也可以按「重新檢查」立刻檢查；調查以結論收尾，可「轉成任務」。確認後 Claude 的研究對話自動關閉，從「已確認的研究」打開後按「追問」接回；按住「刪除」移除研究，任務保留。
- **02b.3｜接手自己的 PR**：「交給工廠」貼上 PR 連結 →「開始」。**預期：** 不做研究，直接進入 PR 照護。別人的 PR、不屬於所選專案的 PR、已經有任務在處理的 PR 會說明原因，不開始。
- **02b.4｜拖到起點** ✅：把已確認的任務拖到閉環第一個節點的「起點」（只有起點接受；泳道在畫面外時，拖到畫面邊緣停住會自動平移）。**預期：** 這時才建 branch 與 worktree，節點依序各開一個新 session；超過同時執行上限時排「等空位」（等你、等額度、等 PR 的任務不占名額）；同一個 CLI 額度用盡時排「等額度恢復」，恢復後執行中的任務接著原本的 session 做；相依沒收工時等著。進行中、還沒改程式的任務可以拖回規劃區。
- **02b.5｜退回與等你** ✅：判定節點沒過時照樣板退回前面的節點，泳道上的虛線標出退回規則與次數；次數用完、同一條驗收條件連續兩次沒過、開 PR 前發現改動超出規格範圍、檢查沒過、權限、沒回報、等你回覆、等我確認時任務停下來。**預期：** 左下角出現「N 張在等你 · 跳過去」，點了平移到那張任務並打開節點側邊欄，最上方是決定列。agent 結束回合沒回報但留了話（例如問要不要送出 PR 回覆草稿）時是「等你回覆」：決定列顯示那則回覆全文，「回覆…」把文字送進同一個 session，agent 接著做，決定列消失。
- **02b.6｜節點側邊欄** ✅：點節點上的任務。**預期：** Terminal（關掉側邊欄、切分頁、平移都不重開）、節點設定（這張任務用的樣板版本）、前面節點的產出、歷程；按鈕有重跑這個節點、退回到…、按住停止閉環、按住刪除、回到研究追問（研究還在時）。任務有 PR 或 branch 時，標題下方是跟任務詳情相同的 PR 膠囊（CI、留言、合併狀態、Ready for review、刷新）；在「監看 PR review」等下一輪時按刷新，監看會立刻檢查一次。監看期間的所有 PR 狀況都在同一個 session 裡處理，等下一輪時任務標記顯示「監看中 · 等 PR 的新狀況」，terminal 照常可以輸入。
- **02b.12｜追加或調整** ✅：任務側邊欄底部的「追加或調整」輸入框（⌘／Ctrl＋Enter 送出）。**預期：** 目前的步驟暫停、session 保留，任務顯示「正在評估調整」，Terminal 換成評估的 session。沒有改到規格時，文字送進原本的 session 接著做；改到規格時列出差異、從哪裡重做與會保留的部分，照流程的關卡停下或自動套用，新版生效後回到寫程式的步驟，分支與 PR 沿用。按鈕依結果有「確認新版」「另開一張任務」「併入這張」「放棄調整」「重試」。「規格版本」分頁看每一版的內容、差異和當時寫的文字，也能在分支沒有變動時改流程。成品側邊欄的同一個位置是「以這張為基礎開新任務」。
- **02b.13｜夜班** ✅：頂列下方的「夜班」。任務的來源有三個：「交給工廠」的「規格通過後：排進夜班」（記在 `localStorage` 的 `vibeflow:canvas-schedule`）、確認規格時的「確認並排進夜班」、任務側邊欄的「排進夜班」（執行中是「做完這一步後排進夜班」）。**預期：** 排進時立刻做入夜檢查，這時還沒有 branch；沒過的任務停在「等你決定」，可以「重新檢查」「現在開始」「移出夜班」。清單可以調整順序、現在開始、移出，也會提醒相依與可能衝突的檔案。「開始夜班」或設定的自動開始（預設關閉，22:00 到 07:00）後依序執行，預設最多同時 2 張；需要決定的任務放一邊並換下一張；review 留言留到夜班結束。看板的下班派工開著時不能開始，反過來也一樣。
- **02b.14｜昨晚的結果** ✅：夜班結束後出現在工廠最上方。**預期：** 列出已開的 PR、等你決定、其他任務的狀況、沒有開始的原因與等待額度的時間，按「看完了」才收起；開始時間 VibeFlow 沒開而整晚略過時也在這裡說明。
- **02b.7｜收工** ✅：通過最後一個節點。**預期：** 任務停在收工節點（「今天 N」可展開），worktree 移除、branch 保留；打開中的側邊欄變成成品側邊欄。
- **02b.8｜樣板編輯** ✅：泳道「編輯」或「＋ 新增閉環樣板」。**預期：** 插入（點 ＋ 或拖節點範本）與移除節點、改節點設定、設退回規則與鎖定；「儲存為 vN」存新版本，跑中的任務繼續用開始時的版本；內建閉環可按住「恢復內建」；同時執行上限與這個閉環的「規格確認」（每次確認／小任務自動通過／全自動）在這裡改。自訂閉環可按住刪除。
- **02b.9｜畫板與網址** ✅：拖曳空白處平移、Ctrl／⌘＋滾輪縮放（40%～160%）、右下角縮放與「符合畫面」。**預期：** 重新整理後視角（`localStorage` 的 `vibeflow:canvas-viewport`）、`view=canvas` 與打開的側邊欄都還在；第一次打開時從規劃區開始，縮放不低於 85%，其餘用平移看；「符合畫面」才縮到看得見全部。
- **02b.11｜成品區** ✅：畫板右邊的「成品區」，或收工節點「今天 N」裡的任務。**預期：** 收工的任務依專案分組（最近有收工的專案在前、組內最新的在上，每組先顯示 5 個，「顯示全部 N 個」；組可收合，記在 `localStorage` 的 `vibeflow.canvas.outputs.collapsed`）。點開是成品側邊欄，沒有 Terminal：歷程、產出（spec、plan、驗收條件、報告）、Git diff（本機 branch 還在用 git，刪了改讀 PR 的檔案，都沒有時寫原因）、品味（評分狀態、這個任務的候選與提案）。網址 `task=<id>`，重新整理還在。
- **02b.10｜通知**：工廠任務停下來等你或收工時跳通知（尊重通知設定；正在看那張任務時不跳）。**預期：** 點 toast 或系統通知打開工廠與那張任務的側邊欄。

規格：[agent-canvas](features/agent-canvas/spec.md)、[factory-autopilot](features/factory-autopilot/spec.md)。元件：`renderer/components/canvas/*`、`lib/canvas-view.ts`、`lib/use-canvas.ts`；CLI 回報見 [cli-reference › CLI canvas](cli-reference.md#cli-canvas-agent-canvas)。

## 03｜收件匣

**入口：** 頂列「更多」→「收件匣」。三個頁籤：Jira、Issues、Pull Requests。資料來自使用者自己登入的 `gh` 和 `acli`，所以內容是使用者帳號下的真實資料，截圖或寫進文件前要先去識別化。

- **03.1｜瀏覽與篩選** ✅：切換頁籤 → Issues 和 PR 依 repo 分欄（Jira 分成四欄），可以用專案、指派對象、作者篩選 → 按「重新整理」強制重新抓取。**預期：** 快取 5 分鐘；沒有登入時提示到設定的「帳號連線」。規格：[github-issues-prs](features/github-issues-prs/spec.md)、[github-filters](features/github-filters/spec.md)、[jira-inbox](features/jira-inbox/spec.md)、[jira-board-scope](features/jira-board-scope/spec.md)、[work-order-page](features/work-order-page/spec.md)。元件：`github-view.tsx`、`github-filter-menu.tsx`、`jira-panel.tsx`、`inbox-view.tsx`。
- **03.2｜轉成卡片** ✅（按鈕）：點擊項目 → 詳情 modal →「建立卡片」。**預期：** 打開已經預先填好內容的新增任務表單（只引用該項目，也可以建成 Master）；建立後，卡片會連結到那個 Issue 或 PR。規格：[task-sheet](features/task-sheet/spec.md)。

## 04｜終端機

**入口：** 頂列「終端機」。

- **04.1｜獨立終端機** ✅（空狀態）：「新增 Terminal」→ 選專案或資料夾。**預期：** 在那個目錄開一個不屬於任何卡片的 shell；每個 Terminal 固定半寬、640px 高，依開啟順序兩個一排（頁面窄時一排一個），不能拖曳或改大小；關掉一個，後面的往前補；重新整理後還在。分岔和成員的 session 也排在這裡。沒有開任何 Terminal 時顯示「尚未開啟 Terminal」。規格：[terminal-grid](features/terminal-grid/spec.md)、[terminal-page-columns](features/terminal-page-columns/spec.md)。元件：`terminal-grid.tsx`、`standalone-terminal.tsx`、`terminal-host.tsx`。
- **04.2｜拖曳文字到另一個 Terminal**：在一個 Terminal 選取文字 → 按住選取區拖到另一個 Terminal 放開（全螢幕 Claude 要先按住 Shift 才能選取）。**預期：** 文字以貼上（bracketed paste）的方式進入目標，不會自動按 Enter；拖回同一個 Terminal 沒有作用；只點一下選取區會取消選取。規格：[text-drag-and-pane-identity](features/text-drag-and-pane-identity/spec.md)。元件：`task-terminal.tsx`、`terminal-text-drag.ts`。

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

**入口：** 頂列齒輪。左側導覽列有 8 個分類：

| 分類 | 內容 | 規格 |
|---|---|---|
| 一般 | 版本與更新提示、Auto Mode 預設、工作站資料夾、System Prompt | [npm-update-notice](features/npm-update-notice/spec.md) |
| 外觀 | 背景圖與玻璃效果 | [settings-glass](features/settings-glass/spec.md) |
| 通知 | 卡片到哪些階段時提醒 | [task-progress](features/task-progress/spec.md) |
| 下班派工 | 並行數、額度等待、晨報的 agent、model、effort | [night-shift](features/night-shift/spec.md) |
| 模型與 Agent | Claude Code 全螢幕開關、Jev 自動選擇、各 CLI 的 model 清單與重新整理 | [claude-fullscreen](features/claude-fullscreen/spec.md)、[agent-model-catalog](features/agent-model-catalog/spec.md) |
| 帳號連線 | GitHub CLI 與 Atlassian（Jira）登入 | [jira-inbox](features/jira-inbox/spec.md) |
| Library | skill／prompt／script 的新增、編輯、匯入，以及還原內建版本 | [builtin-skills](features/builtin-skills/spec.md) |
| 實驗功能 | 多卡工作區 | [multi-card-workspace](features/multi-card-workspace/spec.md) |

- **07.1｜Claude Code 全螢幕**：設定 › 模型與 Agent → 打開「Claude Code 全螢幕」→ 儲存設定 → 啟動或 resume 一張 Claude 卡片。**預期：** 預設是關閉；開啟後下一次啟動的 Claude 使用全螢幕畫面（輸入框固定在底部，對話要用滑鼠滾輪捲動 Claude 自己的畫面，終端機右側的捲軸看不到對話）；關閉後的下一次啟動回到一般模式。執行中的卡片不受影響，Codex 也不受影響。

元件：`settings-dialog.tsx`、`settings-nav.tsx`、`appearance-settings.tsx`、`notification-settings.tsx`、`library-panel.tsx`、`update-check-section.tsx`。

**沒有入口的功能：** 遠端控制（`remote-share-dialog.tsx`）目前沒有任何地方會打開它（見 `pages/home.tsx`），所以不列入路徑。

## 08｜TUI

**入口：** `vibeflow tui`（或 `npm start -- tui`）。按 `?` 打開說明。

- **08.1｜看板操作**：`h/l` 切換欄、`j/k` 選擇卡片、`H/L` 移動卡片（待辦 → 進行中會啟動 agent；→ 已完成會清理 worktree）。
- **08.2｜卡片**：`Enter` 進入卡片的終端（tmux 用 `Ctrl+b d` 回到看板，pty 用 `Ctrl+]`）、`n` 新增、`e` 編輯、`d` 看 diff、`w` 在瀏覽器開啟 Web UI。
- 元件：`packages/tui/src/index.ts`、`task-form.ts`。

## 09｜CLI

沒有畫面的入口。完整說明在 [AGENTS.md](../AGENTS.md) 的 Commands 各節和 `vibeflow --help`：`task create|update|start|list|show|send|fork|tag|move|status|artifact|verify`、`tag …`、`dispatch`、`report …`、`taste list|show|metrics|add|approve|reject|retire|enforce|scoring|retro`（品味循環：[cli-reference](cli-reference.md#cli-taste-taste-loop)）、`status|stop|shutdown|open|doctor|update|tui`。驗證 CLI 時，確認看板（01）上看到的結果和 CLI 印出的一致。

## 維護方式

- 路徑 ID 不改號。新增或改變畫面、入口、按鈕名稱時，在同一個 PR 更新對應條目（前置、步驟、預期、規格連結）。
- 新功能加在它所屬的頁面底下；新頁面新增一個章節。
- 實際在 dev UI 走過的路徑才標 ✅，並更新盤點日期；沒有實測過就不標。
- 這份文件只寫使用者看得到的導覽和結果；資料流和 handler 寫在 `packages/core/IPC_API_MAP.md`，設計 token 寫在 `DESIGN.md`。
