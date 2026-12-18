import test from 'node:test'
import assert from 'node:assert/strict'
import { killPty } from '../packages/core/src/pty-kill.ts'

function fakePty(pid) {
  const calls = []
  const agent = { _getConsoleProcessList: () => Promise.resolve([pid]) }
  return { calls, agent, proc: { pid, _agent: agent, kill: () => calls.push('kill') } }
}

test('on Windows the shell\'s tree ends while its pid is valid, and node-pty\'s late kill of that pid is turned off', async () => {
  const { calls, agent, proc } = fakePty(4321)
  const runs = []
  killPty(proc, 'win32', (cmd, args) => { runs.push([cmd, ...args]); calls.push('taskkill') })
  assert.deepEqual(runs, [['taskkill', '/PID', '4321', '/T', '/F']])
  assert.deepEqual(calls, ['taskkill', 'kill'])
  assert.deepEqual(await agent._getConsoleProcessList(), [])
})

test('elsewhere a pty is only killed', async () => {
  const { calls, agent, proc } = fakePty(4321)
  killPty(proc, 'darwin', () => assert.fail('no taskkill off Windows'))
  assert.deepEqual(calls, ['kill'])
  assert.deepEqual(await agent._getConsoleProcessList(), [4321])
})
