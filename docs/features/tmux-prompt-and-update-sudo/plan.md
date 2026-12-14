# Plan：tmux 安裝提示與更新權限

- 狀態：已確認
- 對應 Spec：[spec.md](./spec.md)
- Spec 確認依據：2026-12-14 已確認；裝好 tmux 後不自動切換後端，終端機詢問每次啟動都問
- 更新日期：2026-12-14
- 確認紀錄：2026-12-14 使用者確認整份 Plan，並同意把 `--profile` 與預設 store 的限制補進 spec

## 現有程式碼調查

| 檔案 | 現有行為、可重用模式與調查依據 |
| ---- | ------------------------------ |
| `packages/cli/src/update-terminal.ts` | `updateTerminalCommands(platform)` 回傳各平台開終端機的固定指令。macOS 用 `osascript` 讓 Terminal `do script "sudo vibeflow update"`，Linux 依序嘗試 5 種終端機執行 `sudo vibeflow update; exec sh`。`openUpdateTerminal` 遇到 `ENOENT` 換下一個。`test/update-terminal.test.mjs` 已覆蓋指令組成。 |
| `packages/cli/src/host.ts:112-131` | host 專屬 channel：`host:info` 回傳 `backend: sessions.kind`；`host:openUpdateTerminal` 不收參數，沒有可安裝版本時拒絕。新的 host channel 照這個寫法加。 |
| `packages/cli/src/update-command.ts` | `runUpdate` 用 `npm root -g` 確認全域目錄就是目前執行的套件，再執行 `npm install -g <name>@latest`。npm 靠 PATH 找到。在 `sudo` 下 PATH 不同時，這個檢查會拒絕更新或找不到 npm。 |
| `packages/cli/src/main.ts:186-214` | `cmdWeb`：host 已在執行就印網址後結束；否則 `startHost`，後端在這時由 `hasTmux()` 決定。自動更新的重啟以 `relaunchArgs` 啟動新 host，stdio 為 `inherit`，並以 `VIBEFLOW_HOST_TOKEN` 傳遞 token。 |
| `packages/cli/src/main.ts:395-412` | `vibeflow update` 直接呼叫 `runUpdate(layout)`，不碰 store。`userDataDir` 由 `resolveStorePath(--store-path, --profile)` 決定。 |
| `packages/core/src/tmux-backend.ts:83` | `hasTmux()` 執行 `tmux -V`，PATH 由 `buildPtyEnv()` 補上 `/opt/homebrew/bin` 等路徑（`packages/core/src/env.ts:53`）。 |
| `packages/core/src/store.ts:325` | `AppSettings` 的選用欄位都是「沒有欄位 = 預設值」，例如 `claudeFullscreen`。新增選用欄位不需要改 `STATE_VERSION`。 |
| `packages/core/src/service.ts:1684` | `vibeflow:setSettings` 逐欄驗證型別後 `setSettings`。新增的布林欄位照 `claudeFullscreen` 驗證。 |
| `renderer/pages/home.tsx:691-720` | 更新提示條：文案寫死「其他平台：`sudo vibeflow update`」。提示條樣式、按鈕的 `focus-visible:ring-[3px]` 與關閉按鈕可直接沿用。 |
| `renderer/lib/api.ts:88-105`、`packages/core/src/client.ts:149-153` | 更新相關的 bridge 方法與 api wrapper，新 channel 照同樣方式加。 |
| `start.command` | 執行 `npm ci`、`npm run build:web`，最後 `exec npm start`，也就是走 `vibeflow web` 的 `cmdWeb`。 |

## 方案與取捨

**tmux 偵測與安裝指令放在 CLI。** 新增 `packages/cli/src/tmux-setup.ts`：

