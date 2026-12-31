# Plan：預先算好的光影與素材庫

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

## 第 2 階段的檔案

```
packages/core/src/
  habitat-model.ts            唯一的 GLB 讀、寫、量尺寸（不依賴其他模組，core 與頁面共用）
  habitat-assets.ts           素材庫的資料夾
  habitat-builtin-assets.ts   內建素材的清單；把名稱換成零件與材質
  habitat-maker-kit.ts        glb.mjs：給製作素材的 agent 的造型工具，整份是文字
renderer/lib/habitat/assets/
  models.ts     下載、解碼、遠景的簡化版本、貼圖
  convert.ts    各種格式 → 一種模型；擺正與縮放
  viewer.ts     匯入時的預覽與縮圖
renderer/lib/habitat-assets.ts                  取名、補畫還沒有的縮圖
renderer/components/habitat/asset-panel.tsx     素材庫的畫面
scripts/draw-habitat-things.mjs                 內建素材的縮圖（things.webp、things.ts）
```

資料流：`habitat:theme:read` 回傳換好內建素材的主題，以及每個自己的素材的版本 → `HabitatScene` 用 `loadModels` 下載 → `engine.setTheme(theme, bake, models)` → `buildWorld` 用 `kit.model` 材質畫成 InstancedMesh，光影、會讓開的牆與陰影的兩層都和其他物件相同。

內建主題的物件改了之後，重畫縮圖：

```bash
node scripts/draw-habitat-things.mjs
```

## 第 3 階段的檔案

```
scripts/habitat-meshes/shapes.mjs       草稈、滾邊的坐墊、枕頭、石塊等共用的做法
scripts/habitat-meshes/models.mjs       每個模型
scripts/make-habitat-meshes.mjs         平滑法線、開闊程度、三種精細度，寫出 meshes.bin 與 habitat-meshes.ts
packages/core/src/habitat-meshes.ts     名稱 → 大小、中心、形狀的雜湊（腳本產生）
packages/core/src/habitat-build.ts      `mesh()`：以腳底的位置擺放
renderer/lib/habitat/world/mesh-format.ts   檔案格式（不依賴其他模組）
renderer/lib/habitat/world/meshes.ts        下載一次，之後 `addPart` 直接取用
```

改了形狀之後依序執行（前一步的結果是後一步的輸入）：

```bash
node scripts/make-habitat-meshes.mjs
```

```bash
node scripts/draw-habitat-things.mjs
```

```bash
node scripts/bake-habitat.mjs
```

主題的指紋包含它用到的每個形狀的雜湊，所以只有用到的主題需要重烘；只改遠看的簡化版本時不必重烘。

## 重新烘焙

內建主題的物件、材質、光線或位置改了之後：

```bash
node scripts/bake-habitat.mjs washitsu --rays 400
```

需要 Chrome（或用 `VIBEFLOW_E2E_EXECUTABLE` 指定）。不寫名稱就三個都烘。改了造型引擎（`world/`）的外觀時，指紋不會變，要把 `format.ts` 的 `BAKE_VERSION` 加一再重烘。

替另一個內建主題加上烘焙：在腳本的 `THEMES` 加一筆，寫明要涵蓋的範圍。

## 驗收紀錄

### 第 1 階段（2026-12-31）

- 烘焙：40.8 萬個三角形、122 × 22 × 82 格、每格 400 條光線，4 個執行緒不到 10 分鐘。檔案 1.54 MB，載入後 1.76 MB。
- 每幀的繪製量（預設全景、5 個角色）：陰影 32.4 萬 → 7.8 萬個三角形，全部 113 萬 → 94 萬，繪製呼叫 312 → 257；另外少算四盞燈。
- 兩層陰影與一次畫完比較：角色移動、風吹、鏡頭拉遠換成簡單版本、光源移動，深度圖逐位元相同。
- 全景與近景看過，沒有漏光或格子邊界。整體比原本偏暖：原本室內也照到整片藍天，現在是木頭與榻榻米反彈的光。
- 開關在真的 host 上切換過，兩種光影都畫得出來。

### 第 2 階段（2026-12-31）

- 五種格式的同一張桌子都量到 1.20 × 0.70 × 0.80 公尺、60 個三角形（e2e，沒有 WebGL）。
- 在真的 host 上匯入、預覽、請（假的）agent 執行工作資料夾裡的程式做出扶手椅、放進和室的副本，看過光影、影子、縮圖與缺少素材的方塊。
- 內建素材的縮圖 125 個，317 KB。

### 第 3 階段（2026-12-31）

- 59 個形狀、一個檔案 1.24 MB；產生一次約 15 秒。
- 烘焙：農場 121 × 25 × 121 格、56 萬個三角形、2.3 MB、約 7 分鐘；辦公室 125 × 25 × 85 格、1.8 MB、約 5 分鐘；和室 1.5 MB、約 5 分鐘。
- 每幀的三角形（預設全景、5 個角色，換模型前 → 換模型後用烘焙）：農場 132 萬 → 133 萬、陰影 41.6 萬 → 26.1 萬；辦公室 109 萬 → 78 萬、陰影 46.9 萬 → 10.7 萬；和室（換之前已經烘焙）94 萬 → 89 萬、陰影 7.8 萬 → 7.2 萬。繪製呼叫 262 → 225、314 → 215、257 → 254。
- 辦公室第一次烘焙時地板有斑點：燈罩內側離燈不到幾公分，少數光線打到就特別亮。離燈 42 公分以內的面現在算燈罩，不再重複受光；格子裡最靠近燈的值也依這個距離封頂。

### 還沒驗證

- **真的 agent 做出來的品質。** 開發環境沒有登入的 CLI，測試用的是假的 agent。
- 從網路下載的真實模型（FBX 的骨架、很大的檔案）；測試用的是自己產生的檔案。

- **真實顯示卡上的速度。** 開發環境只有軟體算圖，兩種光影的時間差在誤差內，不能代表顯示卡。
- 會晃的植物的影子仍然每幀重畫，是剩下的陰影繪製量之一。
- 水面、粒子與體積光沒有用烘焙的光。
- 燈關掉之後，燈在光滑表面上的亮點也不見了。
