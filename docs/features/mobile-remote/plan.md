# Plan：手機遠端（PWA）

- 狀態：已確認（2026-12-25）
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

### 訊息（加密後的內容）

| 方向 | 類型 | 內容 |
|---|---|---|
| 電腦 → 手機 | `hello` | 協議版本、電腦名稱、VibeFlow 版本 |
| | `snapshot`、`patch` | 項目、夜班狀態、專案清單；`patch` 附版次 |
| | `result` | 指令識別碼、`accepted`／`done`／`failed`、錯誤代碼與說明 |
| | `turns`、`screen` | 對話、終端機畫面 |
| 手機 → 電腦 | `command` | 指令識別碼、名稱、參數 |
| | `watch`、`unwatch` | 開始或停止看某一張的對話、終端機 |
| | `presence` | App 是否在前景，用來決定要不要推播 |

### 指令清單

| 指令 | 對應的現有功能 | 額外檢查 |
|---|---|---|
| `card.start` | `vibeflow:startTask` | |
| `card.message` | 新函式，走 `mailbox.deliver` | 權限中與 session 未執行時拒絕 |
| `card.resume` | `pty:start`，`resume: true` | 只限進行中 |
| `card.answer` | 新函式：允許或拒絕 | 請求識別碼；看得到完整指令；不是選擇題 |
| `card.verify` | `taste:verify`、`taste:dismissVerify` | |
| `card.create` | `vibeflow:createTask` | 專案用識別碼，由電腦換成路徑 |
| `factory.submit` | `canvas:submit` | 同上 |
| `factory.decide` | `canvas:task:decide` | 請求識別碼；動作在該原因的清單內 |
| `factory.adjust`、`factory.supplement` | `canvas:task:adjust`、`canvas:research:continue` | |
| `factory.confirmPlan` | `canvas:research:confirm` | 任務內容用電腦上的，手機不傳 |
| `factory.start` | `canvas:task:place` | 流程用電腦建議的 |
| `factory.night` | `canvas:night:start`、`canvas:night:end` | |
| `screen.key` | `mailbox.userInput` | 只接受 7 個按鍵 |
| `read.detail`、`read.spec`、`read.report` | 現有讀取函式 | 經過欄位白名單 |
| `device.push` | 儲存推播訂閱與通知設定 | 只能改自己的 |

請求識別碼是任務、步驟、等待開始時間與指令內容的雜湊。送出按鍵前重新計算一次，不同就回 `STALE_PROMPT`。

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
| 2. 執行 `npm run relay:setup`，產生 VAPID 金鑰與註冊碼並存成 Worker secret，不顯示在對話裡 | 你執行，腳本由我準備 |
| 3. 部署中繼與 PWA，檢查線上版本 | 我，部署前先問 |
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
