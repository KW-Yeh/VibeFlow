import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { clashes, inPlaceOf, leadOf, partState, readSplit, ready } from '../packages/agent-server/src/assignments.ts'
import { assigningMethod } from '../packages/core/src/roles.ts'
import { makeAgents, until } from './support/agents.mjs'
import { makeTmpDirSync } from './support/tmp.mjs'

const judge = (text) => [{ kind: 'judge', text }]
const part = (agent, title, more = {}) => ({ id: title, agent, title, text: `${title}做好了`, criteria: judge(`${title}看得到`), after: [], ...more })
const split = (...parts) => ({ summary: '做出購物車', parts, left: [] })

/** A folder with a Git project `shop` in it. */
function projects() {
  const folder = makeTmpDirSync('vf-projects-')
  for (const name of ['shop', 'blog']) execFileSync('git', ['init', '-q', path.join(folder, name)])
  return folder
}

/** A factory whose orders are ended by the test. */
function factory() {
  const orders = new Map()
  return {
    orders,
    submit: async ({ origin, text, projectPath }) => {
      orders.set(origin, { id: `f${orders.size + 1}`, title: text.split('\n')[0], projectPath, items: [] })
      return orders.get(origin)
    },
    find: (origin) => orders.get(origin) ?? null,
    result: () => '結果：做好了',
    end(title, outcome = 'done') { [...orders.values()].find((o) => o.title === title).outcome = outcome },
  }
}

const passed = (turn) => ({ outcome: 'done', text: '', structured: { results: [...turn.prompt.matchAll(/^- (C\d+)/gm)].map((m) => ({ id: m[1], pass: true, evidence: '有', sameAsBefore: false })) } })
const isSplit = (turn) => /vf-agent assign --file|分好的項目|現在由你把它拆成項目/.test(turn.prompt) && !/由你寫總結/.test(turn.prompt)
const isClose = (turn) => /由你寫總結/.test(turn.prompt)

/** A room of a product owner and two who work; `o.split` is what comes of a split, `o.step(turn, x)` a step. */
async function room(t, o = {}) {
  const folder = projects()
  const f = factory()
  const h = makeAgents(async (turn, x) => {
    if (turn.options.schema?.properties.results) return passed(turn)
    if (turn.options.schema?.properties.proposals) return { outcome: 'done', text: '', structured: { proposals: [] } }
    if (isClose(turn)) return o.close ? o.close(turn, x) : turn.options.schema ? { outcome: 'done', text: '', structured: { say: '都做完了', summary: '', parts: [], left: [] } } : '總結：都做完了'
    if (isSplit(turn) && (turn.options.schema || /使用者要把談好的事|被負責人退回/.test(turn.prompt))) return o.split(turn, x)
    if (/交給你|目前資料夾就是這個目標/.test(turn.prompt)) return o.step ? o.step(turn, x) : (await x.report('done', { note: '做好了' }), '做好了')
    return o.reply ? o.reply(turn, x) : '好'
  }, { ...o.over, deps: { factory: f, assigning: () => '## 方法\n只分能單獨交付的。', ...o.over?.deps } })
  t.after(() => h.server.stop())
  await h.server.start()
  const ids = {
    po: o.noPo ? null : h.agent({ name: '阿產', role: 'po', strengths: ['拆解工作'] }),
    work: h.agent({ name: '小工', projectPath: folder, strengths: ['實作'] }),
    test: h.agent({ name: '小測', projectPath: folder, strengths: ['測試'] }),
  }
  await until(() => h.call('state').agents.length >= 2)
  const id = h.call('room:save', { name: '開發', members: Object.values(ids).filter(Boolean) }).id
  h.call('settings', { review: false, maxRunning: 4 })
  const s = {
    h, f, folder, id, ids,
    latest: () => h.state().assignments.at(-1),
    view: (aid = s.latest().id) => h.call('state').assignments.find((a) => a.id === aid),
    states: (aid) => Object.fromEntries(s.view(aid).parts.map((p) => [p.title, p.state])),
    request: async (text) => {
      h.call('assignment:request', { threadId: id, ...(text ? { text } : {}) })
      await h.idle()
      return s.latest()
    },
    confirm: (a = s.latest()) => h.call('assignment:confirm', { id: a.id, revision: a.revision }),
    goalOf: (title) => h.goal(s.latest().parts.find((p) => p.title === title)?.goalId),
  }
  return s
}
const handIn = (...parts) => async (_turn, { report }) => {
  await report('assign', { split: split(...parts) })
  return '分好了，看一下。'
}