- `tmuxSetup(platform)` 回傳 `{ needed, brew }`。`needed` 在非 Windows 且 `hasTmux()` 為 false 時成立。`brew` 依序找 `/opt/homebrew/bin/brew`、`/usr/local/bin/brew`，再找 PATH，只在 macOS 回傳路徑。
- 安裝指令一律用 brew 的絕對路徑，避免 Terminal 的 shell 設定裡沒有 Homebrew 的 PATH。
- 開終端機沿用 `update-terminal.ts` 的 `launch`，抽成共用函式，不另寫一份。

**Web UI 透過兩個 host channel 取得資訊與觸發安裝。**

- `host:tmuxSetup`：回傳 `{ needed, canInstall, installHint }`。`needed` 只在 host 的後端是 pty 時才可能為 true。`installHint` 是要顯示的指令文字（macOS 為 `brew install tmux`，Linux 為 `sudo apt install tmux`）。
- `host:openTmuxInstallTerminal`：不收參數；`canInstall` 為 false 時拒絕。
- 「不再提示」存成 `settings.tmuxPromptDismissed`，由既有的 `vibeflow:setSettings` 寫入。前端已經有完整 state，不必再加 channel。

替代方案是把 tmux 資訊放進 `host:info`。不採用，因為 `host:info` 是給 `vibeflow status` 等指令看的 host 狀態，多加安裝提示會讓它的用途變模糊。

**終端機詢問放在 `cmdWeb` 啟動 host 之前，以及 `vibeflow update` 成功之後。**

- 放在 `startHost` 之前，使用者回答 Y 並裝好 tmux 後，這次啟動的 host 就會由 `hasTmux()` 選到 tmux，不需要重新啟動。
- 跳過詢問的條件：host 已在執行、`process.stdin.isTTY` 或 `process.stdout.isTTY` 為 false、環境裡有 `VIBEFLOW_HOST_TOKEN`（自動更新重啟的 host，它的 stdio 是 `inherit`，所以 isTTY 會是 true，要另外判斷）、`settings.tmuxPromptDismissed` 為 true。
- 「不再提示」由 CLI 直接寫 store。`task create` 等指令也是這樣寫；host 執行中時，`watchStore` 會收到外部寫入並通知前端。
- `vibeflow update` 從 UI 的按鈕啟動時沒有帶 `--profile`，只會讀寫預設 store。見風險。

**`start.command` 不改。** 它最後執行 `vibeflow web`，`cmdWeb` 的詢問就會出現。另外寫一份 bash 版的詢問會重複，也寫不了「不再提示」。這是實作上的取捨，spec 要求的行為不變（AC-7）。

**更新指令依可寫入與否決定。**

- `updateTerminalCommands(platform, update)` 多收一個 `update` 參數：`{ sudo: boolean; node: string; cliEntry: string }`，由 host 從 `process.execPath` 與 `cliEntry` 組出，瀏覽器碰不到。
- 不需要 sudo：執行 `"<node>" "<cliEntry>" update`。直接指向 host 正在用的 node 與 CLI，不靠 PATH 找 `vibeflow`。
- 需要 sudo：執行 `sudo env PATH="<node 所在目錄>:$PATH" "<node>" "<cliEntry>" update`。`runUpdate` 用 PATH 找 `npm`，npm 的 shebang 又用 PATH 找 `node`。把 host 那份 node 的目錄放在最前面，`npm root -g` 才會是 host 那份安裝的全域目錄。
- 是否需要 sudo：`packageRoot`、它的上層目錄、全域 `bin` 目錄（`<prefix>/bin`）都能以目前使用者寫入時不需要。用 `fs.accessSync(dir, fs.constants.W_OK)` 檢查，在使用者按下按鈕時才判斷，不快取。
- Windows 不變。
- 路徑放進 shell 用單引號包起來；macOS 還要經過 AppleScript 字串，所以再跳脫 `\` 和 `"`。路徑裡有單引號時，退回現在的固定指令 `vibeflow update`（加或不加 sudo），不嘗試組出可能出錯的指令。

**提示條文案不再寫死 sudo。** 改成「按下更新會開啟系統終端機執行更新；需要管理員權限時，終端機會要求輸入密碼」。這樣不必把指令文字加進 `AvailableUpdate` 型別。

