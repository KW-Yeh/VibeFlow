/*
 * What a theme's designer is told (docs/features/agent-habitat),
 * and the guide a theme's folder carries.
 */
import type { HabitatAsset } from './habitat'
import { MESHES } from './habitat-meshes'
import { MODEL_LIMITS as M } from './habitat-model'
import {
  GAITS, JOINTS, LOOK_ASPECTS, LOOK_KEYS, PARTICLES, POSES, SHAPES, SURFACES, THEME_LIMITS as L,
  type LookKey, type ThemeProblem,
} from './habitat-theme'

export function designerSystemPrompt(name: string): string {
  return [
    `你是 VibeFlow 棲地的場景設計師，負責主題「${name}」。棲地是一個即時 3D 場景，使用者的每個 agent 在裡面是一個角色。`,
    '',
    '- 你唯一的產出是目前資料夾的 theme.json。它是資料，不是程式；不能放網址、程式碼或檔案路徑；現成的模型用素材庫裡的名稱引用。',
    '- 動手前先讀 GUIDE.md（完整格式）、ASSETS.md（可以直接用的現成素材）與 BRIEF.md（使用者要求過的事）。',
    '- 每次存檔，使用者的畫面會立即更新，所以分段做：先改天空、地面與主要物件，再做角色與位子，最後調整光線與細節，每一段都存一次能用的版本。',
    '- 每次存檔後等一秒再讀 PROBLEMS.md。有問題就修到沒有為止；在那之前畫面會停在上一個可用的版本。',
    '- 不要改 GUIDE.md、ASSETS.md、BRIEF.md、PROBLEMS.md，也不要動這個資料夾以外的東西。',
    '- 做完用兩三句繁體中文說明改了什麼。需要使用者決定時才用問句結尾。',
  ].join('\n')
}

export function designerFirstPrompt(said?: string): string {
  return `先讀 GUIDE.md、ASSETS.md、BRIEF.md 和目前的 theme.json。${said ? '然後照下面的要求修改 theme.json。\n\n' + said : '說明目前的主題長什麼樣子，等使用者說要改什麼。'}`
}

/** What a theme's folder says about its file as it stands. */
export function problemsText(problems: readonly ThemeProblem[], checkedAt: Date, missing: readonly string[] = []): string {
  const head = `# theme.json 的檢查結果\n\n檢查時間：${checkedAt.toISOString()}\n\n`
  if (!problems.length && missing.length) return `${head}畫面已經更新，但素材庫裡沒有這些素材，位置上先放了方塊：\n\n${missing.map((name) => `- \`${name}\``).join('\n')}\n\n能用的名稱都在 ASSETS.md。\n`
  if (!problems.length) return `${head}沒有問題，畫面已經更新。\n`
  return `${head}有 ${problems.length} 個問題，畫面停在上一個可用的版本：\n\n${problems.map((p) => `- \`${p.path}\`：${p.message}`).join('\n')}\n`
}

/** ASSETS.md: what a theme can name as it stands now. */
export function assetsText(own: readonly HabitatAsset[], builtin: readonly { name: string; label: string }[]): string {
  const cell = (text: string) => text.replace(/[|\r\n]+/g, ' ')
  return [
    '# 素材庫', '', '在 `objects` 用 `{ "asset": 名稱 }` 引用，格式見 GUIDE.md 的「物件」。這份清單會自動更新。', '',
    '## 使用者自己的素材', '',
    ...(own.length ? ['| 名稱 | 是什麼 | 寬 × 高 × 深（公尺） | 三角形 |', '|---|---|---|---|', ...own.map((a) => `| \`${a.name}\` | ${cell(a.label)} | ${a.size.join(' × ')} | ${a.triangles} |`)] : ['目前沒有。']),
    '', '## 內建素材', '', ...builtin.map((a) => `- \`${a.name}\`：${a.label}`), '',
  ].join('\n')
}

