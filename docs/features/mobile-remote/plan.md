# Plan：手機遠端（PWA）

- 狀態：已實作，2026-12-25 隨 5.9.0 發布；實機驗收還沒做完，見最後一節
- 對應 Spec：[spec.md](./spec.md)
- 更新日期：2026-12-25
- 調查基準：`origin/main` 的 `901498f`（v5.8.0）

## 架構

```mermaid
flowchart LR
  subgraph PC[你的電腦]
    AG[agent sessions] <--> CORE[core handler table]
    CORE <--> GW[remote gateway<br/>指令清單 · 欄位白名單 · 去重 · 紀錄]
    GW <--> RC[relay client<br/>加解密]
  end
  subgraph CF[你的 Cloudflare 帳號]
    W[Worker<br/>提供 PWA 靜態檔] --- R[(Room<br/>Durable Object)]
  end
  subgraph PH[手機]
    PWA[PWA<br/>加解密 · 畫面]
  end
  RC -- 往外的 WSS 443 --> R
  PWA -- WSS 443 --> R
  R -- 已加密的推播 --> PS[Apple / Google 推播服務]
  PS --> PH
```

- 兩端都是往外連。中繼只轉送密文，不解析內容。
- gateway 是唯一的入口。手機的指令先在這裡檢查，再呼叫 handler table 裡對應的那一個。
- 要顯示什麼、有哪些按鈕，由電腦決定。手機拿到的是已整理好的項目，所以 PWA 與 npm 版本可以各自更新。

### 為什麼是 Durable Object

| | Cloudflare Worker + DO | Vercel Functions | Cloudflare Tunnel | Tailscale |
|---|---|---|---|---|
| 兩端碰得到同一個地方 | 一個房間一個物件 | 可能在不同 instance，要外接 Redis | 直接連到電腦 | 直接連到電腦 |
| 長連線 | 閒置時休眠，連線保留 | 到執行時間上限就關閉 | 可以 | 可以 |
| 開放範圍 | 只有指令清單 | 只有指令清單 | 整張 handler table | 整張 handler table |
| 推播 | 可以 | 可以 | 要另外做 | 要另外做 |
| 手機要裝什麼 | 不用 | 不用 | 不用 | VPN App |

### 免費額度估算

