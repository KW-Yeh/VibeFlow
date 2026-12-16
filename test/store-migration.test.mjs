import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import {
  DEFAULT_AUTONOMOUS_SETTINGS,
  STATE_VERSION,
  getStoreAtPath,
  normalizeBoard,
  resolveAutonomousSettings,
  writeBoard,
} from '../packages/core/src/store.ts'

const tempDirs = []
test.after(() => Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true }))))

async function storeDirWith(state) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-migrate-'))
  tempDirs.push(dir)
  await fs.writeFile(path.join(dir, 'vibeflow-state.json'), JSON.stringify(state))
  return dir
}

const v4 = () => ({
  version: 4,
  projectPath: null,
  board: {
    backlog: [{ id: 'a', title: 'A', branch: 'vf-a', tags: ['tag_1'] }],
    in_progress: [{ id: 'b', title: 'B', branch: 'vf-b', worktreePath: '/w/b' }],
    done: [{ id: 'c', title: 'C', branch: 'vf-c' }],
  },
  settings: { autoMode: false, systemPrompt: 'hi' },
  recentProjects: [],
  terminals: [],
  tags: [{ id: 'tag_1', name: '等待 review', color: 'amber' }],
})

test('a v4 store keeps its board, tags and settings and gains the later fields with defaults', async () => {
  const store = getStoreAtPath(await storeDirWith(v4()))
  assert.equal(store.get('version'), STATE_VERSION)
  assert.equal(STATE_VERSION, 6)
  const board = store.get('board')
  assert.deepEqual(Object.keys(board).sort(), ['backlog', 'done', 'in_progress'])
  assert.deepEqual(board.backlog.map((t) => t.id), ['a'])
  assert.deepEqual(board.backlog[0].tags, ['tag_1'])
  assert.deepEqual(board.in_progress.map((t) => t.worktreePath), ['/w/b'])
  assert.deepEqual(board.done.map((t) => t.id), ['c'])
  assert.deepEqual(store.get('tags'), v4().tags)
  assert.deepEqual(store.get('release'), { enabled: false })
  assert.deepEqual(store.get('batches'), [])
  assert.deepEqual(store.get('reports'), [])
  const settings = store.get('settings')
  assert.equal(settings.autoMode, false)
  assert.equal(settings.systemPrompt, 'hi')
  // Not written: read through resolveAutonomousSettings, so a later default applies to stores that never set one.
  assert.equal(settings.autonomous, undefined)
  assert.deepEqual(resolveAutonomousSettings(settings), DEFAULT_AUTONOMOUS_SETTINGS)
})

const v5 = () => ({
  ...v4(),
  version: 5,
  board: {
    backlog: [{ id: 'a', title: 'A', branch: 'vf-a' }],
    inventory: [
      { id: 'r', title: 'Ready', branch: 'vf-r', worktreePath: '/w/r', tags: ['status:ready', 'tag_1'], inventory: { finishedAt: 1, docs: ['docs/features/r/plan.md'] } },
      { id: 'q', title: 'Asked', branch: 'vf-q', description: '做 Q', tags: ['status:needs_answer'], statusNote: { status: 'needs_answer', at: 1 }, inventory: { context: '用 OAuth' } },
      { id: 'w', title: 'Waiting', branch: 'vf-w', tags: ['status:quota_wait'], quotaWait: { since: 1, agent: 'claude', phase: 'inventory', statusBefore: 'inventorying' } },
    ],
    in_progress: [{ id: 'b', title: 'B', branch: 'vf-b', tags: ['status:running'] }],
    done: [],
  },
  tags: [
    { id: 'tag_1', name: '等待 review', color: 'amber' },
    { id: 'status:inventorying', name: '盤點中', color: 'blue' },
    { id: 'status:needs_answer', name: '待回答', color: 'amber' },
    { id: 'status:ready', name: '準備開工', color: 'green' },
  ],
  release: { enabled: false },
  batches: [{ id: 'b1', startedAt: 1, taskIds: [], events: [] }],
  reports: [],
  settings: { autoMode: true, autonomous: { concurrency: 4, inventoryCommands: ['jf rt ping'] } },
})

