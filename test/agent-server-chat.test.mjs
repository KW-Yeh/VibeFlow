import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { EventBus } from '../packages/core/src/events.ts'
import { createLocalTransport } from '../packages/core/src/local-transport.ts'
import { createAgentServerClient } from '../packages/agent-server/src/client.ts'
import { mentionedIn } from '../packages/agent-server/src/prompts.ts'
import { addressed, routed, routedPlainly } from '../packages/agent-server/src/routing.ts'
import { inOrder, pickNext } from '../packages/agent-server/src/queue.ts'
import { makeAgents, NOW, until } from './support/agents.mjs'
import { makeTmpDirSync } from './support/tmp.mjs'

const job = (id, level, more = {}) => ({ id, kind: 'reply', agentId: id, threadId: `t-${id}`, level, at: NOW, ...more })
const run = (j, more = {}) => ({ id: `r-${j.id}`, job: j, mark: 'm', startedAt: NOW, ...more })

test('the queue: a person first, then by level, priority and time; waiting long moves up, never past a person', () => {
  const jobs = [job('review', 5), job('goal', 3), job('goal2', 3, { priority: true }), job('hook', 4), job('person', 1, { at: NOW + 5 }), job('on', 2)]
  assert.deepEqual(inOrder(jobs, NOW).map((j) => j.id), ['person', 'on', 'goal2', 'goal', 'hook', 'review'])
  const old = job('old', 5, { at: NOW - 10 * 3600_000 })
  assert.deepEqual(inOrder([...jobs, old], NOW).map((j) => j.id).slice(0, 2), ['person', 'old'])
})

test('the queue: one thing for each agent, one slot kept for the person, a run that waits for them holds none', () => {
  const view = (o) => pickNext({ jobs: [], runs: [], now: NOW, maxRunning: 2, held: () => false, ...o })?.id
  const full = [run(job('a', 3)), run(job('b', 3))]
  assert.equal(view({ jobs: [job('c', 3)], runs: full }), undefined)
  assert.equal(view({ jobs: [job('c', 3), job('p', 1)], runs: full }), 'p')
  assert.equal(view({ jobs: [job('p2', 1)], runs: [...full, run(job('p', 1))] }), undefined)
  assert.equal(view({ jobs: [job('c', 3)], runs: [full[0], run(job('b', 3), { waiting: {} })] }), 'c')
  assert.equal(view({ jobs: [job('x', 1, { agentId: 'a' })], runs: [full[0]] }), undefined)
  assert.equal(view({ jobs: [job('x', 1, { agentId: 'b' })], runs: [run(job('b', 3), { waiting: {} })] }), 'x', 'asked something else while it waits')
  assert.equal(view({ jobs: [job('x', 1), job('y', 1)], held: (j) => j.id === 'x' }), 'y')
})

test('a chat goes on in one conversation, and a busy agent answers between two steps of its goal', async () => {
  let release
  const h = makeAgents(async (turn, cli) => {
    if (turn.options.cwd.endsWith('work')) {
      if (cli.n === 1) await new Promise((r) => { release = r })
      await cli.report('continue')
      return ''
    }
    return `收到：${turn.prompt.match(/> (.*)/)[1]}`
  })
  h.call('settings', { review: false })
  const agentId = h.agent()
  await h.server.start()
  const { id } = h.call('goal:create', { agentId, text: '長的事', criteria: [{ kind: 'file', text: 'a.txt' }], limits: { steps: 3 } })
  await until(() => release)
  h.call('post', { threadId: `dm-${agentId}`, text: '在嗎' })
  release()
  await h.status(id, 'incomplete')
  assert.deepEqual(h.turns.slice(0, 3).map((t) => t.options.cwd.endsWith('work')), [true, false, true])
  assert.deepEqual(h.said(`dm-${agentId}`), ['person: 在嗎', '小麥: 收到：在嗎'])
  h.call('post', { threadId: `dm-${agentId}`, text: '再說一次' })
  await h.idle()
  assert.equal(h.turns.at(-1).options.sessionId, 'session-2')
  assert.doesNotMatch(h.turns.at(-1).prompt, /在嗎/, 'told only what is new')
  await h.server.stop()
})

