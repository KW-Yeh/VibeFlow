// Stands in for `claude -p --input-format stream-json …`. The host asks for the
// model catalog that way at startup, and the Agent Server runs its agents that
// way, each with a system prompt. An agent keeps count of what its conversation
// holds, so a test can tell one that goes on from a new one.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

const args = process.argv.slice(2)
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

if (!args.includes('--append-system-prompt-file')) await import('./fake-claude-models.mjs')
else {
  const session = flag('--resume') ?? flag('--session-id')
  const home = process.env.HOME ?? process.env.USERPROFILE
  const kept = path.join(home, `fake-session-${session}.json`)
  const messages = fs.existsSync(kept) ? JSON.parse(fs.readFileSync(kept, 'utf8')) : []
  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
  const vfAgent = (...argv) => {
    const quoted = argv.map((a) => (process.platform === 'win32' ? `"${a}"` : a))
    const r = spawnSync('vf-agent', quoted, { encoding: 'utf8', shell: process.platform === 'win32' })
    if (r.status !== 0) throw new Error(`vf-agent ${argv.join(' ')}: ${r.error?.message ?? r.stderr}${r.stdout}`)
  }
  const waiting = new Map()
  const allowed = (command) => new Promise((resolve) => {
    waiting.set('ask-1', resolve)
    send({ type: 'control_request', request_id: 'ask-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command } } })
  })

  /** Work for the first two it may be given to, the second after the first. */
  function split(text) {
    const [first, second = first] = [.../## 可以負責的人\n+((?:- .*\n)+)/.exec(text)[1].matchAll(/^- ([^，。\n]+)/gm)].map((m) => m[1])
    return {
      summary: '離線也能下單，先有做法再寫說明', left: [],
      parts: [
        { id: 'A', agent: first, title: '比較離線同步的做法', text: '有一份比較，選出一個做法。', project: '', after: [], criteria: [{ kind: 'judge', text: '比較了兩個以上的做法' }] },
        { id: 'B', agent: second, title: '寫給店家看的說明，標題故意寫得很長，要在很窄的畫面上也能好好換行', text: '店家看得懂離線時會發生什麼。', project: '', after: ['A'], criteria: [{ kind: 'command', text: 'echo ok' }] },
      ],
    }
  }

  async function reply(text) {
    // The checker: everything it is asked about is there.
    if (args.includes('--json-schema')) {
      if (flag('--json-schema').includes('proposals')) return { structured: { proposals: [] } }
      if (flag('--json-schema').includes('summary')) return { structured: text.includes('每一項都結束了') ? { say: '兩項都做完了，沒有缺漏。', summary: '', parts: [], left: [] } : { say: '先選做法，再寫說明。', ...split(text) } }
      // Who answers in a room: undecided, so everyone is asked.
      if (flag('--json-schema').includes('replies')) return { structured: {} }
      return { structured: { results: [...new Set(text.match(/\bC\d+\b/g))].map((id) => ({ id, pass: true, evidence: '報告.md 第一段', sameAsBefore: false })) } }
    }
    const handIn = /`vf-agent assign --file ([^`]+)`/.exec(text)
    if (handIn && text.includes('分配下去')) {
      fs.writeFileSync(handIn[1], JSON.stringify(split(text)))
      vfAgent('assign', '--file', handIn[1])
      return { text: '分好了，先選做法。' }
    }
    if (text.includes('怎樣算完成')) {
      fs.writeFileSync('.criteria.json', JSON.stringify([{ kind: 'file', text: '報告.md' }, { kind: 'judge', text: '報告有寫出建議' }]))
      vfAgent('report', 'criteria', '--file', '.criteria.json')
      return { text: '我會寫一份報告。' }
    }
    if (text.includes('工作資料夾')) {
      if (text.includes('用 `vf-agent plan')) {
        fs.writeFileSync('.plan.md', '- 問清楚\n- 寫報告\n')
        vfAgent('plan', '--file', '.plan.md')
        vfAgent('report', 'ask', '--text', '要用哪一種語言寫')
        return { text: '我有一個問題。' }
      }
      const decision = await allowed('publish 報告.md')
      fs.writeFileSync('報告.md', `# 報告\n\n建議先做離線版。發佈：${decision}\n`)
      vfAgent('report', 'done', '--note', '報告寫好了')
      return { text: '寫好了。' }
    }
    // In a room it answers its person, and has nothing to add to what another agent says.
    if (text.includes('你在聊天室')) return { text: !text.includes('【使用者】\n') ? '略過' : `聊天室聽到了，這是第 ${messages.length} 則。` }
    return { text: `這是第 ${messages.length} 則訊息。` }
  }

  readline.createInterface({ input: process.stdin }).on('line', async (line) => {
    const m = JSON.parse(line)
    if (m.type === 'control_response') {
      waiting.get(m.response.request_id)?.(m.response.response.behavior)
      return
    }
    if (m.type !== 'user') return
    const text = m.message.content
    messages.push(text)
    fs.writeFileSync(kept, JSON.stringify(messages))
    // Its record, as Claude keeps it: a terminal goes on with a conversation only when there is one.
    const record = path.join(home, '.claude', 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
    fs.mkdirSync(path.dirname(record), { recursive: true })
    fs.appendFileSync(record, `${JSON.stringify({ type: 'user', sessionId: session, message: { role: 'user', content: text } })}\n`)
    send({ type: 'system', subtype: 'init', session_id: session })
    const answer = await reply(text).catch((err) => ({ text: String(err.message) }))
    if (answer.text) send({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: answer.text }] } })
    send({ type: 'result', subtype: 'success', is_error: false, result: answer.text ?? '', usage: { input_tokens: 10, output_tokens: 5 }, ...(answer.structured ? { structured_output: answer.structured } : {}) })
  }).on('close', () => process.exit(0))
}