// ---------------------------------------------------------------- what can be used

const members = [{ id: 'a1', name: '小工', projectPath: '/w' }, { id: 'a2', name: '小測' }]
const inW = (folder, given) => (given.startsWith('..') ? (() => { throw new Error(`${given} 不在 ${folder} 裡`) })() : path.posix.join(folder, given))

test('a split names every problem at once: owner, project, order, conditions (room-assignments 3)', () => {
  assert.throws(() => readSplit(split(part('路人', '一'), part('小工', '二', { criteria: [] }), part('小工', '三', { project: '../x' }), part('小測', '四', { project: 'shop' }), part('小測', '五', { after: ['九'] })), members, inW), (err) => {
    for (const why of ['「路人」不是這裡的成員', '「二」：要有 1 到 6 個完成條件', '../x 不在 /w 裡', '小測沒有可以使用的資料夾', '「九」不是這次的項目']) assert.match(err.message, new RegExp(why.replace(/[./]/g, '\\$&')))
    return true
  })
  assert.throws(() => readSplit(split(part('小工', '一', { after: ['三'] }), part('小工', '二', { after: ['一'] }), part('小工', '三', { after: ['二'] })), members, inW), /繞成一圈/)
  assert.throws(() => readSplit(split(part('小工', '一', { after: ['一'] })), members, inW), /不能等它自己/)
  assert.throws(() => readSplit(split(...Array.from({ length: 9 }, (_, i) => part('小工', `第${i}`))), members, inW), /1 到 8 項/)
  assert.throws(() => readSplit(split(), members, inW), /1 到 8 項/)
  assert.throws(() => readSplit(split(part('小工', '一', { criteria: [{ kind: 'orders', text: 'x' }] })), members, inW), /kind/)
})

test('a split is numbered anew, and the conditions of code go into words for the factory', () => {
  const made = readSplit({ ...split(part('@小工', '改', { project: 'shop', criteria: [{ kind: 'command', text: 'npm test' }] }), part('a2', '測', { after: ['改'], criteria: [{ kind: 'command', text: 'node x.js' }] })), left: [{ agent: '小工', why: '有事做' }, { agent: '不在', why: '' }] }, members, inW)
  assert.deepEqual(made.parts.map((p) => [p.id, p.agentId, p.projectPath, p.after, p.criteria]), [
    ['P1', 'a1', '/w/shop', [], [{ id: 'C1', kind: 'judge', text: '指令「npm test」成功' }]],
    ['P2', 'a2', undefined, ['P1'], [{ id: 'C1', kind: 'command', text: 'node x.js' }]],
  ])
  assert.deepEqual(made.left, [])
})

test('who splits: the one set to, the product owner by role or by its first name, else nobody', () => {
  const po = { id: 'p', name: '阿產', role: 'po' }
  const named = { id: 'n', name: '產品負責人' }
  const other = { id: 'o', name: '小工' }
  assert.equal(leadOf([other, named, po], undefined), 'p')
  assert.equal(leadOf([other, named], undefined), 'n')
  assert.equal(leadOf([other, po], 'o'), 'o')
  assert.equal(leadOf([other, po], 'gone'), 'p')
  assert.equal(leadOf([other], undefined), null)
})

