import fs from 'fs'
import path from 'path'
import readline from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { getStoreAtPath, type AgentSeat } from '../../core/src/store'
import { seatNameProblem } from '../../core/src/agent-crew'
import { guardPromptLines } from '../../core/src/launch'
import { exportMembers, freeName, importMembers, parseBundle, previewBundle, type MemberPreview } from '../../core/src/agent-bundle'
import { LIBRARY_DIR, listLibrary } from '../../core/src/library'
import { resolveStorePath } from './task-command'

export const AGENT_USAGE = `
VibeFlow agent commands — carry Agent page members between machines (docs/features/agent-team)

Usage:
  vibeflow agent list                         Members and their experience version
  vibeflow agent export <name>... [--out f]   Write a member pack (stdout without --out)
  vibeflow agent export --all [--out f]       Every member in one pack
  vibeflow agent import <file> [--yes]        Show what the pack holds, then add its members

Options:
  --store-path <dir>   Store directory (defaults to VIBEFLOW_STORE_DIR in a task shell)
  --profile <name>     dev | prod — when no store path is given
  --yes                Import without asking (needed with --json)
  --json               Machine-readable output
  -h, --help           Show this help

  A pack's instruction and experience become the system prompt of every card
  its members take: import only packs you trust. Imported members get a free
  name when theirs is taken. No running host is needed.
`.trim()

const ACTIONS = ['list', 'export', 'import']

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code })
}

interface Output {
  json: Record<string, unknown>
  text: string
}

export interface AgentCommandIo {
  confirm(question: string): Promise<boolean>
}

const terminalIo: AgentCommandIo = {
  async confirm(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr })
    try {
      return /^y(es)?$/i.test((await rl.question(question)).trim())
    } finally {
      rl.close()
    }
  },
}

/** `vibeflow agent …`, resolving to the exit code. Human-readable unless --json. */
export async function runAgentCommand(argv: string[], io: AgentCommandIo = terminalIo): Promise<number> {
  const json = argv.includes('--json')
  try {
    const out = await agentCommand(argv, io)
    if (!out) {
      console.log(AGENT_USAGE)
      return 0
    }
    if (json) process.stdout.write(JSON.stringify({ ok: true, ...out.json }, null, 2) + '\n')
    else if (out.text) process.stdout.write(out.text.endsWith('\n') ? out.text : `${out.text}\n`)
    return 0
  } catch (err) {
    const e = err as { code?: string; message?: string }
    if (json) process.stdout.write(JSON.stringify({ ok: false, error: { code: e.code ?? 'UNKNOWN_ERROR', message: e.message ?? String(err) } }) + '\n')
    else console.error(`錯誤：${e.message ?? String(err)}`)
    return 1
  }
}

function previewLines(previews: MemberPreview[]): string[] {
  const lines: string[] = []
  for (const p of previews) {
    lines.push('', `== ${p.name}${p.suggestedName !== p.name ? `（這裡已有同名成員，會以「${p.suggestedName}」加入）` : ''}，${p.versions} 個版本 ==`)
    lines.push('-- 指示 --', p.instructions.trim() || '（無）', '-- 經驗 --', p.experience.trim() || '（無）')
    if (p.skills.length) lines.push('-- skill --', ...p.skills.map((s) => `  ${s.name}（${s.files} 個檔案${s.hasScripts ? '，含腳本' : ''}）`))
    if (p.guards.length) lines.push('-- 守則 --', ...guardPromptLines(p.guards).map((l) => `  ${l}`))
    if (p.missingLibrarySkills.length) lines.push(`這台的 Library 沒有：${p.missingLibrarySkills.join('、')}（啟動時略過）`)
  }
  return lines
}

async function agentCommand(argv: string[], io: AgentCommandIo): Promise<Output | null> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        'store-path': { type: 'string' },
        profile:      { type: 'string' },
        out:          { type: 'string' },
        all:          { type: 'boolean' },
        yes:          { type: 'boolean' },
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
  const [action, ...targets] = positionals
  if (values.help || !action) return null
  if (!ACTIONS.includes(action)) fail('UNKNOWN_COMMAND', `Unknown command: "agent ${action}". Use: ${ACTIONS.map((a) => `agent ${a}`).join(' | ')}`)

  const storeDir = resolveStorePath(values['store-path'] ?? process.env.VIBEFLOW_STORE_DIR, values.profile)
  const store = getStoreAtPath(storeDir)
  const seats = (): AgentSeat[] => store.get('agents') ?? []

  if (action === 'list') {
    const list = seats()
    return {
      json: { members: list.map((s) => ({ id: s.id, name: s.name })) },
      text: list.length ? list.map((s) => `${s.id}  ${s.name}`).join('\n') : '（還沒有成員）',
    }
  }

  if (action === 'export') {
    const chosen = values.all
      ? seats()
      : targets.map((name) => seats().find((s) => s.name === name || s.id === name) ?? fail('UNKNOWN_AGENT', `找不到成員：${name}`))
    if (!chosen.length) fail('MISSING_ARGUMENT', 'agent export 需要成員名稱或 --all')
    const text = exportMembers(storeDir, chosen)
    if (values.out) {
      const file = path.resolve(values.out)
      fs.writeFileSync(file, text)
      return { json: { file, members: chosen.map((s) => s.name) }, text: `已匯出 ${chosen.length} 個成員：${file}` }
    }
    if (values.json) return { json: { members: chosen.map((s) => s.name), pack: JSON.parse(text) }, text: '' }
    return { json: {}, text }
  }

  const file = targets[0] ?? fail('MISSING_ARGUMENT', 'agent import 需要成員包檔案')
  const bundle = parseBundle(fs.readFileSync(path.resolve(file), 'utf8'))
  const library = listLibrary(path.join(storeDir, LIBRARY_DIR)).filter((e) => e.kind === 'skill').map((e) => e.name)
  const previews = previewBundle(bundle, seats(), library)
  if (!values.yes) {
    if (values.json) fail('CONFIRM_REQUIRED', '用 --json 匯入時要加 --yes')
    console.error([`成員包：${previews.length} 個成員`, ...previewLines(previews), '', '匯入的指示與經驗會成為這些成員每張卡片的系統 prompt，只匯入你信任的來源。'].join('\n'))
    if (!(await io.confirm('要匯入嗎？[y/N] '))) return { json: { imported: [] }, text: '沒有匯入。' }
  }
  const taken: string[] = seats().map((s) => s.name)
  const picks = previews.map((p) => {
    const name = freeName(p.name, taken)
    taken.push(name)
    return { index: p.index, name }
  })
  const { seats: next, imported } = importMembers(storeDir, seats(), bundle, picks, seatNameProblem)
  store.set('agents', next)
  return {
    json: { imported: imported.map((s) => ({ id: s.id, name: s.name })) },
    text: `已匯入 ${imported.length} 個成員：${imported.map((s) => s.name).join('、')}`,
  }
}

