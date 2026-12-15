---
name: visual-parity
description: 比對兩個已渲染網頁的樣式落差（新舊版對照 / 改版驗收）與 OpenCV 像素落差、把畫面跟 Figma 設計稿做截圖比對，跑互動 E2E 流程（含 hover／動畫狀態的樣式斷言與 axe 無障礙檢查）並蒐集 console 與 network 錯誤，以及在 375/768/1440 三種寬度檢查 RWD 與水平溢出。當使用者提到「新舊頁面長得不一樣」「跟測試環境比對」「跟 Figma 比對」「設計稿驗收」「像素比對」「樣式對不上」「visual diff」「RWD 檢查」「無障礙檢查」「開 dev server 驗收」「E2E 驗收」時使用。比對與驗收的結果寫進檔案，只回傳壓縮過的落差表。
---

# Visual Parity

一次跑完、產出完整落差清單。**禁止**「改一項 → 截圖 → 再改一項」的來回迴圈。

## 為什麼存在

改一項就截圖一次，會把每張截圖與每份 computed style 永久留在 context 裡。同一份工作在 600k context 下做，成本是 100k 時的六倍。本 skill 把比對結果寫進檔案，只回傳一張壓縮過的落差表。

## 鐵則

1. **不要 Read `scripts/parity.py`。** 它是黑箱，用 `--help` 就夠。下文的 `parity.py` 一律指本 SKILL.md 所在目錄下的 `scripts/parity.py`，用絕對路徑呼叫。
2. **不要把報告全文讀進 context。** stdout 的摘要已含「最常出現的落差屬性」；需要細節時用 `grep` 撈特定屬性或 selector，不要 `Read` 整份。
3. **不要逐項修。** 先看 stdout 的 top differing properties——落差通常是少數幾條系統性規則（一條 `margin-bottom`、一組 token）造成的，不是幾十個獨立問題。
4. **改完重跑一次全量比對**，而不是只驗剛改的那一項。
5. **主 session 不讀任何圖片。** 要知道「畫面上哪裡不一樣」先讀表：`pixel` 的區域表、`snapshot` 的區域表、`diff`／`responsive`／flow `layout` 的版面檢查。表講不清楚、非看圖不可時，照下面「看圖：交給 subagent」把圖交給 subagent，只收它的文字結論。
   - 原因：圖片會一直留在對話裡。圖一多就會碰到請求大小上限，較早的圖被丟掉，對話前段一變動，prompt cache 就從那裡起全部失效、重新寫入。
   - 給人看的檔案（diff 圖、整頁截圖、`-ref.png`／`-local.png`）保留原尺寸，**agent 一律不讀**；要讀就讀報告與 stdout 標成 `for agents` 的檔案，這些已裁成模型不會再縮小的尺寸（長邊 ≤ 1568px、≤ 1.15 MP）。
6. **先選輸出目錄。** 在 VibeFlow 中，驗收證據預設寫入 `VIBEFLOW_ARTIFACTS_DIR` 的子目錄，暫存工作檔寫入 `VIBEFLOW_SCRATCH_DIR`；不要留在 agent scratchpad，也不要 commit 截圖或影片。

## 前置

- `<skill-dir>` 是本 SKILL.md 所在的目錄；script 在 `<skill-dir>/scripts/parity.py`。
- 下文指令寫 `python`；macOS / Linux 沒有 `python` 時改用 `python3`。
- 需要 `pip install playwright pillow && playwright install chromium`（`pillow` 只有 `snapshot` 用到；macOS / Linux 用 `pip3` 或 `python3 -m pip`）；錄 `.mp4` 才需要 ffmpeg（選配）。
- `pixel` 另外需要 `pip install opencv-python-headless numpy`；沒裝時只有 `pixel` 會停下並提示，其他模式照常。
- 受測頁面要先跑起來。server 已經在跑就直接呼叫 `parity.py`；自簽憑證已預設接受（`ignore_https_errors`）。
- 頁面需要登入或一次性 token 時，`--ref` / `--local` 直接給帶 token 的完整 URL，或先用 `flow` 的步驟登入。
  打到登入頁或拒絕頁時比對結果毫無意義——`matched` 異常地少就先檢查這個。
