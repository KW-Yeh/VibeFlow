import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { makeAgents, until } from './support/agents.mjs'

const write = (turn, name, text) => fs.writeFileSync(path.join(turn.options.cwd, name), text)
/** What a verifier answers: every condition it is asked about passes unless `failing` names it. */
const verdict = (turn, failing = {}) => ({
  outcome: 'done',
  structured: { results: [...turn.prompt.matchAll(/^- (C\d+)（/gm)].map(([, id]) => ({ id, pass: !failing[id], evidence: failing[id] ?? '有寫到', sameAsBefore: Boolean(failing[id]) })) },
})
const isCheck = (turn) => Boolean(turn.options.schema)
const quiet = async (h) => {
  h.call('settings', { review: false })
}

test('a goal goes through its steps, is checked by all three kinds of condition and ends with a report', async () => {
  const h = makeAgents(async (turn, cli) => {
    if (isCheck(turn)) return verdict(turn)
    if (cli.n === 1) {
      await cli.report('plan', { text: '- 寫檔案' })
      await cli.report('continue', { note: '開始了' })
      return '先寫一半'
    }
    write(turn, 'out.md', '內容')
    await cli.report('done', { note: '寫好了' })
    return '好了'
  })
  await quiet(h)
  const agentId = h.agent()
  const { id } = h.call('goal:create', { agentId, text: '寫一份檔案', criteria: [{ kind: 'file', text: 'out.md' }, { kind: 'command', text: 'node -e "process.exit(0)"' }, { kind: 'judge', text: '內容有寫到重點' }] })
  await h.server.start()
  await h.status(id, 'done')
  const goal = h.goal(id)
  assert.equal(goal.plan, '- 寫檔案')
  assert.deepEqual(goal.results.map((r) => [r.id, r.pass]), [['C1', true], ['C2', true], ['C3', true]])
  assert.equal(goal.used.steps, 2)
  assert.equal(goal.firstPass, true)
  assert.equal(h.turns[1].options.sessionId, 'session-1', 'the second step goes on in the same conversation')
  assert.equal(h.turns[2].options.readOnly, true)
  assert.equal(h.turns[2].options.sessionId, undefined, 'who checks has not seen how it was made')
  const report = h.call('goal:report', id)
  for (const part of ['完成', 'C1 通過', 'C2 通過', 'C3 通過', '有寫到', 'out.md']) assert.ok(report.includes(part), `${part} in the report`)
  await until(() => h.emitted.some(([c, p]) => c === 'agentServer:notify' && p.kind === 'done'), 'the notice')
  await h.server.stop()
})

test('a failed check goes back into the same conversation, and the same failure twice asks the person', async () => {
  let fixes = 0
  const h = makeAgents(async (turn, cli) => {
    if (isCheck(turn)) return verdict(turn, { C1: '少了結論' })
    if (cli.n > 1) fixes += 1
    await cli.report('done')
    return '好了'
  })
  await quiet(h)
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '寫報告', criteria: [{ kind: 'judge', text: '有結論' }] })
  await h.server.start()
  await h.status(id, 'waiting')
  assert.equal(fixes, 1)
  assert.match(h.turns[2].prompt, /少了結論/)
  assert.equal(h.turns[2].options.sessionId, 'session-1')
  assert.equal(h.goal(id).waiting.kind, 'question')
  assert.match(h.goal(id).waiting.reason, /C1 連續兩次/)
  await h.server.stop()
})

test('at a limit the goal is incomplete and says what is missing; with more it goes on from where it was', async () => {
  let enough = false
  const h = makeAgents(async (turn, cli) => {
    if (isCheck(turn)) return verdict(turn)
    if (enough) write(turn, 'a.txt', 'x')
    await cli.report(enough ? 'done' : 'continue')
    return ''
  })
  await quiet(h)
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'file', text: 'a.txt' }], limits: { steps: 2 } })
  await h.server.start()
  await h.status(id, 'incomplete')
  assert.equal(h.goal(id).used.steps, 2)
  assert.match(h.call('goal:report', id), /2 步的上限[\s\S]*C1 還沒檢查/)
  assert.throws(() => h.call('goal:resume', { id }), /先提高上限/)
  enough = true
  h.call('goal:resume', { id, limits: { steps: 5 } })
  await h.status(id, 'done')
  assert.equal(h.turns[2].options.sessionId, 'session-1')
  assert.equal(h.goal(id).used.steps, 3)
  await h.server.stop()
})

test('time spent working is limited, time spent waiting for the person is not', async () => {
  const h = makeAgents(async (turn, cli) => {
    await cli.ask('rm -r build')
    return undefined
  })
  await quiet(h)
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'file', text: 'a.txt' }], limits: { activeMs: 60_000 } })
  await h.server.start()
  await h.status(id, 'waiting')
  h.now += 3600_000
  h.server.tick()
  assert.equal(h.goal(id).status, 'waiting')
  h.call('answer', { requestId: h.goal(id).waiting.request.id, decision: 'once' })
  await h.status(id, 'running')
  h.now += 61_000
  h.server.tick()
  await h.status(id, 'incomplete')
  assert.ok(h.goal(id).used.activeMs < 120_000)
  assert.match(h.goal(id).note ?? h.call('goal:report', id), /實際執行時間/)
  await h.server.stop()
})

