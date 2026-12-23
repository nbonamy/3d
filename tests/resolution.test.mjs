import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolutionController, outputSize, resolutionPreference } from '../engine/render/resolution.js'
import { createDisplay } from '../engine/render/display.js'

test('a density-aware output ceiling, with an explicit ratio for existing callers', () => {
  const size = (dpr, tier) => outputSize(1440, 900, dpr, tier)
  assert.deepEqual(size(1), [1440, 900])
  assert.deepEqual(size(1.25), [1800, 1125])
  assert.deepEqual(size(2), [1939, 1211])
  assert.deepEqual(size(3, 'high'), [1939, 1211])
  assert.deepEqual(size(2, 'medium'), [1788, 1118])
  assert.deepEqual(size(1, 'medium'), [1440, 900])
  assert.deepEqual(size(2, 'low'), [1011, 632])
  assert.deepEqual(size(1, 2), [2880, 1800])
  assert.deepEqual(outputSize(390, 844, 3), [780, 1688])
  assert.deepEqual(outputSize(390, 844, 3, { maxDpr: 1.8, maxPixels: 780000 }), [600, 1299])
  assert.deepEqual(size(2, { maxDpr: 0.9, maxPixels: 1280000 }), [1296, 810])
  assert.deepEqual(outputSize(8000, 20, 2, 'high', 4096), [4096, 10])
  assert.deepEqual(outputSize(1, 1, 0.75), [1, 1])
  for (const tier of [0, -1, NaN, Infinity, 'missing', null, {}, { maxDpr: 1, maxPixels: 0 }])
    assert.throws(() => size(2, tier))
})

test('manual settings are scoped, validated, and work without storage', () => {
  const saved = new Map()
  const win = { localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) } }
  const a = resolutionPreference(win, 'one')
  assert.equal(a.mode, 'auto')
  a.set(0.7)
  assert.equal(resolutionPreference(win, 'one').mode, 0.7)
  assert.equal(resolutionPreference(win, 'two').mode, 'auto')
  for (const value of ['0.7', NaN, -1, 0, 1.01, Infinity, false, {}, null]) assert.throws(() => a.set(value))
  assert.equal(a.mode, 0.7)
  a.set(1)
  assert.equal(resolutionPreference(win, 'one').mode, 1)
  a.set('auto')
  assert.equal(resolutionPreference(win, 'one').mode, 'auto')
  saved.set('one', 'broken')
  assert.equal(resolutionPreference(win, 'one').mode, 'auto')
  const privateWindow = { get localStorage() { throw Error('denied') } }
  const b = resolutionPreference(privateWindow, 'test')
  b.set(0.85)
  assert.equal(b.mode, 0.85)
  resolutionPreference(win).set(0.5)
  assert.equal(saved.size, 1)
})

function simulated(options, ceiling = 1) {
  const controller = resolutionController(options, ceiling)
  let t = 0
  function feed(hz, seconds = 1, busy = null, hidden = false) {
    for (let i = 0; i < Math.round(hz * seconds); i++) {
      t += 1000 / hz
      controller.sample(t, hidden, controller.measuring ? busy : null)
    }
    return controller.scale
  }
  return { feed, controller }
}

test('slow CPU, sparse renderer evidence and a single hitch cannot reduce resolution', () => {
  const { feed, controller } = simulated(true)
  assert.equal(feed(22, 12, false), 1)
  assert.equal(feed(25, 12), 1)
  assert.equal(feed(24, 0.15, true), 1)
  assert.equal(feed(60, 2), 1)
  for (let i = 0; i < 10; i++) {
    feed(32, 0.1, true)
    feed(32, 0.7, false)
  }
  assert.equal(controller.scale, 1)
})

test('sustained GPU pressure reduces internal size, stable play recovers more slowly', () => {
  const { feed, controller } = simulated(true)
  assert.equal(feed(60), 1)
  assert.equal(feed(30, 0.3), 1)
  assert.equal(feed(60, 2), 1)
  // Simulate a fill-limited scene. Reducing the scene size pays off in
  // the next sample, independently of where the sampling window ends.
  const steps = new Set()
  for (let i = 0; i < 100; i++) {
    const fps = Math.round(23 / controller.scale ** 2)
    steps.add(feed(fps, 0.1, true))
  }
  assert.deepEqual([...steps], [1, 0.9, 0.8, 0.7, 0.65])
  assert.equal(feed(60, 1), 0.65)
  assert.ok(feed(60, 6) > 0.65)
  assert.equal(feed(60, 45), 1)
  assert.equal(controller.scale, 1)
})