const P = (id, more = {}) => ({ id, agentId: 'a', title: id, text: '', criteria: [], after: [], ...more })
test('a part waits for the ones before it, is stuck behind one that failed, and may be started anyway', () => {
  const goals = { g1: { id: 'g1', status: 'running' } }
  const goalOf = (id) => goals[id]
  const a = { status: 'running', parts: [P('P1', { goalId: 'g1' }), P('P2', { after: ['P1'] }), P('P3', { after: ['P2'] }), P('P4')] }
  const states = () => a.parts.map((p) => partState(a, p, goalOf).state)
  assert.deepEqual(states(), ['going', 'waiting', 'waiting', 'going'])
  assert.deepEqual(ready(a, goalOf).map((p) => p.id), ['P4'])
  goals.g1.status = 'incomplete'
  assert.deepEqual(states().slice(0, 3), ['incomplete', 'blocked', 'blocked'])
  a.parts[1].early = true
  assert.deepEqual(ready(a, goalOf).map((p) => p.id), ['P2', 'P4'])
  delete a.parts[1].early
  a.parts[0].cancelled = true
  assert.deepEqual(ready(a, goalOf).map((p) => p.id), ['P2', 'P4'], 'nothing waits for one that was cancelled')
  delete a.parts[0].cancelled
  delete goals.g1
  a.parts[0].over = 'done'
  assert.deepEqual(ready(a, goalOf).map((p) => p.id), ['P2', 'P4'], 'what it ended as outlives its goal')
})

test('parts of one project clash unless one waits for the other, directly or not', () => {
  const at = { projectPath: '/w/shop' }
  assert.deepEqual(clashes([P('P1', at), P('P2', at), P('P3', { projectPath: '/w/blog' })]), [{ projectPath: '/w/shop', parts: ['P1', 'P2'] }])
  assert.deepEqual(clashes([P('P1', at), P('P2', { after: ['P1'] }), P('P3', { ...at, after: ['P2'] })]), [])
})

test('parts that take the place of one given back are waited for instead of it', () => {
  const next = inPlaceOf([P('P1'), P('P2', { after: ['P1'], returned: '不會' }), P('P3', { after: ['P2'] })], 'P2', [P('P1'), P('P2', { after: ['P1'] })])
  assert.deepEqual(next.map((p) => [p.id, p.after, p.cancelled ?? false]), [['P1', [], false], ['P2', ['P1'], true], ['P3', ['P4', 'P5'], false], ['P4', ['P1'], false], ['P5', ['P1', 'P4'], false]])
})

// ---------------------------------------------------------------- who splits, and when

test('「就這樣做」 and the button both have the product owner hand in one card; nothing starts before it is confirmed (1)', async (t) => {
  const s = await room(t, { split: handIn(part('小工', '結帳'), part('小測', '測試計畫')), over: { route: (turn) => (/就這樣做/.test(turn.prompt) ? 'start' : ['小工']) } })
  s.h.call('post', { threadId: s.id, text: '購物車要記住內容' })
  await s.h.idle()
  assert.equal(s.h.state().assignments.length, 0)
  s.h.call('post', { threadId: s.id, text: '就這樣做' })
  await until(() => s.h.state().assignments.length === 1)
  await s.h.idle()
  const a = s.latest()
  assert.equal(a.by, s.ids.po)
  assert.equal(a.status, 'draft')
  assert.equal(s.h.state().goals.length, 0)
  const turn = s.h.turns.at(-1)
  assert.match(turn.prompt, /購物車要記住內容/, 'it read the whole talk, not only the last words')
  assert.match(turn.prompt, /小工，專長：實作。可以改 .*專案：blog、shop|小工，專長：實作。可以改 .*專案：shop、blog/)
  assert.match(turn.prompt, /只分能單獨交付的/)
  assert.equal(s.h.said(s.id).at(-1), '阿產: 分好了，看一下。')

  const again = await s.request()
  assert.notEqual(again.id, a.id)
  assert.equal(s.view(a.id).status, 'replaced')
  assert.match(s.h.turns.at(-1).prompt, /還沒確認的分工[\s\S]*結帳/, 'it is told of the card that is there')
  assert.equal(s.h.call('events', { threadId: s.id }).events.filter((e) => e.type === 'assignment' && e.status === 'draft').length, 2)
})

test('whoever the room is set to splits instead; the setting goes with them (1)', async (t) => {
  const s = await room(t, { split: handIn(part('小工', '結帳')) })
  s.h.call('room:lead', { threadId: s.id, agentId: s.ids.test })
  assert.deepEqual(s.h.call('state').threads.find((x) => x.id === s.id).lead, { agentId: s.ids.test, set: true })
  assert.equal((await s.request()).by, s.ids.test)
  s.h.call('room:save', { id: s.id, name: '開發', members: [s.ids.po, s.ids.work] })
  assert.deepEqual(s.h.call('state').threads.find((x) => x.id === s.id).lead, { agentId: s.ids.po, set: false })
  assert.throws(() => s.h.call('room:lead', { threadId: s.id, agentId: s.ids.test }), /不在這個聊天室/)
  s.h.call('room:lead', { threadId: 'all', agentId: s.ids.work })
  assert.equal(s.h.call('state').threads.find((x) => x.id === 'all').lead.agentId, s.ids.work)
})