## 預計修改

| 檔案 | 修改內容 | 對應驗收條件 |
| ---- | -------- | ------------ |
| `packages/cli/src/tmux-setup.ts`（新增） | `tmuxSetup()`、`tmuxInstallTerminalCommands()`、`openTmuxInstallTerminal()`、`promptTmuxInstall()`（終端機詢問，輸入輸出可注入以便測試） | AC-1、AC-2、AC-3、AC-5、AC-6 |
| `packages/cli/src/update-terminal.ts` | `launch` 抽出共用；`updateTerminalCommands` 改收 `update` 參數並組出指向 host 那份安裝的指令；新增 `needsSudo(packageRoot)` 與引號處理 | AC-8、AC-9 |
| `packages/cli/src/host.ts` | 新增 `host:tmuxSetup`、`host:openTmuxInstallTerminal`；`host:openUpdateTerminal` 傳入 `{ sudo, node, cliEntry }` | AC-1、AC-2、AC-8、AC-9 |
| `packages/cli/src/main.ts` | `cmdWeb` 在 `startHost` 前呼叫 `promptTmuxInstall`；`update` 成功後也呼叫 | AC-5、AC-6、AC-7 |
| `packages/core/src/store.ts` | `AppSettings` 加 `tmuxPromptDismissed?: boolean` | AC-4 |
| `packages/core/src/service.ts` | `vibeflow:setSettings` 驗證 `tmuxPromptDismissed` 為布林 | AC-4 |
| `packages/core/src/client.ts` | `getTmuxSetup()`、`openTmuxInstallTerminal()` 與回傳型別 | AC-1、AC-2 |
| `renderer/lib/api.ts` | 對應 wrapper，bridge 不存在時回傳 null 或 no-op | AC-1、AC-2 |
| `renderer/components/tmux-notice.tsx`（新增） | tmux 提示條：說明文字、「安裝 tmux」（只在 `canInstall`）、「不再提示」、開啟失敗時顯示原因與 `installHint`、按下安裝後改為提示重新啟動 | AC-1、AC-2、AC-3、AC-4 |
| `renderer/pages/home.tsx` | 在更新提示條下方放 `TmuxNotice`；更新提示條的文案改成不寫死 sudo | AC-1、AC-8 |
| `packages/core/IPC_API_MAP.md` | 加兩個 host channel 與 `tmuxPromptDismissed` | 工程品質 |
| `test/tmux-setup.test.mjs`（新增）、`test/update-terminal.test.mjs`、`test/service.test.mjs` | 見驗證計畫 | AC-2、AC-4、AC-5、AC-6、AC-8、AC-9 |
| `test/README.md` | 加新測試檔 | 工程品質 |
| `docs/features/npm-update-notice/spec.md` | 「macOS 與 Linux 執行 `sudo vibeflow update`」改成新的規則 | AC-10 |
| `docs/feature-map.md` | 看板上方提示加入 tmux 提示的路徑 | AC-10 |

## 實作順序

1. **更新指令。** 改 `update-terminal.ts` 與 `host:openUpdateTerminal`，補 `test/update-terminal.test.mjs`：可寫入、不可寫入、路徑含空白、路徑含單引號、Windows 不變。跑該測試檔與 core typecheck。
2. **tmux 偵測與安裝終端機。** 新增 `tmux-setup.ts` 與 `test/tmux-setup.test.mjs`，加兩個 host channel、client 方法、api wrapper、`IPC_API_MAP.md`。跑測試與兩份 typecheck。
3. **設定欄位。** `AppSettings` 與 `vibeflow:setSettings` 驗證，`test/service.test.mjs` 補「非布林被拒絕」「寫入後讀得回」。
4. **終端機詢問。** `promptTmuxInstall` 接到 `cmdWeb` 與 `update`，測試注入輸入輸出：Y、n、不再提示、非 TTY、有 `VIBEFLOW_HOST_TOKEN`、已選過不再提示。
5. **Web UI。** `tmux-notice.tsx` 與 `home.tsx`，跑 renderer typecheck、`npm test`（含 `ui-consistency`）、`npm run build:web`。
6. **文件。** `npm-update-notice` spec、`feature-map.md`、`test/README.md`。
7. **整體驗證。** 見驗證計畫，最後清掉測試產生的資料。

