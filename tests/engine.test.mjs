import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { createBuilder } from '../engine/geometry.js'
import { Walker } from '../engine/walk.js'
import { serialize, digest } from '../bake/geometry.mjs'
import { heliostat } from '../demos/heliostat/index.js'

test('a tiny world can build a separate atlas and exclude moving parts from the bake', () => {
  const b = createBuilder(64, 17)
  b.box(0, 0, 0, 2, 0.1, 1, [0.5, 0.5, 0.5, 0], 5)
  b.endStatic()
  b.spin([0, 1, 0, 0.5])
  b.box(0, 1, 0, 1, 1, 1, [1, 0.5, 0.1, 2], 0)
  const { geometry, charts, traceCount } = b.finish()
  assert.equal(charts.length, 6)
  assert.equal(traceCount, 36)
  assert.equal(geometry.index.count, 72)
  assert.equal(geometry.attributes.spin.getW(32), 0.5)
  assert.equal(geometry.attributes.lm.getX(32), -1)
  const { x, offset } = charts[0]
  assert.equal(geometry.attributes.lm.getX(offset), (x + 0.5) / 64)
})

test('the walker follows the given floor and wall shape', () => {
  const camera = new PerspectiveCamera()
  camera.position.set(0, 1.6, 0)
  const walker = new Walker(camera, { radius: 2, floor: (x) => x * 0.25, obstacles: [] })
  walker.move(0, 8)
  assert.ok(Math.abs(camera.position.x - 2) < 1e-6)
  assert.ok(Math.abs(camera.position.y - 2.1) < 1e-6)
})

test('a change to sky or local light invalidates the baked illumination', () => {
  const reference = digest(serialize(heliostat))
  for (const key of ['skyTint', 'bulb']) {
    const lighting = { ...heliostat.lighting, [key]: [0, 0, 0] }
    assert.notEqual(digest(serialize({ ...heliostat, lighting })), reference)
  }
})
