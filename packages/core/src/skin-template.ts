/*
 * Skin templates (docs/features/agent-skin-templates): a skin may draw its own
 * card and page background in HTML and CSS. Each template is shown inside an
 * <iframe sandbox="allow-same-origin"> — no scripts — whose document starts
 * with a CSP that allows no network request at all. The page fills in the data
 * through `data-bind` attributes with textContent, never by building markup.
 *
 * The frame is what keeps a skin harmless; `templateProblems` is the author's
 * error report, not the security boundary. The renderer bundles this module, so
 * it imports nothing.
 */

export const MAX_TEMPLATE_BYTES = 64 * 1024

export const CARD_SIZE = {
  width: { min: 200, max: 480, default: 300 },
  height: { min: 240, max: 720, default: 420 },
} as const

export type TemplateKind = 'card' | 'scene'

/** What `data-bind` / `data-if` may name. `avatar` goes on an <img>. */
export const TEMPLATE_BINDINGS: Record<TemplateKind, readonly string[]> = {
  card: ['name', 'tag', 'unit', 'status', 'hint', 'avatar', 'hp', 'task', 'project', 'branch', 'todos', 'damage', 'model', 'done', 'running', 'limit', 'tokens'],
  scene: ['title', 'unit'],
}

/** A card that hides who it is or what it does is not a card. */
const REQUIRED_BINDINGS: Record<TemplateKind, readonly string[]> = { card: ['name', 'status'], scene: [] }

export const FRAME_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"

