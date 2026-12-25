import test from 'node:test'
import assert from 'node:assert/strict'
import * as nodePty from 'node-pty'
import { consoleProcesses, killPty, killStartingPty } from '../packages/core/src/pty-kill.ts'

function fakePty(pid) {
  const calls = []
  const agent = { _getConsoleProcessList: () => Promise.resolve([pid]) }
  return { calls, agent, proc: { pid, _agent: agent, kill: () => calls.push('kill') } }
}

test('on Windows a pty is killed without node-pty\'s late kill of the shell\'s old pid', async () => {
  const { calls, agent, proc } = fakePty(4321)
  killPty(proc, 'win32')
  assert.deepEqual(calls, ['kill'])
  assert.deepEqual(await agent._getConsoleProcessList(), [])
})

test('elsewhere a pty is only killed', async () => {
  const { calls, agent, proc } = fakePty(4321)
  killPty(proc, 'darwin')
  assert.deepEqual(calls, ['kill'])
  assert.deepEqual(await agent._getConsoleProcessList(), [4321])
})

test('the processes on a console leave out the one that asks', { skip: process.platform !== 'win32' && 'ConPTY is Windows only' }, async (t) => {
  const proc = nodePty.spawn('cmd.exe', [], { cols: 80, rows: 24 })
  proc.onData(() => {})
  t.after(() => killPty(proc))
  let found = []
  for (let attempt = 0; attempt < 20 && !found.length; attempt++) found = await consoleProcesses(proc.pid)
  assert.deepEqual(found, [proc.pid])
})

function fakeProcesses(calls, answers, isAlive = () => false) {
  return {
    async attached(pid) { calls.push(`ask ${pid}`); return answers.shift() },
    isAlive,
    end: (pid) => calls.push(`end ${pid}`),
  }
}

test('on Windows a pty that is still starting is closed once its shell and launcher are attached', async () => {
  const { calls, agent, proc } = fakePty(4321)
  await killStartingPty(proc, 'win32', fakeProcesses(calls, [[], [4321], [4321, 5000]]))
  assert.deepEqual(calls, ['ask 4321', 'ask 4321', 'ask 4321', 'kill'])
  assert.deepEqual(await agent._getConsoleProcessList(), [])
})

test('only a process that never ended after the console closed is ended, not one whose pid came back', async () => {
  const { calls, proc } = fakePty(4321)
  const looks = []
  const isAlive = (pid) => { looks.push(pid); return pid === 5000 || looks.filter((p) => p === pid).length > 1 }
  await killStartingPty(proc, 'win32', fakeProcesses(calls, [[4321, 5000]], isAlive))
  assert.deepEqual(calls, ['ask 4321', 'kill', 'end 5000'])
})

test('on Windows a starting pty whose shell already exited is not waited for', async () => {
  const { calls, agent, proc } = fakePty(4321)
  agent.exitCode = 0
  await killStartingPty(proc, 'win32', fakeProcesses(calls, []))
  assert.deepEqual(calls, ['kill'])
})

test('elsewhere a pty that is still starting is only killed', async () => {
  const { calls, proc } = fakePty(4321)
  await killStartingPty(proc, 'darwin', fakeProcesses(calls, []))
  assert.deepEqual(calls, ['kill'])
})
