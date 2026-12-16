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

頁籤：**看板**／**任務詳情**／**等你**／**更多 ▾**。「等你」有項目時顯示琥珀色數字，這是全 app 唯一的待辦數字。「更多」的選單是：收件匣、終端機、（Agent 頁開啟時）Agent、下班派工 (N)、晨報；目前在收件匣、終端機或 Agent 時，「更多」顯示該頁名稱。網址會記錄 `?view=board|workspace|queue|github|terminals&task=<id>`，在「等你」頁多一個 `item=<種類>:<卡片 id>`，重新整理後仍停在同一個畫面（[view-persistence](features/view-persistence/spec.md)、[attention-queue](features/attention-queue/spec.md)）。右側按鈕：

| 頁面 | 右側按鈕 |
|---|---|
| 所有頁面 | 夜班進行中時的狀態膠囊與「停止派工」（夜班沒開時不出現）、設定、新增任務（旁邊的 ⌄ 選單：開回溯卡…）；終端機頁另有「新增 Terminal」 |

元件：`renderer/components/ui/view-tabs.tsx`、`app-header-actions.tsx`、`pages/home.tsx`。

頁籤上方可能出現兩條提示：

- **更新提示**：npm 有新版時出現，按「更新 VibeFlow」開系統終端機執行更新，只在安裝目錄不可寫入時加 `sudo`。**預期：** 安裝完成後 host 自動重新啟動成新版，頁面自動重新整理。規格：[npm-update-notice](features/npm-update-notice/spec.md)、[tmux-prompt-and-update-sudo](features/tmux-prompt-and-update-sudo/spec.md)。
- **tmux 提示**：host 用 pty 時出現（Windows 除外）。沒有 tmux 時說明影響；macOS 有 Homebrew 時有「安裝 tmux」，開系統終端機執行 `brew install tmux`。tmux 已裝但 host 還在用 pty 時，改成提示重新啟動。「不再提示」寫入 `settings.tmuxPromptDismissed`，右邊的關閉按鈕只隱藏到下次載入。**預期：** 選「不再提示」後重新整理、重新啟動都不再出現。2026-12-14 實測「tmux 已裝、host 用 pty」與「不再提示」；「沒有 tmux」那一版沒有實測。規格：[tmux-prompt-and-update-sudo](features/tmux-prompt-and-update-sudo/spec.md)。元件：`tmux-notice.tsx`。

## 01｜看板

**入口：** 頂列「看板」。三欄：待辦、進行中、已完成（名稱來自 `column-labels.ts`）。