test('without a product owner VibeFlow splits, tries again when it cannot be used, and says so (1, 3)', async (t) => {
  let tries = 0
  const s = await room(t, { noPo: true, split: (turn) => {
    tries += 1
    assert.ok(turn.options.readOnly)
    if (tries === 2) assert.match(turn.prompt, /「路人」不是這裡的成員/)
    return { outcome: 'done', text: '', structured: { say: '分成一項', ...split(part(tries === 1 ? '路人' : '小工', '結帳', { project: '' })) } }
  } })
  const a = await s.request()
  assert.equal(tries, 2)
  assert.equal(a.by, 'vibeflow')
  assert.equal(s.h.said(s.id).at(-1), 'note: 分成一項')
  assert.equal(s.h.call('state').threads.find((x) => x.id === s.id).talk, undefined)
})

test('VibeFlow gives up after three tries and says what is wrong', async (t) => {
  const s = await room(t, { noPo: true, split: () => ({ outcome: 'done', text: '', structured: { say: '', ...split(part('路人', '結帳')) } }) })
  await s.request()
  assert.equal(s.h.turns.length, 3)
  assert.equal(s.h.state().assignments.length, 0)
  assert.match(s.h.said(s.id).at(-1), /試了 3 次[\s\S]*路人/)
})

test('something open is asked about instead of split (2)', async (t) => {
  const s = await room(t, { split: () => '折扣碼要不要做？請使用者決定。' })
  await s.request()
  assert.equal(s.h.state().assignments.length, 0)
  assert.equal(s.h.said(s.id).at(-1), '阿產: 折扣碼要不要做？請使用者決定。')
})

test('a split that cannot be used is sent back in the same turn and never shown (3)', async (t) => {
  const seen = []
  const s = await room(t, { split: async (_turn, { report }) => {
    for (const p of [part('路人', '結帳'), part('小工', '結帳', { project: '../..' }), part('小工', '結帳', { criteria: [] })]) await report('assign', { split: split(p) }).catch((err) => seen.push(err))
    await report('assign', { split: split(part('小工', '結帳')) }).catch((err) => seen.push(err))
    return '我分不出來，因為不知道誰負責。'
  } })
  await s.request()
  assert.deepEqual(seen.map((e) => e.code), ['INVALID_SPLIT', 'INVALID_SPLIT', 'INVALID_SPLIT', 'TOO_MANY'])
  assert.match(seen[2].message, /不要再試/)
  assert.equal(s.h.state().assignments.length, 0)
})

test('handed in twice in one turn it stays one card', async (t) => {
  const s = await room(t, { split: async (_turn, { report }) => {
    await report('assign', { split: split(part('小工', '舊')) })
    await report('assign', { split: split(part('小工', '新')) })
    return '好'
  } })
  const a = await s.request()
  assert.equal(s.h.state().assignments.length, 1)
  assert.deepEqual([a.revision, a.parts[0].title], [2, '新'])
})

test('only the person has work handed out: not another agent, a webhook, or an agent that was not asked (4)', async (t) => {
  const tried = []
  const s = await room(t, {
    split: handIn(part('小工', '結帳')),
    reply: async (turn, { report }) => {
      tried.push([/vf-agent assign/.test(turn.prompt), await report('assign', { split: split(part('小工', '偷跑')) }).then(() => 'ok', (err) => err.code)])
      return /問問阿產/.test(turn.prompt) ? '@阿產 你分一下' : '好'
    },
    over: { route: () => ['小工'] },
  })
  s.h.call('post', { threadId: s.id, text: '問問阿產' })
  await s.h.idle()
  // 小工 was asked, then 阿產 by 小工: it splits work here, and the person's words are what it answers to.
  assert.deepEqual(tried[0], [false, 'NOT_ALLOWED'])
  const hook = s.h.call('hook:create', { name: 'x', action: { kind: 'say', threadId: s.id, text: '就這樣做 @阿產' } })
  const before = s.h.state().assignments.length
  tried.length = 0
  s.h.server.hook(hook.id, hook.secret, '{}')
  await s.h.idle()
  assert.ok(tried.length)
  assert.ok(tried.every(([, code]) => code === 'NOT_ALLOWED'), JSON.stringify(tried))
  assert.equal(s.h.state().assignments.length, before)
})

