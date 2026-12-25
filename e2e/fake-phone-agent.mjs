// The fake agent for e2e/mobile.e2e.mjs. Like Claude Code it writes a
// transcript, runs the hooks VibeFlow gave it in --settings, draws a permission
// dialog and waits for a key, then takes pasted messages. What it was sent goes
// to FAKE_AGENT_LOG, one JSON line each.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const flag = (name) => args[args.indexOf(name) + 1]
const session = args.includes('--session-id') ? flag('--session-id') : flag('--resume')
const settings = JSON.parse(flag('--settings'))
const cwd = process.cwd()
const transcript = path.join(process.env.HOME, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
fs.mkdirSync(path.dirname(transcript), { recursive: true })

const log = (what) => fs.appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify(what)}\n`)
let n = 0
const line = (type, message) => fs.appendFileSync(transcript, `${JSON.stringify({ type, uuid: `${session}-${n += 1}`, sessionId: session, cwd, timestamp: new Date().toISOString(), message })}\n`)
const says = (text, stop_reason = 'end_turn') => line('assistant', { id: `m${n}`, role: 'assistant', content: [{ type: 'text', text }], stop_reason, usage: { input_tokens: 10, output_tokens: 5 } })
/** Returns what the hooks told the agent: messages left in the card's inbox. */
function hook(event, extra) {
  let told = ''
  for (const { hooks } of settings.hooks[event]) {
    for (const { command } of hooks) {
      const { stdout } = spawnSync('bash', ['-c', command], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, session_id: session, cwd, ...extra }) })
      if (!stdout?.startsWith('{')) continue
      const answer = JSON.parse(stdout)
      told += answer.reason ?? answer.hookSpecificOutput?.additionalContext ?? ''
    }
  }
  return told
}

/** A turn's end: a message that came meanwhile starts the next one. */
function stop() {
  const told = hook('Stop')
  if (told) take(told)
}

function take(text) {
  log({ message: text })
  line('user', { role: 'user', content: text })
  says('Understood.')
  console.log('Understood.')
  stop()
}

const COMMAND = ['npm run export -- --all', ...Array.from({ length: 40 }, (_, i) => `echo step-${i + 1}`), 'echo the-last-line'].join('\n')
let asking = false
function ask() {
  asking = true
  console.log('Do you want to proceed?\r\n> 1. Yes\r\n  2. No')
  hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: COMMAND, description: 'Export everything' } })
}

process.stdin.setRawMode?.(true)
process.stdin.resume()
process.stdout.on('resize', () => log({ resize: [process.stdout.columns, process.stdout.rows] }))
hook('SessionStart')
hook('UserPromptSubmit', { prompt: 'the card' })
console.log('fake-phone-agent ready')
line('user', { role: 'user', content: 'the card' })
says('I will run the export.', 'tool_use')
ask()

let typed = ''
process.stdin.on('data', (chunk) => {
  const data = chunk.toString('utf8')
  if (asking) {
    if (data !== '\r' && data !== '\x1b') return
    asking = false
    log({ answered: data === '\r' ? 'enter' : 'esc' })
    says('Exported.')
    console.log('Exported.')
    return stop()
  }
  typed += data
  if (!typed.endsWith('\r')) return
  const text = typed.replace(/\x1b\[20[01]~/g, '').trim()
  typed = ''
  if (!text) return
  take(text + hook('UserPromptSubmit', { prompt: text }))
})