- **01.1｜搜尋與篩選** ✅：在搜尋框輸入標題、描述、分支、id 或 PR，再用「專案篩選」「標籤篩選」做多選。**預期：** 三欄同時套用篩選；篩選條件在重新整理後保留。規格：[board-filters](features/board-filters/spec.md)。元件：`board-columns.tsx`。
- **01.2｜新增任務** ✅：按頂列或待辦欄底部的「新增任務」→ 選「一般任務」或「Master」→ 填標題、描述（可以直接拖檔案進來當附件）→ 選專案資料夾（從最近使用的清單、資料夾選擇器，或輸入路徑後按 Enter）→「建立分支」開關、Agent、Model（不指定時由 Jev 選擇）、推理強度、Auto Mode → 按「建立任務」。**預期：** 卡片出現在待辦欄最上方，顯示分支名稱，並標註「（開始時建立）」；這時還不會建立 worktree。規格：[task-form-layout](features/task-form-layout/spec.md)、[no-branch-cards](features/no-branch-cards/spec.md)、[jev-routing](features/jev-routing/spec.md)、[master-cards](features/master-cards/spec.md)。元件：`new-task-dialog.tsx`、`task-form-layout.tsx`、`project-folder-picker.tsx`。
- **01.2a｜品味評分開關**：新增任務、編輯待辦卡的「執行」區有「品味評分」開關（預設開）；進行中卡的任務頁籤與已完成卡的描述頁籤也有，按下立即生效。**預期：** 關閉後這張卡完成時不打分；已排隊但還沒開始的材料被丟掉，正在打的那次跑完。master／造型卡沒有這個開關。規格：[taste-loop](features/taste-loop/spec.md)。元件：`taste-scoring-toggle.tsx`、`task-form-layout.tsx`。
- **01.3｜開啟待辦卡** ✅：點擊待辦卡 → 右側出現 sheet，可以修改標題、描述、專案、分支、Agent、Model、推理強度、Auto Mode →「儲存變更」或「開始執行」；按住垃圾桶可以刪除。**預期：** 只有待辦卡可以編輯；開始後卡片移到進行中，agent 開始執行。規格：[task-sheet](features/task-sheet/spec.md)。元件：`edit-task-dialog.tsx`。
- **01.4｜卡片選單** ✅：點卡片上的「⋯」，選項有：編輯任務、排進今晚／取消排進今晚、標籤…、按住刪除（會清理 worktree）。在派工中的進行中卡片上，還會多出「改方向重派…」。**預期：** 排進今晚後卡片出現「準備開工」標籤；完成卡片不會有標籤。按住刪除後（任一入口），看板卡片與工作區清單顯示「刪除中」並不能操作，直到 host 回應；失敗時跳 toast。規格：[time-cost-ux](features/time-cost-ux/spec.md)、[card-tags-reorder](features/card-tags-reorder/spec.md)、[night-shift](features/night-shift/spec.md)。元件：`board-columns.tsx`、`task-tags.tsx`。
- **01.5｜拖曳與換欄**：抓住卡片的把手，在同一欄內拖曳排序，或拖到其他欄。拖到進行中會建立分支與 worktree，然後啟動 agent；拖到已完成會清理 PTY 與 worktree。**預期：** 欄內順序和任務詳情頁的清單一致；拖到已完成的卡片在清理期間顯示「收尾中」、不能開啟，清理失敗時跳 toast；建立失敗的卡片退回待辦，並在卡片上顯示原因。允許哪些移動：`renderer/lib/board-moves.ts`。規格：[lazy-branch-provisioning](features/lazy-branch-provisioning/spec.md)。
- **01.6｜在專案目錄開 Terminal** ✅（按鈕）：點卡片上的「>_」。**預期：** 在卡片的專案目錄開一個獨立的 Terminal（到終端機頁可以看到）。元件：`board-columns.tsx`、`terminal-grid.tsx`。
- **01.7｜已完成卡**：點擊已完成卡 → sheet 有「描述／成果」兩個頁籤，還有位置、所屬 Master、用量，以及按 commit 分組的 Git diff。**預期：** 卡片唯讀；diff 先讀本機的 base，讀不到時改用 PR（`gh`），再讀不到就顯示原因。規格：[commit-diff](features/commit-diff/spec.md)。元件：`done-task-sheet.tsx`、`commit-diff.tsx`。
- **01.8｜Master 卡**：Master 卡在看板上會列出它的 Slave 卡片；它的所有卡片都完成後，把 Master 拖到已完成，會依序清理每張卡片。規格：[master-cards](features/master-cards/spec.md)。
- **01.2b｜驗收狀態與驗收紀錄**：進行中卡片的驗收狀態（`驗收中 n/2`、`修正中 n/2`、`需要你`）和卡住、已停下共用看板卡片的狀態行、任務詳情清單第二行與接續摘要的 pill；`驗收通過` 只在接續摘要。任務頁籤第四個圖示「驗收紀錄」列出每一輪的檢查與發現，並有「開始驗收／再驗收一次」；流程卡、master、造型卡沒有。**預期：** 看板上只有一行琥珀色狀態，沒有徽章；紀錄頁沒有主要按鈕。元件：`card-state.ts`、`taste-verify-log.tsx`。
- **01.2c｜標記品味**：Git diff 頁籤打開單一檔案 → 標頭「標記品味」→ 底部展開表單（引用片段、一句意見、好／壞品味）→ 送出。**預期：** 同一個視窗出現「已加入候選」。元件：`diff-file.tsx`。
- **01.9｜開回溯卡**：按「新增任務」旁的 ⌄ →「開回溯卡…」→ 選專案資料夾、填錯誤描述 →「建立回溯卡」。**預期：** 待辦欄最上方出現「回溯：<錯誤第一行>」，描述要 agent 找出原因並修正，再用 `vibeflow taste add --moment production` 記下能更早抓到它的品味。2026-12-16 在臨時 store 實測。規格：[taste-loop](features/taste-loop/spec.md)。元件：`app-header-actions.tsx`、`retro-card-dialog.tsx`。