test('one agent named with @ may split, and one alone with its person splits for itself (1)', async (t) => {
  let guide = ''
  const s = await room(t, { split: handIn(part('小工', '結帳')), reply: async (turn, { report }) => {
    if (!/分一下/.test(turn.prompt)) return '好'
    guide = (await report('assign')).note
    await report('assign', { split: split(part('小工', '結帳')) })
    return '分好了'
  } })
  s.h.call('post', { threadId: s.id, text: '@小工 你來分一下' })
  await s.h.idle()
  assert.equal(s.latest().by, s.ids.work)
  assert.match(guide, /只分能單獨交付的[\s\S]*可以負責的人[\s\S]*vf-agent assign --file/)
  s.h.call('assignment:request', { threadId: `dm-${s.ids.work}` })
  await s.h.idle()
  assert.deepEqual([s.latest().by, s.latest().threadId, s.latest().status], [s.ids.work, `dm-${s.ids.work}`, 'draft'])
  assert.equal(s.h.state().assignments.filter((a) => a.status === 'draft').length, 2, 'each conversation has its own')
})

// ---------------------------------------------------------------- the card

test('the person changes owner, words, conditions and order, drops a part, and that is what starts (5)', async (t) => {
  const s = await room(t, { split: handIn(part('小工', '結帳'), part('小工', '多的'), part('小測', '測試')), step: () => {} })
  const a = await s.request()
  const [one, , three] = a.parts
  const parts = [{ ...one, agentId: s.ids.test, title: '結帳頁', criteria: judge('看得到總額') }, { ...three, after: [one.id] }]
  const { revision } = s.h.call('assignment:update', { id: a.id, revision: 1, summary: '改過的', parts })
  assert.equal(revision, 2)
  assert.throws(() => s.h.call('assignment:update', { id: a.id, revision: 2, summary: 'x', parts: [{ ...one, agentId: 'nobody' }] }), (e) => e.code === 'INVALID_REQUEST' && /不是這裡的成員/.test(e.message))
  assert.throws(() => s.h.call('assignment:confirm', { id: a.id, revision: 1 }), (e) => e.code === 'CHANGED')
  s.h.call('assignment:confirm', { id: a.id, revision: 2 })
  assert.throws(() => s.h.call('assignment:confirm', { id: a.id, revision: 2 }), (e) => e.code === 'ALREADY_SETTLED')
  assert.deepEqual(s.states(), { 結帳頁: 'going', 測試: 'waiting' })
  const goal = s.goalOf('結帳頁')
  assert.equal(goal.agentId, s.ids.test)
  assert.deepEqual(goal.criteria.map((c) => c.text), ['看得到總額'])
  assert.match(goal.text, /改過的[\s\S]*結帳做好了[\s\S]*小測：測試/)
  assert.equal(s.h.state().goals.length, 1)
})

test('a member who left since keeps a card from being confirmed until it is someone else\'s', async (t) => {
  const s = await room(t, { split: handIn(part('小測', '測試')) })
  const a = await s.request()
  s.h.call('room:save', { id: s.id, name: '開發', members: [s.ids.po, s.ids.work] })
  assert.throws(() => s.confirm(a), /沒有負責人/)
  assert.equal(s.h.state().goals.length, 0)
})

