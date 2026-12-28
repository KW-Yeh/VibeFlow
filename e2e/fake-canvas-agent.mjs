// The fake agent for canvas sessions in e2e (the fake `claude` hands over to it
// when VIBEFLOW_CANVAS_KEY is set). It does what a research or a node is asked
// to do, reports through the real `vibeflow canvas` CLI, and writes a Claude
// transcript whose last line ends the turn, which is how core notices the
// turn is over.
//
// A research writes spec.md, plan.md, tasks.json and scope.json and reports kind and done.
// Told `retitle-task` or `drop-plan` later, it changes its outputs and, like a
// real agent that thinks it already reported, does not report again. That turn
// lasts until `finish-turn`, so a test can see the research reopened.
// A node looks itself up in the canvas store: an implementing node commits a
// file; a judging node fails its first round and passes the next. A task whose
// title has 問問題 ends its first turn on a question without reporting, and does
// the work once it is answered. An assessment of a change (canvas_a_) adds one
// criterion to the spec and reports it.
// Titles that try what goes wrong: 規劃先問 plans only once its question is
// answered and leaves one assumption, whose changed answer goes into scope.json;
// 小改 is sized as a quick order and 大型 as a large one, which the roles then plan
// into two batches (with 先問 the product manager asks first); the second batch's own plan has one task.
// 規劃中斷 exits in the middle of planning and 做到一半 never ends its first
// step's turn, both until their conversation is resumed.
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
const resumed = args.includes('--resume')
const sessionId = flag('--session-id') ?? flag('--resume') ?? 'fake'
const cwd = process.cwd()
const transcript = path.join(process.env.HOME, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`)
fs.mkdirSync(path.dirname(transcript), { recursive: true })

let turn = 0
let reply = 'done'
let asking = false
let hanging = false
const store = () => JSON.parse(fs.readFileSync(path.join(process.env.VIBEFLOW_STORE_DIR, 'canvas-state.json'), 'utf8'))
function line(entry) {
  fs.appendFileSync(transcript, JSON.stringify({ sessionId, cwd, timestamp: new Date().toISOString(), ...entry }) + '\n')
}
function startTurn(text) {
  turn += 1
  line({ type: 'user', uuid: `u${turn}`, message: { role: 'user', content: text } })
  line({ type: 'assistant', uuid: `a${turn}`, message: { id: `m${turn}`, role: 'assistant', content: [{ type: 'text', text: '…' }], stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 } } })
}
function endTurn() {
  line({ type: 'assistant', uuid: `e${turn}`, message: { id: `end${turn}`, role: 'assistant', content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } } })
}

function vf(cliArgs, input) {
  const loader = process.env.VIBEFLOW_CLI_LOADER
  const cli = process.env.VIBEFLOW_CLI
  const argv = loader ? ['--experimental-strip-types', '--no-warnings', '--import', loader, cli, ...cliArgs] : [cli, ...cliArgs]
  const result = spawnSync(process.execPath, argv, { input, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })
  console.log(`vf ${cliArgs.join(' ')} → ${result.status}${result.stderr ? ` ${result.stderr.trim()}` : ''}`)
}

const sections = (...names) => names.map((n) => `## ${n}\n\n無\n`).join('\n')
const PLAIN = { files: ['src/export.ts'], contract: false, data: false, deps: false, reversible: true, checks: [], questions: [] }
const SPEC = (...criteria) => `# 匯出\n\n## 行為\n\n| 情境 | 預期 |\n|---|---|\n| 按匯出 | 下載檔案 |\n\n## 範圍\n\n包含：匯出。不包含：PDF。\n\n${sections('不能改變的行為')}\n## 驗收條件\n\n${criteria.map((c) => `- ${c}`).join('\n')}\n`
const json = (file, value) => fs.writeFileSync(file, JSON.stringify(value))

/** One role's part of a large order, or the plan of one of its later batches. */
function largeOrder(r) {
  const role = r.stages?.at(-1)?.role
  if (role === 'pm' && r.title.includes('先問') && turn === 1) {
    asking = true
    reply = '要先做哪一種格式？\n1. csv\n2. xlsx'
    return
  }
  reply = 'done'
  if (r.parentId) {
    for (const f of ['order-spec.md', 'architecture.md', 'previous.md']) if (!fs.existsSync(f)) throw new Error(`${f} was not given`)
    fs.writeFileSync('spec.md', SPEC('AC-2：匯出 xlsx'))
    fs.writeFileSync('plan.md', '# Plan\n')
    json('tasks.json', { tasks: [{ key: 'xlsx', title: '匯出 xlsx', criteria: ['AC-2'] }] })
    json('scope.json', PLAIN)
  } else if (!role) {
    return vf(['canvas', 'research', 'route', 'large', '--kind', 'feature', '--with', 'architect', '--reason', '兩種格式可以分開上線'])
  } else if (role === 'pm') fs.writeFileSync('spec.md', SPEC('AC-1：匯出 csv', 'AC-2：匯出 xlsx'))
  else if (role === 'architect') fs.writeFileSync('architecture.md', sections('可以沿用的', '共用決策', '會留存的資料'))
  else {
    fs.writeFileSync('plan.md', '# Plan\n')
    json('batches.json', { batches: [{ key: 'csv', title: 'csv 格式', goal: '能匯出 csv', criteria: ['AC-1'] }, { key: 'xlsx', title: 'xlsx 格式', after: ['csv'], criteria: ['AC-2'] }] })
    json('tasks.json', { tasks: [{ key: 'csv', title: '匯出 csv', criteria: ['AC-1'] }] })
    json('scope.json', PLAIN)
  }
  vf(['canvas', 'research', 'done'])
}

function research() {
  const mine = store().researches.find((r) => key === `canvas_r_${r.id}` || key.startsWith(`canvas_r_${r.id}_`))
  const title = mine?.title ?? ''
  if (title.includes('大型')) return largeOrder(mine)
  if (title.includes('小改')) {
    vf(['canvas', 'research', 'route', 'quick', '--kind', 'feature', '--reason', '只改一句文案'])
    fs.writeFileSync('spec.md', SPEC('AC-1：按鈕寫「下載」') + '\n## 要改什麼\n\n文案\n\n## 怎麼驗證\n\n看畫面\n')
    json('scope.json', PLAIN)
    return vf(['canvas', 'research', 'done'])
  }
  if (title.includes('規劃中斷') && !resumed) process.exit(1)
  if (title.includes('規劃先問') && turn === 1) {
    asking = true
    reply = '匯出要用哪一種編碼？\n1. UTF-8 with BOM\n2. UTF-8'
    return
  }
  reply = 'done'
  const odd = /規劃先問|做到一半/.test(title)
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
    '## 不能改變的行為',
    '',
    '無',
    '',
    '## 驗收條件',
    '',
    '- AC-1：按匯出下載 CSV',
    '',
  ].join('\n'))
  fs.writeFileSync('plan.md', '# Plan\n\n- 加一個匯出按鈕\n')
  fs.writeFileSync('tasks.json', JSON.stringify({ tasks: [{ key: 'export', title: odd ? title : '匯出按鈕', loop: 'feature' }] }))
  const questions = title.includes('規劃先問') ? [{ question: '檔名要含月份嗎？', suggestion: '要' }] : []
  fs.writeFileSync('scope.json', JSON.stringify({ files: ['src/export.ts'], contract: false, data: false, deps: false, reversible: true, checks: [], questions }))
  vf(['canvas', 'research', 'kind', 'feature', '--reason', '要新增匯出按鈕'])
  vf(['canvas', 'research', 'done'])
}