test('v5 → v6: 盤點 cards go back to the head of 待辦, keep 準備開工 and their worktree, and lose the inventory statuses (AC-10)', async () => {
  const store = getStoreAtPath(await storeDirWith(v5()))
  assert.equal(store.get('version'), 6)
  const board = store.get('board')
  assert.deepEqual(Object.keys(board).sort(), ['backlog', 'done', 'in_progress'])
  assert.deepEqual(board.backlog.map((t) => t.id), ['r', 'q', 'w', 'a'])
  const [r, q, w] = board.backlog
  assert.deepEqual(r.tags, ['status:ready', 'tag_1'])
  assert.equal(r.worktreePath, '/w/r')
  assert.deepEqual(q.tags, [])
  assert.equal(q.statusNote, undefined)
  assert.equal(q.description, '做 Q\n\n## 盤點時的補充\n\n用 OAuth', 'what the person added is kept')
  assert.equal(w.quotaWait, undefined)
  assert.deepEqual(w.tags, [])
  assert.deepEqual(board.in_progress[0].tags, ['status:running'])
  assert.deepEqual(store.get('tags').map((t) => t.id), ['tag_1', 'status:ready'])
  assert.deepEqual(store.get('settings').autonomous.concurrency, 4)
  assert.equal(store.get('batches').length, 1)
})

test('a v6 store a v5 binary rewrote with an empty 盤點 column loses the column again', async () => {
  const state = { ...v4(), version: 6, board: { ...v4().board, inventory: [] } }
  const store = getStoreAtPath(await storeDirWith(state))
  assert.deepEqual(Object.keys(store.get('board')).sort(), ['backlog', 'done', 'in_progress'])
  assert.deepEqual(store.get('board').backlog.map((t) => t.id), ['a'])
})

test('normalizeBoard and writeBoard keep exactly three columns', async () => {
  assert.deepEqual(normalizeBoard({ backlog: [], inventory: [{ id: 'x' }], in_progress: [], done: [] }), { backlog: [], in_progress: [], done: [] })
  const store = getStoreAtPath(await storeDirWith(v4()))
  writeBoard(store, { backlog: [], in_progress: [], done: [] })
  assert.deepEqual(Object.keys(store.get('board')).sort(), ['backlog', 'done', 'in_progress'])
})

test('resolveAutonomousSettings falls back on junk and keeps valid values', () => {
  assert.deepEqual(resolveAutonomousSettings({}), DEFAULT_AUTONOMOUS_SETTINGS)
  const s = resolveAutonomousSettings({ autonomous: { concurrency: 0, heartbeatMinutes: 1.5, reportKeep: 3, reportEffort: 'bogus', inventoryCommands: ['npm whoami'] } })
  assert.equal(s.concurrency, 2)
  assert.equal(s.heartbeatMinutes, 5)
  assert.equal(s.reportKeep, 3)
  assert.equal(s.reportEffort, 'low')
  assert.equal('inventoryCommands' in s, false, 'an old setting is no longer read')
  assert.equal(resolveAutonomousSettings({ autonomous: { reportAgent: 'codex' } }).reportModel, undefined)
})

test('a store without terminal layouts gets an empty workspace layout and no page layout', async () => {
  const keys = ['t1', 't2'].map((k) => `terminal_${k}`)
  const store = getStoreAtPath(await storeDirWith({ ...v4(), terminals: keys.map((sessionKey) => ({ sessionKey, title: sessionKey })) }))
  assert.deepEqual(store.get('terminalLayouts'), { workspace: {} })
  assert.deepEqual(store.get('terminals').map((t) => t.sessionKey), keys)
})

test('a stored 終端機 page layout is dropped and the card workspaces are kept', async () => {
  const workspace = { b: [{ sessionKey: 'b', group: 0, cell: 0, span: 'all' }] }
  const store = getStoreAtPath(await storeDirWith({
    ...v4(),
    terminals: [{ sessionKey: 'terminal_t1', title: 't1' }],
    terminalLayouts: { page: [{ sessionKey: 'terminal_t1', group: 0, cell: 0, span: 'row' }], workspace },
  }))
  assert.deepEqual(store.get('terminalLayouts'), { workspace })
})

test('a store without a workspace grid gets an empty one, and board writes keep it matched to the running cards', async () => {
  const store = getStoreAtPath(await storeDirWith(v4()))
  assert.deepEqual(store.get('workspaceGrid'), { order: ['b'], groups: [] })
  const board = normalizeBoard(store.get('board'))
  writeBoard(store, { ...board, in_progress: [{ id: 'n', title: 'N', branch: 'vf-n' }, ...board.in_progress] })
  assert.deepEqual(store.get('workspaceGrid').order, ['b', 'n'])
  writeBoard(store, { ...board, in_progress: [{ id: 'n', title: 'N', branch: 'vf-n' }], done: [...board.done, ...board.in_progress] })
  assert.deepEqual(store.get('workspaceGrid').order, ['n'])
})