test('a reduction that fails to improve cadence rolls back and backs off', () => {
  const { feed } = simulated(true)
  assert.ok(feed(30, 2, true) < 1)
  assert.equal(feed(30, 2, true), 1)
  assert.equal(feed(30, 4, true), 1)
})

test('a responsive GPU suppresses redundant probes during prolonged CPU work', () => {
  const { feed, controller } = simulated(true)
  feed(30, 2, false)
  assert.equal(controller.measuring, false)
  feed(30, 1.5, false)
  assert.equal(controller.measuring, true)
  assert.equal(controller.scale, 1)
})

test('paused tabs, one-off hitches, duplicate draws and sparse input do not change resolution', () => {
  const { feed, controller } = simulated({ targetFPS: 50, minScale: 0.6 }, 0.8)
  for (let i = 0; i < 10; i++) {
    feed(60, 0.3)
    feed(5, 0.2)
  }
  assert.equal(feed(12, 8, true, true), 0.8)
  assert.equal(feed(2, 5), 0.8)
  assert.equal(feed(50, 5), 0.8)
  controller.sample(50000)
  for (let i = 0; i < 240; i++) controller.sample(50000)
  assert.equal(controller.scale, 0.8)
  assert.ok(feed(25, 2, true) < 0.8)
  assert.equal(feed(32, 2, true), 0.6)
  controller.reset()
  assert.equal(controller.scale, 0.8)
})

test('a disabled controller has no clock or frame cost', () => {
  assert.equal(resolutionController(false, 1), null)
  for (const options of [{ minScale: -1 }, { targetFPS: 0 }, { minScale: 0.9 }, { targetFPS: NaN }])
    assert.throws(() => resolutionController(options, 0.8), RangeError)
})

test('only active, slow Auto draws schedule nonblocking GPU checks, which stop on override or dispose', () => {
  let pending, probes = 0, released = 0, result
  const win = {
    devicePixelRatio: 2,
    setTimeout(callback, ms) {
      assert.equal(pending, undefined)
      assert.equal(ms, 1000 / 60)
      pending = callback
      return 1
    },
    clearTimeout(id) {
      assert.equal(id, 1)
      pending = undefined
    },
  }
  const gl = {
    TIMEOUT_EXPIRED: 1, WAIT_FAILED: 2,
    isContextLost: () => false,
    fenceSync: () => ++probes,
    flush() {},
    clientWaitSync(fence, flags, timeout) {
      assert.deepEqual([fence, flags, timeout], [probes, 0, 0])
      return result
    },
    deleteSync() { released++ },
  }
  const doc = { defaultView: win, timeline: { currentTime: 0 } }
  const prefs = resolutionPreference(win)
  const display = createDisplay({ ownerDocument: doc }, prefs)
  let output, target, resizes = 0
  display.bind({
    renderer: { getContext: () => gl, capabilities: { maxTextureSize: 4096 } },
    resize(w, h) { output = [w, h]; resizes++ },
    resizeTargets(w, h) { target = [w, h] },
  })
  const run = (fps, seconds, playing = true) => {
    for (let i = 0; i < fps * seconds; i++) {
      pending?.()
      pending = undefined
      doc.timeline.currentTime += 1000 / fps
      display.before(false, playing)
      display.after()
    }
  }
  display.resize(400, 300, 1.5)
  run(30, 3)
  assert.deepEqual(target, [600, 450])
  display.resize(400, 300)
  run(60, 2)
  run(30, 4, false)
  doc.hidden = true
  run(25, 4)
  doc.hidden = false
  assert.equal(probes, 0)
  result = gl.WAIT_FAILED
  run(30, 3)
  assert.ok(probes > 0 && probes < 30)
  assert.deepEqual(target, [800, 600])
  result = gl.TIMEOUT_EXPIRED
  run(30, 1.1)
  assert.deepEqual(target, [720, 540])
  run(40, 1.2)
  for (let i = 0; !pending && i < 10; i++) run(40, 1 / 40)
  assert.ok(pending)
  prefs.set(0.5)
  display.reset()
  assert.equal(pending, undefined)
  assert.equal(released, probes)
  const count = probes
  run(20, 6)
  assert.equal(probes, count)
  assert.deepEqual(target, [400, 300])
  assert.deepEqual(output, [800, 600])
  assert.equal(resizes, 2)
  prefs.set('auto')
  display.reset()
  run(30, 1)
  display.dispose()
  assert.equal(released, probes)
  assert.equal(pending, undefined)
})
