# Spec：tmux 安裝提示與更新權限

- 狀態：已確認
- Ticket：尚無
- 需求來源：2026-12-14 對話。同事的電腦上 VibeFlow 更新後沒有自動換到新版；排查時發現 Web UI 的更新按鈕在 macOS 和 Linux 一律執行 `sudo vibeflow update`，而且沒有 tmux 時 pty session 會擋住自動重啟。
- 更新日期：2026-12-14
- 確認紀錄：2026-12-14 使用者確認整份 Spec；兩個待確認事項照建議處理：裝好 tmux 後不自動切換後端，終端機詢問每次啟動都問。

## 問題與目標

有兩個問題，都讓 npm 安裝的使用者在更新後停在舊版，或得不到 VibeFlow 預期的使用體驗。

1. 沒有 tmux 時，VibeFlow 改用 node-pty。關掉 vibeflow 時 agent 會一起結束；只要還有執行中的 session，新版裝好後 host 也不會自動重新啟動。現在只有 `vibeflow doctor` 和 README 會提到 tmux，使用者多半不會發現。
2. Web UI 的「更新 VibeFlow」按鈕在 macOS 和 Linux 一律開終端機執行 `sudo vibeflow update`（`packages/cli/src/update-terminal.ts:13`，決策記錄在 [npm-update-notice](../npm-update-notice/spec.md)）。用 nvm、Homebrew 的 Node 或 `~/.npm-global` 安裝時，全域目錄本來就可以寫入。`sudo` 的 PATH 不同，可能找不到 `vibeflow`，也可能找到 `/usr/local` 底下另一份舊安裝並更新那一份。結果是 host 正在執行的那份永遠沒有更新，host 也就不會自動重啟。

目標：

- 沒有 tmux 的 macOS 使用者，能在 Web UI 和終端機看到提示，並用一個動作安裝 tmux。
- 更新按鈕只在 host 執行的那份安裝需要管理員權限時才加 `sudo`，而且不管加不加，更新的都是 host 正在執行的那份。

## 範圍

### 本次包含

- Web UI：host 使用 pty 後端，而且平台不是 Windows 時，顯示安裝 tmux 的提示。macOS 有 Homebrew 時提供「安裝 tmux」按鈕，在系統終端機執行固定指令 `brew install tmux`。
- 終端機：`vibeflow` 啟動 Web UI host 時，以及 `vibeflow update` 成功後，如果沒有 tmux 而且 stdin、stdout 都是互動式終端機，詢問是否安裝 tmux。
- `start.command`：啟動前做同樣的詢問。
- 使用者選擇「不再提示」後，Web UI 和終端機都不再詢問。
- 更新按鈕：依 host 執行的那份安裝所在的全域目錄是否可寫入，決定是否加 `sudo`。
- 更新 `npm-update-notice` spec 中「macOS 與 Linux 執行 `sudo vibeflow update`」的描述，以及 `docs/feature-map.md` 的對應條目。

### 本次不包含

- 在 npm `postinstall` 安裝 tmux。`postinstall` 沒有互動介面，用 `sudo npm i -g` 安裝時以 root 執行，而 Homebrew 拒絕以 root 執行；加了 `--ignore-scripts` 時也不會執行。
- 沒有 Homebrew 時替使用者安裝 Homebrew。
- Linux 的一鍵安裝。Linux 只顯示安裝指令，例如 `sudo apt install tmux`，不提供按鈕。
- Windows。Windows 沒有 tmux，不顯示任何提示。
- 裝好 tmux 後自動切換到 tmux 後端（見已決定事項）。
- 自動更新後留下的 supervisor 程序鏈。這是 npm-update-notice 的既定設計，本次不改。
- TUI 的提示。

## 行為