export function makerSystemPrompt(): string {
  return [
    '你是 VibeFlow 棲地的模型師。使用者說想要什麼東西，你做成 3D 模型，放進他的素材庫，之後設計場景時可以重複使用。',
    '',
    '- 動手前先讀 GUIDE.md。用這個資料夾的 glb.mjs 寫程式產生模型，每個素材一個程式檔，例如 wooden-chair.mjs，之後要改就改同一個檔。',
    '- 執行程式後，檔案會寫到 out/，VibeFlow 檢查通過就自動放進素材庫。等兩秒讀 PROBLEMS.md，有問題就修到沒有為止。',
    '- 只在這個資料夾裡做事。不要改 GUIDE.md、BRIEF.md、PROBLEMS.md、glb.mjs。不要從網路下載模型或貼圖。',
    '- 使用者要的是一組東西時，分開做成幾個素材，可以各自擺放。',
    '- 做完用兩三句繁體中文說明做了什麼、叫什麼名稱。需要使用者決定時才用問句結尾。',
  ].join('\n')
}

export const makerFirstPrompt = (said: string): string => `先讀 GUIDE.md 和 BRIEF.md，然後照下面的要求製作素材。\n\n${said}`

export function workshopProblemsText(problems: readonly { file: string; message: string }[], checkedAt: Date): string {
  const head = `# out/ 的檢查結果\n\n檢查時間：${checkedAt.toISOString()}\n\n`
  return problems.length ? `${head}這些檔案沒有放進素材庫：\n\n${problems.map((p) => `- \`${p.file}\`：${p.message}`).join('\n')}\n` : `${head}沒有問題，out/ 裡的模型都在素材庫了。\n`
}

/** GUIDE.md of the workshop. */
export function makerGuide(): string {
  return `# 製作素材

單位是公尺，+y 向上，正面朝 +z。尺寸要真實：桌面高 0.74、椅面高 0.45、沙發深 0.9、杯子高 0.1。

## 開始

\`\`\`js
// wooden-stool.mjs
import { Model, box, cylinder, picture, relief, noise } from './glb.mjs'

const grain = (u, v) => 0.5 + 0.5 * Math.sin((u * 6 + noise(u, v, 3, 3) * 1.6) * Math.PI * 2)
const wood = {
  color: '#c79a66', roughness: 0.6, tile: 0.5,
  map: picture(256, (u, v) => { const g = 0.82 + 0.18 * grain(u, v); return [g, g * 0.97, g * 0.92] }),
  normal: relief(256, grain, 0.3),
}
const stool = new Model()
stool.add(cylinder(0.17, 0.17, 0.035, 48, 0.01), wood, { at: [0, 0.42, 0] })
for (const a of [45, 135, 225, 315]) stool.add(cylinder(0.013, 0.02, 0.43, 16), wood, { at: [Math.sin(a * Math.PI / 180) * 0.13, 0, Math.cos(a * Math.PI / 180) * 0.13] })
stool.save('wooden-stool', { label: '圓木凳' })
\`\`\`

執行 \`node wooden-stool.mjs\`，會寫出 \`out/wooden-stool.glb\`。\`save\` 會自動移到地面中央；同一個名稱再存一次就會取代原本的。

## glb.mjs 提供的東西

| 函式 | 內容 |
|---|---|
| \`box(寬, 高, 深, 圓角, 圓角段數, 中間段數)\` | 圓角方塊，中心在原點 |
| \`cylinder(下半徑, 上半徑, 高, 邊數, 圓角)\` | 底在 y = 0 |
| \`ball(寬, 高, 深)\` | 橢球，中心在原點 |
| \`lathe([[半徑, 高度], …], 邊數)\` | 由下到上的輪廓繞 y 軸一圈：花瓶、杯子、燈罩、桌腳。要有厚度就讓輪廓從外面繞回裡面 |
| \`tube([[x, y, z], …], 半徑或 (t) => 半徑, { around, steps, closed })\` | 平滑的管子：把手、椅背的彎木、電線、莖 |
| \`extrude([[x, y], …], 厚度)\` | 平面輪廓拉出厚度：側板、葉子、字 |
| \`sheet((u, v) => [x, y, z], 格數, 格數, 厚度)\` | 任意曲面：布、坐墊、葉片 |
| \`join(a, b, …)\`、\`put(形狀, { at, turn, scale })\`、\`bend(形狀, 點 => 點)\` | 合併、擺放、逐點變形 |
| \`picture(大小, (u, v) => [r, g, b, a])\`、\`relief(大小, (u, v) => 高度, 強度)\`、\`noise(u, v, 格數, 層數, 種子)\` | 貼圖、凹凸、可以無縫接起來的雜訊 |

材質的欄位：\`color\`、\`roughness\`、\`metalness\`、\`glow\`、\`opacity\`、\`map\`、\`normal\`、\`glowMap\`、\`tile\`（一張貼圖蓋幾公尺）、\`crease\`（超過幾度算銳利的邊）、\`cutout\`、\`doubleSided\`。\`map\` 會乘上 \`color\`，所以畫成接近白色的明暗變化就好。

## 限制

- 名稱用小寫英文、數字和 \`-\`，最多 40 字。不能和使用者匯入的素材同名。
- 一個檔案最多 ${M.bytes / 1e6} MB、${M.triangles} 個三角形、${M.materials} 種材質、${M.images} 張貼圖，貼圖邊長最多 ${M.pixels}。一般家具 2,000 到 15,000 個三角形、256 到 1024 的貼圖就夠。
- 不能用骨架、動畫、變形目標、需要擴充的壓縮（Draco、meshopt），也不能指向外部檔案。
- 也可以用其他工具產生 GLB。電腦上有 \`blender\` 指令時可以用 \`blender -b -P 程式.py\` 建模，匯出成 +Y 向上的 GLB 放進 out/，再放一個同名的 .json 寫 \`{ "label": "圓木凳" }\`。底部要在 y = 0，底面中心在原點。

## 怎麼做得精緻

1. 先想真的東西怎麼組成：板子有厚度，接縫看得見，椅腳有斜度，坐墊有縫線和鼓起。
2. 每個硬的邊都要有圓角，0.003 到 0.02 公尺；完全銳利的邊看起來很假。
3. 三個層次：大的輪廓、中等的構件（橫桿、把手、車線）、小的細節（螺絲、木塞、標籤）。
4. 每種材質都給貼圖或凹凸：木紋、織物、磨損。顏色不要純白、純黑或太飽和。
5. 稍微不完美：抱枕歪一點，布有皺褶，兩側不完全對稱。
6. 看不到的底部與背面用少一點三角形。
`
}