- 新舊對照要同時起兩份 server（不同 port），各自當 `--ref` 與 `--local`。

## 看圖：交給 subagent

需要看圖時（版面檢查抓不到的「非預期空白」、`pixel-only` 區域、判斷落差是假資料還是做錯），用 Agent 工具開一個 subagent，圖只進它的 context：

```text
讀以下圖檔並回報文字結論，不要回傳圖片、不要描述與問題無關的內容。
檔案：<報告或 stdout 裡 for agents 列出的檔案，逐一列出絕對路徑>
背景：<頁面、寬度、這張圖在驗哪個 AC；snapshot／pixel 區域就附上該區域那一列表格>
每張圖回報：
1. 元素重疊、內容溢出容器、非預期空白、文字截斷、水平溢出：各寫「無」或位置＋描述。
2. <這次要判斷的具體問題，例如「區域 2 是設計稿假文案，還是實作少了副標題？」>
最後一行給結論：通過／失敗／內容不同／無法判斷，附一句理由。
```

- 一個 subagent 處理一批圖，不要每張開一個。
- subagent 的回覆就是證據：寫進驗收回報時，標明「subagent 讀圖」與它讀了哪些檔案。
- 沒有 subagent 可用時，主 session 才自己讀，而且只讀 `for agents` 的檔案，一次最多 5 張，讀完把結論寫成文字，之後不要再讀同一張。

## 輸出目錄 — 每次驗收先執行

以下為 Bash 範例，在同一個 shell 依序執行。路徑即使含空白也必須保留引號。
PowerShell 請依同一優先順序建立目錄、設定 `$env:PARITY_OUT`／`$env:PARITY_SCRATCH`，並在呼叫 Python 的 process 設定 `TMPDIR`；不要直接貼 Bash 語法。

```bash
if [ -n "${VIBEFLOW_ARTIFACTS_DIR:-}" ]; then
  mkdir -p "$VIBEFLOW_ARTIFACTS_DIR/visual-parity"
  PARITY_OUT="$(mktemp -d "$VIBEFLOW_ARTIFACTS_DIR/visual-parity/run-XXXXXX")"
else
  PARITY_OUT="$PWD"
fi

if [ -n "${VIBEFLOW_SCRATCH_DIR:-}" ]; then
  mkdir -p "$VIBEFLOW_SCRATCH_DIR"
  PARITY_SCRATCH="$(mktemp -d "$VIBEFLOW_SCRATCH_DIR/parity-XXXXXX")"
elif [ -n "${VIBEFLOW_ARTIFACTS_DIR:-}" ]; then
  mkdir -p "$VIBEFLOW_ARTIFACTS_DIR/scratch"
  PARITY_SCRATCH="$(mktemp -d "$VIBEFLOW_ARTIFACTS_DIR/scratch/parity-XXXXXX")"
else
  PARITY_SCRATCH="$(mktemp -d)"
fi
export PARITY_OUT PARITY_SCRATCH
```

- `PARITY_OUT`：截圖、像素 diff 圖（若另行產生）、最終影片、Markdown 報告及新建立的 `steps.json`。有 Artifact root 時每次初始化建立獨立子目錄，避免覆蓋之前的證據。
- `PARITY_SCRATCH`：額外 log、一次性的 Playwright 腳本、錄影與轉檔中間檔。下文的 `TMPDIR` 前綴只影響該次 Python process，讓錄影暫存目錄也使用此位置；若將 stdout／stderr 另存 log，寫在這裡。報告內仍保留 console／network 摘要。
- 兩個 VibeFlow 變數皆 unset 或空值時，報告、影片及 steps 沿用 cwd，暫存檔使用系統暫存目錄；只有 scratch 變數時也能獨立使用，不要求兩者同時存在。
- 使用者明確指定的輸出位置優先；既有 `--steps` 或 repo 內回歸測試不自動搬移。`parity.py` 本身不讀這兩個 VibeFlow 變數，直接使用舊命令的路徑語意不變。

## diff — 新舊頁面樣式落差

```bash
TMPDIR="$PARITY_SCRATCH" python "<skill-dir>/scripts/parity.py" diff \
  --ref   "https://staging.example.com/faq/content?id=28473" \
  --local "https://localhost:3000/faq/content?id=28473" \
  --out   "$PARITY_OUT/parity-diff.md"
```

