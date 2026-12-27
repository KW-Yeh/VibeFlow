# Spec：文字拖曳送字與 pane 身分標示

> 狀態備註（2026-12-27）：多卡工作區已移除，本文的多卡 pane 身分標示隨之移除；文字拖曳仍有效。

- 狀態：已確認
- Ticket：尚無
- 需求來源：使用者 2026-12-07 對話
- 更新日期：2026-12-07
- 確認紀錄：2026-12-07 使用者確認「只拔人工訊息 UI」（mailbox、`task send`、dispatch、slave 完成通知保留）、操作採「選取文字後按住拖曳」、計劃照做。

## 問題與目標

卡片之間很少互傳資訊，訊息中心、對話框、泡泡和 `cardMessages` 紀錄使用率低，改成使用者自己複製要傳的資訊、拖到另一個 Terminal 直接送入。多卡工作區也很難看出 master 和它派出的卡的關係；終端機頁新開的 Terminal 預設只佔一格。

## 範圍

- 移除訊息中心、對話框、泡泡、未讀徽章，以及 `messages:*` 處理器、`messages:changed` 事件、`card-messages.ts` 紀錄。`vibeflow-messages.json` 不再讀寫，留在 store 目錄裡不刪。
- 保留 `mailbox`、`vibeflow:sendMessage`（`task send`）、dispatch、slave 完成通知、額度續跑。
- 在 Terminal 選取文字後按住選取區拖到另一個 Terminal，放開後以貼上送入，不自動按 Enter。
- 終端機頁新開的 Terminal 預設佔滿左右一整排。
- 多卡 pane：master 標題列有「Master」標籤；它派出的卡有「Master 標題」標籤（點了切到 master）；兩者 pane 頂端有 master 色細條。

## 不做

- 不改 Claude／Codex 的 agent 選擇，不動 mailbox 的送字規則。
- 不做 hover 連動亮起、不改自動排版的分組順序（後續再評估）。
- 不搬動已存的終端機頁版面。

## 行為

| 情況 | 結果 |
|---|---|
| 按住選取區拖到另一個 Terminal 放開 | 文字經 xterm `paste` 送入目標（目標程式有開 bracketed paste 時以貼上標記包住），不加 Enter |
| 拖回同一個 Terminal | 沒有作用 |
| 只點一下選取區 | 取消選取，和原本一樣 |
| 沒有選取時按下 | 照原本的選取行為 |
| 從瀏覽器其他地方拖入純文字 | 同樣當作貼上 |
| 全螢幕 Claude | 它接管滑鼠，要先按住 Shift 才能選取文字，之後的拖曳一樣 |
| tmux 自己的滑鼠選取 | 走 OSC 52 進剪貼簿，不是 xterm 選取，不能拖 |
| 終端機頁新開 Terminal | 找第一個完全空的一排，佔滿左右；沒有空排時用單格；全滿開新群組 |
| 舊 store 沒有版面，遷移時 | 維持舊的一格一個 |

## 驗收

- AC-1：`test/terminal-text-drag.test.mjs` 涵蓋點到格子的換算、選取範圍判斷、文字清理。
- AC-2：`test/terminal-layout.test.mjs` 涵蓋新預設、單格後備、遷移保持舊版面。
- AC-3：`test/master-cards.test.mjs` 仍涵蓋 `task send` 的送達、標籤與 `NOT_RELATED`。
- AC-4：dev Web UI 實測拖曳、Terminal 預設寬度與 master／slave 標示。