每個階段完成後停下來給你看 diff；commit 依你另外的授權。

## 風險與依賴

- **AppleScript 與 shell 的雙層引號。** 路徑有空白很常見（例如 `~/Library/Application Support`）。單元測試要涵蓋空白與特殊字元；macOS 上實際按一次按鈕確認。含單引號的路徑退回固定指令。
- **Linux 終端機。** `xfce4-terminal --command` 收的是一整串字串，現在用 `sh -c '<command>'` 包起來，新指令本身也有單引號，會衝突。改用 `--` 傳參數，或對這個終端機改變跳脫方式。我只能在測試裡驗證組出的參數，沒有 Linux 桌面可以實測。
- **`vibeflow update` 只讀寫預設 store。** 使用 `--profile dev` 的人從 UI 更新時，「不再提示」會讀到預設 store 的值。影響只是多問或少問一次，本次不處理，已記在 spec 的「限制與依賴」。
- **`brew install tmux` 可能失敗或耗時。** 終端機詢問時，失敗只印出錯誤與手動指令，照常啟動 host，不讓 VibeFlow 起不來。
- **`hasTmux()` 每次呼叫都會執行一次 `tmux -V`。** `host:tmuxSetup` 只在頁面載入時呼叫，成本可以接受。
- **新增 store 欄位。** 選用欄位，舊資料沒有這個欄位就當作 false，不需要 migration；舊版 binary 讀到這個欄位會忽略。

## 驗證計畫

| 檢查 | 命令或操作 | 對應驗收條件 |
| ---- | ---------- | ------------ |
| core 與 CLI 型別 | `npx tsc --noEmit -p tsconfig.json` | 工程品質 |
| renderer 型別 | `npx tsc --noEmit -p renderer/tsconfig.json` | 工程品質 |
| 單元測試 | `npm test`（含新的 `test/tmux-setup.test.mjs`、更新後的 `update-terminal`、`service`、`ui-consistency`） | AC-2、AC-4、AC-5、AC-6、AC-8、AC-9 |
| Web UI 建置 | `npm run build:web` | 工程品質 |
| E2E | `npm run test:e2e`（動到 handler table 與 Web UI） | 工程品質 |
| tmux 提示 | 用臨時 `--store-path`、`--backend pty` 啟動 host，在瀏覽器確認提示與「安裝 tmux」按鈕出現；改用 `--backend tmux` 啟動時不出現。截圖。 | AC-1 |
| 安裝按鈕 | 按「安裝 tmux」，確認 Terminal 開啟並執行 `brew install tmux`。這台已經裝了 tmux，brew 只會回報已安裝，不會改變系統。 | AC-2 |
| 沒有 Homebrew 的情況 | 單元測試注入「找不到 brew」，確認 `canInstall` 為 false、`installHint` 正確。不在這台機器實際移除 Homebrew。 | AC-3 |
| 不再提示 | 按「不再提示」後重新整理、重啟 host，提示都不出現；store 檔裡有 `tmuxPromptDismissed: true` | AC-4 |
| 終端機詢問 | 單元測試覆蓋各種回答與跳過條件。實機用臨時 store 在互動終端機跑一次 `npm start -- --store-path <tmp> --no-open --backend pty`，看到詢問並回答 n。不過這台有 tmux，實機只能透過注入 `hasTmux` 的測試確認詢問路徑。 | AC-5、AC-6、AC-7 |
| 更新指令 | 單元測試確認可寫入與不可寫入兩種指令。實機只能驗證這台的情況：`/usr/local/lib/node_modules` 屬於 root，應組出 sudo 版本；不會實際執行 npm 更新。 | AC-8、AC-9 |
| 文件 | 檢視 `npm-update-notice` spec 與 `feature-map.md` 的 diff | AC-10 |
| 清理 | 刪除臨時 store、`tmux -L vibeflow` 裡測試建立的 session、截圖 | 工程品質 |