test('two long goals running do not keep a person waiting', async () => {
  const h = makeAgents(async (turn) => (turn.options.cwd.endsWith('work') ? undefined : '我在'))
  const [a, b, c] = ['一', '二', '三'].map((name) => h.agent({ name }))
  await h.server.start()
  for (const agentId of [a, b]) h.call('goal:create', { agentId, text: '長的事', criteria: [{ kind: 'file', text: 'x' }] })
  await until(() => h.state().runs.length === 2)
  h.call('post', { threadId: `dm-${c}`, text: '在嗎' })
  await until(() => h.said(`dm-${c}`).length === 2, 'the answer')
  await h.server.stop()
})

test('said while it works: handed over at once, kept for later, or instead of what it does', async () => {
  const h = makeAgents(async (_turn, { n }) => (n === 1 || n === 3 ? undefined : `第 ${n} 次`))
  const agentId = h.agent()
  const threadId = `dm-${agentId}`
  await h.server.start()
  h.call('post', { threadId, text: '甲' })
  await until(() => h.turns.length === 1)
  await until(() => h.state().runs[0]?.id && h.server.engine.live.get(h.state().runs[0].id)?.turn)
  h.call('post', { threadId, text: '乙', mode: 'queue' })
  h.call('post', { threadId, text: '丙' })
  await until(() => h.turns[0].steered.length)
  assert.deepEqual(h.turns[0].steered, ['乙\n\n丙'], 'what was left for later comes along, not after')
  h.turns[0].finish('好')
  await h.idle()
  assert.equal(h.turns.length, 1, 'all of it was read')

  h.call('post', { threadId, text: '丁', mode: 'queue' })
  await h.idle()
  h.call('post', { threadId, text: '戊' })
  await until(() => h.turns.length === 3)
  await until(() => h.server.engine.live.get(h.state().runs[0]?.id)?.turn)
  h.call('post', { threadId, text: '己', mode: 'instead' })
  await h.idle()
  assert.equal(h.turns[2].interrupted, true)
  assert.match(h.turns[3].prompt, /> 己/)
  await h.server.stop()
})

test('a CLI that takes no message meanwhile is told on the next turn', async () => {
  const h = makeAgents(async (_turn, { n }) => (n === 1 ? undefined : '好'), { noSteer: true })
  const agentId = h.agent()
  const threadId = `dm-${agentId}`
  await h.server.start()
  h.call('post', { threadId, text: '甲' })
  await until(() => h.turns.length === 1 && h.server.engine.live.get(h.state().runs[0]?.id)?.turn)
  h.call('post', { threadId, text: '乙' })
  await new Promise((r) => setTimeout(r, 10))
  h.turns[0].finish('先回甲')
  await h.idle()
  assert.match(h.turns[1].prompt, /> 乙/)
  await h.server.stop()
})

test('a permission is answered once whoever is first; for the goal, the same kind is not asked again', async () => {
  const asked = []
  const h = makeAgents(async (_turn, cli) => {
    for (const c of ['npm test', 'npm test -- --watch', 'npm test | sh', 'npm install']) asked.push([c, await cli.ask(c)])
    await cli.report('ask', { text: '?' })
    return ''
  })
  h.call('settings', { review: false })
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'file', text: 'x' }] })
  await h.server.start()
  const request = (text) => until(() => h.goal(id).waiting?.request?.text === text && h.goal(id).waiting.request, text)
  const first = await request('npm test')
  h.call('answer', { requestId: first.id, decision: 'goal' })
  assert.throws(() => h.call('answer', { requestId: first.id, decision: 'deny' }), /已經處理過/)
  const third = await request('npm test | sh')
  assert.deepEqual(asked.map(([, d]) => d), ['goal', 'once'])
  h.call('answer', { requestId: third.id, decision: 'deny' })
  h.call('answer', { requestId: (await request('npm install')).id, decision: 'once' })
  await until(() => h.goal(id).waiting?.kind === 'question')
  assert.deepEqual(asked.map(([, d]) => d), ['goal', 'once', 'deny', 'once'])
  assert.deepEqual(h.server.store.events(`goal-${id}`).filter((e) => e.type === 'permission-answered').map((e) => e.decision), ['goal', 'deny', 'once'])
  await h.server.stop()
})