元素配對：先套 `--map` 的手動對照，再以「標籤+文字」自動配對，接著以「純文字」補配（吸收 SPA→SSR 的標籤變化，例如 `<p>` 變 `<div>`），最後用「視覺識別」配對沒有文字的元素：

| 元素 | 配對依據 |
|---|---|
| `img`／`video`／`iframe` | 檔名。會去掉網域、query、內容 hash（`logo.3f2a9c1d.png`、Strapi 的 `banner_95de82a84f.webp`），並解開 `next/image` 的 `?url=` |
| `svg` | `<use href>` → `aria-label` → `<title>` → 第一個 `path` 的 `d` |
| `input`／`textarea`／`select` | `type`、`name`、`placeholder`、`aria-label` |
| 其他 | `aria-label` → `title` → `background-image` 檔名 |

stdout 會回報五個數字：

- `matched` — 成功配對並比對的元素數
- `diffs` — 屬性落差總數
- `missing-locally` — 舊頁有、新頁完全沒有的內容，包含圖片與 icon（**抓漏掉的區塊用這個**）
- `skipped-ambiguous` — 文字或圖檔在頁面上重複、無法 1:1 配對，**未被比對**。數字大不代表有問題，但代表覆蓋率沒滿；關鍵區塊落在這裡就用 `--map` 補。
- `skipped-textless` — 沒有文字、也沒有任何識別屬性的末端元素（CSS 畫的 icon、分隔線、裝飾色塊），**未被比對**。報告會列出它們的 selector；重要的用 `--map` 補，或改用 `snapshot` 涵蓋。

其他參數：`--width` / `--widths`、`--wait-selector`（等內容渲染完）、`--extra-wait`（動畫或延遲載入）。
Exit code 1 表示有屬性落差或有 `missing-locally`，0 表示完全一致。
此模式比對 DOM／computed styles，不產生像素 diff 圖；像素級比對用下面的 `pixel`，跟設計稿比對用 `snapshot`。

報告最後的 `layout checks (local)` 段落，會在每個寬度對 local 頁面做四項版面檢查，結果以 selector 列出（不用看圖）。這四項只是警告，不影響 exit code：

| 檢查 | 抓什麼 |
|---|---|
| `overflow` | 超出 viewport 左右邊界、而且沒有被祖先 `overflow` 裁掉的元素，也就是造成水平捲軸的元素 |
| `truncated` | 文字被 `overflow: hidden／clip` 截掉，而且沒有用 `text-overflow: ellipsis` 或 `line-clamp` |
| `spilled` | 文字超出自己的容器（`overflow: visible`，例如固定高度的框裝不下） |
| `overlap` | 兩段不同元素的文字互相重疊。fixed／sticky 層、dialog 跟一般內容疊在一起不算 |

`ellipsis` 與 `line-clamp` 被認定是刻意的截斷，只列出、不算問題。stdout 只在有問題時印一行 `WARN <寬度> layout: ...`。

### --map：手動指定對照

DOM 結構差太多時（舊 iframe vs 新 SSR），用 JSON 補：

```json
{
  "#faqAnswer": ".faq-body",
  ".uform_search": "[data-testid=search-hero]",
  "#footer .crumb": "nav[aria-label=breadcrumb]"
}
```

左邊是 ref 的 selector、右邊是 local 的。支援尾綴比對，不必寫完整路徑。

## pixel — 畫面上真正看得到的落差

```bash
TMPDIR="$PARITY_SCRATCH" python "<skill-dir>/scripts/parity.py" pixel \
  --ref "<ref-URL>" --local "<local-URL>" \
  --mask "#clock" --mask ".ad-slot" \
  --out "$PARITY_OUT/parity-pixel.md"
```

用 OpenCV 比對兩邊的整頁截圖，並和 computed style 交叉比對：

