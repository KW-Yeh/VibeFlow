import test from 'node:test'
import assert from 'node:assert/strict'
import { killPty } from '../packages/core/src/pty-kill.ts'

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