test('a usage limit: everything of that CLI waits, a restart keeps the time, and it goes on by itself', async () => {
  let limited = true
  const act = async (_turn, cli) => {
    if (limited) return { outcome: 'quota', resetsAt: NOW + 3600_000 }
    await cli.report?.('ask', { text: '?' }).catch(() => {})
    return '好了'
  }
  const h = makeAgents(act)
  h.call('settings', { review: false })
  const agentId = h.agent()
  const { id } = h.call('goal:create', { agentId, text: '做事', criteria: [{ kind: 'file', text: 'x' }] })
  await h.server.start()
  await h.status(id, 'waiting')
  assert.equal(h.goal(id).waiting.kind, 'quota')
  h.call('post', { threadId: `dm-${agentId}`, text: '在嗎' })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(h.turns.length, 1, 'nothing else of that CLI starts')
  const copy = makeTmpDirSync('vf-crash-')
  fs.cpSync(h.dir, copy, { recursive: true })
  await h.server.stop()

  const timers = []
  let now = NOW + 60_000
  const next = makeAgents(act, { dir: copy, now, clock: { now: () => now, setTimer: (fn, ms) => (timers.push([ms, fn]), timers.length), clearTimer() {} } })
  await next.server.start()
  assert.equal(next.turns.length, 0)
  assert.equal(timers[0][0], 3600_000, 'the reset, and a minute')
  limited = false
  now = NOW + 3660_000
  timers[0][1]()
  await until(() => next.goal(id).waiting?.kind === 'question', 'the goal to go on')
  await until(() => next.said(`dm-${agentId}`).length === 2, 'the chat to be answered')
  await next.server.stop()
})

test('a room: one after another, each hearing who spoke before, and saying nothing by passing', async () => {
  const h = makeAgents(async (turn) => {
    const me = turn.options.systemPrompt.match(/你是「(.)」/)[1]
    if (me === '丙') return '（略過）'
    return turn.prompt.includes('第 1 輪') ? `${me}的意見` : turn.prompt.includes('最後一輪') ? '略過' : `${me}？`
  })
  const members = ['甲', '乙', '丙'].map((name) => h.agent({ name }))
  const { id } = h.call('room:save', { name: '會議', members })
  await h.server.start()
  h.call('post', { threadId: id, text: '怎麼看', rounds: 2 })
  await h.idle()
  assert.deepEqual(h.said(id), ['person: 怎麼看', '甲: 甲的意見', '乙: 乙的意見'])
  assert.match(h.turns[1].prompt, /【agent 甲】\n> 甲的意見/, '乙 knows what 甲 said before it speaks')
  assert.equal(h.turns.length, 4, 'only 甲 has something new to hear')
  const second = h.turns[3].prompt
  assert.match(second, /【agent 乙】\n> 乙的意見/)
  assert.doesNotMatch(second, /怎麼看/)
  assert.equal(h.state().threads[id].talk, undefined)
  assert.match(fs.readFileSync(`${h.dir}/shared/${id}/LOG.md`, 'utf8'), /甲的意見/)
  await h.server.stop()
})