- **對齊靠元素配對**（與 `diff` 相同，`--map` 同樣有效）。新頁上方多一塊 banner、某一欄多一張卡片時，只有那一塊會被回報，下面和旁邊的內容不會跟著全部變成落差。各欄位各自對齊。
- **每個落差區域都有類型**：`shift`（附位移量，例如 `local moved +12,+0px`）、`color`（附前後顏色，例如 `#333333→#cc0000`）、`content`、`added`、`removed`。
- **交叉比對的結果**（這是準確度的來源）：
  - 區域旁列出「那裡有哪些 computed style 不同」→ 找到原因了，照那個屬性修。
  - `pixel-only` → 畫面不同，但比對的 style 都相同：通常是圖片、SVG、pseudo-element、字型沒載入。只有這類才需要開 montage。
  - 「style diffs with no visible pixel change」→ style 不同但畫面一樣，通常可以忽略，不要去修。
- `layout drift` 列出每個新位移量第一次出現在哪個元素；整片往下移時，原因就在那附近。
- `added locally` 是本地新增、舊頁沒有的內容。

輸出：報告寫進 `--out`；`<out>-ref.png`、`<out>-local.png` 是兩邊的整頁截圖（給人看，agent 不讀），`<out>-montage.png` 是前 `--top` 個區域的「舊｜新｜差異」拼圖。拼圖超過模型尺寸時，會另外切成 `<out>-montage.agent-N.png`，報告與 stdout 會寫明 agent 該讀哪幾張。stdout 只印摘要與前 10 個區域。
Exit code 1 表示有看得到的落差。

參數：`--mask <selector>`（可重複，把時鐘、廣告、頭像這類每次會變的元素遮掉）、`--threshold`（色差門檻，CIE76 ΔE，預設 3，約為人眼剛好分辨得出的差異）、`--min-area`（變動像素少於這個數的區域忽略，預設 6）、`--width`、`--max-height`（截圖高度上限，預設 10000）。

- 兩邊必須在**同一台機器、同一個瀏覽器**截圖；字型渲染因作業系統而異，跨機器比對會到處是雜訊。
- 截圖前已自動關閉動畫與 transition、隱藏游標，並等字型載入完成。
- 出現 `rows map below the end of the local page` 警告時，代表內容被推出固定高度的版面（或超過 `--max-height`），那些列沒有比對到。

## responsive — 三種寬度 + 水平溢出

```bash
TMPDIR="$PARITY_SCRATCH" python "<skill-dir>/scripts/parity.py" responsive \
  --ref "<ref-URL>" --local "<local-URL>" \
  --out "$PARITY_OUT/parity-responsive.md"
```

等同在 375 / 768 / 1440 各跑一次 diff，另外檢查 local 是否出現水平溢出（`scrollWidth > clientWidth`），這是 RWD 破版最常見的徵兆。出現溢出時，警告會附上最寬的那個元素；三種寬度的版面檢查（見 `diff`）都會寫進報告。

## flow — 互動驗收 + console/network 錯誤

用 JSON 描述步驟，不要每次現寫 Playwright。以下範例以 Python 寫入實際的 screenshot 絕對路徑；請依受測頁面調整 URL、selector 與 assertion。
**JSON 不會展開 `$PARITY_OUT` 等 shell 變數**，不要將它們直接寫成 JSON path：

```bash
python - <<'PY'
import json
import os
from pathlib import Path

out = Path(os.environ["PARITY_OUT"]).resolve()
steps = [
  {"action": "goto", "url": "https://localhost:3000/products"},
  {"action": "click", "selector": ".ba-free-download", "desc": "點 Free Download"},
  {"action": "wait", "selector": "[role=dialog]"},
  {"action": "expect_focused", "selector": "[role=dialog] input[type=email]", "desc": "focus 應落在 input 而非 close button"},
  {"action": "fill", "selector": "input[type=email]", "value": "a@b.com"},
  {"action": "click", "selector": "button[type=submit]"},
  {"action": "expect_text", "selector": "[role=dialog]", "value": "Check your email"},
  {"action": "screenshot", "path": str(out / "parity-flow.png")}
]
(out / "steps.json").write_text(json.dumps(steps, ensure_ascii=False, indent=2), encoding="utf-8")
PY
```

```bash
TMPDIR="$PARITY_SCRATCH" python "<skill-dir>/scripts/parity.py" flow \
  --steps "$PARITY_OUT/steps.json" --out "$PARITY_OUT/parity-flow.md"
```

可用 action：