| 情境或觸發條件 | 預期行為 |
| -------------- | -------- |
| Web UI，host 後端是 pty，macOS，有 Homebrew，使用者沒有選過「不再提示」 | 看板上方顯示提示：說明沒有 tmux 時關掉 vibeflow 會中斷 agent、更新後也可能無法自動重啟。提示上有「安裝 tmux」「不再提示」兩個按鈕。 |
| 按下「安裝 tmux」 | host 開啟系統終端機執行 `brew install tmux`。瀏覽器不能指定指令內容。提示改為說明裝好後要先結束執行中的卡片，再重新啟動 VibeFlow。 |
| 無法開啟終端機 | 提示內顯示失敗原因，以及可以自己執行的指令 `brew install tmux`。 |
| Web UI，host 後端是 pty，macOS 沒有 Homebrew，或是 Linux | 提示改為顯示安裝說明與指令，沒有「安裝 tmux」按鈕。 |
| host 後端是 tmux，或是 Windows，或使用者選過「不再提示」 | 不顯示提示。 |
| `vibeflow` 啟動 Web UI host，沒有 tmux，互動式終端機，沒有選過「不再提示」 | 印出說明並詢問「要安裝 tmux 嗎？[Y/n/不再提示]」。回答 Y 且有 Homebrew 時執行 `brew install tmux`，接著提示重新啟動 VibeFlow 才會改用 tmux；沒有 Homebrew 時只印出安裝說明。回答 n 跳過，下次啟動仍會詢問。 |
| `vibeflow update` 成功，沒有 tmux，互動式終端機，沒有選過「不再提示」 | 同上詢問。 |
| 非互動式執行，例如自動更新後重啟的 host、CI、輸出被導向檔案 | 不詢問，不等待輸入。 |
| 雙擊 `start.command`，沒有 tmux | 同上詢問，回答後繼續建置與啟動。 |
| 按下「更新 VibeFlow」，host 執行的那份安裝所在的全域目錄可以寫入 | 終端機執行不加 `sudo` 的更新指令。 |
| 按下「更新 VibeFlow」，全域目錄不可寫入 | 終端機執行加 `sudo` 的更新指令，而且更新的對象仍是 host 正在執行的那份安裝，不受 `sudo` 的 PATH 影響。 |
| Windows 按下「更新 VibeFlow」 | 行為不變。 |

「不再提示」的選擇存在看板資料裡，換瀏覽器或用 PWA 開啟都一樣。

## 驗收條件

- [ ] AC-1：macOS、PATH 裡沒有 tmux、有 Homebrew 時，Web UI 看板上方顯示 tmux 提示與「安裝 tmux」按鈕；有 tmux 時不顯示。
- [ ] AC-2：按下「安裝 tmux」會開啟 Terminal 並執行 `brew install tmux`。這個 handler 不接受任何參數，瀏覽器無法改變指令。
- [ ] AC-3：沒有 Homebrew 或在 Linux 時，提示只顯示安裝說明與指令，沒有安裝按鈕。Windows 不顯示提示。
- [ ] AC-4：按下「不再提示」後，重新整理 Web UI、重新啟動 host、執行 `vibeflow update` 時都不再出現提示或詢問。
- [ ] AC-5：在互動式終端機執行 `vibeflow`，而且沒有 tmux 時，會出現詢問；回答 n 後照常啟動，回答 Y 後執行 `brew install tmux`。
- [ ] AC-6：stdin 或 stdout 不是終端機時，`vibeflow` 和 `vibeflow update` 不詢問也不等待輸入。自動更新後重啟的 host 也不詢問。
- [ ] AC-7：`start.command` 在沒有 tmux 時詢問，回答後照常建置與啟動。
- [ ] AC-8：全域目錄可寫入時，更新按鈕開啟的終端機執行不含 `sudo` 的指令。
- [ ] AC-9：全域目錄不可寫入時，更新按鈕開啟的終端機執行含 `sudo` 的指令，而且更新後 host 執行的那份安裝版本變成新版，host 自動重新啟動。
- [ ] AC-10：`npm-update-notice` spec 與 `docs/feature-map.md` 已改成新的行為。

## 限制與依賴

- 安裝和更新指令都由 host 固定組出，瀏覽器只能觸發，不能傳入指令文字（沿用 `host:openUpdateTerminal` 的做法）。
- 偵測 tmux 沿用 `hasTmux()`，它會把 `/opt/homebrew/bin` 等常見路徑加進 PATH。
- 「不再提示」是新的看板設定欄位，會留存在 store。舊的 store 沒有這個欄位，視為沒有選過。
- tmux 裝好後，執行中的 host 不會改變後端，要重新啟動 host 才會改用 tmux。用 pty 執行中的 session 會在重新啟動時結束。
- 需要 `sudo` 時，`sudo` 的 PATH 可能沒有 `vibeflow`、`node`、`npm`，指令要指向 host 正在使用的那份。
- 從 Web UI 按「更新 VibeFlow」時，`vibeflow update` 不帶 `--profile`，只讀寫預設 store 的「不再提示」。使用 `--profile` 的人可能多被問一次或少被問一次，本次不處理。（2026-12-14 補充，不改變已確認行為）

## 已決定事項

- 裝好 tmux 後，host 不自動切換到 tmux 後端，只提示使用者自己重新啟動 VibeFlow。（2026-12-14）
- 終端機的詢問在每次啟動都問，直到使用者選「不再提示」或裝好 tmux。回答 n 只跳過這一次。（2026-12-14）

## 待確認事項

- 無