test('conditions the agent drafts start nothing until the person confirms them, and only the person can', async () => {
  const h = makeAgents(async (turn, cli) => {
    if (isCheck(turn)) return verdict(turn)
    if (cli.n === 1) {
      await assert.rejects(async () => cli.report('done'), /這一輪不能用/)
      await cli.report('criteria', { criteria: [{ kind: 'judge', text: '寫得清楚' }] })
      return '我的理解是…'
    }
    await assert.rejects(async () => cli.report('criteria', { criteria: [{ kind: 'judge', text: '都可以' }] }), /這一輪不能用/)
    await cli.report('done')
    return ''
  })
  await quiet(h)
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '寫說明' })
  await h.server.start()
  await h.status(id, 'draft')
  await h.idle()
  assert.equal(h.turns.length, 1)
  assert.deepEqual(h.goal(id).criteria, [{ id: 'C1', kind: 'judge', text: '寫得清楚' }])
  h.call('goal:criteria', { id, criteria: [{ kind: 'judge', text: '寫得清楚，而且有例子' }] })
  await h.status(id, 'done')
  assert.match(h.turns[1].prompt, /而且有例子/)
  await assert.rejects(async () => h.call('report', { token: h.turns[1].options.env.VIBEFLOW_AGENT_RUN, kind: 'continue' }), /已經結束/)
  await h.server.stop()
})

test('stopping without a word is asked about once, then left to the person', async () => {
  const h = makeAgents(async () => '嗯')
  await quiet(h)
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'file', text: 'a.txt' }] })
  await h.server.start()
  await h.status(id, 'waiting')
  assert.equal(h.turns.length, 2)
  assert.match(h.turns[1].prompt, /沒有回報狀態/)
  await h.server.stop()
})

test('a question waits for the answer, which starts the next step', async () => {
  const h = makeAgents(async (turn, cli) => {
    if (isCheck(turn)) return verdict(turn)
    await cli.report(cli.n === 1 ? 'ask' : 'done', { text: '要用哪個格式？' })
    return ''
  })
  await quiet(h)
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'judge', text: '好' }] })
  await h.server.start()
  await h.status(id, 'waiting')
  assert.equal(h.goal(id).waiting.reason, '要用哪個格式？')
  h.call('post', { threadId: `goal-${id}`, text: '用 CSV' })
  await h.status(id, 'done')
  assert.match(h.turns[1].prompt, /【使用者】\n> 用 CSV/)
  await h.server.stop()
})

test('an agreed time is waited for, and asking for it again and again ends with the person', async () => {
  const h = makeAgents(async (_turn, cli) => {
    await cli.report('wait', { minutes: 5, text: '等報表產生' })
    return ''
  })
  await quiet(h)
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'file', text: 'a.txt' }] })
  await h.server.start()
  for (let n = 1; n <= 10; n += 1) {
    await until(() => h.goal(id).waiting?.kind === 'time' && h.turns.length === n, `wait ${n}`)
    h.server.tick()
    assert.equal(h.turns.length, n, 'not before its time')
    h.now += 5 * 60_000
    h.server.tick()
  }
  await until(() => h.goal(id).waiting?.kind === 'question', 'the person to be asked')
  await h.server.stop()
})

test('two errors in a row stop the goal; one is tried again', async () => {
  const h = makeAgents(async () => ({ outcome: 'error', error: '壞了' }))
  await quiet(h)
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'file', text: 'a.txt' }] })
  await h.server.start()
  await h.status(id, 'waiting')
  assert.equal(h.turns.length, 2)
  assert.match(h.goal(id).waiting.reason, /連續兩次執行失敗：壞了/)
  await h.server.stop()
})

test('a file condition never looks outside the work folder', async () => {
  const h = makeAgents(async (turn, cli) => {
    fs.writeFileSync(path.join(h.dir, 'outside.txt'), 'x')
    fs.symlinkSync(path.join(h.dir, 'outside.txt'), path.join(turn.options.cwd, 'link.txt'))
    await cli.report('done')
    return ''
  })
  await quiet(h)
  const agentId = h.agent()
  assert.throws(() => h.call('goal:create', { agentId, text: 'x', criteria: [{ kind: 'file', text: '../state.json' }] }), /相對路徑/)
  const { id } = h.call('goal:create', { agentId, text: '做事', criteria: [{ kind: 'file', text: 'link.txt' }], limits: { verifies: 1 } })
  await h.server.start()
  await h.status(id, 'incomplete')
  assert.match(h.goal(id).results[0].evidence, /外面的連結/)
  await h.server.stop()
})

test('stopping and deleting a goal leaves nothing of it running or on the disk', async () => {
  const h = makeAgents(async () => undefined)
  await quiet(h)
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'file', text: 'a.txt' }] })
  await h.server.start()
  await until(() => h.turns.length === 1 && h.state().runs.length)
  h.call('goal:stop', id)
  assert.equal(h.goal(id).status, 'stopped')
  await h.idle()
  assert.equal(h.turns[0].interrupted, true)
  assert.equal(h.goal(id).status, 'stopped')
  await h.call('goal:delete', id)
  assert.equal(h.goal(id), undefined)
  assert.equal(fs.existsSync(path.join(h.dir, 'goals', id)), false)
  assert.equal(fs.existsSync(path.join(h.dir, 'events', `goal-${id}.jsonl`)), false)
  await h.server.stop()
})
