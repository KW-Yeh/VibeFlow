import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createAgentPhone } from '../packages/cli/src/agent-phone.ts'
import { defaultCanvasState } from '../packages/core/src/canvas.ts'
import { createGateway, parseCommand } from '../packages/core/src/remote/gateway.ts'
import { createNotifier } from '../packages/core/src/remote/notifier.ts'
import { buildState, hideDetail } from '../packages/core/src/remote/snapshot.ts'
import { makeAgents, NOW, until } from './support/agents.mjs'

/** A phone's gateway over a real Agent Server whose CLI is `act`. */
function withPhone(act) {
  const h = makeAgents(act)
  const phone = createAgentPhone(h.server.handlers, h.dir)
  const source = async () => ({ agents: await phone.view(), board: { backlog: [], in_progress: [], done: [] }, canvas: defaultCanvasState(NOW), progress: () => null, alive: new Set(), projects: [], home: '/home/someone', tasteOf: () => null, now: NOW })
  const gateway = createGateway({ agents: phone, source })
  return Object.assign(h, {
    phone,
    look: async () => buildState(await source()),
    detail: async (item) => hideDetail(await source(), phone.detail(item)),
    do: async (c, allowed) => (await gateway.run(parseCommand(c), allowed)).outcome,
  })
}

test('a goal from the phone: confirm what done means, answer, allow, read the report', async () => {
  let made
  const h = withPhone(async (turn, cli) => {
    if (cli.n === 1) return void (await cli.report('criteria', { criteria: [{ kind: 'file', text: 'a.md' }] })) ?? '草擬好了'
    if (cli.n === 2) return void (await cli.report('ask', { text: '哪一種格式' })) ?? ''
    if (cli.n === 3) {
      made = await cli.ask(`cat ${turn.options.cwd}/x`)
      fs.writeFileSync(path.join(turn.options.cwd, 'a.md'), 'x')
      await cli.report('done', { note: '好了' })
      return '寫好了'
    }
    return ''
  })
  h.call('settings', { review: false })
  const agentId = h.agent()
  await h.server.start()
  const { id } = h.call('goal:create', { agentId, text: '寫報告' })
  const item = `goal:${id}`
  await h.status(id, 'draft')
  let shown = (await h.look()).items[item]
  assert.deepEqual([shown.title, shown.project, shown.state, shown.canStop], ['寫報告', '小麥', 'waiting', true])
  assert.deepEqual(shown.ask.evidence, ['有這個檔案：a.md'])
  const draft = shown.ask.id
  assert.equal((await h.do({ name: 'act', item, ask: draft, action: 'confirm' }, () => false)).error.code, 'BLOCKED', 'a phone that was removed does nothing')
  assert.equal((await h.do({ name: 'act', item, ask: draft, action: 'confirm' })).state, 'done')

  await until(() => h.goal(id).waiting?.kind === 'question')
  shown = (await h.look()).items[item]
  assert.equal(shown.ask.body.text, '哪一種格式')
  assert.equal((await h.do({ name: 'act', item, ask: draft, action: 'confirm' })).error.code, 'STALE_PROMPT')
  assert.equal((await h.do({ name: 'message', item, mode: 'agent', text: 'Markdown' })).state, 'done')

  await until(() => h.goal(id).waiting?.kind === 'permission')
  shown = (await h.look()).items[item]
  assert.equal(shown.ask.body.text.includes(h.dir), false, 'no folder of this computer')
  assert.deepEqual(shown.ask.actions.map((a) => a.id), ['deny', 'allow_goal', 'allow'])
  assert.equal((await h.do({ name: 'act', item, ask: shown.ask.id, action: 'allow' })).state, 'done')
  await h.status(id, 'done')
  assert.equal(made, 'once')

  const state = await h.look()
  assert.equal(state.items[item].state, 'done')
  assert.equal(state.items[item].canStop, undefined)
  assert.deepEqual(state.lists.agents, { chats: ['chat:all', `chat:dm-${agentId}`], goals: [item] })
  const detail = await h.detail({ kind: 'goal', id, title: '' })
  assert.deepEqual(detail.steps, [{ label: '有這個檔案：a.md', state: 'done' }])
  assert.ok(detail.turns.findIndex((t) => t.text === '哪一種格式') < detail.turns.findIndex((t) => t.role === 'user' && t.text === 'Markdown'))
  assert.ok(detail.turns.some((t) => t.text === '哪一種格式'))
  assert.equal(detail.turns.some((t) => t.text === '寫報告'), false, 'the order is the description')
  assert.equal(JSON.stringify([state, detail]).includes(h.dir), false)
  const read = await h.do({ name: 'read', item, what: 'report', seq: 0 })
  assert.match(read.text, /寫報告/)
  assert.equal((await h.do({ name: 'read', item, what: 'spec' })).error.code, 'BAD_COMMAND')
  assert.equal((await h.do({ name: 'stop', item })).error.code, 'ALREADY_SETTLED')
  await h.server.stop()
})