const ASPECT_FIELDS: Record<LookKey, string> = {
  noise: '`ground.relief` 的起伏；材質的 `color2`（噪聲在兩色之間混合）與 `grain`',
  normal: '材質的 `surface`（決定紋理）與 `grain`（紋理大小）',
  roughness: '材質的 `surface` 與 `roughness`、`metalness`',
  ao: '物件的擺放：互相接觸、有角落與縫隙的地方才看得出來',
  sky: '`sky` 的全部欄位，尤其 `zenith`、`horizon`、`clouds`、`ambient`；金屬與光滑的材質會映出天空',
  shadow: '`sky.sunHeight`、`sky.sunTurn`、`sky.sunPower`：太陽愈低影子愈長；高的物件影子邊緣愈模糊',
  reflection: '`mirrors`：沒有鏡面就沒有倒影。`blur` 控制清晰程度',
  subsurface: '材質的 `subsurface`，加上從背後來的太陽',
  volumetric: '`style.air` 的 `color`、`density`；太陽要被樹、窗框等物件擋住一部分才會有光束',
  motionBlur: '角色的 `speed` 與鏡頭移動，主題不用另外設定',
  grade: '`style.grade` 的全部欄位',
  particles: '`particles` 清單',
}

const code = (names: readonly string[]) => names.map((name) => `\`${name}\``).join('、')