test('wherever VibeFlow is killed while a split is confirmed, each part has one goal and each order is there once (8)', async (t) => {
  const real = fs.renameSync
  let kills = 0
  for (let at = 1; at < 40; at += 1) {
    const s = await room(t, {
      split: handIn(part('小工', '結帳', { project: 'shop' }), part('小測', '測試計畫')),
      step: async (turn, { report }) => {
        if (/負責的一項：結帳/.test(turn.prompt)) await report('handoff', { text: '結帳工作單', project: 'shop' }).catch(() => {})
        else await report('done', { note: 'ok' }).catch(() => {})
        return '好'
      },
    })
    const a = await s.request()
    let left = at
    let killed = false
    fs.renameSync = (from, to) => {
      if (String(to) === path.join(s.h.dir, 'state.json') && (killed || --left === 0)) {
        killed = true
        throw new Error('killed')
      }
      return real(from, to)
    }
    try {
      s.confirm(a)
      await until(() => killed || s.f.orders.size, 'the order').catch(() => {})
      await new Promise((r) => setTimeout(r, 15))
    } catch {
      // That was the write it was killed at.
    } finally {
      fs.renameSync = real
    }
    await s.h.server.stop().catch(() => {})
    if (!killed) break
    kills += 1
    const next = makeAgents(async (turn, { report }) => {
      if (turn.options.schema) return passed(turn)
      if (/由你寫總結/.test(turn.prompt)) return '好'
      if (!turn.options.cwd.includes(next.state().goals.find((g) => g.title === '結帳').id)) await report('done', { note: 'ok' }).catch(() => {})
      else await report('handoff', { text: '結帳工作單', project: 'shop' }).catch(() => {})
      return '好'
    }, { dir: s.h.dir, deps: { factory: s.f } })
    await next.server.start()
    const now = () => next.state().assignments.at(-1)
    if (now().status === 'draft') next.call('assignment:confirm', { id: now().id, revision: now().revision })
    await until(() => s.f.orders.size && next.state().effects[0]?.status === 'submitted', `the order after kill ${at}`)
    assert.equal(next.state().goals.length, 2, `killed at write ${at}`)
    assert.deepEqual(now().parts.map((p) => next.goal(p.goalId)?.title), ['結帳', '測試計畫'])
    assert.equal(s.f.orders.size, 1, `killed at write ${at}`)
    await next.server.stop()
  }
  assert.ok(kills >= 4, `only ${kills} places tried`)
})

// ---------------------------------------------------------------- doing it

/** Each part's owner sends the orders `sends` names for it, then reports done once they are in. */
const ordering = (sends) => async (turn, { report }) => {
  const title = /負責的一項：(.+)/.exec(turn.prompt)?.[1]
  const fresh = title && sends[title]
  if (!fresh) return await report('done', { note: '做好了' }), '好'
  for (const text of fresh) await report('handoff', { text, project: 'shop' })
  return '送出了'
}
const factoryMoves = (s) => s.h.server.tick()

test('two parts with code have their orders in the factory at the same time, their owner still answers, and the next part waits for all of them (6, 7)', async (t) => {
  const s = await room(t, { split: handIn(part('小工', '結帳', { project: 'shop' }), part('小工', '購物車', { project: 'shop' }), part('小測', '測試計畫', { after: ['結帳'] })), step: ordering({ 結帳: ['結帳頁', '付款'], 購物車: ['購物車頁'] }), over: { route: () => ['小工'] } })
  await s.request()
  assert.deepEqual(s.view().clashes.map((c) => c.parts), [['P1', 'P2']])
  s.confirm()
  await until(() => s.f.orders.size === 3)
  await until(() => Object.values(s.states()).join() === 'going,going,waiting')
  await until(() => s.goalOf('結帳').status === 'waiting' && s.goalOf('購物車').status === 'waiting')
  assert.deepEqual(s.goalOf('結帳').criteria.map((c) => c.kind), ['orders'])
  s.h.call('post', { threadId: s.id, text: '順便問一下' })
  await until(() => s.h.said(s.id).includes('小工: 好'), 'an answer while the factory works')
  s.f.end('結帳頁')
  await factoryMoves(s)
  await s.h.idle()
  assert.equal(s.states()['測試計畫'], 'waiting', 'one of its two orders is not in yet')
  s.f.end('付款')
  await factoryMoves(s)
  await until(() => s.states()['測試計畫'] === 'done')
  assert.equal(s.states()['結帳'], 'done')
  assert.match(s.goalOf('測試計畫').text, /在它之前的項目：\n- 結帳：已完成/)
  assert.equal(s.states()['購物車'], 'going')
  assert.ok(s.h.said(s.id).includes('note: 小工完成了「結帳」。'))
})