| action | 用途 |
|---|---|
| `goto` `click` `fill` `press` `hover` | 操作 |
| `wait` | 等 `selector`，或 `{"ms":800}` 單純停一段時間 |
| `wait_animations` | 等 `selector`（省略則整頁）底下所有有限次的 CSS／Web 動畫跑完 |
| `emulate` | 切換 `reduced_motion`（`reduce`／`no-preference`）、`color_scheme`、`media` |
| `expect_text` `expect_visible` `expect_focused` | 內容與 focus 斷言 |
| `expect_style` | computed style 斷言，見下方 |
| `save_box` `expect_box` | 記下元素位置大小，之後斷言沒有位移，或直接給 `x`／`y`／`width`／`height` |
| `axe` | 無障礙檢查，見下方 |
| `layout` | 對當下畫面做版面檢查，有問題就失敗，見下方 |
| `screenshot` | 存檔。超過模型尺寸的截圖會另外切成 `<檔名>.agent-N.png`，報告的 `screenshots` 段落列出 agent 該讀哪些 |

### expect_style：狀態與動畫的定量斷言

```json
[
  {"action": "hover", "selector": ".cta"},
  {"action": "wait_animations", "selector": ".cta"},
  {"action": "expect_style", "selector": ".cta", "styles": {"background-color": "#1565c0", "transition-duration": "200ms"}},
  {"action": "expect_style", "selector": ".cta", "pseudo": "::after", "styles": {"opacity": "1"}},
  {"action": "save_box", "selector": ".card", "as": "before"},
  {"action": "click", "selector": ".card .expand"},
  {"action": "wait_animations"},
  {"action": "expect_box", "selector": ".card", "same_as": "before", "tolerance": 2},
  {"action": "emulate", "reduced_motion": "reduce"},
  {"action": "expect_style", "selector": ".cta", "styles": {"transition-duration": "0s"}}
]
```

- 期望值照設計稿的寫法就好（`#fff`、`300ms`、`1rem`），會先換算成瀏覽器的 computed 格式再比。
- 單一數值（px、s、ms）容許 `tolerance`（預設 0.5，時間以 ms 計）；`expect_box` 預設容許 2px。
- 斷言「動畫結束後的狀態」一律先 `wait_animations`，不要用 `wait ms` 猜時間。

### axe：無障礙檢查

```json
{"action": "axe", "selector": "main", "exclude": [".third-party-widget"], "fail_on": "serious"}
```

- 預設規則集 `wcag2a`、`wcag2aa`、`wcag21a`、`wcag21aa`，可用 `tags` 覆寫。
- `fail_on`（`minor`／`moderate`／`serious`／`critical`，預設 `serious`）以上的違規會讓這一步失敗；所有違規都會寫進報告。
- 在每個要驗的狀態各跑一次（例如 dialog 打開後），axe 只看得到當下的 DOM。
- axe-core 4.14.0 已 vendor 在 `scripts/vendor/`，不需要網路。
預設第一個失敗就停（`--keep-going` 可跑完全部）。console error/warning 與失敗的 request 一律蒐集，這類問題不會反映在樣式比對裡。
`--headed` 可開有頭瀏覽器讓人工旁觀。

### layout：不看圖的版面檢查

```json
{"action": "layout", "selector": "main", "ignore": [".marquee"], "checks": ["overflow", "truncated", "spilled", "overlap"]}
```

- 檢查項目與 `diff` 的版面檢查相同（`overflow`、`truncated`、`spilled`、`overlap`），`checks` 省略時四項全查。有任何一項找到問題，這一步就失敗；找到的元素寫進報告。
- `selector` 限定範圍（省略則查整個 body），`ignore` 列出刻意設計成溢出或重疊的元素，例如跑馬燈或疊字標題。
- 跟 `axe` 一樣，每個要驗的狀態各跑一次，例如 dialog 打開後、切到 375 寬之後。
- 五項檢查中只有「非預期空白」它查不到，這項還是要靠看圖（交給 subagent）。

### --video：錄整段互動

截圖看不出 transition、loading、hover 這類會動的東西，用錄影：

```bash
TMPDIR="$PARITY_SCRATCH" python "<skill-dir>/scripts/parity.py" flow \
  --steps "$PARITY_OUT/steps.json" --out "$PARITY_OUT/parity-flow.md" \
  --video "$PARITY_OUT/parity-flow.mp4"
```

