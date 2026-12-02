# 設定分頁 + Glass 外觀 + 自訂背景圖

## 問題

- 設定對話框（`renderer/components/settings-dialog.tsx`，868 行）把所有設定堆在一條
  長捲軸裡：系統提示詞、工作站路徑、Auto Mode、更新、通知、下班派工、Library、Jev、
  模型清單、GitHub / Jira 帳號。要找一項設定得從頭捲到尾。
- 整個 app 是實心深色底（`--background: #191919`），沒有外觀可調。

## 決定

### 1. 設定改成「左側分類欄 + 右側內容」

對話框加寬，左邊固定一欄分類，點了右邊換內容，切換不需要返回。

| 分類 | 內容（從現有區塊搬過來，不改行為） |
|---|---|
| 一般 | 系統提示詞、工作站路徑、Auto Mode 預設、版本與更新 |
| 外觀 | **新增**：背景圖、背景可見度 |
| 通知 | 階段通知 |
| 下班派工 | `AutonomousSettingsSection` |
| 模型與 Agent | Jev 自動選擇、各 CLI 的 model 清單 |
| 帳號連線 | GitHub、Jira（原本的「點進去 → 返回設定」子頁改成在右側內容區內進出） |
| Library | `LibraryPanel` |

- 開啟時停在「一般」；同一次開啟內記住上次停的分類，關掉再開回到「一般」。
- 存檔語意不變：草稿類欄位（提示詞、路徑、Auto Mode、通知、Jira 欄位）仍由底部
  「儲存設定」一次送出，跨分類切換不會丟草稿。分類欄上有未存變更的分類加一個點。
- 「外觀」分類的改動**即時生效**（上傳、移除、滑桿），頁面上寫明不需按儲存——
  背景要邊調邊看才有意義。
- 寬度不足（< `md`）時分類欄變成內容上方的一列可橫向捲動的 chips。

### 2. Glass 外觀：真的折射，不只是模糊

背景放在最底層；app 的面板是玻璃，透過它淺淺看見背景。玻璃效果包含：

- **折射**：依面板邊緣的曲面輪廓（凸面 squircle 斷面、折射率 1.5、Snell 定律）算出
  每個像素的位移，產生 displacement map，用 SVG `feDisplacementMap` 當
  `backdrop-filter: url(#…)` 套在面板後方。邊緣附近的背景會被彎曲，中央幾乎不動。
- **模糊與色調**：位移之後再模糊、壓暗，維持文字對比。
- **高光**：依同一個曲面法線算邊緣的鏡面反光（rim light），疊在面板上。
- displacement map 依每個面板的實際尺寸產生（`ResizeObserver`），bezel 寬度固定 px，
  不會因面板拉伸而變形；同尺寸共用快取。

套用範圍：header、看板欄位、卡片、workspace 側欄與面板、對話框、popover。
**終端機（xterm 區域）維持不透明。**

#### 瀏覽器限制

`backdrop-filter` 引用 SVG filter 目前只有 Chromium（Chrome / Edge）支援。
Safari / Firefox 自動退回「模糊 + 色調 + 高光」，沒有折射。用
`CSS.supports` + 實際渲染偵測判斷，不靠 UA。

#### 效能

每個折射面板是一個 backdrop filter。卡片數量多時若捲動掉幀，卡片改用退回版
（只保留模糊與高光），大面板保留折射。實作階段會實測（50 張卡、1440 寬、捲動
看板），結果寫回 plan.md 再決定卡片是否折射。

### 3. 自訂背景圖

- 「外觀」分類：上傳（拖放或選檔）、預覽縮圖、移除。接受 PNG / JPEG / WebP，
  上限 20 MB。沒有上傳時用內建的柔和深色漸層，玻璃效果一樣存在。
- **背景可見度**滑桿（0–100，預設 35 =「淺淺看見」）：同時調整玻璃的色調不透明度與
  模糊強度。0 幾乎看不到背景，100 背景清楚。
- 圖檔存在 store 目錄：`<storeDir>/appearance/background.<ext>`，由 vibeflow host 以
  `GET /appearance/background` 送出（同樣要 token cookie、loopback、`no-store`
  以外加版本參數避免快取舊圖）。任何開這個 board 的瀏覽器都看得到同一張圖。
- TUI 不受影響。

### 資料形狀

`AppSettings` 加一個選填欄位：

```ts
appearance?: {
  background?: { ext: 'png' | 'jpg' | 'webp'; version: number }
  visibility?: number   // 0–100
}
```

- 不存在 = 預設值，一律經 `resolveAppearanceSettings` 讀。舊 store 不需要搬移；
  舊版程式讀到新欄位會忽略它（與 `autonomous` 相同做法）。
- 背景檔只由 core 的 handler 寫入、刪除；settings 只記副檔名與版本。

## 非目標

- 淺色主題、主題色切換。
- 每個專案 / 每張卡不同背景。
- 影片或動態背景。
- 改動任何既有設定的行為或欄位語意。

## 驗收

1. 設定對話框左側 7 個分類，點擊切換右側內容；所有原本的設定都還在、行為不變。
2. 在「一般」改提示詞後切到「通知」再切回，草稿還在；分類欄顯示未存變更點。
3. 上傳一張圖：不按儲存，背景立刻換成該圖，並透過玻璃面板淺淺看見；重整頁面後
   仍在；用另一個瀏覽器開同一 host 也看得到。
4. 拖動可見度滑桿，玻璃明暗與模糊即時變化；重整後保留。
5. Chrome / Edge 中面板邊緣可見背景被折射彎曲；Safari 中退回模糊版且無錯誤。
6. 終端機區域完全不透明。
7. 移除背景後回到內建漸層，`<storeDir>/appearance/` 下的檔案被刪除。
8. 上傳非圖片或超過 20 MB 被拒絕並顯示原因。