## 待確認事項

- 無

## 實作與驗證紀錄

### 第 1 階段：更新指令（2026-12-14）

完成內容：

- `packages/cli/src/update-terminal.ts`：新增 `needsSudo`、`shellQuote`、`updateShellCommand`、`terminalCommands`，`launch` 改名為 `launchTerminal` 並匯出，開終端機的迴圈抽成 `openTerminal(commands, errors)` 供第 2 階段重用。`openUpdateTerminal` 改成第一個參數收 `UpdateTarget`。
- `packages/cli/src/host.ts`：`host:openUpdateTerminal` 傳入 `{ sudo: needsSudo(packageRoot), node: process.execPath, cliEntry }`。
- `renderer/pages/home.tsx`、`renderer/components/update-check-section.tsx`：更新提示的文案不再寫死 `sudo`。原本排在第 5 階段，因為屬於同一個行為，提前到這個階段一起改。

和方案不同的地方：

- 路徑裡有單引號時，方案原本要退回固定指令。實作改成完整跳脫（`'` 寫成 `'\''`，AppleScript 再跳脫 `\` 和 `"`），測試確認 sh 解析回原本的路徑，所以不需要退回。
- `xfce4-terminal` 改用 `-x sh -c <command>` 傳參數，不再把整串指令塞進 `--command` 的字串，避開引號衝突。

驗證結果：

- `node scripts/run-tests.mjs ./test/update-terminal.test.mjs`：7 個通過。涵蓋可寫入與不可寫入的指令、Windows 不變、Linux 每個終端機的參數、含空白與引號的路徑經 sh 解析後不變、`needsSudo` 檢查的目錄、用真實權限（`chmod 555`）判斷。
- `npx tsc --noEmit -p tsconfig.json`：通過。
- `npx tsc --noEmit -p renderer/tsconfig.json`：通過。
- `npm test`：866 個通過，0 失敗。
- 這台機器的實際安裝（`/usr/local/lib/node_modules`，屬於 root）：`needsSudo` 回傳 true，組出 `sudo env PATH='/usr/local/bin':"$PATH" '/usr/local/bin/node' '<cliEntry>' update`。
- 組出的 AppleScript 用 `osacompile` 編譯成功（含單引號、雙引號的路徑）。沒有實際開 Terminal 執行。

尚未驗證：

- 沒有在 Web UI 實際按下「更新 VibeFlow」，也沒有實際跑一次 npm 更新。這要等到有新版可更新時才走得到，留到第 7 階段整體驗證。
- Linux 終端機只驗證了組出的參數。

### 第 2 階段：tmux 偵測與安裝終端機（2026-12-14）

完成內容：

- `packages/cli/src/tmux-setup.ts`（新增）：`findBrew` 依序找 `/opt/homebrew/bin/brew`、`/usr/local/bin/brew`、PATH，只在 macOS 回傳；`tmuxSetup` 算出 Web UI 要的狀態；`openTmuxInstallTerminal` 用第 1 階段抽出的 `openTerminal` 開終端機，以 brew 的絕對路徑執行 `install tmux`。
- `packages/cli/src/host.ts`：新增 `host:tmuxSetup`、`host:openTmuxInstallTerminal`。後者不收參數，`canInstall` 為 false 時拒絕。
- `packages/core/src/client.ts`：`TmuxSetup` 型別、`getTmuxSetup()`、`openTmuxInstallTerminal()`；`renderer/lib/types.ts` 轉出型別，`renderer/lib/api.ts` 加 wrapper（沒有 bridge 時回傳 null 或不做事）。
- `packages/core/IPC_API_MAP.md`、`test/README.md` 已更新。

和方案不同的地方：