/** GUIDE.md: the whole format, for a designer that sees nothing else of VibeFlow. */
export function themeGuide(): string {
  return `# theme.json 格式

單位是公尺與角度。+y 向上，物件與角色的正面朝 +z。顏色一律寫 \`#rrggbb\`。沒有標「可省略」的欄位都必填，多出來的欄位會被拒絕。
\`theme.json\` 必須是標準 JSON：沒有註解，沒有多餘的逗號。

## 最外層

| 欄位 | 內容 |
|---|---|
| \`version\` | 固定是 1 |
| \`name\` | 主題名稱，1 到 40 字 |
| \`description\` | 說明，最多 400 字 |
| \`residents\` | 這裡怎麼稱呼 agent，1 到 20 字，例如「動物」、「同事」 |
| \`ui\` | 頁面：\`panel\` 是 \`left\` 或 \`right\`；\`roster\` 是 \`side\` 或 \`bottom\`（這兩個必填，但目前不影響畫面）；\`accent\` 是主色；\`labels\`（名牌）是 \`always\` 或 \`hover\` |
| \`camera\` | \`start\` 是 \`orbit\`（俯瞰）或 \`first\`（第一人稱）；\`orbit\` 與 \`first\` 各有 \`from\`、\`to\`（[x, y, z]）與 \`fov\`（15 到 100）；\`bounds\` 是第一人稱能走的範圍 [半寬, 半深] |
| \`sky\` | 見「天空」 |
| \`ground\` | 見「地面」 |
| \`materials\` | 名稱對應材質，1 到 ${L.materials} 種 |
| \`objects\` | 名稱對應物件，最多 ${L.objects} 種 |
| \`characters\` | 名稱對應角色，1 到 ${L.characters} 種 |
| \`placements\` | 擺在場景裡的物件，最多 ${L.placements} 筆 |
| \`stations\` | 工作位子，1 到 ${L.stations} 個 |
| \`roam\` | 閒晃的範圍，1 到 12 個 [中心 x, 中心 z, 寬, 深] |
| \`rests\` | 可省略。睡覺的地方 { \`at\`, \`turn\`? }，最多 ${L.stations} 個；沒有就睡在位子上 |
| \`mirrors\` | 水面與亮面地板，最多 ${L.mirrors} 個，可以是空清單 |
| \`lamps\` | 燈，最多 ${L.lamps} 盞，可以是空清單 |
| \`particles\` | 粒子，最多 ${L.particleSets} 組，可以是空清單 |
| \`style\` | 調色與空氣 |
| \`look\` | 12 個質感面向的預設強度 |

名稱以英文字母開頭，只用英文、數字、\`-\`、\`_\`，最多 40 字。座標與尺寸不超過 ±${L.ground}。整個檔案最多 ${L.bytes / 1000} KB。

## 天空 \`sky\`

- \`sunHeight\`：太陽離地平線的角度，-90 到 90；低於 0 是夜晚。\`sunTurn\`：太陽的方位，0 在 +z 方向。
- \`sunColor\`、\`sunPower\`（0 到 20，晴天約 3 到 5）。
- \`zenith\`（天頂色）、\`horizon\`（地平線色）、\`clouds\`（0 到 1）、\`stars\`（0 到 1）。
- \`ambient\`：天空照在所有東西上的光，0 到 4，戶外約 1。

## 地面 \`ground\`

- \`size\`：[寬, 深]，2 到 ${L.ground}。\`material\`：材質名稱。
- \`relief\`（可省略）：\`height\` 起伏高度 0 到 30、\`scale\` 起伏寬度、\`flat\` 原點周圍保持平坦的半徑。位子與步道放在 \`flat\` 之內。
- \`cover\`（可省略）：草。\`material\`、\`density\`（0 到 1）、\`height\`（0.01 到 2）。
- \`paths\`（可省略，最多 12 條）：\`points\`（2 到 32 個 [x, z]）、\`width\`、\`material\`。

## 材質 \`materials\`

- 必填：\`color\`、\`surface\`。\`surface\` 是 ${code(SURFACES)} 之一。
- 可省略：\`color2\`（噪聲混入的第二色）、\`roughness\`（0 像鏡子，1 像粉筆）、\`metalness\`（通常只用 0 或 1）、\`subsurface\`（透光程度，用在耳朵、葉片、皮膚）、\`glow\`（自發光 0 到 20，大於 1 會有光暈）、\`grain\`（紋理重複一次的大小，公尺）。
- \`accent\` 是保留的材質名稱：代表那個 agent 的代表色，直接在部件的 \`material\` 使用，不用定義。

## 物件 \`objects\`

\`{ "parts": [部件, …], "solid"?: 半徑, "sway"?: 0 到 1 }\`，每個物件 1 到 ${L.partsPerObject} 個部件。原點在底面中心。\`solid\` 是角色繞開的半徑；\`sway\` 是隨風搖擺的程度。

也可以用素材庫裡現成的東西：\`{ "asset": 名稱, "solid"?: 半徑 }\`，不寫 \`parts\`。能用的名稱和尺寸在 ASSETS.md，不能寫路徑或網址。使用者自己的模型通常比部件拼出來的細緻，有合適的就優先用；\`solid\` 省略時會依模型的大小決定。素材的材質是它自己的，要改大小就在擺放時用 \`scale\`。

部件：

- 必填：\`shape\`（${code(SHAPES)}）、\`size\`（[寬, 高, 深]，旋轉前的完整尺寸）、\`material\`。
- 可省略：\`at\`（部件**中心**的位置，站在地上的東西 y 要是高度的一半）、\`turn\`（[x, y, z] 角度）。
- \`round\`（box）：邊緣圓角 0 到 1。\`taper\`（cylinder、box）：頂端寬度除以底部寬度，0 到 3。\`tube\`（torus）：管粗除以環半徑。
- \`profile\`（lathe 必填）：由下到上 2 到 32 個 [半徑 0-1, 高度 0-1]，繞 y 軸旋轉成形，適合花瓶、燈罩、桶子。
- \`tube\`：通過 \`path\` 各點的管子（電線、藤蔓、把手、樹枝）。\`path\` 必填，2 到 16 個 [x, y, z]，每個值是佔 \`size\` 的比例，-0.5 到 0.5；\`thick\` 是粗細（公尺），\`taper\` 是末端與開頭的粗細比。
- \`petal\`：一片彎曲的花瓣或葉子，由下往上長，深度是彎出去的量；\`round\` 0 是尖的，1 是圓的。幾片圍一圈就是花。
- \`cushion\`：鼓起的坐墊或枕頭；\`folds\` 是每邊縫成幾格，省略就不縫。
- \`drape\`：垂過桌面或床的布。\`size\` 是攤開到下襬的尺寸，\`taper\` 是平的那一面佔多少寬，\`folds\` 是垂下的褶數。
- \`curtain\`：從上緣垂下的窗簾或門簾，寬和高在 x、y，褶子的深度在 z；\`folds\` 是褶數。
- \`text\`：文字，朝 +z，只能用在物件。\`text\` 必填，最多 12 字；高大於寬時直書。顏色來自 \`material\`，放在牆或紙前面 0.005 公尺。
- \`mesh\`：VibeFlow 附的精細形狀，比自己拼的細緻，有合適的就優先用。\`mesh\` 必填，是形狀的名稱；它會撐滿 \`size\`，照下面的原始大小等比例縮放才不會變形。只有形狀，材質由你決定；同一件東西的幾個部分（例如 hay-bale、hay-bale-straw）\`at\` 要一起移動，縮放的倍率要相同。名稱（寬×高×深，公尺；中心離原點）：${Object.entries(MESHES).map(([name, { size, middle }]) => `${name} ${size.map((v) => Math.round(v * 100) / 100).join('×')}（${middle.map((v) => Math.round(v * 100) / 100).join(', ')}）`).join('、')}。
- \`tone\`：比材質暗（-1）或亮（1），同一種材質不用另外定義深淺。
- \`repeat\`：同一個部件重複排列，最多 3 層，相乘，第一層在最裡面。每層 { \`count\`（1 到 200）, \`step\`?: 每次移動的 [x, y, z] 公尺，沿著部件自己轉過的軸, \`spin\`?: 每次繞物件 y 軸轉的角度, \`stagger\`?: 奇數排錯開第一層的幾分之幾 }。屋瓦、地板條、格子、欄杆、椅腳都用它。一個物件展開後最多 ${L.repeats} 個部件。
- \`vary\`：重複出來的部件彼此差多少，0 到 1；0.3 到 0.5 就有手工感。
- \`blend\`：接縫寬度（公尺）。同一個關節下有 \`blend\` 的部件會融合成一個平滑表面，適合身體與四肢。
- \`joint\`：只用在角色。
- capsule 與 cylinder 沿 y 軸直立；torus 平放；foliage 用葉片填滿橢球，適合樹冠與灌木。

## 擺放 \`placements\`

\`{ "object": 物件名稱, "at"?: [x, y, z], "turn"?: 角度, "scale"?: 倍率 }\`。\`at\` 的 y 從當地地面算起。

一次放很多個用 \`scatter\`：\`{ "count": 數量, "area": [中心 x, 中心 z, 寬, 深], "seed"?, "scale"?: [最小, 最大], "keepOff"?: 與其他東西的距離 }\`。會自動避開位子、步道、鏡面與休息處。全部加起來最多 ${L.copies} 個。

沿著線排用 \`row\`：\`{ "points": [[x, z], …], "count": 數量 }\`，等距排開並順著線轉向，適合圍籬、踏腳石、路燈。\`row\` 和 \`scatter\` 擇一。

會擋住視線的牆用 \`cutaway\`：牆在場景中央的哪個方位，0 是 +z、90 是 +x、180 是 -z、270 是 -x。鏡頭轉到那一側時它會淡出，影子保留。掛在牆上的東西和緊貼牆外的樹寫同一個值。

## 角色 \`characters\`

- \`label\`：選角色時看到的名稱，例如「柴犬」，1 到 20 字。
- \`gait\`：${code(GAITS)}。
- \`height\`：身高（公尺），名牌放在上面。\`speed\`（可省略）：走路速度，公尺／秒，0.05 到 5。
- \`parts\`：和物件的部件一樣，座標從腳底的原點算起，臉朝 +z。每個部件用 \`joint\` 說明跟著哪個關節動，省略就是 \`body\`。
- \`joints\`：\`{ 關節名稱: { "pivot": [x, y, z], "parent"?: 關節名稱 } }\`，最多 32 個。\`pivot\` 是轉動的點，也從腳底的原點算起；\`parent\` 省略就是 \`body\`。\`body\` 不用寫。不能互為父子。
- \`rings\`（可省略）：\`true\` 時做成精緻的身體，見下面的說明。
- \`eyes\`（可省略，最多 8 個）：\`{ "at", "size", "joint"? }\`，會眨眼的深色亮球；放在頭上時 \`joint\` 寫 \`head\`。

有 \`blend\` 的部件也會和父關節的表面融在一起；想保留清楚的邊界（頭髮、項圈、腰帶），就在中間加一個沒有部件的關節。

會動的關節只有這些名稱，其他名稱只會跟著父關節：${code(JOINTS)}。
biped 用 legL／legR、armL／armR；quadruped 用 legFL／legFR／legBL／legBR、tail、earL／earR；bird 用 legL／legR、wingL／wingR。
quadruped 也可以做得更靈活：spine、chest（父關節 spine）、neck（父關節 chest）、head（父關節 neck），尾巴接 tail2、tail3，每條腿依序是 leg、shin、foot、paw（例如 legFL → shinFL → footFL → pawFL）。四條腿都要齊全才有作用。

每個角色至少有一個 \`accent\` 部件（圍巾、項圈、背心），使用者才能分辨是哪個 agent。角色種類多一點，每個 agent 才不會長得一樣。

### 精緻的身體 \`rings\`

動物和人一律寫 \`"rings": true\`。你照樣用簡單的部件捏出造型，VibeFlow 會自動把它包成一張布線完整的皮膚：外形和顏色照你捏的，四足動物會自動多出膝蓋、腳踝與脊椎，眼睛會有眼皮。太特殊而包不好的角色會自動維持原本的融合部件，不會出錯。要包得好：

- 有頭有身體。四足動物要有 legFL／legFR／legBL／legBR，人要有 legL／legR，鳥是 bird；hover 不會包。
- 身體、頭、每條腿、手臂、尾巴都用有 \`blend\` 的 sphere 或 capsule，同一段彼此重疊，不要留縫。左右成對的部件位置要對稱，關節用 L／R 結尾。
- 四足動物的脖子用一個斜的 capsule，\`joint\` 是 \`body\`，從胸口伸進頭裡。腳掌是一顆比腿長的 sphere，貼著地面。
- 耳朵用一個 cone、capsule 或扁的 sphere，厚度至少是身高的 5%。花紋用半埋進身體的小 sphere。
- 鼻子、項圈、鈴鐺、眼鏡、蹄、鳥喙不要寫 \`blend\`，它們會留在皮膚外面，毛也會避開。

可愛靠比例和簡化，不靠加細節：頭大、身體圓、腿短，眼睛是小小的黑豆、位置低而且分得開，臉頰與口鼻是鼓鼓的淺色毛球。不要畫嘴巴、牙齒或肌肉。

## 位子 \`stations\`

\`{ "at", "turn"?, "pose", "seat"?, "activity"?, "props"? }\`

- \`pose\`：${code(POSES)}。坐姿（\`sit\`、\`type\`）要給 \`seat\`，是椅面的高度，角色的臀部會放在那裡。
- \`turn\`：0 面向 +z。\`activity\`：工作時名牌上的字，例如「整理乾草」，最多 20 字。
- \`props\`：這個位子上的物件，格式和擺放一樣，但座標從位子算起，也跟著位子的 \`turn\` 一起轉，最多 24 個。桌子放在角色前方（+z）。

## 鏡面、燈、粒子

- \`mirrors\`：\`shape\`（\`rect\`、\`ellipse\`）、\`at\`、\`size\` [寬, 深]、\`color\`、\`kind\`（\`water\` 有波紋且地面下凹；\`floor\` 是乾的地板；\`wet\` 是雨後的地面，只有積水的地方會映出倒影）、\`blur\`（可省略，0 清楚到 1 模糊）。水池底下的地面會下凹，浮在水面的荷葉、魚或伸出去的碼頭要做成一個站在岸邊的物件，讓部件往水面伸出去。
- \`lamps\`：\`at\`、\`color\`、\`power\`（檯燈約 5，頂燈約 20，最多 500）、\`range\`；\`to\` 是照向哪一點，省略就向四周發光；\`angle\` 是光錐角度 1 到 170。
- \`particles\`：\`kind\`（${code(PARTICLES)}）、\`color\`、\`count\`（最多 ${L.particles}）、\`size\`（0.001 到 2 公尺）、\`at\` 與 \`area\`（範圍的中心與完整大小）、\`speed\`（可省略，0 到 1）。

## 風格 \`style\`

- \`grade\`：\`exposure\`（0.05 到 8，一般 1）、\`temperature\`（-1 冷到 1 暖）、\`contrast\`（0.2 到 3，1 不變）、\`saturation\`（0 到 3，1 不變）、\`shadows\` 與 \`highlights\`（暗部與亮部的色調）、\`vignette\`（0 到 1）。
- \`air\`：\`color\`、\`density\`（0 到 1），看得見光束的空氣。
- \`effects\`（可省略，每一項也都可省略，沒有寫就關閉）：
  - \`focus\`：0 到 1，畫面中心以外柔焦，像在拍模型；0.4 到 0.5 適中。
  - \`rim\`：\`{ "color", "strength" }\`，角色邊緣的輪廓光，\`strength\` 0 到 1；深色背景最明顯。
  - \`bloom\`：亮處光暈的強度，0 到 1，省略是 0.3；夜景與霓虹可到 0.6。
  - \`caustics\`：0 到 1，太陽照到的**每個地方**都有水波光紋，只給海底或室內泳池用。

## 12 個質感面向 \`look\`

每個都是 0 到 1，全部必填。這是預設強度，使用者會用滑桿再調整；0 就是完全不執行。每個面向要有東西可以表現才看得出來：

| 鍵 | 面向 | 由哪些欄位影響 |
|---|---|---|
${LOOK_KEYS.map((key) => `| \`${key}\` | ${LOOK_ASPECTS[key].label}：${LOOK_ASPECTS[key].hint} | ${ASPECT_FIELDS[key]} |`).join('\n')}

