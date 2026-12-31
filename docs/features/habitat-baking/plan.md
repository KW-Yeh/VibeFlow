# Plan：預先算好的光影

規格：[spec.md](spec.md)。

## 第 1 階段的檔案

```
scripts/bake-habitat.mjs            在無頭瀏覽器建出場景，用 worker thread 追光，寫出 .bin 與 baked.ts
renderer/public/habitat/*.bin       烘焙結果
renderer/lib/habitat/bake/
  format.ts     檔案格式與主題的指紋（不依賴其他模組）
  trace.ts      三角形的樹、追光、填補埋在物件裡的格子（不依賴 three，可以在 worker 執行）
  collect.ts    把場景攤成三角形
  volume.ts     兩張 3D 貼圖與材質裡的查表
  baked.ts      指紋 → 檔名（腳本產生）
  load.ts       找檔、下載、解壓、核對
renderer/lib/habitat/light/still.ts 太陽陰影的兩層
renderer/lib/habitat/gpu.ts         顯示卡每幀的時間
```

資料流：`HabitatScene` 呼叫 `loadBake(theme)` → `engine.setTheme(theme, bake)` → `buildWorld` 的材質多一段查表，`Stage` 關掉燈並改用兩層陰影。`bake` 是 null 時，材質與流程和以前完全相同。

## 重新烘焙

內建主題的物件、材質、光線或位置改了之後：

```bash
node scripts/bake-habitat.mjs washitsu --rays 400
```

需要 Chrome（或用 `VIBEFLOW_E2E_EXECUTABLE` 指定）。改了造型引擎（`world/`）的外觀時，指紋不會變，要把 `format.ts` 的 `BAKE_VERSION` 加一再重烘。

替另一個內建主題加上烘焙：在腳本的 `THEMES` 加一筆，寫明要涵蓋的範圍。

## 驗收紀錄

### 第 1 階段（2026-12-31）

- 烘焙：40.8 萬個三角形、122 × 22 × 82 格、每格 400 條光線，4 個執行緒不到 10 分鐘。檔案 1.54 MB，載入後 1.76 MB。
- 每幀的繪製量（預設全景、5 個角色）：陰影 32.4 萬 → 7.8 萬個三角形，全部 113 萬 → 94 萬，繪製呼叫 312 → 257；另外少算四盞燈。
- 兩層陰影與一次畫完比較：角色移動、風吹、鏡頭拉遠換成簡單版本、光源移動，深度圖逐位元相同。
- 全景與近景看過，沒有漏光或格子邊界。整體比原本偏暖：原本室內也照到整片藍天，現在是木頭與榻榻米反彈的光。
- 開關在真的 host 上切換過，兩種光影都畫得出來。

### 還沒驗證

- **真實顯示卡上的速度。** 開發環境只有軟體算圖，兩種光影的時間差在誤差內，不能代表顯示卡。
- 會晃的植物的影子仍然每幀重畫，是剩下的陰影繪製量之一。
- 水面、粒子與體積光沒有用烘焙的光。
- 燈關掉之後，燈在光滑表面上的亮點也不見了。
