import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { EventEmitter } from 'node:events'
import { TmuxBackend, hasTmux, systemCopyCommand, TMUX_SOCKET } from '../packages/core/src/tmux-backend.ts'

/** A fake `tmux` that keeps its own set of sessions, plus fake attach clients. */
function harness(t, extra = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-tmux-'))
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true, maxRetries: 10 }))
  const sessions = new Set()
  const inMode = new Set()
  const scrolls = new Map()
  const calls = []
  const clients = []
  const run = async (args) => {
    calls.push(args)
    const cmd = args[4] // -L vibeflow -f <conf> <cmd> …
    const rest = args.slice(5)
    const target = () => rest[rest.indexOf('-t') + 1].replace(/^=/, '')
    if (cmd === 'has-session') return { code: sessions.has(target()) ? 0 : 1, stdout: '' }
    if (cmd === 'new-session') {
      sessions.add(rest[rest.indexOf('-s') + 1])
      return { code: 0, stdout: '' }
    }
    if (cmd === 'kill-session') {
      sessions.delete(target())
      for (const c of clients) if (!c.dead) c.exit()
      return { code: 0, stdout: '' }
    }
    if (cmd === 'display-message' && rest.at(-1).includes('#{scroll_position}')) {
      const s = scrolls.get(target().replace(/:$/, ''))
      if (!s) return { code: 1, stdout: '' }
      return { code: 0, stdout: `${s.inMode ? 1 : 0} ${s.inMode ? s.position : ''} ${s.history} ${s.rows}\n` }
    }
    if (cmd === 'display-message' && rest.at(-1).includes('#{pane_width}')) {
      return sessions.has(target().replace(/:$/, '')) ? { code: 0, stdout: '120 40 3 1\n' } : { code: 1, stdout: '' }
    }
    if (cmd === 'capture-pane') return { code: 0, stdout: 'one\n\x1b[1mtwo\x1b[0m\n' }
    if (cmd === 'display-message') {
      return { code: 0, stdout: inMode.has(target().replace(/:$/, '')) ? '1\n' : '0\n' }
    }
    if (cmd === 'list-sessions') return { code: 0, stdout: [...sessions, 'user-own'].join('\n') + '\n' }
    return { code: 0, stdout: '' }
  }
  const attach = (args, cols, rows) => {
    const em = new EventEmitter()
    const client = {
      args,
      cols,
      rows,
      pid: 100 + clients.length,
      dead: false,
      onData: (cb) => em.on('data', cb),
      onExit: (cb) => em.on('exit', cb),
      write: () => {},
      resize: (c, r) => {
        client.cols = c
        client.rows = r
      },
      kill: () => client.exit(),
      exit: () => {
        if (client.dead) return
        client.dead = true
        em.emit('exit', { exitCode: 0 })
      },
      emitData: (d) => em.emit('data', d),
    }
    clients.push(client)
    return client
  }
  const events = []
  const sink = { send: (channel, payload) => events.push([channel, payload]), isDestroyed: () => false }
  const backend = new TmuxBackend(sink, { stateDir, run, attach, copyCommand: null, ...extra })
  return { backend, sessions, inMode, scrolls, calls, clients, events, stateDir }
}

const flush = () => new Promise((r) => setTimeout(r, 10))

test('a start creates the session on the vibeflow socket, logs it, and attaches', async (t) => {
  const { backend, calls, clients, events, stateDir } = harness(t)
  await backend.start('abc12345', { cwd: '/w', command: 'claude --resume x', cols: 120, rows: 40 })
  const create = calls.find((c) => c[4] === 'new-session')
  assert.deepEqual(create.slice(0, 2), ['-L', TMUX_SOCKET])
  assert.equal(create[create.indexOf('-s') + 1], 'vf-abc12345')
  assert.equal(create[create.indexOf('-c') + 1], '/w')
  assert.equal(create[create.indexOf('-x') + 1], '120')
  assert.match(create.at(-1), /-lic '\. .*vf-abc12345\.cmd.*'; code=\$\?; printf %s "\$code" > /)
  assert.equal(fs.readFileSync(path.join(stateDir, 'logs', 'vf-abc12345.cmd'), 'utf8'), 'claude --resume x\n')
  assert.ok(calls.some((c) => c[4] === 'pipe-pane' && c.at(-1).includes('vf-abc12345.log')))
  assert.ok(clients[0].args.includes('attach-session'))
  clients[0].emitData('hi')
  assert.deepEqual(events, [['pty:data', { sessionKey: 'abc12345', data: 'hi' }]])
})

