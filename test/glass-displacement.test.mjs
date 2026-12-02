import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGlassMaps, refractionOffset, surfaceHeight } from '../renderer/lib/glass/displacement.ts'

test('the surface rises from the edge to a flat top', () => {
  assert.equal(surfaceHeight(0), 0)
  assert.equal(surfaceHeight(1), 1)
  assert.ok(surfaceHeight(0.2) < surfaceHeight(0.5))
})

test('refraction bends rays only on the rim, most near the edge, less with a lower index', () => {
  assert.equal(refractionOffset(1, 1.5), 0)
  assert.ok(refractionOffset(0.05, 1.5) > refractionOffset(0.8, 1.5))
  assert.ok(refractionOffset(0.3, 1.5) > refractionOffset(0.3, 1.1))
  assert.equal(refractionOffset(0.3, 1), 0, 'no bending without a change of medium')
})

test('the map leaves the flat middle alone and pulls the rim inward, symmetrically', () => {
  const maps = buildGlassMaps({ width: 100, height: 60, radius: 12, bezel: 16, ior: 1.5 })
  const px = (x, y) => {
    const i = (y * maps.width + x) * 4
    return [maps.displacement[i], maps.displacement[i + 1]]
  }
  assert.deepEqual(px(50, 30), [128, 128], 'centre untouched')
  const [leftR] = px(2, 30)
  const [rightR] = px(97, 30)
  assert.ok(leftR > 128, 'left edge samples further right (inward)')
  assert.ok(rightR < 128, 'right edge samples further left (inward)')
  assert.ok(Math.abs((leftR - 128) + (rightR - 128)) <= 2, 'mirror symmetric')
  const [, topG] = px(50, 2)
  assert.ok(topG > 128, 'top edge samples further down')
  assert.ok(maps.maxDisplacement > 0 && maps.maxDisplacement < 16)
})