- **01.10｜已完成欄收合** ✅：已完成欄預設是一條窄欄（欄名、張數、「展開」）；拖卡片進窄欄就是完成。按「展開」恢復完整欄，「收合」再收起；選擇記在這個瀏覽器，重新整理後保留。規格：[attention-queue](features/attention-queue/spec.md)。元件：`board-columns.tsx`。
- **01.11｜等你的卡置頂** ✅：進行中欄裡，等你的卡排在最上面，欄名寫「n 張等你」，卡片底部用琥珀色寫原因；置頂只是顯示順序，處理完回到原位，置頂的卡不能在欄內拖曳。元件：`board-columns.tsx`、`lib/attention.ts`。

## 02｜任務詳情（工作區）

**入口：** 頂列「任務詳情」，或在看板點進行中的卡片。左側是可以收合的清單：上半是進行中，下半是待辦，從待辦往上拖就會開始執行。

- **02.1｜選一張待辦卡** ✅：在清單點擊待辦卡。**預期：** 右側顯示描述、專案、基準分支、分支（標註「開始時建立」）、Agent，以及「編輯」「開始」按鈕。沒有進行中的卡片時，主區域會顯示空狀態，並提供「新增任務」。元件：`workspace-task-rail.tsx`、`backlog-task-pane.tsx`。
- **02.2｜進行中卡片的工作區**：點擊進行中的卡片 → 左邊是終端機（上方有一行接續摘要，顯示目前狀態和原因），右邊是可以停靠或收合的 inspector。一般卡的頁籤是「任務／Artifacts／Git diff」，Master 是「Slaves／任務／Artifacts」。任務頁籤裡有 todo 進度、用量和 PR 狀態（CI、留言、合併狀態、Ready for review、手動刷新）。**預期：** 卡片狀態分成執行中、卡住、等待額度、已停止四種；PR 狀態每 60 秒更新一次。規格：[workspace-layout](features/workspace-layout/spec.md)、[workspace-hub](features/workspace-hub/spec.md)、[task-progress](features/task-progress/spec.md)、[pr-status-panel](features/pr-status-panel/spec.md)、[commit-diff](features/commit-diff/spec.md)。元件：`task-workspace-panel.tsx`、`resume-summary.tsx`、`task-progress.tsx`、`pr-status-panel.tsx`。
- **02.3｜按住新 Session 接續**：在工作區長按「新 Session 接續」。**預期：** 結束目前的 agent，改開一個新 session，只帶卡片內容、分支與 PR 狀態、todo 和上一次的最後回覆；程式碼和用量都保留。agent 正在工作時會被拒絕。規格：[fresh-session-continuation](features/fresh-session-continuation/spec.md)。
- **02.4｜分岔對話**：在 Claude 卡片上選「分岔對話」。**預期：** 終端機旁多出一格分岔出來的 session（每張卡最多三格），可以移動或關閉；分岔不計入卡片用量。Codex 卡片或還沒執行過的卡片會說明為什麼不能分岔。規格：[side-chat-fork](features/side-chat-fork/spec.md)、[terminal-quadrants](features/terminal-quadrants/spec.md)。元件：`workspace-terminals.tsx`、`quadrant-grid.tsx`。
- **02.5｜終端機裡的檔案路徑**：在終端機輸出中點擊本機檔案路徑。**預期：** 圖片和文字檔會在預覽中打開。規格：[terminal-file-preview](features/terminal-file-preview/spec.md)。元件：`terminal-file-preview.tsx`。
- **02.6｜單卡／多卡** ✅：任務詳情預設單卡；多卡只能在設定 › 實驗功能開啟（頂列的切換鈕已移除）。**預期：** 每四張進行中的卡片排成一組，每格有自己的 inspector 和版面選單；切換模式時終端機不會重新掛載。規格：[multi-card-workspace](features/multi-card-workspace/spec.md)。元件：`kanban-board.tsx`、`layout-menu.tsx`。
- **02.7｜多卡的 master／slave 辨識**：多卡模式下，master 的標題列有「Master」標籤，它派出的卡有「Master 標題」標籤（點一下切到 master），兩者 pane 頂端有 master 色的細條。元件：`task-workspace-panel.tsx`、`kanban-board.tsx`。規格：[text-drag-and-pane-identity](features/text-drag-and-pane-identity/spec.md)。

