// The fake agent for canvas sessions in e2e (the fake `claude` hands over to it
// when VIBEFLOW_CANVAS_KEY is set). It does what a research or a node is asked
// to do, reports through the real `vibeflow canvas` CLI, and writes a Claude
// transcript whose last line ends the turn, which is how core notices the
// turn is over.
//
// A research writes spec.md, plan.md and tasks.json and reports kind and done.
// A node looks itself up in the canvas store: an implementing node commits a
// file; a judging node fails its first round and passes the next.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

const key = process.env.VIBEFLOW_CANVAS_KEY ?? ''
const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i === -1 ? undefined : args[i + 1]
}
const sessionId = flag('--session-id') ?? flag('--resume') ?? 'fake'
const cwd = process.cwd()
const transcript = path.join(process.env.HOME, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`)
fs.mkdirSync(path.dirname(transcript), { recursive: true })

let turn = 0
function line(entry) {
  fs.appendFileSync(transcript, JSON.stringify({ sessionId, cwd, timestamp: new Date().toISOString(), ...entry }) + '\n')
}
function startTurn(text) {
  turn += 1
  line({ type: 'user', uuid: `u${turn}`, message: { role: 'user', content: text } })
  line({ type: 'assistant', uuid: `a${turn}`, message: { id: `m${turn}`, role: 'assistant', content: [{ type: 'text', text: '…' }], stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 } } })
}
function endTurn() {
  line({ type: 'assistant', uuid: `e${turn}`, message: { id: `end${turn}`, role: 'assistant', content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } } })
}

function vf(cliArgs, input) {
  const loader = process.env.VIBEFLOW_CLI_LOADER
  const cli = process.env.VIBEFLOW_CLI
  const argv = loader ? ['--experimental-strip-types', '--no-warnings', '--import', loader, cli, ...cliArgs] : [cli, ...cliArgs]
  const result = spawnSync(process.execPath, argv, { input, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })
  console.log(`vf ${cliArgs.join(' ')} → ${result.status}${result.stderr ? ` ${result.stderr.trim()}` : ''}`)
}

function research() {
  fs.writeFileSync('spec.md', [
    '# 匯出月報',
    '',
    '## 行為',
    '',
    '| 情境 | 預期 |',
    '|---|---|',
    '| 按匯出 | 下載 CSV |',
    '',
    '## 範圍',
    '',
    '包含：匯出按鈕。不包含：PDF。',
    '',
    '## 驗收條件',
    '',
    '- AC-1：按匯出下載 CSV',
    '',
  ].join('\n'))
  fs.writeFileSync('plan.md', '# Plan\n\n- 加一個匯出按鈕\n')
  fs.writeFileSync('tasks.json', JSON.stringify({ tasks: [{ key: 'export', title: '匯出按鈕', loop: 'feature' }] }))
  vf(['canvas', 'research', 'kind', 'feature'])
  vf(['canvas', 'research', 'done'])
}

function node() {
  const [, taskId, seq] = /^canvas_n_(.+)_(\d+)$/.exec(key)
  const state = JSON.parse(fs.readFileSync(path.join(process.env.VIBEFLOW_STORE_DIR, 'canvas-state.json'), 'utf8'))
  const task = state.tasks.find((t) => t.id === taskId)
  const run = task.runs.find((r) => r.seq === Number(seq))
  const current = task.placement.nodes.find((n) => n.id === run.nodeId)
  if (current.judge) {
    const earlier = task.runs.filter((r) => r.nodeId === run.nodeId && r.seq < run.seq).length
    const verdict = earlier === 0 ? 'fail' : 'pass'
    vf(['canvas', 'node', 'done', '--verdict', verdict, '--report', '-'], `# 驗收\n\n判定：${verdict}\n`)
    return
  }
  fs.writeFileSync(`canvas-work-${seq}.txt`, `round ${seq}\n`)
  execFileSync('git', ['add', '-A'], { stdio: 'ignore' })
  execFileSync('git', ['-c', 'user.name=fake', '-c', 'user.email=fake@example.com', 'commit', '-m', `canvas round ${seq}`], { stdio: 'ignore' })
  vf(['canvas', 'node', 'done'])
}

console.log(`fake-canvas-agent ${key}`)
startTurn('brief')
try {
  if (key.startsWith('canvas_r_')) research()
  else node()
} catch (err) {
  console.log(`fake-canvas-agent failed: ${err.message}`)
}
setTimeout(endTurn, 300)

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (text) => {
  console.log(`got:${text}`)
  startTurn(text)
  setTimeout(endTurn, 300)
})
