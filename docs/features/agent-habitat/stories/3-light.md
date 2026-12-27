# Story 3：光線與後製

作為使用者，我要能把畫面從平面一路調到像實拍。

合約：`renderer/lib/habitat/contract.ts` 的 `Stage`、`SharedUniforms`。
產出：`renderer/lib/habitat/light/index.ts` 匯出 `createStage: CreateStage`。

## 要做的

八個面向，強度連續變化，0 時完全不付成本：

- `sky`：由 `theme.sky` 產生 HDR（half float）等距長方全景，含太陽盤、雲、星星、夜晚；作為背景並經 PMREM 作為環境光。0 時退為單色背景與半球光，整體亮度不能差太多。室內主題的天空只從窗外看得到。
- `shadow`：太陽陰影，PCSS 類的接觸硬化；0 時是銳利邊緣，不是沒有影子。陰影相機貼合場景範圍。最多兩盞燈也投影。
- `ao`：GTAO／SSAO，只壓暗間接光的樣子，不留白邊與黑邊。
- `reflection`：`theme.mirrors` 每面一次平面反射（最多 3 面，解析度可降），fresnel、`blur`、水波；0 時是水面是一般的有色表面，亮面地板只剩底下的地面材質，都不渲染反射。看不見的鏡子不更新。避免鏡中鏡。
- `volumetric`：沿視線步進並查陰影貼圖，光束會被物體擋住；半解析度加升採樣；`style.air`。要有 dithering，不要色帶。
- `motionBlur`：鏡頭用深度重投影；移動的角色也要有殘影（速度緩衝或等效作法，請選可靠的）。reduced motion 時強制 0。第一格與切換主題後的第一格不能有拖影。
- `grade`：曝光、溫度、對比、飽和、暗部亮部染色、暗角；最後做 tone mapping、sRGB 與輕微 dithering。`glow` 大於 1 的材質要有 bloom（屬於基本輸出）。
- `particles`：9 種，用 GPU 動畫的 points 或 instanced quads，形狀與動作要看得出是哪一種；柔邊不切過地面；強度控制數量。

另外：`theme.lamps`；把 `shared` 的時間、太陽、風寫好；抗鋸齒（後製鏈不會自帶 MSAA，請用 multisampled target 或 SMAA／FXAA）；`setTheme` 可重複呼叫不外洩；`resize`；WebGL2 沒有 float color buffer 時退回能用的組合。
Story 2 的材質會用 `onBeforeCompile` 與 `customDepthMaterial`；需要額外 pass 時不要用 override material 弄丟它們的頂點位移與 alpha。

## 驗收

用共用截圖工具自建一個簡單測試場景（地面、柱列、球、會動的盒子、水面），截圖檢查八個面向 0 與 1 的對照，以及黃昏、正午、夜晚三種天空。