test('a chat from the phone: talk, refuse with a reason, stop; a room says who spoke', async () => {
  const answers = []
  const h = withPhone(async (turn, cli) => {
    if (turn.prompt.includes('危險')) return `被${answers[answers.push(await cli.ask('rm -rf x')) - 1]}`
    if (turn.prompt.includes('很久')) return undefined
    return '在'
  })
  const agentId = h.agent()
  await h.server.start()
  const item = `chat:dm-${agentId}`
  const say = (text, to = item) => h.do({ name: 'message', item: to, mode: 'agent', text })
  assert.equal((await say('在嗎')).note, 'agent 已收到')
  await h.idle()
  assert.deepEqual((await h.detail({ kind: 'chat', id: `dm-${agentId}` })).turns.map((t) => [t.role, t.text]), [['user', '在嗎'], ['agent', '在']])

  await say('做危險的事')
  await until(() => h.state().runs.some((r) => r.waiting))
  const { ask, state } = (await h.look()).items[item]
  assert.equal(state, 'waiting')
  assert.deepEqual(ask.actions.map((a) => a.id), ['deny', 'allow'])
  assert.equal((await h.do({ name: 'act', item, ask: ask.id, action: 'deny', value: '不要刪' })).state, 'done')
  await h.idle()
  assert.deepEqual(answers, ['deny'])
  assert.ok(h.said(`dm-${agentId}`).includes('person: 不要刪'))

  await say('想很久')
  await until(() => h.state().runs.length)
  assert.equal((await h.look()).items[item].canStop, true)
  assert.equal((await h.do({ name: 'stop', item })).state, 'done')
  await h.idle()
  assert.equal((await h.do({ name: 'stop', item })).error.code, 'ALREADY_SETTLED')

  await say('大家好', 'chat:all')
  await h.idle()
  assert.ok((await h.detail({ kind: 'chat', id: 'all' })).turns.some((t) => t.text === '**小麥**\n\n在'))
  assert.equal((await say('x', 'chat:dm-gone')).error.code, 'UNKNOWN_ITEM')
  await h.server.stop()
})

test('without agents, or without the server, the phone shows none; a goal that ends is told once', async () => {
  const h = withPhone(async () => '')
  assert.equal((await h.look()).lists.agents, undefined)
  assert.equal(await createAgentPhone({ 'agentServer:state': () => { throw new Error('no') } }, '/x').view(), null)
  const notifier = createNotifier(0)
  const state = (goal) => ({ items: { 'goal:a': { key: 'goal:a', kind: 'goal', title: '寫報告', line: '完成', state: goal } }, lists: {}, night: { active: false } })
  notifier.look(state('working'), 1)
  assert.deepEqual(notifier.look(state('done'), 2).notices.map((n) => [n.kind, n.title]), [['done', '寫報告']])
  assert.deepEqual(notifier.look(state('done'), 3).notices, [])
  await h.server.stop()
})

test('work split in a room from the phone: all of it is shown, asked to be changed by words, and confirmed once (room-assignments 15)', async () => {
  const part = (title, more = {}) => ({ id: title, agent: '小麥', title, text: `${title}做好了`, criteria: [{ kind: 'judge', text: '看得到' }], after: [], ...more })
  const h = withPhone(async (turn, cli) => {
    if (turn.options.schema?.properties.summary) return { outcome: 'done', text: '', structured: { say: '分好了', summary: '做出購物車', left: [], parts: [part('結帳'), part(turn.prompt.includes('改成說明') ? '說明' : '測試', { after: ['結帳'], criteria: [{ kind: 'command', text: 'node `x`.js' }] })] } }
    return turn.prompt.includes('負責的一項') ? undefined : '好'
  })
  h.agent()
  await h.server.start()
  const item = 'chat:all'
  h.call('assignment:request', { threadId: 'all' })
  await h.idle()
  let shown = (await h.look()).items[item]
  assert.deepEqual([shown.state, shown.line, shown.ask.question], ['waiting', '分工等你確認', '這樣分工可以嗎？'])
  assert.deepEqual(shown.ask.evidence, ['確認後會在電腦上執行：node `x`.js'])
  for (const text of ['做出購物車', '**1. 結帳**', '小麥・等「結帳」完成', '- 看得到']) assert.ok(shown.ask.body.text.includes(text), text)
  assert.deepEqual(shown.ask.actions.map((a) => a.id), ['drop', 'reply', 'confirm'])
  const old = shown.ask.id
  h.call('assignment:request', { threadId: 'all', text: '測試改成說明' })
  await h.idle()
  assert.equal((await h.do({ name: 'act', item, ask: old, action: 'confirm' })).error.code, 'STALE_PROMPT')
  shown = (await h.look()).items[item]
  assert.ok(shown.ask.body.text.includes('說明做好了'))
  assert.equal((await h.do({ name: 'act', item, ask: shown.ask.id, action: 'confirm' })).state, 'done')
  assert.equal((await h.do({ name: 'act', item, ask: shown.ask.id, action: 'confirm' })).error.code, 'ALREADY_SETTLED')
  shown = (await h.look()).items[item]
  assert.deepEqual([shown.ask, shown.line], [undefined, '分工進行中：做出購物車（0／2 項完成）'])
  // The computer tells of it as well, of the whole and not of each part.
  const told = h.emitted.filter(([channel]) => channel === 'agentServer:notify').map(([, n]) => [n.assignment?.threadId, n.title, n.kind, n.reason])
  assert.deepEqual(told, [['all', '做出購物車', 'waiting', '分工好了，等你確認'], ['all', '做出購物車', 'waiting', '分工好了，等你確認']])
  await h.server.stop()
})
