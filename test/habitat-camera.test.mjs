import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'

import { createCameraRig } from '../renderer/lib/habitat/camera.ts'
import { miniTheme } from './support/habitat.mjs'

const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-3, `${why}: ${a} is not ${b}`)

function setup(t) {
  const before = globalThis.window
  globalThis.window = new EventTarget()
  const canvas = Object.assign(new EventTarget(), {
    style: {}, tabIndex: 0, focus() {}, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 600 }),
  })
  const camera = new THREE.PerspectiveCamera()
  const clicks = []
  const rig = createCameraRig(canvas, camera, { onClick: (...at) => clicks.push(at), onCamera() {}, onLetGo() {}, hit: () => false, crowd: () => [] })
  t.after(() => { rig.dispose(); globalThis.window = before })
  const theme = miniTheme()
  rig.resize(900, 600)
  rig.setReducedMotion(true) // every move arrives in one frame
  rig.setTheme(theme, { obstacles: [], heightAt: () => -100 })
  const send = (to, type, data = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, pointerType: 'mouse', button: 0, ...data })
    to.dispatchEvent(event)
    rig.update(0.016)
    return event
  }
  const { to } = theme.camera.orbit
  rig.update(0.016)
  return {
    canvas, clicks, theme, send,
    key: (type, on = window) => send(on, type, { code: 'Space', key: ' ' }),
    drag(dx, dy) {
      send(canvas, 'pointerdown', { clientX: 450, clientY: 300 })
      send(canvas, 'pointermove', { clientX: 450 + dx, clientY: 300 + dy })
      send(canvas, 'pointerup', { clientX: 450 + dx, clientY: 300 + dy })
    },
    /** What the camera looks at, at the height of the scene's middle. */
    pivot() {
      const ahead = camera.getWorldDirection(new THREE.Vector3())
      return camera.position.clone().addScaledVector(ahead, (to[1] - camera.position.y) / ahead.y)
    },
    far() { return camera.position.distanceTo(this.pivot()) },
  }
}

test('the wheel changes the distance only, wherever it points, and the scene still turns round its middle', (t) => {
  const s = setup(t)
  const start = s.pivot(), far = s.far()
  for (const [clientX, clientY] of [[30, 500], [860, 560], [30, 40]]) s.send(s.canvas, 'wheel', { deltaY: -120, deltaMode: 0, clientX, clientY })
  assert.ok(s.far() < far * 0.8)
  s.drag(200, 30)
  s.send(s.canvas, 'wheel', { deltaY: 120, deltaMode: 0, clientX: 800, clientY: 500 })
  near(s.pivot().x, start.x, 'x')
  near(s.pivot().z, start.z, 'z')
})

test('space and a drag move the picture, never past where people walk; without space it turns again', (t) => {
  const s = setup(t)
  const start = s.pivot(), far = s.far()
  s.key('keydown')
  s.drag(30, 0)
  assert.ok(s.pivot().distanceTo(start) > 0.05)
  near(s.far(), far, 'distance')
  const { bounds: [w, d], orbit: { to } } = s.theme.camera
  for (const [dx, dy] of [[4000, 4000], [-8000, 0], [0, -8000], [8000, 0]]) {
    s.drag(dx, dy)
    assert.ok(Math.abs(s.pivot().x) <= Math.max(w, Math.abs(to[0])) + 1e-3)
    assert.ok(Math.abs(s.pivot().z) <= Math.max(d, Math.abs(to[2])) + 1e-3)
  }
  s.drag(0, 0)
  assert.equal(s.clicks.length, 0)
  s.key('keyup')
  const moved = s.pivot()
  s.drag(100, 0)
  near(s.pivot().distanceTo(moved), 0, 'pivot')
  s.drag(0, 0)
  assert.equal(s.clicks.length, 1)
})

test('space is kept from the page only on the scene, and forgotten when the window loses focus', (t) => {
  const s = setup(t)
  assert.equal(s.key('keydown').defaultPrevented, false)
  s.send(window, 'blur')
  const start = s.pivot()
  s.drag(100, 0)
  near(s.pivot().distanceTo(start), 0, 'pivot')
})
