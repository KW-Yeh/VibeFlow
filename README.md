# VibeFlow

[![npm version](https://img.shields.io/npm/v/@kw-yeh/vibeflow.svg)](https://www.npmjs.com/package/@kw-yeh/vibeflow)
[![npm downloads](https://img.shields.io/npm/dm/@kw-yeh/vibeflow.svg)](https://www.npmjs.com/package/@kw-yeh/vibeflow)
[![node](https://img.shields.io/node/v/@kw-yeh/vibeflow.svg)](https://www.npmjs.com/package/@kw-yeh/vibeflow)

**寫下想完成什麼，讓 coding agent 從規格做到 Draft PR。**

打開 VibeFlow 就是**工廠**：交辦一句話，agent 先讀專案、寫規格，你確認後依序實作、驗收、審查並開 Draft PR，需要你決定的時候才停下來。想自己指揮每一個 agent 時，也可以用**看板**：每張卡片是一個任務，卡片一開始，VibeFlow 就幫它開一條獨立的 Git 分支與 worktree，在裡面啟動 Claude Code 或 Codex，並把即時終端機放在卡片旁邊。好幾張卡可以同時跑，彼此不會改到同一份檔案，你的專案資料夾本身也不會被切換分支。


https://github.com/user-attachments/assets/321fdb0a-095b-491e-992c-8cb3567d91ca


```bash
npm i -g @kw-yeh/vibeflow@latest
vibeflow
```

一切都在你的電腦上執行：不需要另外註冊帳號，看板與程式碼都留在本機。

---

## 它能幫你做什麼

- **工廠：交辦後自動做到 Draft PR**：agent 判斷任務類型、寫規格與驗收條件，每個步驟用新的 session 執行。沒過驗收會自己退回重做，忘了 commit 或回報會自己補；發問、要權限或規格要改時，集中在「等你決定」處理。
- **中斷了會接著做**：VibeFlow 重新啟動後，工廠裡的 Claude 接回原本的對話繼續，已完成的步驟不重跑。
- **Agent 棲地：養一群長期存在的 agent**：各有個性、專長與記憶，住在一個 3D 場景裡。可以單獨聊、在聊天室一起討論，或交給其中一個一個目標，讓它做到條件都通過為止；關掉 VibeFlow 再開會接著做。
- **一卡一分支一 worktree**：卡片開始執行時，從當下最新的基準分支自動建立分支與 worktree、複製 `.env` 等被忽略的檔案，相依套件也在背景複製好，worktree 建好就能直接跑。
- **看板式管理多個 agent**：Backlog → In Progress → Done。把卡片拖進 In Progress，agent 就在它的 worktree 裡開始工作。
- **即時終端機**：每張卡都有自己的互動式終端機，agent 要你確認時直接在畫面上回答。
- **關掉也不會中斷**：裝了 tmux 時，agent 跑在背景 session 裡；關掉瀏覽器甚至 VibeFlow 本身，任務都會繼續，重新開啟就接回來。
- **看得到 agent 做了什麼**：每張卡有 diff 檢視（可切換成依 commit 檢視）與 artifacts；完成的卡片也能依 commit 回看變更：commit 已合併進 base 就從本地讀，否則透過 `gh` 從 PR 抓回。
- **選你要的 agent**：Claude Code 或 Codex，每張卡可以各自指定 model、推理強度（effort）與 Auto Mode（是否免確認執行）。未指定 model 時由 Jev 依任務複雜度挑選；Jev 判斷不了時，會先讓最強的模型唯讀讀過 repo 補充 context，再交給 Jev 決定，這份分析也會附給執行的 agent。Effort 預設為 `auto`，同樣由 Jev 選擇模型支援的級距。在「設定 → Jev 自動選擇模型與 effort」輸入 TypeSafe Jev API key，或在啟動 VibeFlow 的環境設定 `TYPESAFE_API_KEY`。若沒有金鑰或 Jev 暫時無法使用，會顯示原因並使用 CLI 預設模型與模型預設的 effort。
- **Web UI 與終端機 UI 共用同一個看板**：習慣瀏覽器用 Web UI，習慣終端機用 `vibeflow tui`。
- **Jira 工作收件匣**：安裝 [Atlassian CLI（Windows）](https://developer.atlassian.com/cloud/acli/guides/install-windows/) 或 [Atlassian CLI（macOS）](https://developer.atlassian.com/cloud/acli/guides/install-macos/)，再到設定登入，就能在「收件匣」的 Jira 分頁以固定四欄查看指派給自己的 ticket、選擇抓取範圍、開啟附件，並選擇本機專案建立 Backlog 卡片。
- **GitHub Issues 與 PRs**：使用已登入的 `gh` 跨所有相關 repo 顯示 open 項目，即使該 repo 尚未出現在看板；建卡時可選擇本機專案資料夾。
- **內建 skill，可自行調整**：每個人的 Library（設定 → Library）都附帶 `visual-parity`、`pr`、`pr-watch`、`address-review`、`work-mode` 五個 skill，可以直接編輯、停用或刪除，隨時能還原成 VibeFlow 出貨的版本；沒改過的會跟著 VibeFlow 升級更新。啟用的 Library 項目會在啟動任務時投遞給 Claude 與 Codex。`pr-watch`：在卡片裡說「監聽這個 PR」，agent 會在背景等 PR 有新 review comment（交給 `address-review` 處理）、CI check 失敗（找根因並修）或需要跟上 base branch（merge 進來，不 force push）時才動作，PR merged／closed 就停止；有衝突時只在 repo 的 `.claude/pr.config.json` 設了 `verify_command` 才自動解並由獨立 subagent 確認後 push，否則回報並停止。需要 `gh` 已登入。`work-mode`：任務分流入口，依任務類型（新功能、bug、重構、調查、既有 PR）走對應流程，會改程式碼的任務先寫 spec.md 與 plan.md，最後用 `pr` 開 draft PR 並以 `pr-watch` 監聽。`visual-parity` 需要 Python 與 `pip install playwright pillow && playwright install chromium`（`pixel` 模式另需 `opencv-python-headless numpy`）。
- **也能用指令操作**：`vibeflow task create` 不開 UI 直接建卡；agent 自己也能在看板上建立後續的卡片。

---

## 快速開始

### 1. 先準備好這些

| 需要 | 說明 |
|---|---|
| **Node.js 22+** | [nodejs.org](https://nodejs.org) |
| **Git 2.30+** | 要操作的專案必須是 Git repository |
| **Claude Code 或 Codex CLI，且已登入** | 至少一個。Claude Code：`npm install -g @anthropic-ai/claude-code`（或 `curl -fsSL https://claude.ai/install.sh \| bash`），裝完執行一次 `claude` 完成登入 |
| tmux（建議） | macOS：`brew install tmux`。沒有也能用，只是關掉 VibeFlow 時 agent 會一起結束，更新後 host 也可能無法自動重新啟動。沒裝時，`vibeflow` 啟動時和看板上方都會提示安裝 |
| Git Bash（僅 Windows） | 隨 [Git for Windows](https://git-scm.com/download/win) 安裝 |

### 2. 安裝並啟動

```bash
npm i -g @kw-yeh/vibeflow@latest
vibeflow
```

VibeFlow 會在本機啟動，並自動用瀏覽器開啟工廠。第一次啟動時如果偵測到缺了什麼，會直接告訴你該怎麼補。

### 3. 交辦第一件事

1. 在「要完成什麼？」寫下想做的事，可以貼上截圖或 ticket；選好專案（必須是 Git repo），按 **開始規劃**。
2. agent 讀完專案後寫出規格。在 **等你決定** 看驗收條件，想改的直接改，再按 **確認並開始**。
3. 工廠依序實作、驗收、審查並開 Draft PR，接著處理 PR 的留言、CI 與衝突。點開任務可以看目前的 Terminal、Git diff 與截圖。
4. 需要你決定時，工廠頁籤會顯示件數並跳通知。

Claude Code 在沒用過的資料夾會先問要不要信任。VibeFlow 不會代為同意，工廠會請你到終端機回答。

### 改用看板

頂列的 **看板** 讓你自己決定每張卡片何時開始、用哪個 agent：

1. 按頂列或待辦欄底部的 **新增任務**。
2. 選一個專案資料夾（必須是 Git repo），選要從哪條分支開始。
3. 寫下標題與你要 agent 做的事，選 agent，按建立。
4. 把卡片拖到 **In Progress**，agent 就開始工作；點開卡片就能看到它的即時終端機。
5. 做完之後在卡片上檢查 diff；要留下的變更請讓 agent commit、push 或開 PR。
6. 把卡片移到 **Done**：VibeFlow 會刪掉這張卡的 worktree 與本地分支。**尚未 commit 的變更會一起消失**，移動前會再跟你確認一次。已 push 的 commit 之後仍可在卡片的「Git diff」分頁回看。

有問題時先跑：

```bash
vibeflow doctor
```

它會逐項檢查 Node、Git、tmux、終端機模組與 agent CLI，並列出修正指令。

---

## 安裝方式

| 方式 | 指令 | 適合 |
|---|---|---|
| **全域安裝（建議）** | `npm i -g @kw-yeh/vibeflow@latest`，之後執行 `vibeflow` | 大多數人 |
| 免安裝試用 | `npx @kw-yeh/vibeflow` | 只想先看看、不想安裝 |
| 從原始碼一鍵啟動 | clone 後雙擊 `start.command`（macOS／Linux）或 `start.cmd`（Windows） | 想用最新的 `main`，或要改程式 |

三種方式讀寫的是同一份看板，可以隨時換。

全域 npm 安裝後，要更新到最新版可執行：

```bash
vibeflow update
```

更新完成後，若 VibeFlow 正在執行，請自行關閉並重新啟動 host，才會載入新版。此指令只適用於全域 npm 安裝；從原始碼、`npx` 或專案本地安裝執行時不會更動套件。

以 npm 套件執行時，VibeFlow 啟動後及每兩小時會檢查 npm 是否有新版；有新版會在看板上方提示。**設定** 視窗會顯示目前執行中的版本。從原始碼執行時只顯示版本，不查 npm 更新。

### 安裝時出現 `EACCES: permission denied`

代表 npm 的全域目錄屬於系統管理員（從 nodejs.org 下載安裝檔裝 Node 時常見）。建議不要用 `sudo`，改成讓全域套件裝在你自己的家目錄：

```bash
mkdir -p ~/.npm-global
npm config set prefix ~/.npm-global
echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
npm i -g @kw-yeh/vibeflow@latest
```

用 Homebrew（`brew install node`）或 [nvm](https://github.com/nvm-sh/nvm) 裝的 Node 本來就不需要 `sudo`。已經用 `sudo` 裝好也能正常使用；若 `vibeflow doctor` 回報終端機模組沒有執行權限，照它列出的 `sudo chmod +x …` 指令執行一次即可。

---

## 常用指令

```bash
vibeflow                     # 啟動（或連到已在執行的）VibeFlow，開啟 Web UI
vibeflow tui                 # 終端機介面，和 Web UI 操作同一個看板
vibeflow status              # 目前的 host、執行中的 session、看板摘要
vibeflow stop <id> | --all   # 停止某張卡（或全部）的 agent
vibeflow shutdown            # 關閉 VibeFlow（tmux 裡的 agent 會繼續執行）
vibeflow open <path>         # 把專案資料夾加進最近使用清單並開啟 Web UI
vibeflow doctor              # 檢查前置需求
vibeflow update              # 更新全域 npm 安裝的 VibeFlow
vibeflow task create …       # 不開 UI 直接建卡，選項見 vibeflow task --help
vibeflow taste metrics       # 品味循環的一行摘要；taste --help 列出其他子指令
```

沒有全域安裝、改用 `npx` 時，把 `vibeflow` 換成 `npx @kw-yeh/vibeflow`。

---

## 運作方式

**檔案放在哪裡**

- 每張卡的 worktree 建在「工作站資料夾」底下：`<工作站>/<專案名>/<分支名>`。工作站預設是 `~/Desktop`，可在 **設定** 裡改。
- 你的專案資料夾本身不會被切換分支，也不會多出 worktree。
- 新分支只建在本地，VibeFlow 不會 push；要開 PR 時再由 agent 或你自己 push。
- 看板資料存在 `~/Library/Application Support/vibeflow/`（macOS）、`%APPDATA%\vibeflow\`（Windows）或 `~/.config/vibeflow/`（Linux）。

**品味循環**

- 在進行中的卡片執行 `vibeflow task verify`，會跑專案已落實的檢查、請 agent 看 diff，把發現送回卡片的 agent 修正，最多兩輪。
- 卡片完成後，VibeFlow 在背景替這張卡收集到的品味候選打分；值得升級的會成為提案，你核准後才建一張升級卡，把規則落實進 repo（程式碼結構、lint、測試或 `AGENTS.md`）。
- 品味帳本只存在本機（看板資料夾底下的 `taste/`），不會注入任何 agent 的 prompt；repo 只收到升級卡落實的內容。
- 它和 Agent 頁的成員覆盤、階段流程各自運作、互不讀取：流程卡不能啟動品味驗收，但完成時一樣會打分。

**同一台電腦只有一個 VibeFlow**

再次執行 `vibeflow` 或 `vibeflow tui` 時，會連到已在執行的那一個，不會開出第二份。

**手機遠端（預設關閉）**

- 離開座位時，用手機查看看板與工廠、允許或拒絕 agent 的權限請求、回答問題、傳訊息、新增工作，也可以收通知。
- 需要你自己的 Cloudflare 帳號，免費方案即可：中繼部署在那裡，負責轉送電腦與手機之間的內容。內容端對端加密，中繼看不到。電腦只往外連線，不開 port。
- 每支手機都要在電腦上比對數字並允許後才能使用，可以隨時在「設定 → 手機遠端」撤銷。手機不能完成或刪除卡片，也不能 commit 或 push。
- 沒有開啟時，不會有任何連往中繼的連線。
- 設定方式見 [docs/features/mobile-remote/setup.md](docs/features/mobile-remote/setup.md)，規格與安全設計見 [docs/features/mobile-remote/](docs/features/mobile-remote/spec.md)。

**本機伺服器的安全性**

VibeFlow 的本機伺服器能啟動 agent、寫入終端機，因此：

- 只綁定 `127.0.0.1`／`::1`，預設固定用 port 47820（被占用時改用隨機 port），瀏覽器的通知權限才不會在 host 重啟後失效。
- 每次啟動產生一組 token，網址帶上它才能進入；載入後換成 HttpOnly、SameSite=Strict 的 cookie，並從網址列移除。
- WebSocket 連線同時檢查 cookie 與 `Origin`，`Host` 必須是 loopback，其他網頁無法從你的瀏覽器連進來。
- API 只接受 VibeFlow 認得的卡片 id，不接受任意路徑或指令。

---

## 參與開發

```bash
git clone https://github.com/KW-Yeh/VibeFlow.git
cd VibeFlow
./start.command          # 或：npm install && npm start
```

架構、慣例、測試指令與完成標準都在 [AGENTS.md](AGENTS.md)。

### 發佈新版本（Maintainers）

把 `package.json` 的版本號調高，開 PR 合併進 `main` 就會發版。**合併版本號 PR 等於發佈到 npm，發佈後無法收回同一個版本號。**

```bash
npm version <x.y.z> --no-git-tag-version
git commit -am "chore: release v<x.y.z>"
```

`main` 每次更新時，[CI](.github/workflows/release.yml) 會看目前的版本號有沒有對應的 `v*` tag；沒有就在 Linux 打包、實際安裝驗證，以 npm Trusted Publishing（OIDC，不需要 token）發佈 `@kw-yeh/vibeflow`，再自動開 tag 與附說明的 GitHub release。macOS 與 Windows 的安裝驗證同時進行，不會擋住發佈。

內容和測試通過的 PR 完全一樣時不會重跑測試；PR 還沒跑完或落後 `main` 就合併，會先跑完整測試，全部通過才發佈。中途失敗可在 Actions 頁面重跑。手動推送 `v*` tag 仍然可以發佈該 commit，但不會建立 GitHub release。

本地驗證打包：`npm run build:npm && npm pack ./dist-npm`。

## License

[MIT](LICENSE)
