import test from 'node:test'
import assert from 'node:assert/strict'
import { specHasCriteria } from '../packages/core/src/pipeline-checks.ts'

test('a spec has acceptance criteria when it names an AC or lists items under 驗收條件', () => {
  assert.equal(specHasCriteria('- AC-1: works'), true)
  assert.equal(specHasCriteria('## 驗收條件\n\n- 可以登入\n'), true)
  assert.equal(specHasCriteria('## 驗收條件\n\n## 其他\n- x'), false)
  assert.equal(specHasCriteria('# nothing'), false)
})

