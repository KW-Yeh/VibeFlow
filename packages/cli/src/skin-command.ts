import path from 'path'
import { parseArgs } from 'node:util'
import { getStoreAtPath, type AppSettings } from '../../core/src/store'
import { SKIN_GUIDE } from '../../core/src/launch'
import { initSkin, isSkinName, listSkins, skinDir, validateSkinDir, type SkinProblem } from '../../core/src/skins'
import { resolveStorePath } from './task-command'

export const SKIN_USAGE = `
VibeFlow skin commands — the Agent page's look (docs/features/agent-crew)

Usage:
  vibeflow skin init <name>          Write a skeleton skin to <storeDir>/skins/<name>/
  vibeflow skin validate <name|dir>  Check a skin field by field; exit 1 on errors
  vibeflow skin apply <name>         Validate, then make it the Agent page's skin
  vibeflow skin reset                Back to the built-in default skin
  vibeflow skin list                 Installed skins and which one is active
  vibeflow skin schema               The full skin.json format

Options:
  --store-path <dir>   Store directory (defaults to VIBEFLOW_STORE_DIR in a task shell)
  --profile <name>     dev | prod — when no store path is given
  --json               Machine-readable output
  -h, --help           Show this help

  Names use a-z, 0-9 and - (1–32 characters). No running host is needed: an
  open Agent page picks up an applied skin, and edits to it, by itself.
`.trim()

const ACTIONS = ['init', 'validate', 'apply', 'reset', 'list', 'schema']

function fail(code: string, message: string, problems?: SkinProblem[]): never {
  throw Object.assign(new Error(message), { code, ...(problems ? { problems } : {}) })
}

function problemLines(list: SkinProblem[]): string[] {
  return list.map((p) => `  - ${p.path || '(skin)'}：${p.message}`)
}

interface Output {
  json: Record<string, unknown>
  text: string
  exit?: number
}

/** `vibeflow skin …`, resolving to the exit code. Human-readable unless --json. */
export async function runSkinCommand(argv: string[]): Promise<number> {
  let json = argv.includes('--json')
  try {
    const out = skinCommand(argv)
    if (!out) {
      console.log(SKIN_USAGE)
      return 0
    }
    json = Boolean(out.json.__json)
    delete out.json.__json
    if (json) process.stdout.write(JSON.stringify({ ok: (out.exit ?? 0) === 0, ...out.json }, null, 2) + '\n')
    else console.log(out.text)
    return out.exit ?? 0
  } catch (err) {
    const e = err as { code?: string; message?: string; problems?: SkinProblem[] }
    if (json) {
      process.stdout.write(JSON.stringify({ ok: false, error: { code: e.code ?? 'UNKNOWN_ERROR', message: e.message ?? String(err) }, ...(e.problems ? { problems: e.problems } : {}) }) + '\n')
    } else {
      console.error([`錯誤：${e.message ?? String(err)}`, ...problemLines(e.problems ?? [])].join('\n'))
    }
    return 1
  }
}

function skinCommand(argv: string[]): Output | null {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        'store-path': { type: 'string' },
        profile:      { type: 'string' },
        json:         { type: 'boolean' },
        help:         { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
      strict: true,
    })
  } catch (err) {
    fail('INVALID_ARGUMENT', (err as Error).message)
  }
  const { values, positionals } = parsed
  const [action, target] = positionals
  if (values.help || !action) return null
  if (!ACTIONS.includes(action)) fail('UNKNOWN_COMMAND', `Unknown command: "skin ${action}". Use: ${ACTIONS.map((a) => `skin ${a}`).join(' | ')}`)
  const flag = { __json: values.json === true }
  if (action === 'schema') return { json: { ...flag, schema: SKIN_GUIDE }, text: SKIN_GUIDE }

  const storeDir = resolveStorePath(values['store-path'] ?? process.env.VIBEFLOW_STORE_DIR, values.profile)
  const store = getStoreAtPath(storeDir)
  const active = (): string | undefined => (store.get('settings') as AppSettings | undefined)?.agentCrew?.skin
  const setActive = (skin: string | undefined) => {
    const settings = (store.get('settings') ?? { autoMode: true }) as AppSettings
    store.set('settings', { ...settings, agentCrew: { ...settings.agentCrew, skin, skinAppliedAt: Date.now() } })
  }

  if (action === 'list') {
    const skins = listSkins(storeDir)
    const current = active() ?? null
    const lines = [`目前造型：${current ?? '預設'}`, ...skins.map((s) => `${s.name === current ? '*' : ' '} ${s.name}${s.title ? `（${s.title}）` : ''}${s.ok ? '' : ` — 無效：${s.error}`}`)]
    if (!skins.length) lines.push('  （還沒有造型；用 vibeflow skin init <name> 建一份）')
    return { json: { ...flag, active: current, skins }, text: lines.join('\n') }
  }
  if (action === 'reset') {
    setActive(undefined)
    return { json: { ...flag, active: null }, text: '已還原預設造型。' }
  }
  if (!target) fail('MISSING_ARGUMENT', `skin ${action} needs a name`)

  if (action === 'init') {
    if (!isSkinName(target)) fail('INVALID_SKIN_NAME', '造型名稱只能用 a-z、0-9、-（1–32 字）')
    const dir = initSkin(storeDir, target)
    return {
      json: { ...flag, name: target, dir },
      text: [
        `已建立造型骨架：${dir}`,
        '下一步：編輯 skin.json 與 img/ 裡的圖片（格式：vibeflow skin schema），',
        `再執行 vibeflow skin validate ${target} 與 vibeflow skin apply ${target}。`,
      ].join('\n'),
    }
  }

  // validate takes a name or a folder; apply only a name.
  const dir = action === 'validate' && !isSkinName(target) ? path.resolve(target) : skinDir(storeDir, target)
  const v = validateSkinDir(dir)
  if (action === 'validate') {
    const lines = v.ok ? [`造型通過檢查：${dir}`] : [`造型有 ${v.errors.length} 個錯誤：${dir}`, ...problemLines(v.errors)]
    if (v.warnings.length) lines.push(`警告（會改用預設色，不影響套用）：`, ...problemLines(v.warnings))
    return { json: { ...flag, dir, valid: v.ok, errors: v.errors, warnings: v.warnings }, text: lines.join('\n'), exit: v.ok ? 0 : 1 }
  }
  if (!v.ok) fail('INVALID_SKIN', `造型「${target}」沒有通過檢查，未套用`, v.errors)
  setActive(target)
  const lines = [`已套用造型「${target}」。Agent 頁會自動換上。`]
  if (v.warnings.length) lines.push('警告（會改用預設色）：', ...problemLines(v.warnings))
  return { json: { ...flag, active: target, warnings: v.warnings }, text: lines.join('\n') }
}