- `TmuxSetup` 多了 `restartToUse`：host 是 pty、但現在已經裝了 tmux。按下「安裝 tmux」並裝好後重新整理頁面，`needed` 會變成 false，沒有這個欄位提示就會直接消失，使用者不知道要重新啟動。spec 的行為表要求「提示改為說明裝好後要先結束執行中的卡片，再重新啟動」，這個欄位讓重新整理後也能維持這個提示。
- 方案寫「`needed` 只在 host 的後端是 pty 時才可能為 true」，實作照做。用 `--backend pty` 強制 pty、但有 tmux 的 host 會得到 `restartToUse: true`，可以用「不再提示」關掉。

驗證結果：

- `node scripts/run-tests.mjs ./test/tmux-setup.test.mjs`：6 個通過。
- `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`：通過。
- `npm test`：872 個通過，0 失敗。
- 實機：用臨時 store 以 `startHost` 起 pty 和 tmux 兩種 host（`--port 47839`），透過 WebSocket 呼叫新 channel。pty host 回傳 `{"needed":false,"restartToUse":true,"canInstall":false,"installHint":"brew install tmux"}`（這台已有 tmux）；tmux host 的 `restartToUse` 為 false；兩者的 `host:openTmuxInstallTerminal` 都被拒絕，沒有開啟終端機。測試後已刪除臨時 store 與腳本，`tmux -L vibeflow` 沒有留下測試 session。

尚未驗證：

- `needed: true` 與實際開啟安裝終端機，這台有 tmux 走不到，只有單元測試涵蓋。

### 第 3 階段：「不再提示」設定欄位（2026-12-14）

完成內容：

- `packages/core/src/store.ts`：`AppSettings` 加 `tmuxPromptDismissed?: boolean`。選用欄位，沒有欄位等於沒選過，`STATE_VERSION` 不變，不需要 migration。
- `packages/core/src/service.ts`：`vibeflow:setSettings` 驗證 `tmuxPromptDismissed` 必須是布林。
- `packages/core/IPC_API_MAP.md`：`vibeflow:setSettings` 那一列註明這個欄位。

驗證結果：

- `test/service.test.mjs` 新增一個測試：新 store 讀到 `undefined`、傳入非布林被拒絕（`INVALID_REQUEST`）、寫入 `true` 後 handler 回傳與 store 檔都讀得到。`node scripts/run-tests.mjs ./test/service.test.mjs`：70 個通過。
- `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`：通過。
- `npm test`：873 個通過，0 失敗。

### 第 4 階段：終端機詢問（2026-12-14）

完成內容：

- `packages/cli/src/tmux-setup.ts`：新增 `parseTmuxPromptAnswer` 與 `promptTmuxInstall`。相依（是否互動、`hasTmux`、找 brew、讀寫「不再提示」、詢問、輸出、執行 brew）都由呼叫端注入。
- `packages/cli/src/main.ts`：新增 `offerTmux(userDataDir, installedMessage)`，用 `readline/promises` 詢問，用 `spawnSync(brew, ['install', 'tmux'], { stdio: 'inherit' })` 在同一個終端機安裝，「不再提示」用 `setSettings` 寫進 store。
  - `cmdWeb`：在 `startHost` 之前詢問。host 已在執行、自動更新重啟的 host（`handedOverToken` 存在）、`--backend pty` 時不問。
  - `vibeflow update`：`runUpdate` 回傳 0 之後詢問。

和方案不同的地方：

- 提示改成 `[Y/n/d=不再提示]`，並接受 `d`。spec 寫的是 `[Y/n/不再提示]`，但打出「不再提示」要切中文輸入法；`不再提示` 與 `never` 仍然接受。只改了輸入方式，行為不變。
- `--backend pty` 時也不問。使用者明確指定 pty，詢問安裝 tmux 沒有意義。
- 跳過自動更新重啟的 host，改用既有的 `handedOverToken` 判斷，不另外讀 `VIBEFLOW_HOST_TOKEN`：`takeHandedOverToken()` 在模組載入時就把它從環境變數移除了。