test('a launch command far past tmux\'s message limit reaches tmux as a short pane command', async (t) => {
  const { backend, calls, stateDir } = harness(t)
  const command = `claude ${'規'.repeat(20000)}`
  await backend.start('abc12345', { cwd: '/w', command })
  const create = calls.find((c) => c[4] === 'new-session')
  assert.ok(Buffer.byteLength(create.at(-1)) < 1024)
  assert.equal(fs.readFileSync(path.join(stateDir, 'logs', 'vf-abc12345.cmd'), 'utf8'), `${command}\n`)
})

test('a start without a command re-attaches to a running session instead of restarting it', async (t) => {
  const { backend, calls } = harness(t)
  await backend.start('abc12345', { cwd: '/w', command: 'agent' })
  const result = await backend.start('abc12345', { cwd: '/w' })
  assert.equal(result.attached, true)
  assert.equal(calls.filter((c) => c[4] === 'new-session').length, 1)
  assert.equal(calls.filter((c) => c[4] === 'kill-session').length, 0)
})

test('a replacement keeps the size the frontend last gave its client unless it brings its own', async (t) => {
  const { backend, calls, clients } = harness(t)
  await backend.start('abc12345', { cwd: '/w', command: 'one', cols: 120, rows: 40 })
  backend.resize('abc12345', 130, 50)

  await backend.start('abc12345', { cwd: '/w', command: 'two' })
  const second = calls.filter((c) => c[4] === 'new-session')[1]
  assert.equal(second[second.indexOf('-x') + 1], '130')
  assert.equal(second[second.indexOf('-y') + 1], '50')
  assert.deepEqual([clients[1].cols, clients[1].rows], [130, 50])

  await backend.start('abc12345', { cwd: '/w', command: 'three', cols: 90, rows: 20 })
  assert.deepEqual([clients[2].cols, clients[2].rows], [90, 20])
})

test('a start with nothing to replace uses the default size', async (t) => {
  const { backend, clients } = harness(t)
  await backend.start('abc12345', { cwd: '/w', command: 'x' })
  assert.deepEqual([clients[0].cols, clients[0].rows], [80, 24])
})

test('the session ending reports its exit status; our own detach reports nothing', async (t) => {
  const { backend, clients, events, sessions, stateDir } = harness(t)
  let ended = 0
  await backend.start('k1', { cwd: '/w', command: 'x', onExit: () => ended++ })
  // Re-attaching closes the first client on purpose: no exit event.
  await backend.start('k1', { cwd: '/w', onExit: () => ended++ })
  await flush()
  assert.equal(events.filter(([c]) => c === 'pty:exit').length, 0)
  // The pane's wrapper writes the status, then the session goes away.
  fs.writeFileSync(path.join(stateDir, 'logs', 'vf-k1.status'), '3')
  sessions.delete('vf-k1')
  clients[1].exit()
  await flush()
  assert.deepEqual(events.at(-1), ['pty:exit', { sessionKey: 'k1', exitCode: 3, intentional: false }])
  assert.equal(ended, 1)
})

test('a replaced client\'s last words never reach the frontend', async (t) => {
  const { backend, clients, events } = harness(t)
  await backend.start('k1', { cwd: '/w', command: 'stage one' })
  await backend.start('k1', { cwd: '/w', command: 'stage two' })
  clients[0].emitData('[lost tty]\r\n')
  clients[1].emitData('new')
  assert.deepEqual(events.filter(([c]) => c === 'pty:data').map(([, p]) => p.data), ['new'])
})

