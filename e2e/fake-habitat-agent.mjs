// The fake agent for habitat sessions in e2e (the fake `claude` hands over to it
// in a folder under <store>/habitat/). It keeps a Claude transcript, which is
// how core sees each turn end, and says how many messages its conversation
// holds, so a test can tell a resumed one from a new one.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

const args = process.argv.slice(2)
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const sessionId = flag('--resume') ?? flag('--session-id')
const cwd = process.cwd()
const transcript = path.join(process.env.HOME, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`)
fs.mkdirSync(path.dirname(transcript), { recursive: true })
const entries = () => (fs.existsSync(transcript) ? fs.readFileSync(transcript, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

function write(type, message) {
  fs.appendFileSync(transcript, JSON.stringify({ type, uuid: crypto.randomUUID(), sessionId, cwd, timestamp: new Date().toISOString(), message }) + '\n')
}
function turn(text) {
  write('user', { role: 'user', content: text })
  const count = entries().filter((e) => e.type === 'user').length
  const reply = text.includes('問我') ? '要現在開始嗎？' : `這是第 ${count} 則訊息。`
  write('assistant', { id: `m${count}`, role: 'assistant', content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } })
  console.log(reply)
}

console.log(`fake-habitat-agent ${flag('--resume') ? 'resumed' : 'new'}`)
// What follows `--` is the first message; one that only came back has none.
if (args.includes('--')) turn(args.at(-1))
// A message comes in as <vibeflow from="person">, its text, </vibeflow>, one line each.
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim() && !line.includes('vibeflow')) turn(line)
})
