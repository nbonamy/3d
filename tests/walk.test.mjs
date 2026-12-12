import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { Walker } from '../engine/walk.js'
import { setView } from '../engine/camera.js'
import { heliostat } from '../demos/heliostat/index.js'
const { presets } = heliostat.views

function start(x = 0, y = 1.6, z = 10) {
  const cam = new PerspectiveCamera(43, 1.7, 0.075, 85)
  cam.position.set(x, y, z)
  return new Walker(cam, heliostat.navigation)
}
function play(w, keys, frames = 60) {
  for (const key of keys) w.press(key)
  for (let i = 0; i < frames; i++) w.update(1 / frames)
  w.clear()
  return w.camera.position
}
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b)
test('entering walk preserves every camera pose, including a tilted view', () => {
  for (const preset of presets) {
    const camera = new PerspectiveCamera(43, 0.6, 0.075, 85)
    setView(camera, preset)
    const direction = camera.getWorldDirection(new Vector3())
    const walker = new Walker(camera, heliostat.navigation)
    walker.look(0, 0)
    close(camera.getWorldDirection(new Vector3()).distanceTo(direction), 0)
    const before = camera.position.clone()
    walker.press('KeyD')
    walker.update(0.05)
    const at = camera.position
    close(at.y, before.y)
    close(at.clone().sub(before).dot(direction), 0)
    close(camera.getWorldDirection(new Vector3()).distanceTo(direction), 0)
  }
})
test('held WASD is independent of repeat and frame rate, with normalized diagonals', () => {
  const origin = new Vector3(0, 1.6, 10)
  const dist = play(start(), ['KeyW']).distanceTo(origin)
  assert.ok(dist > 2)
  close(play(start(), ['KeyS'], 30).z, 10 + dist)
  close(play(start(), ['KeyA'], 144).x, -dist)
  close(play(start(0, 1.6, 11), ['KeyD', 'KeyW'], 90).distanceTo(new Vector3(0, 1.6, 11)), dist)
  close(play(start(), ['KeyW', 'KeyS']).distanceTo(origin), 0)
  assert.ok(play(start(), ['KeyW', 'ShiftLeft']).distanceTo(origin) > dist)
})
test('mouse yaw redirects walking and pitch does not cause flight', () => {
  const w = start()
  w.look(Math.PI / 2, 1.3)
  const p = play(w, ['KeyW'])
  close(p.y, 1.6)
  close(p.z, 10)
  assert.ok(p.x > 2)
})
test('release and lost focus stop walking, and a quick tap still registers', () => {
  const w = start()
  w.press('KeyW')
  w.release('KeyW')
  w.update(1 / 60)
  const z = w.camera.position.z
  assert.ok(z < 10)
  w.update(1 / 30)
  close(w.camera.position.z, z)
  w.press('KeyS')
  w.clear()
  w.update(1 / 30)
  close(w.camera.position.z, z)
})
test('the plinth, lanterns and walls stop the player but allow sliding', () => {
  const plinth = play(start(0, 1.6, 3.5), ['KeyW', 'ShiftLeft'])
  assert.ok(plinth.z > 2.67 && plinth.z < 3.5)
  const lamp = play(start(1.45, 1.6, 9), ['KeyW'])
  assert.ok(lamp.z > 7.89 && lamp.z < 9)
  const wall = play(start(7, 1.6, 6), ['KeyD', 'KeyS', 'ShiftLeft'])
  assert.ok(wall.x < 7.6 && wall.z > 7)
})