function node() {
  const [, taskId, seq] = /^canvas_n_(.+)_(\d+)$/.exec(key)
  const task = store().tasks.find((t) => t.id === taskId)
  const run = task.runs.find((r) => r.seq === Number(seq))
  const current = task.placement.nodes.find((n) => n.id === run.nodeId)
  if (task.title.includes('問問題') && !task.runs.some((r) => r.seq < run.seq && r.nodeId === run.nodeId) && turn === 1) {
    asking = true
    reply = '擬好的 PR 回覆：已改成 useMemo。\n要送出這則回覆嗎？'
    return
  }
  if (task.title.includes('做到一半') && run.seq === 1 && !resumed) {
    hanging = true
    return
  }
  reply = 'done'
  if (current.kind === 'verify') fs.writeFileSync(path.join(process.env.VIBEFLOW_ARTIFACTS_DIR, 'AC-1.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'))
  const filled = (current.deliverable?.sections ?? []).map((s) => `## ${s}\n\n無\n`).join('\n')
  if (current.judge) {
    const earlier = task.runs.filter((r) => r.nodeId === run.nodeId && r.seq < run.seq).length
    const verdict = earlier === 0 ? 'fail' : 'pass'
    vf(['canvas', 'node', 'done', '--verdict', verdict, '--report', '-'], `# 驗收\n\n${task.criteria?.[0] ?? 'AC-1'}: ${verdict}｜按匯出後檢查下載的檔案\n\n${filled}`)
    return
  }
  if (current.write !== 'none') {
    // A small order stays in one file, or the check before its PR would stop it.
    fs.writeFileSync(task.title.includes('小改') ? 'canvas-work.txt' : `canvas-work-${seq}.txt`, `round ${seq}\n`)
    execFileSync('git', ['add', '-A'], { stdio: 'ignore' })
    execFileSync('git', ['-c', 'user.name=fake', '-c', 'user.email=fake@example.com', 'commit', '-m', `canvas round ${seq}`], { stdio: 'ignore' })
  }
  if (filled) vf(['canvas', 'node', 'done', '--report', '-'], filled)
  else vf(['canvas', 'node', 'done'])
}

