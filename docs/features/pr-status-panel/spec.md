# Spec：卡片工作區的 PR 狀態面板

- 狀態：已確認
- Ticket：尚無
- 需求來源：2026-12-03 對話。Claude 改成非全螢幕啟動後（`CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1`），pr-watch mod 在提示框上方的 UI 無法再用滑鼠操作。使用者要把它顯示的內容做進 VibeFlow，放在終端機上方的接續摘要裡，可收合，可手動刷新。
- 更新日期：2026-12-03
- 確認紀錄：
  - 2026-12-03 範圍：「VibeFlow 主要在顯示，提供連結點擊前往，提供按鈕觸發 ready for review，提供按鈕表示已讀，提供按鈕刷新 PR 狀態。」不自動把留言交給 agent。
  - 2026-12-03 已讀：存在這個瀏覽器（localStorage），不動 store。
  - 2026-12-03 衝突：讀 GitHub 回報的 mergeable，不在本機 fetch 或試合併。
  - 2026-12-03 刷新頻率：跟 pr-watch mod 一樣，每 60 秒一次，另有手動刷新。
  - 2026-12-03 使用者確認整份 Spec（「確認 Spec」）。

## 問題與目標

pr-watch mod 把 PR 狀態畫在 Claude Code 提示框上方：Draft 狀態、CI checks、新留言，以及 Ready for review 按鈕。VibeFlow 的卡片現在以非全螢幕模式啟動 Claude，那塊 UI 收不到滑鼠事件，連結和按鈕都點不了。

目標是在卡片工作區的接續摘要（`ResumeSummary`，終端機上方那一行）加一個 PR 區塊。收合時用一行顯示重點，展開後列出 checks 和留言，連結可以點，Ready for review、已讀、刷新三個動作用滑鼠操作。這個面板只負責顯示，不會叫 agent 做事。

## 範圍

### 本次包含

- 進行中卡片的工作區：在接續摘要顯示該卡分支對應的 PR。
- 收合列：PR 編號（連到 GitHub）、狀態（Draft／Ready for review／Merged／Closed）、CI 統計、未讀留言數、合併狀態。
- 展開區：CI checks 清單、留言清單、上次刷新時間，以及「刷新」「已讀」「Ready for review」按鈕。
- 每 60 秒自動刷新，另有手動刷新。
- 「已讀」記在瀏覽器，依卡片分開記。

### 本次不包含

- 把留言、CI 失敗或衝突自動交給 agent，或提供「交給 agent」按鈕。
- 通知（toast、系統通知）及看板卡片上的未讀標記。
- TUI。
- 本機 fetch base 並用 `git merge-tree` 試合併。
- 標示哪些留言已被 address-review 回覆（`<!-- vibeflow:address-review -->` 標記）。
- 處理 Claude Code 端的 pr-watch mod，或 VibeFlow 內建的 pr-watch skill。兩者照舊運作，這個面板不讀也不寫它們的狀態檔。

## 行為

