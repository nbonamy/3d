import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setView } from '../engine/camera.js'
import { views } from '../demos/heliostat/views.js'
const { presets, move, tour } = views
import { PerspectiveCamera, Vector3 } from 'three'

test('the camera loop closes smoothly and stays inside the hall', () => {
  assert.deepEqual(tour(54), tour(0))
  let pose = tour(0)
  for (let i = 1; i <= 54 * 24; i++) {
    const next = tour(i / 24)
    const [x, y, z] = next
    assert.ok(Math.abs(x) < 7.2 && y > 0.9 && y < 8.4 && z < 14.9 && z > 3)
    assert.ok(Math.hypot(...pose.slice(0, 3).map((p, j) => next[j] - p)) < 0.1)
    pose = next
  }
})
test('the opening shot frames the outer ring in portrait and landscape', () => {
  for (let aspect of [390 / 844, 4 / 3, 16 / 9, 21 / 9]) {
    const camera = new PerspectiveCamera(43, aspect, 0.075, 85)
    setView(camera, presets[0])
    camera.updateMatrixWorld()
    for (let i = 0; i < 64; i++) {
      const point = new Vector3(2.2 * Math.cos(i * 0.1), 3.12 + 2.2 * Math.sin(i * 0.1), 0).project(camera)
      assert.ok(Math.abs(point.x) < 0.92 && Math.abs(point.y) < 0.92)
    }
  }
})
test('small gestures never jump the focus height', () => {
  for (const preset of presets) {
    const moved = move(preset, 0.002, 0)
    assert.ok(Math.abs(moved[4] - preset[4]) < 0.01)
  }
})
