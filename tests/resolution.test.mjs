import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolutionController } from '../engine/render/resolution.js'

function simulated(options, ceiling = 1) {
  const controller = resolutionController(options, ceiling)
  let t = 0
  function feed(hz, seconds = 1, hidden = false) {
    for (let i = 0; i < Math.round(hz * seconds); i++) {
      t += 1000 / hz
      controller.sample(t, hidden)
    }
    return controller.scale
  }
  return { feed, controller }
}

test('sustained slow rendering reduces internal size, stable play recovers more slowly', () => {
  const { feed, controller } = simulated(true)
  assert.equal(feed(60), 1)
  assert.equal(feed(30, 0.3), 1)
  assert.equal(feed(60, 2), 1)
  assert.ok(feed(38, 2.5) < 1)
  assert.equal(feed(38, 5), 0.65)
  assert.equal(feed(60, 1), 0.65)
  assert.ok(feed(60, 6) > 0.65)
  assert.equal(feed(60, 45), 1)
  assert.equal(controller.scale, 1)
})

test('paused tabs, one-off hitches, duplicate draws and sparse input do not change resolution', () => {
  const { feed, controller } = simulated({ targetFPS: 50, minScale: 0.6 }, 0.8)
  for (let i = 0; i < 10; i++) {
    feed(60, 0.3)
    feed(5, 0.2)
  }
  assert.equal(feed(12, 8, true), 0.8)
  assert.equal(feed(2, 5), 0.8)
  assert.equal(feed(50, 5), 0.8)
  controller.sample(50000)
  for (let i = 0; i < 240; i++) controller.sample(50000)
  assert.equal(controller.scale, 0.8)
  assert.equal(feed(25, 7), 0.6)
  controller.reset()
  assert.equal(controller.scale, 0.8)
})

test('a disabled controller has no clock or frame cost', () => {
  assert.equal(resolutionController(false, 1), null)
  for (const options of [{ minScale: -1 }, { targetFPS: 0 }, { minScale: 0.9 }, { targetFPS: NaN }])
    assert.throws(() => resolutionController(options, 0.8), RangeError)
})