test('kill is reported as intentional, and shutdown only detaches', async (t) => {
  const { backend, events, sessions } = harness(t)
  await backend.start('k2', { cwd: '/w', command: 'x' })
  await backend.start('k3', { cwd: '/w', command: 'y' })
  await backend.kill('k2')
  await flush()
  const exit = events.find(([c, p]) => c === 'pty:exit' && p.sessionKey === 'k2')
  assert.equal(exit[1].intentional, true)
  backend.shutdown()
  await flush()
  assert.ok(sessions.has('vf-k3'), 'the agent keeps running after core exits')
  assert.deepEqual(await backend.list(), ['k3'])
})

test('every start points tmux copy-command at the system clipboard, a re-attach included', async (t) => {
  const { backend, calls } = harness(t, { copyCommand: 'pbcopy' })
  await backend.start('abc12345', { cwd: '/w', command: 'agent' })
  await backend.start('abc12345', { cwd: '/w' })
  const sets = calls.filter((c) => c[4] === 'set-option' && c[6] === 'copy-command')
  assert.equal(sets.length, 2)
  assert.deepEqual(sets[0].slice(5), ['-s', 'copy-command', 'pbcopy'])
})

test('no clipboard writer means copy-command is left alone', async (t) => {
  const { backend, calls } = harness(t)
  await backend.start('abc12345', { cwd: '/w', command: 'agent' })
  assert.equal(calls.filter((c) => c[4] === 'set-option' && c[6] === 'copy-command').length, 0)
})

test('tmux is told to pass hyperlinks on before the terminal attaches', async (t) => {
  const { backend, calls } = harness(t)
  await backend.start('abc12345', { cwd: '/w', command: 'agent' })
  await backend.start('abc12345', { cwd: '/w' })
  // A fixed index: a second start replaces it instead of adding another.
  assert.deepEqual(calls.filter((c) => c[4] === 'set-option').map((c) => c.slice(5)), Array(2).fill(['-s', 'terminal-features[99]', 'xterm-256color:hyperlinks']))
})

test('systemCopyCommand picks the platform clipboard writer', () => {
  const none = () => false
  const all = () => true
  assert.equal(systemCopyCommand('darwin', {}, none), 'LC_CTYPE=UTF-8 pbcopy')
  assert.equal(systemCopyCommand('win32', {}, all), null)
  assert.equal(systemCopyCommand('linux', { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }, all), 'wl-copy')
  assert.equal(systemCopyCommand('linux', { DISPLAY: ':0' }, all), 'xclip -selection clipboard')
  assert.equal(systemCopyCommand('linux', { DISPLAY: ':0' }, none), null)
  assert.equal(systemCopyCommand('linux', {}, all), null)
})

test('session names are safe for tmux', (t) => {
  const { backend } = harness(t)
  assert.equal(backend.sessionName('abc12345:tab.2'), 'vf-abc12345_tab_2')
})

test('against a real tmux: the session outlives the backend', { skip: !hasTmux() && 'tmux not installed' }, async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-tmux-real-'))
  const sink = { send() {}, isDestroyed: () => false }
  const key = `test${process.pid}`
  const first = new TmuxBackend(sink, { stateDir })
  t.after(async () => {
    await new TmuxBackend(sink, { stateDir }).kill(key)
    fs.rmSync(stateDir, { recursive: true, force: true, maxRetries: 10 })
  })
  await first.start(key, { cwd: os.tmpdir(), command: 'echo vf-real; sleep 30' })
  first.shutdown()
  const second = new TmuxBackend(sink, { stateDir })
  assert.equal(await second.isAlive(key), true)
  assert.ok((await second.list()).includes(key))
  await second.kill(key)
  assert.equal(await second.isAlive(key), false)
})

test('against a real tmux: a launch command over 16 KB still starts and runs', { skip: !hasTmux() && 'tmux not installed' }, async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-tmux-long-'))
  const sink = { send() {}, isDestroyed: () => false }
  const key = `long${process.pid}`
  const backend = new TmuxBackend(sink, { stateDir })
  t.after(async () => {
    await new TmuxBackend(sink, { stateDir }).kill(key)
    fs.rmSync(stateDir, { recursive: true, force: true, maxRetries: 10 })
  })
  const out = path.join(stateDir, 'out.txt')
  const text = '規'.repeat(8000)
  await backend.start(key, { cwd: os.tmpdir(), command: `printf %s '${text}' > '${out}'; sleep 30` })
  for (let i = 0; i < 100 && !(fs.existsSync(out) && fs.statSync(out).size > 0); i++) await new Promise((r) => setTimeout(r, 50))
  assert.equal(fs.readFileSync(out, 'utf8'), text)
  backend.shutdown()
})

