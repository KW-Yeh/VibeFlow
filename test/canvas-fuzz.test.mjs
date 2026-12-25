// A few seconds of test/support/canvas-fuzz.mjs with seeds of its own, so that a
// change to the factory's engine is played with before anybody else does. More
// of it: node --experimental-strip-types test/support/canvas-fuzz.mjs --seeds 1-2000 --steps 10-130
import test from 'node:test'
import assert from 'node:assert/strict'
import { play, sequence } from './support/canvas-fuzz.mjs'

test('whatever crosses in the factory, nothing is lost, stuck, run twice or held against the person', async () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const { violations } = await play(seed, sequence(seed, 10 + (seed % 60)))
    assert.deepEqual(violations, [], `node --experimental-strip-types test/support/canvas-fuzz.mjs --seeds ${seed} --steps 10-69 --shrink`)
  }
})
