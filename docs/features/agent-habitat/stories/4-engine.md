# Story 4：引擎、視角、角色行為

作為使用者，我一眼就看得出每個 agent 在做什麼、個性如何，也能走進去看它們。

合約：`renderer/lib/habitat/contract.ts` 全部。
產出：`renderer/lib/habitat/engine.ts` 匯出 `createEngine: CreateEngine`；`camera.ts`；`residents/`。
`world/index.ts` 與 `light/index.ts` 由 Story 2、3 同時在寫；在它們完成前，用符合介面的簡單替身在 scratchpad 開發。

## 要做的

- **主迴圈**：只在 active 且分頁可見時繪製；`dt` 上限；ResizeObserver；依實際 fps 自動調整 pixel ratio（上下限、遲滯，不要來回跳）；context lost／restored；`dispose` 後不留監聽。`setTheme` 失敗時回報 `onError`，不讓頁面壞掉。
- **俯瞰**：拖曳旋轉、滾輪與觸控縮放、右鍵平移，限制俯仰與距離，不鑽進地面。
- **第一人稱**：WASD／方向鍵、拖曳看四周、眼高 1.6 公尺加地面高度、不出 `bounds`、繞開 `obstacles`；鍵盤只在 canvas 有焦點時作用。不用 pointer lock。
- **focus**：平滑靠近並跟隨，使用者一操作就放手。
- **角色**：依 `mood`：
  - `working`：走到自己的位子，依 `pose` 做動作（打字、低頭吃草、站著忙）。
  - `idle`：在 `roam` 內閒晃、停下張望、互相靠近；嚴謹高的多待在位子附近，親和高的靠近同伴並面對面，活力決定速度與停留時間。
  - `waiting`：面向鏡頭，明顯的求助動作（跳、舉手、揮翅）。
  - `asleep`：到 `rests` 或位子躺下／趴下，呼吸。
  - 四種 gait 的走路循環腳不滑步；轉彎平滑；眨眼、耳朵尾巴的次要動作；只對存在的 joint 作用。避開障礙、彼此與水。
  - reduced motion：不閒晃，用姿勢表示狀態。
- `setResidents` 是差異更新：狀態改變不重置位置；角色鍵或顏色改變才重建。
- **點選**：區分點擊與拖曳；點到角色回報 id，點空白回報 null；hover 時游標改變。
- **標籤位置**：每格輸出，重複使用陣列。

純邏輯（尋路、行為選擇、走路相位、動態解析度）放成不碰 three 的函式，寫 `test/habitat-residents.test.mjs`。

## 驗收

測試通過；用共用截圖工具在同一場景截下四種 mood、四種 gait、兩種視角。
