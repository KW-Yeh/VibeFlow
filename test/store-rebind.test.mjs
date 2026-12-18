import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { setPlatform, createNodePlatform } from '../packages/core/src/platform.ts'
import { getStore } from '../packages/core/src/store.ts'
import { appendMessage, loadConversation } from '../packages/core/src/chat-store.ts'
import { makeTmpDirSync } from './support/tmp.mjs'

const platformAt = (dir) => setPlatform(createNodePlatform({ userDataDir: dir }))

test('getStore follows the platform data directory', () => {
  const first = makeTmpDirSync('vf-rebind-a-')
  const second = makeTmpDirSync('vf-rebind-b-')

  platformAt(first)
  const storeA = getStore()
  assert.equal(storeA.path, path.join(first, 'vibeflow-state.json'))
  storeA.set('projectPath', '/from/first')

  platformAt(second)
  const storeB = getStore()
  assert.equal(storeB.path, path.join(second, 'vibeflow-state.json'))
  assert.equal(storeB.get('projectPath'), null)

  platformAt(first)
  assert.equal(getStore().get('projectPath'), '/from/first')
})

test('getStore returns the same store while the directory stays the same', () => {
  platformAt(makeTmpDirSync('vf-rebind-same-'))
  assert.equal(getStore(), getStore())
})

test('a removed data directory is not written to again once the platform moved on', () => {
  const first = makeTmpDirSync('vf-rebind-old-')
  const second = makeTmpDirSync('vf-rebind-new-')
  platformAt(first)
  getStore()
  fs.rmSync(first, { recursive: true, maxRetries: 10, retryDelay: 100 })

  platformAt(second)
  getStore().set('projectPath', '/after/move')

  assert.equal(fs.existsSync(first), false)
  assert.equal(JSON.parse(fs.readFileSync(path.join(second, 'vibeflow-state.json'), 'utf8')).projectPath, '/after/move')
})

test('the chat store follows the platform data directory', () => {
  const first = makeTmpDirSync('vf-rebind-chat-a-')
  const second = makeTmpDirSync('vf-rebind-chat-b-')

  platformAt(first)
  appendMessage('t1', { id: 'm1', role: 'user', text: 'hi', ts: 1 })
  assert.ok(loadConversation('t1'))

  platformAt(second)
  assert.equal(loadConversation('t1'), null)
  const conversationsIn = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'vibeflow-chats.json'), 'utf8')).conversations
  assert.deepEqual(conversationsIn(second), {})
  assert.ok(conversationsIn(first).t1)
})