發現的限制：

- 自動更新重啟 host 時，`relaunchArgs` 會沿用舊 host 的後端（`--backend pty`）。所以 `vibeflow update` 後裝好的 tmux，在自動重啟後仍不會用到，要手動 `vibeflow shutdown` 再 `vibeflow`。`vibeflow update` 裝好 tmux 後的提示文字已照這個寫。spec 的「限制與依賴」本來就寫了要重新啟動，這裡只是補充原因，沒有改 relaunch 的行為。

驗證結果：

- `node scripts/run-tests.mjs ./test/tmux-setup.test.mjs`：12 個通過，新增 6 個涵蓋：答案解析；非互動、Windows、已選不再提示、已有 tmux 時都不詢問也不安裝；Y 用 brew 安裝；安裝失敗印出手動指令；n 只跳過這次、d 寫入不再提示；沒有 Homebrew 或 Linux 時只印出安裝說明。
- `npx tsc --noEmit -p tsconfig.json`、`npx tsc --noEmit -p renderer/tsconfig.json`：通過。
- `npm test`：879 個通過，0 失敗。

尚未驗證：

- 實機的詢問畫面。這台有 tmux，`hasTmux()` 又會補上 Homebrew 的路徑，沒辦法在不移除 tmux 的情況下走到詢問。只有注入相依的單元測試涵蓋。
- `start.command`（AC-7）沒有實際雙擊。它最後執行 `vibeflow web`，走的就是上面的 `cmdWeb`。

### 第 5 階段：Web UI 提示條（2026-12-14）

完成內容：

- `renderer/components/tmux-notice.tsx`（新增）：載入時呼叫 `getTmuxSetup()`，依結果顯示三種文字：
  - `needed`：說明沒有 tmux 的後果；`canInstall` 時顯示「安裝 tmux」按鈕，否則在文字裡附上 `installHint`。
  - 按下「安裝 tmux」後：改成說明安裝完成後要先結束執行中的卡片，再執行 `vibeflow shutdown` 和 `vibeflow`。
  - `restartToUse`：說明 tmux 已安裝但這次啟動時還沒有，接同樣的重新啟動說明。
  - 開啟終端機失敗時，在提示條內顯示原因，並附上 `installHint`。
  - 「不再提示」呼叫 `setSettings({ tmuxPromptDismissed: true })`；右邊的關閉按鈕只隱藏到下次載入頁面。
- `renderer/pages/home.tsx`：在更新提示條下方放 `TmuxNotice`，`tmuxPromptDismissed` 在載入 state 與 `onStateChanged` 時更新，所以 CLI 寫入「不再提示」後，開著的頁面也會跟著隱藏。

和方案不同的地方：

- 多了一個關閉按鈕（只隱藏這次）。spec 只寫了「安裝 tmux」和「不再提示」；沒有這個按鈕的話，暫時不想處理的人只能選永久關閉。做法與更新提示條的關閉按鈕相同。

驗證結果：

- `npx tsc --noEmit -p renderer/tsconfig.json`：通過。
- `node scripts/run-tests.mjs ./test/ui-consistency.test.mjs`：11 個通過。第一次把按鈕 class 抽成常數時，I3（手寫按鈕要有 focus ring）因為 grep 不到而失敗，改回直接寫在按鈕上後通過。
- `npm run build:web`：成功。
- `npm test`：連續跑 4 次，第 1 次 878 通過、1 失敗，後 3 次都是 879 通過。第 1 次沒有留下輸出，查不到是哪個測試，之後也沒能重現，視為偶發。
- 實機：`npm run vibeflow -- web --store-path <臨時目錄> --no-open --port 47831 --backend pty`，在內建瀏覽器開啟。這台有 tmux，所以出現的是 `restartToUse` 的文字，只有「不再提示」和關閉按鈕。按下「不再提示」後提示條消失、重新整理也不再出現，store 檔裡 `settings.tmuxPromptDismissed` 為 `true`。測試後已 `vibeflow shutdown`、刪除臨時 store、log 與 `app`、`renderer/.next`。