test('an order that was stopped, deleted, or whose pull request was closed does not count; what waits is stuck until the person decides (9, 10)', async (t) => {
  const s = await room(t, { split: handIn(part('小工', '結帳', { project: 'shop' }), part('小測', '測試計畫', { after: ['結帳'] }), part('小測', '說明', { after: ['測試計畫'] })), step: async (turn, x) => {
    if (/結果：做好了/.test(turn.prompt) || /沒有通過|沒通過/.test(turn.prompt)) return await x.report('done', { note: '就這樣' }), '好'
    return ordering({ 結帳: ['結帳頁'] })(turn, x)
  } })
  await s.request()
  s.confirm()
  await until(() => s.f.orders.size === 1 && s.goalOf('結帳').status === 'waiting')
  s.f.end('結帳頁', 'stopped')
  await factoryMoves(s)
  await until(() => s.states()['結帳'] === 'needs')
  assert.match(s.view().parts[0].why, /結帳頁：沒有完成，被停止，或 PR 沒有合併/)
  s.h.call('goal:stop', s.goalOf('結帳').id)
  assert.deepEqual(s.states(), { 結帳: 'stopped', 測試計畫: 'blocked', 說明: 'blocked' })
  assert.match(s.view().parts[1].why, /要等「結帳」/)
  assert.equal(s.latest().status, 'running', 'it is not over behind the back of the person')
  const change = (id, act) => s.h.call('assignment:part', { id: s.latest().id, part: id, ...act })
  assert.throws(() => change('P1', { do: 'start' }), /沒有在等/)
  change('P2', { do: 'start' })
  await until(() => s.states()['測試計畫'] === 'done')
  assert.match(s.goalOf('測試計畫').text, /結帳：還沒完成，使用者要你先開始/)
  await until(() => s.states()['說明'] === 'done')
  // Given to someone else it begins again, with an order of its own; cancelled it is not waited for.
  const before = s.latest().parts[0].goalId
  assert.throws(() => change('P1', { do: 'give', agentId: s.ids.po }), /沒有可以使用的資料夾/)
  change('P1', { do: 'give', agentId: s.ids.test })
  await until(() => s.f.orders.size === 2)
  assert.notEqual(s.latest().parts[0].goalId, before)
  assert.equal(s.goalOf('結帳').agentId, s.ids.test)
  change('P1', { do: 'cancel' })
  await until(() => s.view().status === 'over')
  assert.equal(s.states()['結帳'], 'cancelled')
  assert.equal(s.h.said(s.id).at(-1), '阿產: 總結：都做完了')
})

test('what is given back is proposed anew, by whoever split it; the others go on and nothing changes before it is confirmed (11)', async (t) => {
  const s = await room(t, {
    split: async (turn, { report }) => {
      if (/被負責人退回/.test(turn.prompt)) {
        assert.match(turn.prompt, /缺少付款的帳號/)
        await report('assign', { split: split(part('小測', '假付款')) })
        return '改成先用假的付款。'
      }
      return handIn(part('小工', '付款'), part('小測', '測試計畫', { after: ['付款'] }), part('小測', '說明'))(turn, { report })
    },
    step: async (turn, { report }) => (/負責的一項：付款/.test(turn.prompt) ? await report('return', { text: '缺少付款的帳號' }) : await report('done', { note: '好了' }), '好'),
  })
  const a = await s.request()
  s.confirm()
  await until(() => s.h.state().assignments.length === 2)
  await until(() => s.states(a.id)['說明'] === 'done')
  assert.deepEqual(s.states(a.id), { 付款: 'returned', 測試計畫: 'blocked', 說明: 'done' })
  await s.h.idle()
  const fix = s.latest()
  assert.deepEqual([fix.status, fix.instead], ['draft', { id: a.id, part: 'P1' }])
  assert.ok(s.h.said(s.id).some((line) => /小工退回了「付款」：缺少付款的帳號/.test(line)))
  s.confirm(fix)
  await until(() => s.view(a.id).status === 'over')
  assert.deepEqual(s.states(a.id), { 付款: 'cancelled', 測試計畫: 'done', 說明: 'done', 假付款: 'done' })
  assert.match(s.h.goal(s.view(a.id).parts[1].goalId).text, /假付款：已完成/)
  assert.equal(s.view(fix.id).status, 'over')
})