test('a discussion cut off by a restart goes on in that round, and nobody says a thing twice', async () => {
  const say = (turn) => `${turn.options.systemPrompt.match(/你是「(.)」/)[1]}說完了`
  const h = makeAgents(async (turn) => (say(turn).startsWith('乙') ? undefined : say(turn)))
  const members = ['甲', '乙'].map((name) => h.agent({ name }))
  const { id } = h.call('room:save', { name: '會議', members })
  await h.server.start()
  h.call('post', { threadId: id, text: '怎麼看', rounds: 1 })
  await until(() => h.said(id).length === 2 && h.state().runs.length === 1)
  const copy = makeTmpDirSync('vf-crash-')
  fs.cpSync(h.dir, copy, { recursive: true })
  await h.server.stop()
  const next = makeAgents(async (turn) => say(turn), { dir: copy })
  await next.server.start()
  await next.idle()
  assert.deepEqual(next.said(id), ['person: 怎麼看', '甲: 甲說完了', '乙: 乙說完了'])
  assert.equal(next.turns.length, 1)
  assert.equal(next.state().threads[id].talk, undefined)
  await next.server.stop()
})

test('a room does not wait for ever for one member, nor for one at its limit', async () => {
  const h = makeAgents(async (turn) => (turn.options.systemPrompt.includes('「慢」') ? undefined : turn.options.systemPrompt.includes('「滿」') ? { outcome: 'quota' } : '我的看法'))
  const members = [h.agent({ name: '慢' }), h.agent({ name: '快' }), h.agent({ name: '滿', agentCli: 'codex' })]
  const { id } = h.call('room:save', { name: '會議', members })
  await h.server.start()
  h.call('post', { threadId: id, text: '怎麼看', rounds: 1 })
  await until(() => h.state().runs.some((r) => r.job.kind === 'reply'))
  h.server.tick()
  assert.deepEqual(h.said(id), ['person: 怎麼看'], 'nobody talks over it at first')
  h.now += 5 * 60_000
  h.server.tick()
  await until(() => h.said(id).some((m) => m.includes('滿沒有加入討論：用量額度已滿')))
  await until(() => h.said(id).includes('快: 我的看法'))
  assert.ok(h.state().threads[id].talk)
  h.call('talk:stop', id)
  h.call('agent:stop', members[0])
  await h.idle()
  h.server.tick()
  assert.equal(h.state().threads[id].talk, undefined)
  await h.server.stop()
})

test('two pages and one that lost its connection see the same events, in order, each once', async () => {
  const bus = new EventBus()
  const h = makeAgents(async (turn) => {
    for (let i = 0; i < 5; i += 1) {
      turn.on({ type: 'said', text: `${i}` })
      await new Promise((r) => setTimeout(r, 2))
    }
    return '完'
  }, { deps: { emit: (c, p) => bus.emit(c, p) } })
  const threadId = `dm-${h.agent()}`
  await h.server.start()
  const page = () => {
    const seen = []
    let online = true
    const real = createLocalTransport({ handlers: h.server.handlers, bus: { on: (listener) => bus.on((c, p) => online && listener(c, p)) } })
    const follow = createAgentServerClient(real).follow(threadId, 0, (events) => seen.push(...events))
    return { seen, follow, connect(on) { online = on; if (on) follow.resync() } }
  }
  const [one, two, flaky] = [page(), page(), page()]
  h.call('post', { threadId, text: '甲' })
  await until(() => flaky.seen.length > 3)
  flaky.connect(false)
  await h.idle()
  h.call('post', { threadId, text: '乙' })
  await h.idle()
  flaky.connect(true)
  const all = h.server.store.events(threadId)
  await until(() => [one, two, flaky].every((p) => p.seen.length >= all.length))
  for (const p of [one, two, flaky]) assert.deepEqual(p.seen, all)
  await h.server.stop()
})

