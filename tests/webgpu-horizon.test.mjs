import test from 'node:test'
import assert from 'node:assert/strict'
import { horizonSchedule } from '../engine/webgpu/horizon.js'

test('a cold or turning camera fills a bounded number of tiles and never samples another direction', () => {
  const { update, stamps } = horizonSchedule()
  const rendered = new Map()
  function frame(t, facing) {
    let count = 0
    update(t, facing, (tile, layer, time) => {
      count++
      rendered.set(layer, [tile, Math.fround(time)])
    })
    assert.ok(count <= 2)
    for (let i = 0; i < stamps.length; i += 4) {
      const [id, start, end, lower] = stamps.subarray(i, i + 4)
      if (id < 0) continue
      assert.equal(id % 32, i / 4)
      assert.ok(start < end)
      assert.deepEqual(rendered.get(lower), [id, start])
      assert.deepEqual(rendered.get(lower ^ 1), [id, end])
    }
    return count
  }
  assert.equal(frame(0, 0), 2)
  assert.equal(stamps[0], 0)
  for (let i = 1; i < 180; i++) frame(i / 60, 0)
  for (let i = 0; i < 32; i++) {
    assert.ok(stamps[i * 4 + 1] <= 179 / 60 && stamps[i * 4 + 2] >= 179 / 60)
  }
  assert.equal(frame(3.1, 32), 2)
  assert.equal(stamps[0], 32)
  for (let i = 0; i < 128; i++) frame(i / 60 + 3.2, i % 64)
  frame(300, 63)
  frame(.5, 0)
})

test('invalidation drops previous sky lighting even on a paused or rewound timeline', () => {
  const cache = horizonSchedule()
  const fill = () => {}
  cache.update(2, 0, fill)
  cache.update(2, 0, fill)
  assert.ok(cache.stamps[0] >= 0)
  cache.reset()
  for (let i = 0; i < cache.stamps.length; i += 4) assert.equal(cache.stamps[i], -1)
  assert.ok(cache.update(2, 0, fill))
  assert.equal(cache.stamps[0], 0)
})

test('a narrow lens skips work behind the camera and reuses visible tiles through a turn', () => {
  const cache = horizonSchedule()
  const draw = () => {}
  let updates = 0
  // A 90° lens spans 16 sectors. Include guard sectors around the view.
  while (cache.update(0, 0, draw, 1)) assert.ok(++updates <= 32)
  assert.equal(updates, 21)
  assert.equal(cache.update(0, 1, draw, 1), true)
  assert.equal(cache.update(0, 1, draw, 1), false)
  assert.equal(cache.update(0, 1, draw, 2), false)
  // Returning to a very wide view can draw each missing direction.
  assert.equal(cache.update(0, 1, draw, .1), true)
})