test('agent-team AC-12: workers become members, captains go and their master cards stay as plain masters', async () => {
  const store = getStoreAtPath(await storeDirWith({
    ...v4(),
    version: 6,
    board: {
      backlog: [],
      in_progress: [
        { id: 'm', title: '隊長：Cap', branch: '', role: 'master', agentId: 'agent_cap' },
        { id: 's', title: 'S', branch: 'vf-s', masterId: 'm' },
        { id: 'w', title: 'W', branch: 'vf-w', agentId: 'agent_w' },
      ],
      done: [],
    },
    agents: [
      { id: 'agent_w', name: '阿明', agentCli: 'codex', model: 'gpt', effort: 'high', projectPath: '/p', avatar: 'robot', maxConcurrent: 2, createdAt: 1 },
      { id: 'agent_cap', name: 'Cap', kind: 'captain', agentCli: 'claude', masterTaskId: 'm', maxConcurrent: 3, createdAt: 2 },
    ],
  }))
  assert.deepEqual(store.get('agents'), [{ id: 'agent_w', name: '阿明', avatar: 'robot', maxConcurrent: 2, createdAt: 1 }])
  const board = normalizeBoard(store.get('board'))
  const card = (id) => board.in_progress.find((t) => t.id === id)
  assert.equal(card('m').role, 'master')
  assert.equal(card('m').agentId, undefined)
  assert.equal(card('s').masterId, 'm')
  assert.equal(card('w').agentId, 'agent_w')
  assert.equal(store.get('agentCrewNotice'), 'captains_removed')

  store.delete('agentCrewNotice')
  const again = getStoreAtPath(path.dirname(store.path))
  assert.equal(again.get('agentCrewNotice'), undefined, 'migrating twice changes nothing')
  assert.deepEqual(again.get('agents'), store.get('agents'))
})

test('agent-pipeline AC-15: a store without pipelines opens as before, and one with a pipeline keeps it untouched', async () => {
  const plain = getStoreAtPath(await storeDirWith(v4()))
  assert.equal(plain.get('board').in_progress[0].pipeline, undefined)
  assert.equal(plain.get('settings').agentCrew?.pipeline, undefined)

  const pipeline = { stages: ['implement'], config: { implement: { memberId: 'agent_1' } }, confirmPlan: false, maxRounds: 3, stage: 'implement', phase: 'running', round: 1, stageStartedAt: 1, feedback: 0, cardDefaults: {}, history: [], startedAt: 1 }
  const withPipeline = { ...v4(), version: STATE_VERSION, board: { ...v4().board, in_progress: [{ ...v4().board.in_progress[0], pipeline }] }, settings: { agentCrew: { pipeline: { maxRounds: 2 } } } }
  const store = getStoreAtPath(await storeDirWith(withPipeline))
  assert.deepEqual(store.get('board').in_progress[0].pipeline, pipeline)
  assert.deepEqual(store.get('settings').agentCrew.pipeline, { maxRounds: 2 })
})

test('agent-crew-off AC-10: the Agent page stays on only for a store that already uses it', async () => {
  const seat = { id: 'agent_1', name: 'A', avatar: 'robot', maxConcurrent: 1 }
  const withCard = (card) => ({ ...v4(), version: STATE_VERSION, board: { ...v4().board, in_progress: [{ ...v4().board.in_progress[0], ...card }] } })
  const enabled = async (state) => getStoreAtPath(await storeDirWith(state)).get('settings').agentCrew.enabled

  assert.equal(await enabled(v4()), false, 'a store with no members or cards opens with the page off')
  assert.equal(await enabled({ ...v4(), agents: [seat] }), true, 'a member keeps it on')
  assert.equal(await enabled(withCard({ agentId: 'agent_1' })), true, 'a member card keeps it on')
  assert.equal(await enabled(withCard({ pipeline: { phase: 'running' } })), true, 'a pipeline card keeps it on')
  assert.equal(await enabled({ ...v4(), agents: [seat], settings: { agentCrew: { enabled: false } } }), false, 'an explicit false stays')
  assert.equal(await enabled({ ...v4(), settings: { agentCrew: { enabled: true, skin: 'cats' } } }), true, 'an explicit true stays')
})

test('agent-crew-off AC-10: each store is decided once, keeping other agentCrew settings', async () => {
  const dir = await storeDirWith({ ...v4(), settings: { agentCrew: { skin: 'cats', pipeline: { maxRounds: 2 } } } })
  const first = getStoreAtPath(dir)
  assert.deepEqual(first.get('settings').agentCrew, { skin: 'cats', pipeline: { maxRounds: 2 }, enabled: false })

  first.set('agents', [{ id: 'agent_1', name: 'A', avatar: 'robot', maxConcurrent: 1 }])
  const again = getStoreAtPath(dir)
  assert.equal(again.get('settings').agentCrew.enabled, false, 'a member added after the decision does not turn the page on')
  assert.deepEqual(again.get('settings').agentCrew, first.get('settings').agentCrew)
})
