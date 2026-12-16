import test from 'node:test'
import assert from 'node:assert/strict'
import {
  agentCrewBusyCards,
  agentCrewBusyMessage,
  agentCrewEnabled,
} from '../packages/core/src/agent-crew.ts'

const card = (id, extra = {}) => ({ id, title: `card ${id}`, ...extra })
const board = (cols = {}) => ({ backlog: [], in_progress: [], done: [], ...cols })

test('agentCrewEnabled: only an explicit true turns the Agent page on', () => {
  assert.equal(agentCrewEnabled({}), false)
  assert.equal(agentCrewEnabled({ settings: {} }), false)
  assert.equal(agentCrewEnabled({ settings: { agentCrew: {} } }), false)
  assert.equal(agentCrewEnabled({ settings: { agentCrew: { enabled: false } } }), false)
  assert.equal(agentCrewEnabled({ settings: { agentCrew: { enabled: true } } }), true)
})

test('agentCrewBusyCards: pipeline cards not Done or ended, and In Progress member cards', () => {
  const cards = agentCrewBusyCards(board({
    backlog: [
      card('wait', { pipeline: { phase: 'running' } }),
      card('left-over', { agentId: 'm1' }),
      card('plain'),
    ],
    in_progress: [
      card('flow', { agentId: 'm1', pipeline: { phase: 'gate' } }),
      card('member', { agentId: 'm2' }),
      card('skin', { agentId: 'm2', role: 'skin' }),
      card('over', { pipeline: { phase: 'ended' } }),
      card('manual'),
    ],
    done: [card('finished', { agentId: 'm1', pipeline: { phase: 'running' } })],
  }))
  assert.deepEqual(cards.map((c) => c.id).sort(), ['flow', 'member', 'wait'])
})

test('agentCrewBusyMessage lists up to five titles and counts the rest', () => {
  const titles = (n) => Array.from({ length: n }, (_, i) => ({ title: `T${i + 1}` }))
  assert.equal(agentCrewBusyMessage(titles(2)), '還有 2 張卡在進行：T1、T2。先完成或停止流程再關閉')
  assert.equal(agentCrewBusyMessage(titles(7)), '還有 7 張卡在進行：T1、T2、T3、T4、T5，等 2 張。先完成或停止流程再關閉')
})
