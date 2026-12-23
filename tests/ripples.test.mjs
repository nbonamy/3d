import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector4, PerspectiveCamera, Mesh, BoxGeometry, DoubleSide, MeshBasicMaterial } from 'three'
import { Impacts, pickWater, Footsteps } from '../engine/ripples.js'
import { poolGeometry } from '../engine/water.js'
import { water, waterAt } from '../demos/heliostat/layout.js'
import { lanterns } from '../demos/heliostat/hall.js'

test('the pool mask excludes the plinth, walkway, stairs, walls and lanterns', () => {
  for (const [x, z] of [
    [0, 0],
    [0, 5],
    [1.1, 13],
    [7.8, 2],
    [5, -4],
    [0, -6.4],
    [0, 15],
  ])
    assert.equal(waterAt(x, z), false)
  for (const { x, z } of lanterns) assert.equal(waterAt(x, z), false)
  for (const [x, z] of [
    [-2, 6],
    [2.8, 0],
    [0, -4],
    [5.3, 12.8],
  ])
    assert.equal(waterAt(x, z), true)
})
test('water mesh keeps wet cells and the gaps between solid steps', () => {
  const original = poolGeometry({ ...water, keepCell: undefined })
  const pool = poolGeometry(water)
  assert.ok(pool.index.count < original.index.count * 0.9)
  const kept = new Set(pool.index.array)
  const { position } = original.attributes
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i)
    if (waterAt(x, z)) assert.ok(kept.has(i), 'Missing water at ' + [x, z])
  }
  assert.ok(water.keepCell(-0.1, 3.75, 0.1, 3.875))
  assert.ok(!water.keepCell(-0.1, 3.1, 0.1, 3.25))
})
test('a click hits visible water, never sky or a submerged point behind a solid object', () => {
  const camera = new PerspectiveCamera(45, 1, 0.075, 85)
  camera.position.set(3, 2, 8)
  const wall = new Mesh(new BoxGeometry(1, 2, 1), new MeshBasicMaterial({ side: DoubleSide }))
  wall.position.set(3, 1, 6)
  wall.updateMatrixWorld()
  camera.lookAt(3, 0, 4)
  camera.updateMatrixWorld()
  assert.equal(pickWater(camera, wall, waterAt, 0, 0), null)
  camera.lookAt(3, 3, 4)
  camera.updateMatrixWorld()
  assert.equal(pickWater(camera, wall, waterAt, 0, 0), null)
  camera.lookAt(5, 0, 5)
  camera.updateMatrixWorld()
  const hit = pickWater(camera, wall, waterAt, 0, 0)
  assert.ok(Math.hypot(hit.x - 5, hit.z - 5) < 1e-5)
})
test('footfalls follow distance travelled and stay off dry ground', () => {
  function steps(frames, x) {
    const drops = []
    const feet = new Footsteps({ x, z: 10 }, waterAt)
    for (let i = 0; i <= frames; i++)
      feet.travel({ x, z: 10 - (4 * i) / frames }, (px, pz) => drops.push([px, pz]))
    for (let i = 0; i < 20; i++) feet.travel({ x, z: 6 }, () => assert.fail('stationary splash'))
    return drops
  }
  assert.equal(steps(60, 0).length, 0)
  const a = steps(30, 4),
    b = steps(144, 4)
  assert.ok(a.length >= 4 && a.length <= 7)
  assert.equal(a.length, b.length)
  assert.ok(a[0][0] !== a[1][0])
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i][1] - b[i][1]) < 1e-5)
})

test('overlapping splashes rebound, then stop emitting, with a bounded queue', () => {
  const sources = new Impacts(water)
  sources.ambient = false
  const pulses = Array.from({ length: 8 }, () => new Vector4())
  sources.add(0, 0)
  assert.equal(sources.advance(pulses), 0)
  for (let i = 0; i < 12; i++) sources.add(3 + i * 0.2, 7)
  const kicks = []
  for (let frame = 0; frame < 60; frame++) {
    const count = sources.advance(pulses)
    assert.ok(count <= pulses.length)
    if (count) kicks.push(pulses[0].z)
  }
  assert.ok(kicks[0] < 0 && kicks[1] > 0 && kicks[2] < 0)
  assert.ok(Math.abs(kicks[0]) > kicks[1] && kicks[1] > Math.abs(kicks[2]))
  assert.equal(sources.active.length, 0)
})