- **02.9｜決定列** ✅：選中的進行中卡有等你的事時，終端機上方出現琥珀色的決定列（種類、標題、依據、按鈕），多件時右側寫「還有 n 件」。動作是「打開終端機」時不顯示該按鈕。**預期：** 處理完決定列消失，終端機不重新掛載。元件：`decision-bar.tsx`。

## 02a｜等你

**入口：** 頂列「等你」。一次只看一件：左邊清單只用來導覽，中間是標題、依據與按鈕，上方有 `‹ ›` 與「稍後」。排序：卡住 → 驗收需要你 → 已停下未讀 → PR 新留言 → 品味提案；同種類舊的在前。

- **02a.1｜處理一件** ✅：按「打開終端機」→ 切到任務詳情並選中那張卡；「標成已讀」→ 立刻換下一件，數字減一；「稍後」→ 移到清單最後，只在這個分頁有效。**預期：** 正在看的那件被別處處理掉時，顯示下一件並在通知列寫「這件已在別處處理」。
- **02a.1a｜品味的兩種項目**：`驗收需要你` 的依據是第一筆發現、檔案、對應的品味（或「新候選」）與「還有 n 項」，按鈕為 `看這段 diff`（打開該卡的 diff 並捲到該檔）、`交給 agent 再修一次`、`接受現況`，有對應品味時多一個「這條不對？」→ 一句理由 → `廢除這條品味`。`品味提案` 的依據是為什麼、落實在哪層與為何不能更高、必須抓到的錯誤；按鈕為 `核准並建立升級卡`、`改層級…`（四選一）、`拒絕…`（理由必填）。同一件事在等你與該卡的決定列是同一項，處理一處兩處都消失。已完成卡的右側欄有候選時多一列「品味」，有提案時連到等你。元件：`taste-attention.ts`、`attention-item-view.tsx`、`done-task-sheet.tsx`。
- **02a.2｜空狀態** ✅：沒有任何項目 →「沒有等你的事」，沒有按鈕，頁籤沒有數字；有品味資料時下面多一行品味摘要。
- **02a.3｜通知** ✅：點系統通知 → 打開「等你」並停在對應的那件；那張卡沒有等你的事時打開卡片。

規格：[attention-queue](features/attention-queue/spec.md)。元件：`attention-view.tsx`、`attention-item-view.tsx`、`more-menu.tsx`；項目與排序在 `lib/attention.ts`，PR 留言每 60 秒由 `lib/use-pr-comments.ts` 輪詢。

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

## 06｜Agent（實驗）

**入口：** 頂列「Agent」（標「實驗」；預設關閉，設定 › 實驗功能打開。沒設定過選擇、但已經有成員、成員卡或流程卡的舊資料，升級時視為已開啟）。