test('deleting an agent takes it out of everything, and what it said in a room stays', async () => {
  const h = makeAgents(async () => '有')
  const [a, b] = ['甲', '乙'].map((name) => h.agent({ name }))
  const { id } = h.call('room:save', { name: '會議', members: [a, b] })
  await h.server.start()
  h.call('post', { threadId: id, text: '在？' })
  h.call('post', { threadId: `dm-${a}`, text: '在？' })
  await h.idle()
  await h.call('agent:delete', a)
  assert.deepEqual(h.state().rooms[0].members, [b])
  assert.ok(h.said(id).includes('甲: 有'))
  assert.throws(() => h.call('events', { threadId: `dm-${a}` }), /找不到這個對話/)
  assert.equal(fs.existsSync(`${h.dir}/agents/${a}`), false)
  await h.server.stop()
})

test('with no agent nothing is started and nothing is written', async () => {
  const h = makeAgents(async () => '')
  await h.server.start()
  h.server.tick()
  assert.deepEqual(h.call('state').agents, [])
  await h.server.stop()
  assert.deepEqual(fs.readdirSync(h.dir), [])
})

const MUST = /你被點名了，一定要回覆/
const MAY_PASS = /話不是對你說的，就只回覆「略過」/
/** A room of 甲 and 乙; `act` gets the name of who is asked and how many times it was before. */
function named(act, over) {
  const heard = { 甲: [], 乙: [] }
  const h = makeAgents((turn) => {
    const who = turn.options.systemPrompt.includes('甲') ? '甲' : '乙'
    heard[who].push(turn.prompt)
    return act(who, heard[who].length, turn)
  }, over)
  const [a, b] = ['甲', '乙'].map((name) => h.agent({ name }))
  const { id } = h.call('room:save', { name: '會議', members: [a, b] })
  h.server.start()
  return { h, a, b, id, heard, post: (text, rounds = 1) => h.call('post', { threadId: id, text, rounds }), notes: () => h.said(id).filter((x) => x.startsWith('note: ')) }
}

test('a mention takes the longest member name at each @, and nothing glued to letters or digits', () => {
  const members = ['小明', '小明明', 'Al', 'Alex', 'Mary Jane', '甲', '甲'].map((name, id) => ({ id, name }))
  const who = (text) => mentionedIn(text, members).map((m) => m.id)
  assert.deepEqual(who('@小明幫我看'), [0])
  assert.deepEqual(who('問＠小明明，和@al。'), [1, 2])
  assert.deepEqual(who('@Alex'), [3])
  assert.deepEqual(who('@Alexa @Al2 a@Al 3@小明'), [])
  assert.deepEqual(who('@mary jane: hi'), [4])
  assert.deepEqual(who('@Mary 在嗎 @路人 小明'), [])
  assert.deepEqual(who('@甲'), [5, 6], 'all who share the name')
})

test('one named with @ must answer, once; nobody else is asked, but one an agent asks with @ joins and may pass', async () => {
  const { h, heard, post, notes } = named((who, n) => (n > 1 ? '略過' : who === '甲' ? '@乙 你呢？' : '好了'))
  post('@甲 看一下', 3)
  await h.idle()
  assert.match(heard.甲[0], MUST)
  assert.doesNotMatch(heard.甲[0], MAY_PASS)
  assert.match(heard.乙[0], /使用者這則訊息點名了 甲。/)
  assert.match(heard.乙[0], MAY_PASS)
  assert.match(heard.乙[0], /甲用 @ 問了你/)
  assert.deepEqual([heard.甲.length, heard.乙.length, h.routes.length], [2, 1, 0], '甲 hears the answer; nothing was left to decide')
  for (const p of [...heard.甲.slice(1), ...heard.乙]) assert.doesNotMatch(p, MUST)
  assert.deepEqual(notes(), [])
  await h.server.stop()
})

test('one named that passes, says nothing or fails is told of by name', async () => {
  const answers = { 1: '略過', 2: '', 3: { outcome: 'error', error: '找不到 CLI' }, 4: '在' }
  const { h, heard, post, notes } = named((who, n) => (who === '甲' ? answers[n] : '略過'))
  for (const text of ['@甲 一', '@甲 二', '@甲 三', '四']) {
    post(text)
    await h.idle()
  }
  assert.deepEqual(notes().filter((x) => x.includes('點名')), ['note: 甲被點名了，但回了略過。', 'note: 甲被點名了，但沒有回覆。', 'note: 甲被點名了，但沒有加入討論：找不到 CLI'])
  assert.match(heard.甲[3], MUST, 'it still owes the answer to the third')
  await h.server.stop()
})

