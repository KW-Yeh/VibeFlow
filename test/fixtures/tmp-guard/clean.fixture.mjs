import test from 'node:test'
import { makeTmpDirSync } from '../../support/tmp.mjs'

test('creates a directory and lets the helper remove it', () => {
  makeTmpDirSync('vf-guard-clean-')
})
