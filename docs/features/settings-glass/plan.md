# Plan — settings-glass

Spec: `spec.md`。分支：`feat/settings-glass`。

## 階段 1 — core：外觀設定與背景檔（動到契約，需檢查使用端）

- `store.ts`：`AppSettings.appearance`、`DEFAULT_APPEARANCE`、`resolveAppearanceSettings`
  （visibility 夾在 0–100，非法值退回預設；ext 不在白名單視為無背景）。
- 新檔 `appearance.ts`：`writeBackground(storeDir, { mime, dataBase64 })`
  （驗 mime 與 magic bytes、上限 20 MB、原子寫入、刪掉其他副檔名的舊檔）、
  `removeBackground`、`backgroundFilePath(storeDir, settings)`。
- `service.ts` handler：`appearance:setBackground`、`appearance:clearBackground`、
  `appearance:setVisibility`；全部走 `setSettings` 寫入並觸發 state 推送。
- `web-server.ts`：選項 `backgroundFile: () => string | null`，處理
  `GET /appearance/background`（沿用 token / Host / Origin 檢查）；
  `packages/cli/src/host.ts` 接上。
- `client.ts`、`renderer/lib/api.ts` 對應方法；更新 `IPC_API_MAP.md`。
- 使用端檢查：`AppSettings` 的所有讀者（TUI、settings 儲存路徑、`vibeflow:setSettings`
  的 patch 驗證）確認不會把 `appearance` 洗掉。
- 測試：`test/appearance.test.mjs`（resolve、寫入 / 取代 / 移除、拒絕非圖片與過大檔）、
  `test/web-server.test.mjs` 加背景路由（無 token 401、無背景 404、有背景 200 + 正確
  Content-Type）、`test/service.test.mjs` 加 handler 驗證。

驗：`npx tsc --noEmit -p tsconfig.json`、`npm test`。

## 階段 2 — 設定對話框拆分類（行為不變的重構 + 版面）

- 把 `settings-dialog.tsx` 的各區塊抽成 `renderer/components/settings/*.tsx`
  （general、notifications、autonomous、models、accounts、library、appearance），
  state 仍留在 `SettingsDialog`，以 props 傳入，草稿跨分類保留。
- `SettingsNav`：左側分類欄，`< md` 變成 chips；未存變更點。
- GitHub / Jira 子頁改成在右側內容區內進出。
- 驗：renderer typecheck、`npm test`（ui-consistency）、`npm run build:web`、
  e2e 中開設定的流程。

## 階段 3 — Glass 引擎

- `renderer/lib/glass/displacement.ts`：純函式，給 (寬, 高, bezel, 折射率, 曲面) 產生
  displacement map 與 specular map 的 ImageData（可在 node 單元測試數值：中心位移 0、
  邊緣最大、對稱）。
- `renderer/components/glass/glass-defs.tsx`：在 app 根部放一個隱藏 `<svg>`，依尺寸
  註冊 `<filter>`（feImage → feDisplacementMap → feGaussianBlur → feColorMatrix），
  同尺寸共用、無人使用時回收。
- `useGlass(ref, variant)`：`ResizeObserver` 量尺寸、取得 filter id、設定
  `backdrop-filter`；不支援時加 fallback class。
- `globals.css`：`--glass-tint`、`--glass-blur` 由 visibility 推導；`.glass` 與
  `.glass-fallback` 工具 class；背景層 `fixed inset-0 -z-10`。
- 支援偵測：`CSS.supports('backdrop-filter', 'url(#x)')` 加一次離屏實測。

## 階段 4 — 套用到 app

- 背景層（使用者圖或內建漸層）放在 `_app.tsx` / `home.tsx` 最外層。
- header、看板欄位、卡片、workspace 側欄與面板、`DialogShell`、popover 換成玻璃。
- xterm 容器保持不透明（`bg-background`），加進 ui-consistency 檢查避免被改成玻璃。
- 「外觀」分頁：上傳（拖放 / 選檔）、縮圖、移除、可見度滑桿（debounce 寫入）。

## 階段 5 — 效能實測與收尾

- 50 張卡、1440 寬，Chrome Performance 錄捲動與拖卡；掉幀則卡片改 fallback，
  結果寫回本檔。
- Safari 實看 fallback。
- DoD：兩個 typecheck、`npm test`、`npm run build:web`、`npm run test:e2e`、
  用暫存 `--store-path`（`workstationPath` 指向暫存目錄）跑 host，以
  `visual-parity` 在 375 / 768 / 1440 截圖確認版面與對比。
- 更新 `docs/README.md`、AGENTS.md（store 新欄位、背景路由）。

## 風險

- 折射只在 Chromium；其他瀏覽器是 fallback（spec 已寫明）。
- 文字對比：可見度高時玻璃上的文字可能過淡——tint 有下限，`visibility=100` 也保留
  最低壓暗。
- `backdrop-filter` 在拖曳中的卡片上可能閃爍，拖曳時暫時改 fallback。

## 實作結果（2026-12-02）

- 階段 1–4 完成；設定區塊沒有拆成 `settings/*.tsx`，只新增 `settings-nav.tsx` 與
  `appearance-settings.tsx`，其他區塊留在 `settings-dialog.tsx` 依分類切換——拆檔是
  行為不變的重構，這次不做。
- `resolveAppearanceSettings` 放在無 import 的 `appearance-settings.ts`（列入
  core-boundary 的 RENDERER_SAFE），renderer 透過 `renderer/lib/appearance.ts` 使用。
- 使用者看過第一版後要求「不要那麼凸、不要高光」：拿掉 specular map 與 CSS inset 高光，
  bezel 從 6–22px 改為 4–10px，厚度係數 1.6 → 0.5。
- 修掉一個既有問題：設定對話框開著時任何 `state:changed` 都會重設草稿。
- **效能**：50 張卡、內建瀏覽器面板捲動看板 3 秒：無玻璃 28.9ms／幀、折射 28.3ms／幀。
  面板本身幀率上限就在這附近，只能說明沒有量到額外成本；卡片保留折射。還沒在一般
  Chrome 視窗用 Performance 面板錄過。
- 未驗：Safari / Firefox 的 fallback 實際畫面。