test('when every part is over whoever split it sums it up; what is missing is a new card, never begun by itself (12)', async (t) => {
  const s = await room(t, { split: handIn(part('小工', '結帳'), part('小測', '測試')), close: async (turn, { report }) => {
    assert.match(turn.prompt, /\*\*結帳\*\*（小工）：完成，報告在/)
    await report('assign', { split: split(part('小工', '折扣碼')) })
    return '結帳做好了，還缺折扣碼。'
  } })
  const a = await s.request()
  s.confirm()
  await until(() => s.view(a.id).status === 'over')
  await s.h.idle()
  assert.equal(s.h.said(s.id).at(-1), '阿產: 結帳做好了，還缺折扣碼。')
  assert.deepEqual(s.h.emitted.filter(([channel]) => channel === 'agentServer:notify').map(([, n]) => `${n.title} ${n.kind}`), ['做出購物車 waiting', '做出購物車 waiting', '做出購物車 done'], 'told of the whole, not of each part')
  assert.deepEqual([s.latest().status, s.latest().parts[0].title], ['draft', '折扣碼'])
  assert.equal(s.h.state().goals.length, 2)
  assert.equal(s.h.said(s.id).filter((line) => /還缺折扣碼/.test(line)).length, 1)
})

test('stopping all of it stops every goal and names the orders left in the factory', async (t) => {
  const s = await room(t, { split: handIn(part('小工', '結帳', { project: 'shop' }), part('小測', '測試', { after: ['結帳'] })), step: ordering({ 結帳: ['結帳頁'] }) })
  const a = await s.request()
  s.confirm()
  await until(() => s.f.orders.size === 1 && s.goalOf('結帳').status === 'waiting')
  s.h.call('assignment:stop', a.id)
  assert.deepEqual([s.view(a.id).status, s.goalOf('結帳').status], ['stopped', 'stopped'])
  assert.match(s.h.said(s.id).at(-1), /要不要停由你到工廠決定：\n- 結帳頁/)
  assert.deepEqual(s.states(a.id), { 結帳: 'stopped', 測試: 'stopped' })
  s.f.end('結帳頁')
  await factoryMoves(s)
  await s.h.idle()
  assert.equal(s.view(a.id).status, 'stopped')
})

test('without its owner a part waits for a new one, without who split it VibeFlow sums up, and without the room the work is still done', async (t) => {
  const s = await room(t, { split: handIn(part('小工', '結帳'), part('小測', '測試')), step: async (turn, { report }) => {
    if (/負責的一項：結帳/.test(turn.prompt) && s.h.state().agents.some((x) => x.id === s.ids.work)) return undefined
    await report('done', { note: '好了' })
    return '好'
  } })
  const a = await s.request()
  s.confirm()
  await until(() => s.states()['測試'] === 'done')
  await s.h.call('agent:delete', s.ids.work)
  assert.equal(s.view(a.id).parts[0].why, '沒有負責人')
  await s.h.call('agent:delete', s.ids.po)
  assert.equal(s.view(a.id).by, 'vibeflow')
  s.h.call('assignment:part', { id: a.id, part: 'P1', do: 'give', agentId: s.ids.test })
  await until(() => s.view(a.id).status === 'over')
  await s.h.idle()
  assert.equal(s.h.said(s.id).at(-1), 'note: 都做完了')

  const b = await s.request()
  assert.equal(b.id, a.id, 'nobody here can be given 小工\'s part, so there is no card')
})

test('a room deleted while its work goes on takes only the summary with it', async (t) => {
  const s = await room(t, { split: handIn(part('小工', '結帳'), part('小測', '測試', { after: ['結帳'] })) })
  const a = await s.request()
  s.confirm()
  await s.h.call('room:delete', s.id)
  await until(() => s.view(a.id)?.status === 'over')
  assert.deepEqual(s.h.state().goals.map((g) => g.status), ['done', 'done'])
})

// ---------------------------------------------------------------- how it ships

test('the method ships, is short, and names neither where it is from nor a part of the factory\'s own work', () => {
  const text = assigningMethod(path.resolve('packages/core/builtin-roles'))
  assert.ok(text.length > 200 && text.length < 1_500, String(text.length))
  assert.doesNotMatch(text, /bmad|story|epic|sprint/i)
})