## 怎麼做出好看的場景

0. 精緻感來自層次：大形狀之外，每個主角物件要有第二層（縫線、把手、瓦片、褶子）和第三層（碗裡的水果、桌上的筆）。布用 \`cushion\`、\`drape\`、\`curtain\`，不要用 box；重複的東西用 \`repeat\` 加 \`vary\`；花用 \`petal\`。
1. 先決定一天中的時間與天氣。太陽高度 15 到 35 度最有立體感；正午的光很平。
2. 選 5 到 7 個顏色，其中一個是重點色。地面與天空佔最大面積，飽和度放低。
3. 尺寸要真實：桌面 0.74、椅面 0.45、門 2.1、人 1.7、樹 4 到 8。圓角用 \`round\`，現實的東西很少有銳利的邊。
4. 前景、中景、背景都要有東西。遠處放大型物件（樹林、牆面、窗戶），鏡頭才不會看到空的地平線。
5. 用 \`scatter\` 加上 \`scale\` 的變化，讓重複的東西不整齊；手動擺放的主角物件稍微轉一點角度。
6. 每個位子有自己的道具，看得出那個人在做什麼。位子之間至少隔 1.8 公尺，並留出走道。
7. 確認鏡頭：\`camera.orbit\` 要看得到所有位子；\`camera.first\` 的 y 約 1.6，不要在物件裡面。
8. 室內場景：牆與天花板用 box，留窗戶讓太陽照進來，再用 \`lamps\` 補光，\`sky.ambient\` 調低。
9. 一般筆電要跑得動：能用 \`scatter\`、\`row\`、\`repeat\` 就不要手寫大量擺放，\`foliage\` 與粒子不要都開到上限。

## 存檔之後

等一秒讀 \`PROBLEMS.md\`：開頭是檢查時間，下面列出每個問題的位置與原因。沒有問題時畫面已經更新。
`
}