依 [Durable Objects 定價](https://developers.cloudflare.com/durable-objects/platform/pricing/)（2026-12-25 查閱）：

| 項目 | 免費方案每日 | 估算 |
|---|---|---|
| 請求 | 100,000，WebSocket 傳入訊息以 20:1 計 | 約等於 200 萬則訊息。狀態更新每秒最多 2 則，連續 24 小時約 17 萬則。 |
| 時間 | 13,000 GB-s | 一個物件 128 MB，整天不休眠約 11,000 GB-s，仍在額度內。閒置會休眠，實際低很多。 |
| 靜態檔 | [不計費](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) | PWA 檔案 |

兩台電腦同時整天不停傳輸才可能超過時間額度。沒有手機連線時，電腦不送狀態，只保留連線。

## 現有程式碼調查

| 檔案 | 現有行為與可重用的部分 |
|---|---|
| `packages/core/src/service.ts` | handler table。`vibeflow:startTask`、`canvas:submit`、`canvas:task:decide`、`canvas:task:adjust`、`canvas:research:continue`、`canvas:research:confirm`、`canvas:night:start/end`、`taste:verify`、`taste:dismissVerify` 可以直接由 gateway 呼叫。 |
| `packages/core/src/events.ts` | `EventBus` 會把每個事件給所有訂閱者。gateway 訂閱 `state:changed`、`canvas:changed`、`progress:update`、`canvas:notify` 即可，不需要電腦上開著網頁。 |
| `packages/core/src/mailbox.ts` | `deliver` 已處理權限中、草稿未送出與排隊。`frameMessage('person', …)` 已存在。沒有 inbox 時最多會等 120 秒，gateway 要先回「已收到」，結果之後再送。 |
| `vibeflow:sendMessage` | 只允許 master 與它的卡片互傳，不能拿來給人用。需要新的內部函式。 |
| `packages/core/src/headless-answer.ts` | `readTurns` 把 Claude 與 Codex 的 transcript 讀成使用者與 agent 的文字，不含工具輸出。可以直接當對話資料。 |
| `packages/core/src/canvas-checks.ts` 的 `pendingToolCall` | 從 transcript 讀出等待中的工具。只支援 Claude，並截到 500 字。手機要顯示全文，需要另一個回傳完整內容與工具名稱的版本。Codex 沒有資料，只能走終端機畫面。 |
| `canvas-engine.ts` 的 `decide('allow')` | 對終端機送 Enter（Codex 送 `y`），沒有確認是不是同一個請求，也沒有確認是不是選擇題。 |
| `progress.ts` 的 `activityFromHook` | 除了 `idle_prompt`，其他 Notification 都當成等權限。依此推斷選擇題也會變成「等權限」，還沒有實測，第 2 段先寫測試確認。 |
| `renderer/lib/card-state.ts`、`attention.ts`、`canvas-view.ts` | 等你的規則、文字與按鈕都在 renderer，host 讀不到。`canvas-view.ts` 的 `ACTIONS` 與引擎的 `ACTIONS` 是兩份。 |
| `packages/core/src/session-backend.ts` | `scrollback(key)` 在 pty 有內容，在 tmux 一律是 `null`。需要新的 `screen(key)`。 |
| `packages/core/src/keep-awake.ts` | 只支援 macOS（`caffeinate`）。Windows 要補。 |
| `packages/cli/src/host.ts` | 建立 core 與 Web 伺服器的地方。中繼連線在這裡啟動與停止，Web UI 與 TUI 的 host 都適用。 |
| `renderer/hooks/use-remote-host.ts`、`remote-share-dialog.tsx`、`home.tsx` | PeerJS 版。沒有入口，移除。`qrcode` 套件保留給配對畫面。 |
| 執行環境 | Node 24 上實測 WebCrypto 的 P-256 ECDH、HKDF 與 AES-GCM 可用。`ws` 已是相依套件，可當用戶端。`esbuild`、React、Tailwind 都已安裝。 |

## 方案與取捨

| 決定 | 理由 | 沒有採用 |
|---|---|---|
| 等你的規則搬到 `packages/core`，renderer 改成引用 | 三個畫面用同一份規則，也消除重複的 `ACTIONS`。 | 在手機端再寫一份。 |
| PWA 用 esbuild + React + Tailwind 建置 | 沒有 inline script，可以用嚴格的 CSP；檔案小；不用新的前端套件。 | Next static export 會產生 inline script，CSP 要逐一加 hash。 |
| 握手依 Noise KK 的順序，使用 WebCrypto 的 P-256、HKDF、AES-256-GCM | 雙方已知對方的長期金鑰，每次連線另產生臨時金鑰。瀏覽器與 Node 都內建，不用新套件。 | 自訂協議；引入加密函式庫。 |
| 配對用六位數比對，並先交換承諾值 | 短碼本身不足以防止中間人。先送雜湊、再公開金鑰，中繼無法試出相同的數字。 | 只靠配對碼。 |
| 推播內容由電腦加密，VAPID 簽章由中繼加上 | 一支手機只有一組推播訂閱，訂閱綁定一把 VAPID 金鑰。放在中繼，多台電腦才能共用。中繼仍看不到內容。 | 每台電腦各自一把 VAPID 金鑰。 |
| 狀態以項目為單位更新，附遞增版次 | 版次不連續時重新讀取全部，邏輯簡單。 | 每次都送整份看板。 |
| 終端機畫面送目前畫面的快照 | tmux 只有接上時才有輸出事件，快照兩種後端都能做。 | 轉送原始輸出串流。 |
| 新程式放在 `packages/core/src/remote/` | 與 `taste/` 相同的做法，可以單獨測試。 | 全部加進 2,900 行以上的 `service.ts`。 |

## 協議

### 身分與儲存

| 位置 | 內容 |
|---|---|
| `<userData>/remote/identity.json`（0600） | 電腦的簽章金鑰與 ECDH 金鑰。房間編號是簽章公鑰的雜湊。 |
| `<userData>/remote/devices.json`（0600） | 每支手機的公鑰、名稱、配對時間、最後連線、推播訂閱與通知設定。 |
| `<userData>/remote/audit.jsonl` | 操作紀錄，保留最近 2,000 筆。 |
| `settings.remote` | 是否開啟、中繼網址、是否不要睡眠。註冊碼另存於 host 專用檔案，做法同 Jev key。 |
| 手機 IndexedDB | 不可匯出的私鑰、電腦公鑰、最後一次狀態、草稿。 |
| Room DO | 電腦與手機的簽章公鑰，以及連線附掛的裝置編號。沒有內容。 |
| Pairing DO | 以配對碼為名，10 分鐘後由 alarm 刪除。 |

### 連線

1. 連上 `/ws/host/<room>` 或 `/ws/device/<room>`，中繼送出隨機值，對方簽章證明身分。
2. 手機與電腦完成握手，產生該次連線的收發金鑰。
3. 每則訊息用遞增計數器當 nonce。順序不對或重複就中斷連線。
4. 心跳使用 Durable Object 的自動回應，不喚醒物件。

### 訊息與指令（加密後的內容）

型別以 `packages/core/src/remote/protocol.ts` 為準。實作時把原計畫的多個指令合併，行為與規格相同：

| 指令 | 作用 | 電腦端檢查 |
|---|---|---|
| `act` | 按下某個請求的某個按鈕：允許、拒絕、確認規格、工廠的決定、驗收 | 重新計算該項目現在的請求。識別碼不同回 `STALE_PROMPT`，按鈕不在清單上就拒絕 |
| `message` | 傳訊息、回答、追加或調整、補充規劃 | 附上手機看到的用途；現在的用途不同就拒絕 |
| `start`、`resume` | 開始待辦卡或工廠任務；恢復 session | 項目目前可以開始或恢復 |
| `create` | 新增卡片或工廠任務 | 專案用識別碼，由電腦換成路徑 |
| `night` | 開始或結束夜班 | |
| `key` | 終端機的 7 個按鍵 | 只接受清單上的按鍵 |
| `read` | 規格、計畫、報告 | 經過路徑遮蔽 |
| `push` | 儲存推播訂閱與通知設定 | 只能改自己的 |

- 手機另外送 `hello`、`watch`／`unwatch`、`presence`、`beat`（端到端心跳）與 `outcome`。`outcome` 只查詢斷線前送出的指令結果，不會執行。
- 電腦的識別紀錄只存在 VibeFlow 執行期間。電腦重新啟動過時，手機顯示「無法確認有沒有執行」，不會說可以重送。
- `<userData>/remote/` 另有 `config.json`（開關、網址、不要睡眠）與 `registration-code`，取代原計畫的 `settings.remote`，看板的 store 完全不含遠端資料。

## 實作順序

每一段各自可以測試。功能在第 5 段之前都藏在關閉的設定後面。

### 第 1 段：先驗證連得上

丟棄用的最小中繼與測試頁，部署到你的 Cloudflare 帳號。這一段沒過，後面的做法要改。

- 你的電腦所在的網路能連到中繼，並維持 8 小時。若需要經過 HTTP proxy，`ws` 要另外接 agent，這會多一個相依套件，會先問你。
- iPhone 主畫面 App 能連線、關閉後能收到推播、重新打開後金鑰還在。
- `workers.dev` 網域在公司網路與行動網路都打得開；不行就改用自己的網域。

### 第 2 段：電腦端核心

| 檔案 | 修改內容 | 驗收條件 |
|---|---|---|
| `packages/core/src/attention/`（新增） | 從 renderer 搬入 `card-state`、等你的規則、工廠的文字與按鈕；引擎與畫面共用一份 `ACTIONS` | AC-9、AC-12 |
| `packages/core/src/remote/protocol.ts` | 訊息與指令型別、版本。無副作用，PWA 也引用 | |
| `packages/core/src/remote/crypto.ts` | 金鑰、握手、配對數字、加解密，附固定測試向量 | AC-3 |
| `packages/core/src/remote/snapshot.ts` | 白名單欄位轉換 | AC-8 |
| `packages/core/src/remote/gateway.ts` | 指令清單、去重、請求識別碼、紀錄 | AC-7、AC-10、AC-14、AC-15、AC-21 |
| `canvas-checks.ts`、`canvas-engine.ts` | 回傳工具名稱與全文；選擇題不接受 `allow`，桌面版同時修正 | AC-10、AC-11 |
| `session-backend.ts`、`pty.ts`、`tmux-backend.ts` | `screen(key)`：tmux 用 `capture-pane`，pty 用現有緩衝；附欄數與列數 | AC-17 |

### 第 3 段：中繼

| 檔案 | 修改內容 | 驗收條件 |
|---|---|---|
| `packages/relay/src/worker.ts` | 靜態檔、CSP、路由、註冊 | AC-1 |
| `packages/relay/src/room.ts`、`pairing.ts` | Durable Object：驗證身分、轉送、撤銷；配對碼 | AC-2、AC-5、AC-6 |
| `packages/relay/src/push.ts` | VAPID 簽章；只允許已知的推播服務網域 | AC-19 |
| `packages/relay/wrangler.jsonc` | 設定與 migration | |
| `packages/core/src/remote/relay-client.ts` | 往外的連線、退避重連 | AC-1、AC-16 |

新增開發用相依套件：`wrangler`、`@cloudflare/workers-types`。不進 npm 發行套件。

### 第 4 段：PWA

`packages/mobile/`：配對、現在、看板、工廠、詳情、規格閱讀、終端機畫面、新增、設定、service worker、manifest。建置腳本 `scripts/build-mobile.mjs`。對應 AC-4、AC-9 至 AC-18、AC-20、AC-22。

終端機畫面用現有的 `@xterm/xterm`，打開時才載入。設計 token 從 `renderer/styles/globals.css` 拆成共用檔案。

### 第 5 段：電腦端設定與推播

- `remote:*` handlers：狀態、開關、配對、允許、裝置、撤銷、紀錄。同步更新 `IPC_API_MAP.md`、`client.ts`、`renderer/lib/api.ts`。
- 設定新增「手機遠端」分類；頂列在手機連線時顯示標示。
- `packages/core/src/remote/push.ts`：依 RFC 8291 加密，30 秒延遲與取消。
- `keep-awake.ts` 支援 Windows。
- 移除 PeerJS：`use-remote-host.ts`、`remote-share-dialog.tsx`、`home.tsx` 的掛載、`package.json` 的 `peerjs`、`ui-consistency` 的對應檢查。
- 更新 `docs/feature-map.md`、`docs/README.md`、`README.md`，並在 `REMOTE_SPEC.md` 標示已被取代。

### 第 6 段：安全審查、實機驗收、上線

見下方兩節。

## 驗證

| 類型 | 內容 |
|---|---|
| 單元（`npm test`） | 握手與測試向量、竄改與重放、配對數字、欄位白名單、每個 handler 名稱都被拒絕、去重、過期請求、選擇題、30 秒延遲 |
| 整合 | 用 `wrangler dev` 在本機跑中繼，接上真的 host 與假的 agent。檢查中繼經手的內容沒有明文 |
| E2E | Playwright 以手機尺寸走完配對、允許、回覆、確認規格、交辦、斷線重連、撤銷 |
| 畫面 | 360、390、430 px；鍵盤打開；螢幕閱讀器標籤；減少動態效果 |
| 現有檢查 | 兩個 `tsc`、`npm test`、`npm run build:web`、`npm run test:e2e`；`npm pack` 後執行 `vibeflow doctor` |
| 安全審查 | 上線前對整個變更另做一次，重點是握手、gateway 與配對 |
| 實機 | iPhone 為主，Android 為輔：安裝、配對、推播、背景恢復、切換網路 |

測試使用臨時 store、臨時專案與獨立的測試中繼，完成後全部刪除。

## 上線

| 步驟 | 執行者 |
|---|---|
| 1. 登入 Cloudflare（`wrangler login`） | 你 |
| 2. 執行 `npm run relay:setup`：產生註冊碼、部署中繼與 PWA。註冊碼不顯示在對話裡 | 我，部署前先問 |
| 3. 檢查線上版本 | 我 |
| 4. 實機驗收 | 你操作，我看紀錄 |
| 5. 開 PR，CI 通過後合併 | 合併由你決定 |
| 6. 發布 npm 版本（推送版本 tag） | 我，發布前先問 |
| 7. 觀察一天額度與錯誤，再停用舊的 `vibe-flow-remote.vercel.app` | 停用由你決定 |

順序固定是先部署中繼與 PWA，再發布 npm。PWA 支援目前與前一版協議。

**退回：** 在設定關閉「手機遠端」立即停止所有遠端功能。PWA 與中繼用 `wrangler rollback` 回到前一版，npm 回到前一版。遠端資料都在獨立的檔案，不影響看板。

## 風險

| 風險 | 處理 |
|---|---|
| 公司網路擋住 WebSocket 或 `workers.dev` | 第 1 段先測，不通就改用自己的網域或 proxy。 |
| 加密實作錯誤 | 沿用已發表的握手順序、固定測試向量、竄改測試、上線前審查。 |
| iOS 清除主畫面 App 的資料 | 要求持久儲存；清除後重新配對即可，不影響電腦。 |
| 電腦睡眠 | 提供「不要睡眠」，並在配對時提醒。闔上筆電仍可能睡眠。 |
| Claude Code 更改權限畫面，Enter 不再是允許 | 按下後 5 秒內狀態沒有改變就提示「請打開終端機畫面確認」。 |
| 搬移等你的規則影響桌面版 | 先搬移並跑完現有測試，再開始新功能。單獨一個 commit。 |

## 執行紀錄

### 2026-12-25：第 1 段準備完成，等待部署

- 基準：`npm test` 1,096 個，1,084 通過、12 略過、0 失敗。執行後暫存資料夾留下 `claude/`，在本次改動之前就有。
- 推播加密（`packages/core/src/remote/web-push.ts`）與 RFC 8291 第 5 節的範例逐位元相同；VAPID 簽章可驗證。
- 測試用中繼在 `packages/relay/spike/`，測完刪除。本機以 `wrangler dev` 驗證：連線、金鑰重開後相同、房間不對回 404、iPhone Safari 只顯示安裝步驟。
- 尚未驗證：正式網路、iPhone 實機、推播送達、8 小時連線。
- 調整：VAPID 金鑰改由 Durable Object 第一次使用時產生並保存，不必由使用者設定 secret。上線步驟 2 只剩註冊碼。

### 2026-12-25：第 1 段實機測試、第 2 段前半

- 測試中繼已部署（使用者核准）。iPhone（iOS 18.7，加到主畫面）：連線成功，滑掉重開後裝置金鑰不變。
- 推播：第一次 Apple 回 `400 BadWebPushTopic`，因為 Topic 必須能以 base64url 解碼。改成名稱雜湊後回 201，使用者確認手機收到通知。
- 8 小時連線測試進行中（2026-12-24T17:38Z 開始）。
- 「等你」的規則搬到 core（`card-state.ts`、`factory-view.ts`），引擎與畫面共用 `WAIT_ACTIONS`。
- 權限請求改由 `PermissionRequest` hook 取得（`permission-request.ts`）。以 Claude Code 2.1.358 實測：hook 在對話框出現時就有完整內容，`permission_prompt` 約晚 6 秒；`AskUserQuestion` 也會觸發這個 hook，所以排除；平行的兩個 Bash 請求是答完一個才出現下一個。
- 行為改變：桌面版工廠的「允許」也只在看得到完整請求時出現；Codex 沒有 hook，它的權限改在終端機回答。

### 2026-12-25：第 2、3 段完成

- 電腦端：`gateway.ts`（指令檢查、去重、紀錄）、`snapshot.ts`（欄位白名單、路徑遮蔽）、`session.ts`（每支手機的加密連線）、`remote.ts`（開關、配對、撤銷）、`notifier.ts`（30 秒延遲）。
- 中繼：`packages/relay/src/`。手機端連線：`phone.ts`，PWA 直接使用。
- 整合測試 `test/remote-link.test.mjs` 用真的 core、在本機 workerd 執行的真中繼與真的手機連線模組，走完配對、允許、傳送途中斷線、撤銷與推播，並檢查經過的內容沒有明文。
- 測試中發現並修正：
  - 中繼沒有照順序處理電腦的訊息，剛允許的手機可能被當成已撤銷。改成依序處理並回覆確認。
  - 配對碼在中繼登記完成前就顯示。改成確認後才顯示。
  - 中繼沒有回應關閉連線，對方要等 6 秒。
  - 電腦睡眠或手機被系統停止時，連線不會正常關閉。加上端到端心跳：電腦沒回應時手機顯示離線，手機沒回應時恢復推播。

### 2026-12-25：安全審查，17 項都已修正

加密本身沒有問題，問題在周邊程式。使用者同意直接修。

| 項目 | 問題 | 修正 |
|---|---|---|
| 1、9 | 中繼的壞訊息或檔案錯誤會讓 host 結束 | 解析失敗就中斷並重試；socket 與計時器開始的工作都有攔截；改名遇到鎖定會重試 |
| 2 | 工廠回覆以 `!`、`/` 開頭會被 Claude Code 直接執行；貼上的結尾標記可以重組 | 使用者的話一律加上 `<vibeflow from="person">`；貼上內容去掉換行與 tab 以外的控制字元 |
| 3 | 大量斜線會讓路徑遮蔽卡住 | 只從斜線的開頭比對；先裁切再遮蔽 |
| 4 | 撤銷或關閉後，排隊中的指令仍執行 | 每次等待後都重新檢查；每支手機最多同時執行 20 個指令 |
| 5 | Windows 上其他帳號可讀金鑰資料夾 | 只授權目前的帳號與系統；設定失敗就不儲存金鑰 |
| 6 | 工具的 `description` 可以藏內容 | 只有 Bash 的短說明才當成說明，其餘都顯示在內容裡 |
| 7 | agent 可以在 worktree 偽造權限請求 | 事件改寫到 `<userData>/hook-events/<session>/`，session 編號必須相符 |
| 8 | 終端機按鍵沒有對應到看到的畫面 | 每個畫面有識別碼；Enter、1、2、3 不符就拒絕 |
| 10 | 不同資料夾遮蔽後看起來一樣 | 每個資料夾有自己的代號 |
| 11 | 手機只憑中繼的訊息就完成配對 | 手機也要按「數字相同」 |
| 12 | 重新部署後手機會清除配對 | 中繼收過裝置名單後，才會回覆「已撤銷」 |
| 13 | 結束後的連線可能復活 | 結束時作廢還在解密的訊息 |
| 14 | 手機可以洗掉操作紀錄 | 限速、合併重複列、檔案保留更多列，並記錄打開終端機畫面 |
| 15 | 錯誤訊息帶出絕對路徑 | 全部經過遮蔽；規格寫明終端機畫面是例外 |
| 16 | 陌生人可以用掉免費額度 | 每個位址每分鐘 60 次連線，每個房間最多 50 條未驗證的連線；殘留風險寫進規格與 `setup.md` |
| 17 | 推播 topic 含項目編號；中繼的文字直接印出 | topic 改成每次啟動不同的雜湊；去掉控制字元；規格補上配對時的名稱 |

每一項的攻擊情境都有測試，主要在 `test/remote-hostile.test.mjs` 與 `test/remote-gateway.test.mjs`。

已知但不在這次處理：`<userData>/core.lock` 在 Windows 上同樣可被 Codex 的沙箱帳號讀取，它能取得本機 Web UI 的權限。這是既有行為，沙箱裡的 Codex 也要靠它使用 board CLI，不能直接關閉。

8 小時連線測試沒有跑滿：第一次 50 分鐘、第二次約 25 分鐘，都沒有斷線，最慢回應 658 ms。使用者不等 8 小時，改由上線後的實際使用觀察；斷線會自動重連，這部分有測試。

### 2026-12-25：手機 App 與電腦端設定完成

- 手機 App 在 `packages/mobile/`，由 `scripts/build-mobile.mjs` 建置；電腦端設定、配對視窗與頂列標示在 `renderer/components/remote-*.tsx`。PeerJS 的程式與套件已移除（AC-23）。
- `e2e/mobile.e2e.mjs` 用真的 host、workerd 裡的中繼與假 agent 走兩條流程：
  - 卡片：配對、從手機建立並開始、看完整指令後允許、傳訊息、看終端機並按 Esc、電腦離線再恢復、操作紀錄、撤銷。
  - 工廠：交辦、閱讀規格、確認並開始。
  - 每個畫面都在 360、390、430 px 檢查水平溢出與 44 px 觸控目標。
- 推播金鑰原本每台電腦一把，但瀏覽器只能綁一把，配對兩台電腦時只有一台能通知（AC-20）。改成整個中繼共用一把。
- 找不到的檔案改回 404。原本會回首頁並附上一年的快取標頭，部署途中打開可能留下壞掉的檔案。

### 2026-12-25：實機回報，螢幕關掉後收不到通知

- 原因：iOS 在鎖定螢幕時會先暫停 App，App 來不及回報「不在畫面上」。電腦最多 45 秒內仍當它開著，這段時間到期的通知直接作廢，之後也不補送。
- 修正：略過通知前先問手機是否還在看，3 秒內沒有回答就送推播。測試先重現再修正。
- 同一張卡片的下一則通知加上 `renotify`，取代舊通知時會再提醒一次。
- 修正後在 iPhone 實機確認：配對成功，鎖定螢幕後收得到通知。

### 2026-12-25：合併並發布 5.9.0

- PR 162 合併進 `main`，之後補了幾項 CI 修正：lock 檔漏了 `packages/mobile`、關閉後仍排重試、Windows 金鑰權限的測試、限速測試碰上整分鐘、手機 E2E 強制結束 host 而留下暫存檔。
- Windows 與 macOS 的測試、打包、安裝檢查都通過後，發布到 npm。從 npm 重新安裝並執行 `vibeflow doctor`，結果正常。
- 使用者更新到 5.9.0 並重新啟動後，手機自動連回，不用重新配對。
- 發布時兩次等不到 macOS 機器，之後的版本改由 Linux 發布。

`spec.md` 沒有勾選的驗收條件：

| AC | 還缺什麼 |
|---|---|
| 1 | 測試只確認關閉時不連線、開啟後才連線；沒有檢查監聽中的 port |
| 2 | 用過即失效、沒有允許就拿不到資料都有測試；10 分鐘逾時沒有測試 |
| 4 | iPhone 配對成功、更新後仍是已配對；Safari 只顯示安裝步驟的畫面沒有實機確認 |
| 9 | 順序與移除有測試；沒有量測 2 秒 |
| 11 | 手機端有測試；電腦端沒有另外確認 |
| 19 | 30 秒規則有測試，iPhone 鎖屏後收得到；點開到正確項目沒有實機確認 |
| 20 | 需要兩台電腦 |
| 22 | 溢出與觸控目標有測試；鍵盤、螢幕閱讀器、減少動態效果沒有實機確認 |
| 24 | 需要使用一天後查看額度 |
| 25 | 開關與恢復有測試；Windows 與 macOS 實際閒置沒有確認 |

另外還沒做：從 iPhone 實際允許一次、放幾小時後自動連回、Android，以及停用舊的 `vibe-flow-remote.vercel.app`（觀察一天後由使用者決定）。