- 副檔名 `.mp4` 會在錄完後用 ffmpeg 轉成 H.264（QuickTime 直接開），中間的 webm 自動刪除。**ffmpeg 不存在時不會失敗**，保留 `.webm` 並在 stdout 提示。副檔名寫 `.webm` 則完全不轉檔。
- `--video-size WxH`（預設 `1280x720`）同時決定錄影解析度與 viewport。
- `--video-tail <秒>`（預設 `1`）最後一步跑完後繼續錄的時間，避免收尾的動畫被切掉。
- **游標預設會畫**（`--no-cursor` 關掉）。Playwright 的 click 是直接派發事件、沒有指標移動，錄出來看不出點了哪裡；開了之後每個 `click`／`fill` 前會先讓游標走到目標中心（約 0.4 秒），按下時有藍色擴散環。要讓 reviewer 看懂互動的是哪個元件就加這個。
- 影格率是 Playwright screencast 的 **25fps**，判斷「動畫有沒有做對」夠用；要判斷「掉不掉幀」不夠，那種要錄 60fps：macOS 用 `screencapture -v`；Windows 沒有內建等效指令，用 OBS Studio（設定 60 FPS）或 Xbox Game Bar（`Win+Alt+R`，需在設定把影格率調成 60），兩者都沒有就標為「未驗：本機無法錄 60fps」。
- 影片路徑會同時寫進報告開頭與 stdout。

### --mutate：確認斷言真的會失敗

新寫的 `expect_*` 沒看過它失敗就不算數——它可能在壞掉的頁面上也會過（例如對不存在的 `::after` 斷言 `content: none`）。加 `--mutate`，每個通過的斷言會在一個刻意弄壞的頁面上重跑一次：

| action | 怎麼弄壞 |
|---|---|
| `expect_style` `expect_box` | 移除所有 CSS |
| `expect_text` | 清空元素文字 |
| `expect_visible` | 隱藏元素 |
| `expect_focused` | 把 focus 移走 |

弄壞後仍然通過的斷言標為 `INVALID`，寫進報告的 `mutation check` 段落並讓整次執行 exit 1。重跑會從頭執行到該斷言前一步，表單送出之類有副作用的步驟也會再跑一次。交付驗收證據前，新寫的 flow 至少用 `--mutate` 跑一次。


新建的驗收 JSON 預設留在 `PARITY_OUT`，下次可用其實際路徑重跑。只有使用者明確要求保留程式碼回歸測試時，才放入專案（例如 `e2e/`）；截圖、影片與其他驗收證據仍留在 Artifact，不 commit。

## snapshot — 跟 Figma 設計稿截圖比對

Figma 的數值（`get_design_context` 給的字級、間距）跟瀏覽器實際 render 出來的結果常有落差：字體 metrics、行高計算、auto layout 換成 flex 後的取整。所以設計稿驗收看的是**畫面**，不是數值。

1. 用 Figma MCP 的 `get_screenshot` 取得該 frame 的 PNG（它回傳短期 URL，照它給的 curl 指令下載到 `$PARITY_SCRATCH`；設計稿本身不是證據，diff 圖才是）。記下回應裡的 `original_width`，這是 frame 的 CSS 寬度。`maxDimension` 設成 `original_width × 2` 以上，比對精度才夠。
2. 截本機同一區塊來比：

```bash
TMPDIR="$PARITY_SCRATCH" python "<skill-dir>/scripts/parity.py" snapshot \
  --ref-image "$PARITY_SCRATCH/figma-hero.png" \
  --url https://localhost:3000/products \
  --selector "section.hero" --width 1440 \
  --out "$PARITY_OUT/parity-snapshot.md" --diff-image "$PARITY_OUT/a2-hero-vs-figma-1440.png"
```