**預期：** 關閉時頁籤不出現、網址指到它會回到看板；core 也跟著停：派給成員、建立流程卡、手動覆盤與整理都回 `AGENT_CREW_OFF`（「Agent 頁已關閉，請先到設定 › 實驗功能開啟」），成員的卡完成後不覆盤，流程引擎不推進（舊版在關閉時留下的流程卡原地等待，打開後立即繼續），下班派工遇到有成員或流程的卡會標成卡住並寫出原因。還有進行中的流程卡或成員卡時不能關閉：開關彈回開，設定頁顯示「還有 N 張卡在進行：…」（`AGENT_CREW_BUSY`），要先完成卡片或停止流程。成員、經驗與造型資料關閉時都保留。

- **06.1｜新增成員** ✅（空狀態）：「新增成員」→ 名稱、指示、同時任務上限、Library skill、形象（可上傳圖片）。**預期：** 出現一張閒置的成員卡，名稱下方顯示「經驗 v0」；名稱重複（不分大小寫）或已滿 12 個時無法新增並說明原因。
- **06.2｜派工** ✅：成員卡「派工」→ 從待辦挑一張卡片（可搜尋）→「派工並開始」。**預期：** 卡片移到進行中並啟動，沿用卡片自己的 CLI、模型與 effort；成員顯示「x / 上限」；滿額時派工按鈕停用並說明。master、造型卡、由 master 啟動的卡片、前置卡片未完成的卡片會列出但不能選，並寫出原因。
- **06.3｜等你處理**：成員在等輸入或權限時顯示「前往處理」，儀表板「在等你」也列出。**預期：** 跳到那張卡的工作區。
- **06.4｜成員面板** ✅：點成員頭像或名稱，或成員卡上的「{n} 個提議待確認」「經驗待整理」。**預期：** 側欄最上方列出覆盤的提議（新守則、升格成指示），各有「核准」「修改後核准」「拒絕」，守則提議可勾「同時從指示刪掉這句」（預設不勾）；接著是指示、經驗（可編輯；超過 1,500 字時顯示提示與「整理」）、守則（新增、編輯、刪除，Codex 標「Codex 只提示」）、成員 skill（新增、編輯、刪除，顯示 n / 10）、版本（只保留最近 5 版，預設列最近 3 版、「顯示全部」展開其餘；可展開看每項變更與理由、可「回到這版」）、Library skill、進行中與最近完成的卡片。每次修改都會成為新版本；覆盤進行中時不能修改。打開面板後，卡片上的「新」標記消失。底部有移除、匯出、編輯（移除時卡片留在看板上繼續執行，成員資料夾刪除）。
- **06.5｜覆盤** ✅：成員的卡片在「完成並清理」後，背景用卡片自己的 CLI 與模型覆盤。**預期：** 成員卡顯示「覆盤中」；完成後有學到東西就多一個版本、標「新」，最近完成的卡片顯示「已覆盤 vN」或「已覆盤，沒有新經驗」；失敗時面板顯示原因與「重試」，經驗不變。還沒覆盤的完成卡片可以按「覆盤」手動執行。經驗段的「整理」不看卡片，只把現有經驗分層（主題知識移進 skill、刪重複），用成員最新那張卡的 CLI 與模型；結果同樣存成版本，提議留給人核准。
- **06.6｜造型**：「造型：…」選單切換、還原預設、編輯圖片；「調整風格」開一張造型卡，交給臨時 Agent 執行（不佔成員名額）。**預期：** 換造型、上傳圖片、`vibeflow skin apply` 後頁面不需重新整理就換上；壞掉的造型退回預設並提示。
- **06.7｜卡牌版面與樣板**：套用 `scene.layout: "card"` 的造型。**預期：** 每個成員是一張卡（內建集換卡樣式或造型的 `card.html`），按鈕在卡片下方，點卡片開成員面板；造型有 `scene.html` 時背景換成它；改樣板檔後頁面自動更新；樣板含腳本或外部網址時造型判定無效並提示。
- **06.8｜方案用量**：儀表板「方案用量」區塊（造型 widget `plan-usage`）。**預期：** 有 `~/.claude/usage-snapshot.json` 時顯示 5 小時與每週的剩餘百分比、距重置時間、快照更新時間，每 60 秒重讀；沒有檔案時說明要由 Claude Code 的 status line 寫出它；格式錯誤時提示。Codex 透過 App Server 獨立查詢相同區間，失敗不影響 Claude Code。
- **06.9｜匯入與匯出成員** ✅：頁首「匯出全部」、面板「匯出」下載 `.vibeflow-agents.json`；頁首「匯入成員」→ 選擇成員包。**預期：** 匯入前列出每個成員的指示、經驗、skill（含腳本會標出）、守則與這台缺少的 Library skill，並提醒只匯入信任的來源；同名時可另外加入（預設「名稱 (2)」）或覆蓋。格式錯誤或版本太新時整份拒絕。CLI：`vibeflow agent list|export|import`。
- **06.11｜成員 session**：成員卡或成員面板「開啟 session」→ 選專案資料夾、CLI、模型（預帶上次的選擇）→「開始」。**預期：** 切到終端機頁，新的 Terminal（標題「成員 · 資料夾」）在那個資料夾啟動 agent，帶著成員的指示、經驗與 skill，不建 branch、不覆盤；成員卡上的按鈕變成指向它的連結，點了跳到那個 Terminal；每個成員一次一個，關掉 Terminal 後可以再開。移除成員時 session 留著。⚠️ 會真的啟動 agent，只在臨時 store 上測試。
- **06.12｜階段流程**：Agent 頁「流程」區 →「流程派工」→ 選待辦卡片 →「下一步」→ 勾選階段（實作必選）、每個階段的成員與 CLI／模型／effort（留空沿用卡片）、「規劃後等我確認」、輪數上限、「排進今晚」→「開始流程」（或「排進今晚」）。選 master 卡時改設 master 的拆分與整合驗收成員，以及子卡的流程。**預期：** 每張流程卡一列（卡片、5 格階段，master 為 4 格、目前、一個主要操作），等你處理的排最前面並標琥珀色，頁首「在等你」、右側「在等你」與 Agent 頁籤數字都算進去。第一個成員滿額時卡片留在待辦「等成員空位」。主要操作（確認規劃、決定下一步、處理、確認回覆）打開右側面板：左邊渲染 spec／plan／驗收報告與「階段紀錄」，右邊是關卡的選項與意見；網址的 `task` 記錄打開中的卡，重新整理後還在；「等你 i / n ‹ ›」連續處理：送出決定後面板立刻換到下一張還沒送出的等待卡，前一張在背景送出、送出前它的按鈕鎖住；面板隨時可以關，關了之後才失敗的決定顯示在 Agent 頁的通知列，留在面板裡看別張卡時顯示在面板右側；「停止流程」讓卡片變回一般卡片。master：確認拆分時逐張改子卡範本（完整／直接實作），確認後系統建出子卡；子卡都開了 PR 就整合驗收。排進今晚的卡要按下班派工才開始，夜裡自動放行確認、開出 PR 就停在「PR 已開（夜班）」。「流程設定」存派工預設值，存檔後流程區標題下方一直顯示「預設流程」（5 個階段的成員與執行中／上限、輪數上限）。階段交接時，卡片顯示「交接中・前一階段 → 下一階段・目前步驟」；等成員空位和啟動新 agent 這兩步，終端機被交接畫面蓋住（列出步驟與已等的時間，「先看終端機」可以關掉），新 agent 一開始動作就回到終端機。⚠️ 派工會真的啟動 agent，只在臨時 store 上測試。CLI：`vibeflow task stage done [--verdict pass|fail]`（agent 回報階段完成）。
- **06.10｜隊長移除通知**：舊資料裡有隊長或工作者時，第一次打開 Agent 頁會看到一則通知（隊長移除，它的 master 卡片留在看板上；工作者成為成員）。**預期：** 按 × 後不再出現。
- 規格：[agent-crew](features/agent-crew/spec.md)、[agent-team](features/agent-team/spec.md)、[agent-skin-templates](features/agent-skin-templates/spec.md)、[plan-usage](features/plan-usage/spec.md)、[agent-pipeline](features/agent-pipeline/spec.md)。元件：`agent-crew/*.tsx`、`agent-crew/pipeline/*.tsx`、`handoff-overlay.tsx`、`lib/use-agent-skin.ts`。CLI：`vibeflow skin init|validate|apply|reset|list|schema`、`vibeflow agent list|export|import`。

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
| 實驗功能 | 多卡工作區、Agent 協作頁的開關（Agent 協作頁預設關閉） | [multi-card-workspace](features/multi-card-workspace/spec.md)、[agent-crew](features/agent-crew/spec.md)、[agent-crew-off](features/agent-crew-off/spec.md) |

