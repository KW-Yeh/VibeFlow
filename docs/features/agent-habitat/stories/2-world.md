# Story 2：物件、地形、材質

作為使用者，我要看到有份量、有材質的農場或辦公室，而不是一堆色塊。

合約：`renderer/lib/habitat/contract.ts` 的 `World`、`CharacterRig`、`SharedUniforms`；格式見 `packages/core/src/habitat-theme.ts`。
產出：`renderer/lib/habitat/world/index.ts` 匯出 `buildWorld: BuildWorld`。

## 要做的

- **幾何**：8 種 shape、`round`、`taper`、`tube`、`profile`。`blend`：同一個 joint 裡有 blend 的部件融成一個平滑曲面（SDF smooth union 加 marching cubes 或 surface nets，載入時算一次並快取），材質顏色在接縫漸變。角色的品質主要靠這個。
- **材質**：每種 `surface` 在執行時產生可無縫重複的 albedo 變化、normal、roughness 貼圖（canvas／DataTexture，快取），用 triplanar 或合理的 UV。`fur` 要看起來像毛（shell 或等效作法，數量要節制），`foliage` 是葉片卡，`glass` 半透明，`screen` 發光並有內容感。`accent` 是角色的代表色。
- **四個面向**，`setLook` 即時生效且不重新編譯 shader（用 uniform）：
  - `noise`：地形起伏與顏色不均。幾何起伏在載入時依當時強度決定即可，但 `heightAt` 必須與看到的地面一致；改強度時地面、物件高度要一起更新。
  - `normal`、`roughness`：貼圖強度。
  - `subsurface`：太陽由 `shared.uSunDir`／`uSunColor` 取得，做包裹光與背光透射；沒有太陽時也不能發亮。
- **地面**：高度、路徑（邊緣有噪聲的混合）、`cover` 草葉（instanced、隨風）、在 `water` 鏡面底下挖低。
- **擺放**：單個與 `scatter`（固定 seed、避開位子、路徑、鏡面、休息處）、位子的 props、`solid` → `obstacles`。相同物件用 InstancedMesh 或合併，draw call 控制在 300 內。
- 全部用標準的 three 材質體系（`MeshStandardMaterial`／`MeshPhysicalMaterial` 加 `onBeforeCompile`），讓 Story 3 的陰影、環境光、霧與 G-buffer 需求能直接作用；網格設好 `castShadow`／`receiveShadow`；自訂頂點位移要同時給 `customDepthMaterial`。
- `dispose` 釋放所有 GPU 資源；重複 `buildWorld` 不外洩。

## 驗收

用共用截圖工具（見派工訊息）搭一盞方向光與簡單環境光，截圖檢查：每種 surface 的樣品球、一個 blend 出來的動物、一棵樹、地形加草加路徑、四個面向 0 與 1 的對照。