- `--selector` 對應 Figma frame 的那個區塊；省略則截整頁。`--width` 給 `original_width`。
- 本機截圖會縮放到設計稿的寬度再比。高度不同時只比重疊的部分，並把高度差列出來（超過 `--max-height-diff`，預設 8px，就算失敗）。
- **預設容忍反鋸齒**：先輕微模糊、再去掉孤立的像素，字體與曲線的 rasterize 差異不會被算進去，位置、尺寸、顏色、缺漏的變化會留下來。要逐像素比對就加 `--strict`。
- 預設凍結動畫、transition 與游標閃爍，並等 webfont 載入完成（`--no-freeze` 關掉凍結）。webfont 沒載入、退回系統字型，會直接顯示成大片落差。
- stdout 回報落差比例，以及前 5 個落差區域的 CSS 座標與該位置的本機元素；完整清單在報告裡。超過 `--max-mismatch`（預設 1%）就 exit 1。
- diff 圖是三格並排：設計稿｜本機｜落差（紅色是落差像素，藍框是編號區域）。**這張圖給人看，agent 不讀**：1440 寬、2 倍解析度時寬度是 8640px，送進模型只會被大幅縮小。
- 給 agent 的是前 `--crops` 個區域（預設 5）各一張裁切圖 `<diff-image>.agent-rN.png`，同樣是三格並排、已縮到模型尺寸內；stdout 每個區域後面附上對應的檔名。先讀區域表，只有在需要判斷「這是設計稿用了假資料，還是真的做錯」時，才把那幾張交給 subagent 看。

設計稿常用假文案或假圖，這類區域一定會有落差。判斷方式：落差區域對到的元素如果是 CMS 內容，記為「內容不同」而不是「做錯」，並在回報裡分開列。

## 驗收交付物規範

被驗收流程（例如 `work-mode`）當成驗收證據時，除了跑得動，還要符合這些：

- **檔名** `<編號>-<驗收目標英文 slug>[-<寬度>].<png|mp4>`，一律小寫 kebab-case（中文與空白在 CLI／git／PR 連結會出事）。檔名要說「這在驗什麼」不是「這是什麼畫面」：`a3-faq-empty-state-no-results-375.png` ✅；`faq-page-375.png`、`after.png` ❌。
- **截圖要檢查過才算數**，存檔不算。五件事：元素重疊、內容溢出容器、非預期空白、文字截斷、水平溢出。
  - 前四件與水平溢出用 flow 的 `layout`（或 `diff`／`responsive` 的版面檢查）驗，結果是可以重跑的文字證據。
  - 「非預期空白」與整體觀感交給 subagent 讀 `for agents` 的檔案（見「看圖：交給 subagent」），主 session 不讀圖。
- **動畫與轉場不靠肉眼判**，要有定量斷言，用 flow 的 `wait_animations` ＋ `expect_style`／`expect_box`／`emulate` 寫：動畫結束後的最終 computed style 與可見性、`transition-duration`／`animation-name` 確實掛上、`prefers-reduced-motion: reduce` 下確實關閉、轉場前後 bounding box 無非預期位移。
  > 判斷測試：這條斷言重跑一百次結果一樣嗎？不一樣 → 它驗的是手感，不能拿來決定通過或失敗。
- **錄影**一段只涵蓋一條互動路徑、15 秒內，用 `flow --video`（見上節）。**不要用 `screencapture` 錄互動**——Playwright 派發的是合成事件，macOS 真實指標不會動，錄到的游標停在原地；`screencapture -v` 只在需要判斷掉幀時才用。agent 讀不了影片，唯一觀眾是人。

## 專案驗證入口：scaffold_verify.py

在 app repo 產生專案層的 `verify-<app>` skill（放在 repo 的 Claude Code 專案 skill 目錄）：啟動／檢查／清理 dev server 的腳本、可搜尋的功能地圖（`features/`），以及每個功能一份 flow（`flows/<id>.json`，底層跑 `parity.py flow`，報告自帶 commit）。

```bash
python "<skill-dir>/scripts/scaffold_verify.py" --repo <app repo> \
  [--host auth.example.test --entry /auth/login --port 8443 --start "npm run dev -- --port $PORT"]
```

沒給的值會從 `package.json`、`vite.config.*`、`next.config.*` 偵測，猜的會標 `GUESSED`。產生後：

- `scripts/launch.sh` → `scripts/doctor.sh` → `scripts/verify.sh <feature-id> [--mutate]` → `scripts/cleanup.sh`
- `scripts/check-map.sh [--live]` 檢查地圖格式、索引、每個功能都有 flow，`--live` 再確認地圖裡每個路由都回 200。新增或改名頁面時跟著更新地圖，地圖才不會過時。