test('the screen is read without attaching or resizing', async (t) => {
  const { backend, sessions, clients, calls } = harness(t)
  sessions.add('vf-abc12345')
  assert.deepEqual(await backend.screen('abc12345'), { cols: 120, rows: 40, data: 'one\r\n\x1b[1mtwo\x1b[0m\x1b[2;4H' })
  assert.equal(clients.length, 0)
  assert.ok(!calls.some((c) => /attach|resize|refresh/.test(c[4])))
  assert.equal(await backend.screen('missing'), null)
})

test('scroll state reads copy-mode from the session pane, and scrolling to bottom cancels it', async (t) => {
  const { backend, inMode, calls } = harness(t)
  inMode.add('vf-abc12345')
  assert.equal(await backend.isScrolledBack('abc12345'), true)
  assert.equal(await backend.isScrolledBack('other'), false)
  await backend.scrollToBottom('abc12345')
  const cancel = calls.find((c) => c[4] === 'send-keys')
  assert.deepEqual(cancel.slice(5), ['-t', '=vf-abc12345:', '-X', 'cancel'])
})

test('scroll state reads the history size and position, and is empty position outside copy-mode', async (t) => {
  const { backend, scrolls } = harness(t)
  scrolls.set('vf-abc12345', { inMode: false, position: 0, history: 300, rows: 40 })
  assert.deepEqual(await backend.scrollState('abc12345'), { inMode: false, history: 300, position: 0, rows: 40 })
  scrolls.set('vf-abc12345', { inMode: true, position: 120, history: 300, rows: 40 })
  assert.deepEqual(await backend.scrollState('abc12345'), { inMode: true, history: 300, position: 120, rows: 40 })
  assert.equal(await backend.scrollState('missing'), null)
})

test('scrolling to a position enters copy-mode and goes to that line; position 0 cancels it', async (t) => {
  const { backend, calls } = harness(t)
  await backend.scrollTo('abc12345', 42.9)
  const [enter, go] = calls.slice(-2)
  assert.deepEqual(enter.slice(4), ['copy-mode', '-t', '=vf-abc12345:'])
  assert.deepEqual(go.slice(4), ['send-keys', '-t', '=vf-abc12345:', '-X', 'goto-line', '42'])
  await backend.scrollTo('abc12345', 0)
  assert.deepEqual(calls.at(-1).slice(4), ['send-keys', '-t', '=vf-abc12345:', '-X', 'cancel'])
})

test('against a real tmux: scrollTo moves the view and scrollState reports it', { skip: !hasTmux() && 'tmux not installed' }, async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-tmux-scroll-'))
  const sink = { send() {}, isDestroyed: () => false }
  const key = `scroll${process.pid}`
  const backend = new TmuxBackend(sink, { stateDir })
  t.after(async () => {
    await new TmuxBackend(sink, { stateDir }).kill(key)
    fs.rmSync(stateDir, { recursive: true, force: true, maxRetries: 10 })
  })
  await backend.start(key, { cwd: os.tmpdir(), command: 'seq 1 300; sleep 30', cols: 80, rows: 20 })
  let live = null
  for (let i = 0; i < 50 && !(live && live.history > 100); i++) {
    await new Promise((r) => setTimeout(r, 100))
    live = await backend.scrollState(key)
  }
  assert.ok(live && live.history > 100, 'the output is in tmux history')
  assert.equal(live.inMode, false)
  await backend.scrollTo(key, 50)
  const scrolled = await backend.scrollState(key)
  assert.equal(scrolled.inMode, true)
  assert.equal(scrolled.position, 50)
  await backend.scrollTo(key, 0)
  assert.equal((await backend.scrollState(key)).inMode, false)
})