| 情境或觸發條件 | 預期行為 |
| --- | --- |
| 進行中卡片的分支有 PR | 接續摘要右側出現 PR 收合列，預設收合。 |
| 卡片沒有 PR、是 master 卡、沒有分支，或專案不在 github.com | 不顯示 PR 區塊，接續摘要和現在一樣。 |
| 怎麼找到卡片的 PR | 卡片本身從 Issues & PRs 轉來、帶有 PR（`Task.github.kind === 'pr'`）時用那個 PR。否則用 head 是卡片分支的 PR 中編號最大的一個。 |
| 收合列內容 | `PR #N`（點了在新分頁開 PR）、狀態標籤、CI 統計（例如 `✗2 ⏳1 ✓8`，沒有 check 時不顯示）、`N 則未讀`（0 則不顯示）、合併狀態（只在有衝突或落後 base 時顯示）。右側有展開／收合鈕。 |
| 外框顏色 | 沿用 pr-watch mod 的規則：Draft 灰、Ready for review 綠、Merged 紫、Closed 灰；有 CI 失敗或衝突時一律紅色，優先於狀態色。 |
| 展開：CI checks | 依「失敗、執行中、取消、通過、略過」排序，每列是名稱和結果，名稱連到該 check 的頁面（新分頁）。 |
| 展開：留言 | 一般留言、review（含 Approve／Request changes）、inline review comment 都列出，新的在上面。每則有留言者、類型、時間、第一行摘要（inline 另附檔案路徑），點了開到該留言。自己（`gh` 登入的帳號）留的不列、也不計入未讀。 |
| 未讀 | 留言時間晚於這張卡的已讀時間就是未讀，在清單中標示。PR 換了編號，已讀時間跟著歸零。 |
| 按「已讀」 | 把目前最新一則留言的時間記為已讀時間，未讀數歸 0。沒有未讀時按鈕停用。 |
| PR 是 Draft 且仍開著 | 顯示「Ready for review」按鈕。按下後執行 `gh pr ready`，成功後立即刷新；失敗時在面板顯示 `gh` 的錯誤訊息。按鈕不另跳確認框。 |
| 自動刷新 | 卡片工作區掛載期間，每 60 秒抓一次。頁面不在前景（`document.hidden`）時暫停，回到前景時若已超過 60 秒就立刻抓一次。 |
| 按「刷新」 | 立即重抓，抓取中按鈕顯示進行中；完成後更新「上次刷新」時間。 |
| PR 已 merge 或關閉 | 顯示最後狀態，停止自動刷新；手動刷新仍可用。 |
| 合併狀態 | 讀 GitHub 的 `mergeable` 和 `mergeStateStatus`：衝突顯示「有衝突」，落後顯示「落後 base」，GitHub 還在計算（`UNKNOWN`）時顯示「計算中」，可以合併時不額外顯示。 |
| `gh` 沒安裝或沒登入 | 收合列顯示「無法讀取 PR：gh 未登入」之類的一行說明，不自動重試，手動刷新仍可用。 |
| 單次抓取失敗（網路、API 額度） | 保留上次的資料，顯示失敗訊息和時間，下一輪照常重試。 |
| 同一張卡在多個分頁開著 | host 對同一張卡的抓取做合併和短時間快取，不會因為開兩個分頁就加倍呼叫 GitHub。 |

## 驗收條件

- [ ] AC-1：進行中卡片的分支有開著的 Draft PR。打開工作區後，接續摘要出現 `PR #N` 與 Draft 標籤，點 `PR #N` 在新分頁開到該 PR。
- [ ] AC-2：展開後列出 PR head 的 CI checks，失敗的排在最前面，check 名稱可以點開。
- [ ] AC-3：別人新增一則一般留言和一則 inline 留言。60 秒內（或按刷新後）收合列顯示 `2 則未讀`，展開可看到兩則，點了開到該留言；自己的留言不出現。
- [ ] AC-4：按「已讀」後未讀數消失；重新整理頁面後仍是已讀；之後再有新留言時又出現未讀。
- [ ] AC-5：按「Ready for review」後 GitHub 上的 PR 不再是 Draft，面板狀態變成 Ready for review、外框變綠，按鈕消失。
- [ ] AC-6：PR 與 base 有衝突時，收合列顯示「有衝突」且外框為紅色。
- [ ] AC-7：PR merge 後，面板顯示 Merged，之後不再自動抓取。
- [ ] AC-8：沒有 PR 的卡片、master 卡和沒有分支的卡片，接續摘要和現在一樣，不呼叫 GitHub。
- [ ] AC-9：`gh` 未登入時面板顯示說明，不出錯也不讓工作區壞掉。

## 限制與依賴

- 只靠使用者自己的 `gh` 登入，VibeFlow 不存 token（沿用 `docs/features/github-issues-prs/` 的原則）。
- 每張卡每 60 秒呼叫 GitHub 一次。資料要用一個 GraphQL 查詢取得，避免像 mod 那樣一輪打好幾個 REST API；同時開十張卡約每小時 600 次查詢。
- 已讀只存在這個瀏覽器，換瀏覽器或清除網站資料後會變回未讀。
- `gh pr ready` 是會改動 GitHub 的操作，只在使用者按按鈕時執行。

## 待確認事項

- 無