const FORBIDDEN: ReadonlyArray<[RegExp, string]> = [
  [/<\s*\/?\s*(script|iframe|frame|frameset|object|embed|link|meta|base|form)(?![\w-])/i, '不支援的標籤'],
  [/<[^>]*[\s/"'](on[a-z]+)\s*=/i, '不能用事件屬性'],
  [/(javascript)\s*:/i, '不能用腳本網址'],
  [/(?:src|href|srcset|poster|action|data)\s*=\s*["']?\s*((?:[a-z][a-z0-9+.-]*:)?\/\/)/i, '不能連外部網址'],
  [/url\(\s*["']?\s*((?:[a-z][a-z0-9+.-]*:)?\/\/)/i, '不能連外部網址'],
  [/(@import)/i, '不能用 @import'],
]

/** Why a template cannot be used; empty when it can. */
export function templateProblems(html: string, kind: TemplateKind): string[] {
  const problems: string[] = []
  for (const [pattern, message] of FORBIDDEN) {
    const found = pattern.exec(html)
    if (found) problems.push(`${message}：${found[1]}`)
  }
  const allowed = TEMPLATE_BINDINGS[kind]
  for (const m of html.matchAll(/data-(?:bind|if)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>\]]+))/g)) {
    const key = m[1] ?? m[2] ?? m[3]
    if (!allowed.includes(key)) problems.push(`不認得的資料欄位「${key}」，可用：${allowed.join('、')}`)
  }
  // A CSS selector naming a binding does not show it.
  const markup = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
  for (const key of REQUIRED_BINDINGS[kind]) {
    if (!new RegExp(`data-bind\\s*=\\s*["']?${key}(?![\\w-])`).test(markup)) problems.push(`缺少必要的 data-bind="${key}"`)
  }
  return [...new Set(problems)]
}

const ASSET_REF = /asset:([A-Za-z0-9_./-]+)/g

/** Skin-relative image paths a template names as `asset:<path>`. */
export function templateAssetRefs(html: string): string[] {
  return [...new Set(Array.from(html.matchAll(ASSET_REF), (m) => m[1]))]
}

export function inlineTemplateAssets(html: string, url: (ref: string) => string): string {
  return html.replace(ASSET_REF, (_all, ref: string) => url(ref))
}

/*
 * Everything sits in the `base` layer: a skin's own rules win over it, except
 * the `!important` ones (hidden slots, reduced motion), which a layer keeps.
 */
const BASE_CSS = `@layer base {
:root { color-scheme: normal; --hp: 100; --running: 0; --limit: 1; --done: 0; --status-color: var(--crew-idle, #9aa0a6); }
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; color: #ededed; font: 14px/1.4 system-ui, -apple-system, "Segoe UI", "Noto Sans TC", sans-serif; }
[hidden] { display: none !important; }
@keyframes crew-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
@keyframes crew-wander { 0%, 100% { transform: translateX(-3px) rotate(-2deg); } 50% { transform: translateX(3px) rotate(2deg); } }
@keyframes crew-sleep { 0%, 100% { transform: scale(1); opacity: 0.85; } 50% { transform: scale(0.97); opacity: 0.65; } }
@keyframes crew-pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.06); } }
.crew-anim-bob { animation: crew-bob 1.6s ease-in-out infinite; }
.crew-anim-wander { animation: crew-wander 2.4s ease-in-out infinite; }
.crew-anim-sleep { animation: crew-sleep 3.2s ease-in-out infinite; }
.crew-anim-pulse { animation: crew-pulse 1.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
}`

/** The frame's whole document. The CSP comes first, so nothing precedes it. */
export function frameDocument(template: string): string {
  return `<!DOCTYPE html><html lang="zh-Hant"><head><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><meta charset="utf-8"><style>${BASE_CSS}</style></head><body>${template}</body></html>`
}

/**
 * The built-in card layout: a trading card. It is an ordinary card template —
 * `skin init` writes it as card.html for an agent to change.
 */
export const BUILTIN_CARD_TEMPLATE = `<style>
  .frame { height: 100%; padding: 9px; border-radius: 16px; background: linear-gradient(135deg, #f5f7fa, #aab2bd 28%, #e9edf2 50%, #9aa3af 74%, #dde2e8); }
  .face { height: 100%; display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-radius: 9px; overflow: hidden; background: var(--crew-surface, #222); }
  [data-kind="captain"] .face { box-shadow: inset 0 0 0 2px var(--crew-accent); }
  .row { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .grow { flex: 1; min-width: 0; }
  .line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .soft { color: color-mix(in srgb, #ededed 72%, var(--crew-surface, #222)); font-size: 11px; }
  .tag { flex: none; padding: 1px 8px; border-radius: 99px 99px 99px 2px; background: linear-gradient(#f5f7fa, #b8bfc9); color: #191919; font-size: 10px; font-weight: 700; }
  .name { font-size: 17px; font-weight: 800; }
  .hp { flex: none; font-size: 20px; font-weight: 800; }
  .hp small { margin-right: 1px; font-size: 9px; }
  .orb { flex: none; width: 18px; height: 18px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #fff 0 8%, var(--status-color) 46%, color-mix(in srgb, var(--status-color) 55%, #000)); }
  .art { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; border: 3px solid #c3c9d2; border-radius: 6px; background: radial-gradient(circle at 50% 38%, color-mix(in srgb, var(--status-color) 36%, transparent), transparent 70%), linear-gradient(160deg, color-mix(in srgb, var(--crew-accent, #888) 22%, transparent), transparent); }
  .art img { width: 82%; height: 82%; object-fit: contain; }
  /* One orb per concurrent slot, the running ones filled. */
  .cost { flex: none; position: relative; width: calc(var(--limit) * 17px); height: 16px; background: radial-gradient(circle at 8px 8px, transparent 5px, #8a929d 5.5px 6.5px, transparent 7px) 0 0 / 17px 16px repeat-x; }
  .cost::after { content: ""; position: absolute; top: 0; left: 0; bottom: 0; width: calc(min(var(--running), var(--limit)) * 17px); background: radial-gradient(circle at 8px 8px, var(--status-color) 6.5px, transparent 7px) 0 0 / 17px 16px repeat-x; }
  .move { color: var(--status-color); font-size: 15px; font-weight: 800; }
  .damage { flex: none; font-size: 20px; font-weight: 800; }
  .task { display: -webkit-box; overflow: hidden; -webkit-line-clamp: 2; -webkit-box-orient: vertical; font-size: 13px; }
  .foot { display: grid; grid-template-columns: repeat(3, 1fr); padding-top: 4px; border-top: 1px solid #8a929d; text-align: center; }
  .foot b { display: block; color: #ededed; font-size: 13px; }
</style>
<div class="frame">
  <div class="face">
    <div class="row">
      <span class="tag" data-bind="tag"></span>
      <span class="name line grow" data-bind="name"></span>
      <span class="hp"><small>HP</small><span data-bind="hp"></span></span>
      <span class="orb"></span>
    </div>
    <div class="art"><img data-bind="avatar" alt=""></div>
    <div class="row">
      <span class="cost"></span>
      <span class="move line grow" data-bind="status"></span>
      <span class="damage" data-bind="damage"></span>
    </div>
    <div class="task" data-bind="task"></div>
    <div class="row soft" data-if="project"><span class="line" data-bind="project"></span><span class="line grow" data-bind="branch"></span><span data-bind="todos"></span></div>
    <div class="soft line" data-bind="hint"></div>
    <div class="foot soft">
      <div>完成<b data-bind="done"></b></div>
      <div>任務<b><span data-bind="running"></span> / <span data-bind="limit"></span></b></div>
      <div>累計 token<b data-bind="tokens"></b></div>
    </div>
    <div class="soft line" data-bind="model"></div>
  </div>
</div>
`