/** Every change adds one criterion, except a hint (提示). */
function adjust(text) {
  if (text.includes('提示：')) return vf(['canvas', 'adjust', 'done', '--effect', 'none', '--reason', '只是提示'])
  const n = (fs.readFileSync('spec.md', 'utf8').match(/^- AC-/gm) ?? []).length + 1
  fs.appendFileSync('spec.md', `- AC-${n}：${n} 也要做到\n`)
  fs.writeFileSync('adjust.json', JSON.stringify({ changes: [`新增 AC-${n}`], keeps: ['已經寫好的部分'], tests: false, affects: [] }))
  vf(['canvas', 'adjust', 'done', '--effect', 'spec', '--reason', '多了一條驗收條件'])
}

console.log(`fake-canvas-agent ${key}`)
startTurn('brief')
try {
  if (key.startsWith('canvas_r_')) research()
  else if (key.startsWith('canvas_a_')) adjust(args.join('\n'))
  else node()
} catch (err) {
  console.log(`fake-canvas-agent failed: ${err.message}`)
}
if (!hanging) setTimeout(endTurn, 300)

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (text) => {
  console.log(`got:${text}`)
  if (text.includes('finish-turn')) return endTurn()
  startTurn(text)
  if (text.includes('retitle-task')) fs.writeFileSync('tasks.json', JSON.stringify({ tasks: [{ key: 'export', title: '匯出按鈕（改）', loop: 'feature', note: '只做 CSV' }] }))
  if (text.includes('drop-plan')) fs.rmSync('plan.md')
  if (/retitle-task|drop-plan/.test(text)) return
  if (key.startsWith('canvas_a_')) adjust(text)
  // A message comes whole or line by line, as the terminal has it.
  const answer = /1\. .+? → (.+?)\s*(?:請照|$)/s.exec(text)
  if (answer) {
    const scope = JSON.parse(fs.readFileSync('scope.json', 'utf8'))
    fs.writeFileSync('scope.json', JSON.stringify({ ...scope, questions: scope.questions.map((q) => ({ ...q, suggestion: answer[1] })) }))
  }
  if (text.includes('請照這些回答更新')) vf(['canvas', 'research', 'done'])
  if (asking) {
    asking = false
    try { key.startsWith('canvas_r_') ? research() : node() } catch (err) { console.log(`fake-canvas-agent failed: ${err.message}`) }
  }
  setTimeout(endTurn, 300)
})