## 報告開頭的來源欄位

每份 `.md` 報告開頭與 stdout 都會寫：`commit`（`git rev-parse HEAD`，不在 git repo 裡是 `(not a git repo)`）、`working tree`（clean 或 dirty 與檔案數）、`url`、`run at`。PR 的 `**Verified at:**` 填這裡的 commit；`working tree` 是 dirty 時，證據對應的不是任何一個 commit，要在 `Not verified` 註明。

## 驗收回報格式

跑完 diff／responsive／flow／snapshot 後，回報**以驗收條件（AC）為主軸，不以工具為主軸**。讀者要知道的是「哪些條件過了、哪些沒過、哪些沒驗到」，不是「flow 跑了幾步」。各子指令的 `.md` 報告是證據，不要整份貼進回報。

```markdown
## 驗收結果：<功能或頁面名稱>

**結論**：<一句話。例如「3 項通過、1 項失敗、1 項內容不同待確認」>

| AC | 結果 | 證據 | 備註 |
|---|---|---|---|
| A1 hero 區塊符合設計稿 | ⚠️ 內容不同 | `snapshot` 2.1%，`a1-hero-vs-figma-1440.png` | 落差都在 CMS 標題，設計稿是假文案 |
| A2 hover 時 CTA 變色，reduced motion 下不做動畫 | ✅ | `flow` 步驟 3–6（`expect_style`） | |
| A3 dialog 打開後無 serious 以上無障礙違規 | ❌ | `flow` axe：`color-contrast` ×2 | `.dialog .hint` 對比 3.1:1 |

### 覆蓋率缺口
- diff 1440px：`skipped-ambiguous` 159、`skipped-textless` 7。<其中有沒有關鍵區塊；有的話補了 `--map` 沒有>

### 沒驗到的
- <例如：Figma 只有桌機版，375／768 只做了 diff 沒有設計稿比對>

### 附檔
- `a1-hero-vs-figma-1440.png`、`a2-cta-hover-reduced-motion.mp4`、`parity-flow.md`
```

規則：

- **結果只有四種**，不要自創：
  - ✅ 通過：有一個重跑會得到相同結果的證據。
  - ❌ 失敗：附上失敗的值，例如「expected `#1565c0`, got `rgb(21, 101, 191)`」，不要只寫「顏色不對」。
  - ⚠️ 內容不同：落差來自資料而不是實作（設計稿假文案、假圖，stage 與 local 的 CMS 資料不同）。必須寫出落差落在哪個元素、為什麼判斷是資料。
  - ⏭️ 未驗：寫原因，並同時列進「沒驗到的」。
  > 判斷測試：把這筆落差的資料換成一樣的，落差會消失嗎？會 → ⚠️ 內容不同；不會 → ❌ 失敗。判斷不了 → ❌，並在備註寫出疑點。
- **證據要能重跑**：寫出子指令、步驟編號或檔名。「看起來沒問題」「截圖確認過」不算證據。看圖得到的結論要寫明是 subagent 讀的、讀了哪些檔案、五件事各自的結果（見上節）。
- **覆蓋率缺口不可省略**：`skipped-ambiguous` 或 `skipped-textless` 不是 0 時要列出來。數字是 0 也寫一行「無」，讓讀者知道有看過。
- **console 錯誤與失敗的 request** 有出現就列在對應 AC 的備註；不屬於任何 AC 的，另列在「沒驗到的」之後，標明「與本次改動無關」或「待確認」。
- AC 從 spec、issue 或 PLAN.md 抄過來，**編號沿用來源**。沒有正式 AC 時，用「頁面區塊＋狀態」自己編，並在結論註明是自編的。

## 維護

改過 `parity.py` 後跑 `selftest`：`TMPDIR="$PARITY_SCRATCH" python "<skill-dir>/scripts/parity.py" selftest`，會用內建 fixture 驗證配對、diff、flow、`--mutate`、snapshot 與報告來源欄位仍正確，並檢查每個子指令與 flow action 都有寫進 README.md 與 SKILL.md（新增 action 卻沒寫文件就會失敗）；有安裝 OpenCV 時也驗證 `pixel` 的對齊、分類與遮罩，沒裝則略過並註明。