- **07.1｜Claude Code 全螢幕**：設定 › 模型與 Agent → 打開「Claude Code 全螢幕」→ 儲存設定 → 啟動或 resume 一張 Claude 卡片。**預期：** 預設是關閉；開啟後下一次啟動的 Claude 使用全螢幕畫面（輸入框固定在底部，對話要用滑鼠滾輪捲動 Claude 自己的畫面，終端機右側的捲軸看不到對話）；關閉後的下一次啟動回到一般模式。執行中的卡片不受影響，Codex 也不受影響。

元件：`settings-dialog.tsx`、`settings-nav.tsx`、`appearance-settings.tsx`、`notification-settings.tsx`、`library-panel.tsx`、`update-check-section.tsx`。

**沒有入口的功能：** 遠端控制（`remote-share-dialog.tsx`）目前沒有任何地方會打開它（見 `pages/home.tsx`），所以不列入路徑。

## 08｜TUI

**入口：** `vibeflow tui`（或 `npm start -- tui`）。按 `?` 打開說明。

- **08.1｜看板操作**：`h/l` 切換欄、`j/k` 選擇卡片、`H/L` 移動卡片（待辦 → 進行中會啟動 agent；→ 已完成會清理 worktree）。
- **08.2｜卡片**：`Enter` 進入卡片的終端（tmux 用 `Ctrl+b d` 回到看板，pty 用 `Ctrl+]`）、`n` 新增、`e` 編輯、`d` 看 diff、`w` 在瀏覽器開啟 Web UI。
- 元件：`packages/tui/src/index.ts`、`task-form.ts`。

## 09｜CLI

沒有畫面的入口。完整說明在 [AGENTS.md](../AGENTS.md) 的 Commands 各節和 `vibeflow --help`：`task create|update|start|list|show|send|fork|tag|move|status|artifact|verify`、`tag …`、`dispatch`、`report …`、`skin …`、`taste list|show|metrics|add|approve|reject|retire|enforce|scoring|retro`（品味循環：[cli-reference](cli-reference.md#cli-taste-taste-loop)）、`status|stop|shutdown|open|doctor|update|tui`。驗證 CLI 時，確認看板（01）上看到的結果和 CLI 印出的一致。

## 維護方式

- 路徑 ID 不改號。新增或改變畫面、入口、按鈕名稱時，在同一個 PR 更新對應條目（前置、步驟、預期、規格連結）。
- 新功能加在它所屬的頁面底下；新頁面新增一個章節。
- 實際在 dev UI 走過的路徑才標 ✅，並更新盤點日期；沒有實測過就不標。
- 這份文件只寫使用者看得到的導覽和結果；資料流和 handler 寫在 `packages/core/IPC_API_MAP.md`，設計 token 寫在 `DESIGN.md`。