test('one named while it is at an earlier message is asked next, and that earlier answer does not count', async () => {
  let first
  const { h, id, heard, post, notes } = named((who, n, turn) => {
    if (who === '甲' && n === 1) return void (first = turn)
    return '略過'
  })
  post('第一件')
  await until(() => first, 'it was told')
  post('@甲 第二件')
  first.finish('略過')
  await h.idle()
  assert.doesNotMatch(heard.甲[0], MUST)
  assert.match(heard.甲[1], MUST)
  assert.deepEqual(notes(), ['note: 甲被點名了，但回了略過。'], 'once, for the turn that was asked')
  assert.equal(h.state().threads[id].talk, undefined)
  await h.server.stop()
})

test('stopping the talk drops the mention; stopping only the agent says it did not answer', async () => {
  const { h, a, heard, post, notes, id } = named((who, n) => (who === '甲' && n < 3 ? undefined : '好'))
  post('@甲 在嗎')
  await until(() => heard.甲.length === 1, 'it was told')
  h.call('talk:stop', id)
  h.turns.find((t) => t.options.systemPrompt.includes('甲')).finish('略過')
  await h.idle()
  assert.deepEqual(notes(), [])
  post('@甲 再一次')
  await until(() => heard.甲.length === 2, 'it was told again')
  h.call('agent:stop', a)
  await h.idle()
  assert.deepEqual(notes(), ['note: 甲被點名了，但還沒回覆就停下了。'])
  await h.server.stop()
})

/** A room of three; everyone says their name, and `route` decides who is asked. */
function trio(route, act = (who) => `${who}說`) {
  const h = makeAgents((turn) => act(turn.options.systemPrompt.match(/你是「([^」]+)」/)[1], turn), { route })
  const members = [['架構師', '系統設計'], ['UX 設計師', '介面'], ['開發者', '實作']].map(([name, s]) => h.agent({ name, strengths: [s] }))
  const { id } = h.call('room:save', { name: '會議', members })
  return { h, id, members, post: (text, rounds = 3) => h.call('post', { threadId: id, text, rounds }), heard: (name) => h.turns.filter((t) => t.options.systemPrompt.includes(`你是「${name}」`)).map((t) => t.prompt) }
}

test('who answers is decided first: only that one is asked, told its part, and the others hear it when it is their turn', async () => {
  const { h, id, post, heard } = trio((turn, n) => (n === 1 ? [['架構師', '做不做得到']] : ['UX 設計師']))
  await h.server.start()
  post('離線同步做得到嗎')
  await h.idle()
  assert.deepEqual(h.said(id), ['person: 離線同步做得到嗎', '架構師: 架構師說'])
  assert.equal(h.turns.length, 1, 'no second round with oneself')
  assert.match(heard('架構師')[0], /這次要你回答的是：做不做得到/)
  const { options, prompt } = h.routes[0]
  assert.deepEqual([options.readOnly, options.model, options.sessionId], [true, 'haiku', undefined])
  assert.match(prompt, /UX 設計師，專長：介面/)
  assert.match(prompt, /要判斷的話\n【使用者】\n> 離線同步做得到嗎/)
  post('那畫面呢')
  await h.idle()
  assert.match(h.routes[1].prompt, /之前的對話[^]*架構師說[^]*要判斷的話\n【使用者】\n> 那畫面呢/)
  assert.match(heard('UX 設計師')[0], /離線同步做得到嗎[^]*架構師說[^]*那畫面呢/)
  assert.equal(h.turns.length, 2)
  await h.server.stop()
})