尚未驗證：

- `needed` 那一版的文字、「安裝 tmux」按鈕，以及開啟終端機失敗時的錯誤顯示。這台有 tmux，host 不會回傳 `needed: true`，沒有在畫面上看過。

### 第 6 階段：文件（2026-12-14）

完成內容：

- `docs/features/npm-update-notice/spec.md`：更新按鈕那條改成「以 host 自己的 node 與 CLI 執行 `update`，只在目錄不可寫入時加 `sudo`」，並連到本 spec；「重新啟動不以 root 身分執行」那條不再寫死 `sudo vibeflow update`。
- `docs/features/npm-update-notice/plan.md`：「更新在 `sudo` 下執行」改成「可能在 `sudo` 下執行（2026-12-14 起只在安裝目錄不可寫入時）」。
- `docs/feature-map.md`：在「頂列」下新增頁籤上方的兩條提示（更新提示、tmux 提示），註明實測過與沒實測過的部分。
- `README.md`：需求表的 tmux 那一列補上「更新後 host 也可能無法自動重新啟動」，以及啟動時和看板上方都會提示安裝。

沒有改的：

- `README.md` 的「更新完成後，若 VibeFlow 正在執行，請自行關閉並重新啟動 host」已經和 npm-update-notice 的自動重啟不一致，但不屬於這次的範圍，沒有改。

### 第 7 階段：整體驗證（2026-12-14）

整個分支（`fcbf505` 到 `ec56417`）的檢查：

- `npx tsc --noEmit -p tsconfig.json`：通過。
- `npx tsc --noEmit -p renderer/tsconfig.json`：通過。
- `npm test`：879 個通過，0 失敗。
- `npm run build:web`：成功。
- `npm run test:e2e`：7 個通過，0 失敗（含「update notice, version, …」那一條）。

驗收條件對照：

| AC | 結果 | 依據 |
| -- | ---- | ---- |
| AC-1 | 部分驗證 | `tmuxSetup` 的單元測試；實機只看過有 tmux 時的 `restartToUse` 版本，「沒有 tmux」的提示與按鈕沒有在畫面上看過 |
| AC-2 | 部分驗證 | 單元測試確認指令是 brew 的絕對路徑加 `install tmux`、handler 不收參數；實機呼叫在 `canInstall` 為 false 時被拒絕；沒有實際開過安裝終端機 |
| AC-3 | 單元測試 | 沒有 Homebrew、Linux、Windows 三種情況 |
| AC-4 | 已驗證 | 實機按「不再提示」後重新整理不再出現、store 有 `tmuxPromptDismissed: true`；`service.test` 確認型別驗證；終端機詢問讀同一個欄位（單元測試） |
| AC-5 | 單元測試 | 這台有 tmux，實機走不到詢問 |
| AC-6 | 單元測試 | 非互動、自動更新重啟（`handedOverToken`）、已選不再提示都不詢問 |
| AC-7 | 未實測 | `start.command` 走 `vibeflow web`，與 AC-5 同一段程式 |
| AC-8 | 單元測試 | 可寫入時指令不含 `sudo` |
| AC-9 | 部分驗證 | 這台的實際安裝判定為需要 sudo，組出的指令正確，AppleScript 可以編譯；沒有實際執行一次 sudo 更新 |
| AC-10 | 已完成 | `npm-update-notice` spec/plan、`feature-map.md`、`README.md` |

清理：刪除 `app`、`renderer/.next`、測試 log。E2E 沒有留下 `tmux -L vibeflow` session 或暫存目錄；目前的 `vf-0f27e1b4`、`vf-3b0f69bc`、`vf-dc2b734f` 是使用者自己看板上的卡片。

建議在沒有 tmux 的 macOS 上補測：AC-1、AC-2、AC-5 的畫面與實際安裝，以及一次需要 sudo 的實際更新（AC-9）。