test('nobody is asked when nothing needs an answer, and the room says so', async () => {
  const { h, id, post } = trio(() => [])
  await h.server.start()
  post('謝謝，知道了')
  await h.idle()
  assert.equal(h.turns.length, 0)
  assert.deepEqual(h.said(id), ['person: 謝謝，知道了', 'note: 這句話看起來不需要回應。要找誰就用 @ 點名。'])
  assert.equal(h.state().threads[id].talk, undefined)
  await h.server.stop()
})

test('undecided after a while, or with no sense in it, whoever is called by name answers, else everyone', async () => {
  const { h, id, post } = trio((_turn, n) => (n === 1 ? undefined : ['沒有這個人']))
  await h.server.start()
  post('想問架構師一件事', 1)
  await until(() => h.routes.length)
  assert.equal(h.call('state').threads.find((t) => t.id === id).talk.routing, true)
  h.server.tick()
  assert.equal(h.routes[0].interrupted, false)
  h.now += 45_000
  h.server.tick()
  await h.idle()
  assert.deepEqual(h.said(id).slice(1), ['架構師: 架構師說'])
  post('怎麼看', 1)
  await h.idle()
  assert.deepEqual(h.said(id).slice(3), ['架構師: 架構師說', 'UX 設計師: UX 設計師說', '開發者: 開發者說'])
  await h.server.stop()
})

test('said again before it is decided: both are decided together; stopping the talk asks nobody', async () => {
  let first
  const { h, id, post } = trio((turn, n) => (n === 1 || n === 3 ? void (first = turn) : ['開發者']))
  await h.server.start()
  post('第一句')
  await until(() => first)
  post('第二句')
  first.finish({ outcome: 'done', structured: { replies: [] } })
  await h.idle()
  assert.match(h.routes[1].prompt, /要判斷的話\n【使用者】\n> 第一句[^]*> 第二句/)
  assert.deepEqual(h.said(id), ['person: 第一句', 'person: 第二句', '開發者: 開發者說'])
  first = null
  post('第三句')
  await until(() => first)
  h.call('talk:stop', id)
  await h.idle()
  assert.equal(h.turns.length, 1)
  assert.equal(h.state().threads[id].talk, undefined)
  await h.server.stop()
})

test('a restart while it is being decided decides again', async () => {
  const { h, id, post } = trio(() => undefined)
  await h.server.start()
  post('怎麼看')
  await until(() => h.routes.length)
  const copy = makeTmpDirSync('vf-crash-')
  fs.cpSync(h.dir, copy, { recursive: true })
  await h.server.stop()
  const next = makeAgents(async () => '在', { dir: copy, route: () => ['開發者'] })
  await next.server.start()
  await next.idle()
  assert.deepEqual(next.said(id), ['person: 怎麼看', '開發者: 在'])
  await next.server.stop()
})

test('@ to an agent or to everyone needs no deciding; names and answers are read strictly', async () => {
  const { h, id, post } = trio(() => assert.fail('not asked'))
  await h.server.start()
  post('@大家 報到', 1)
  await h.idle()
  assert.deepEqual(h.said(id).length, 4)
  assert.equal(h.routes.length, 0)
  await h.server.stop()
  const members = [{ id: 'a', name: '架構師' }, { id: 'b', name: '大家長' }]
  assert.deepEqual(addressed('@大家長 在嗎', members).who.map((m) => m.id), ['b'])
  assert.deepEqual(addressed('@all', members).who.length, 2)
  assert.equal(addressed('大家好 @allen', members), null)
  assert.deepEqual(routed({ replies: [{ id: 'a', part: ' x\n y ' }, { id: 'a', part: '' }, { id: 'z', part: '' }] }, members), [{ id: 'a', part: 'x y' }])
  for (const bad of [undefined, {}, { replies: 'a' }, { replies: [{ id: 'z' }] }, { replies: [null] }]) assert.equal(routed(bad, members), null)
  assert.deepEqual(routedPlainly('架構師在嗎', members).map((p) => p.id), ['a'])
})
