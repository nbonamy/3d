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

const viewportOptions = { resolutionBasis: 'viewport', allowSupersampling: true }

test('a standard viewport offers 100% or lower and ignores supersampling data', () => {
  const values = new Map([['game', '2'], ['game.autoCeiling', '1.5']])
  const win = { localStorage: { getItem: key => values.get(key) } }
  const pref = resolutionPreference(win, 'game', { resolutionBasis: 'viewport' })
  assert.deepEqual(pref.modes, ['auto', 1, 0.75, 0.5, 0.25])
  assert.equal(pref.mode, 'auto')
  assert.equal(pref.saved, false)
  assert.equal(pref.autoCeiling, null)
  for (const n of [1.5, 2]) {
    assert.throws(() => pref.set(n), RangeError)
    assert.throws(() => pref.setAutoCeiling(n), RangeError)
  }
  const { display, check } = viewportDisplay(2, 16384, 16384, false)
  display.resize(1728, 1117, 'high')
  check(1728, 1117)
  assert.equal(display.info().testing, false)
})

test('viewport choices survive trials and migrate only the selected storage key', () => {
  const saved = new Map()
  const win = { localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) } }
  const read = () => resolutionPreference(win, 'view', viewportOptions)
  const pref = read()
  assert.equal(pref.mode, 'auto')
  assert.equal(pref.saved, false)
  assert.equal(pref.autoCeiling, null)
  pref.set(2, { persist: false })
  assert.equal(pref.mode, 2)
  assert.equal(pref.saved, false)
  assert.equal(saved.size, 0)
  pref.set(2)
  assert.equal(read().mode, 2)
  pref.set('auto')
  pref.set(1.5, { persist: false })
  assert.equal(read().mode, 'auto')
  assert.equal(read().saved, true)
  pref.setAutoCeiling(1.5)
  assert.equal(read().autoCeiling, 1.5)
  assert.equal(read().mode, 'auto')
  for (const n of [0.25, 0.5, 0.75, 1, 1.5, 2]) {
    pref.set(n)
    assert.equal(read().mode, n)
    assert.equal(read().autoCeiling, 1.5)
  }
  for (const n of ['1', NaN, 0, -1, 0.1, 3, Infinity, null]) assert.throws(() => pref.set(n))
  for (const n of [0.5, 1.25, 3, 'auto', NaN]) assert.throws(() => pref.setAutoCeiling(n))
  for (const value of ['0.85', '0.7']) {
    saved.set('view', value)
    saved.set('other', value)
    assert.equal(read().mode, 0.75)
    assert.equal(saved.get('view'), '0.75')
    assert.equal(saved.get('other'), value)
  }
  saved.set('view', 'broken')
  saved.set('view.autoCeiling', '4')
  assert.equal(read().saved, false)
  assert.equal(read().autoCeiling, null)
  assert.throws(() => resolutionPreference(win, 'view', { resolutionBasis: 'invalid' }), RangeError)
  const blocked = resolutionPreference({ get localStorage() { throw Error('denied') } }, 'view', viewportOptions)
  blocked.set(1.5)
  blocked.setAutoCeiling(2)
  assert.equal(blocked.mode, 1.5)
  assert.equal(blocked.autoCeiling, 2)
})

function viewportDisplay(dpr = 2, maxBuffer = 16384, maxViewport = 16384, allowSupersampling = true) {
  const win = { devicePixelRatio: dpr }
  const pref = resolutionPreference(win, null, { resolutionBasis: 'viewport', allowSupersampling })
  const doc = { defaultView: win, timeline: { currentTime: 0 } }
  const display = createDisplay({ ownerDocument: doc }, pref)
  const gl = {
    MAX_RENDERBUFFER_SIZE: 1, MAX_VIEWPORT_DIMS: 2,
    isContextLost: () => false,
    getParameter: name => name === 1 ? maxBuffer : [maxViewport, maxViewport],
  }
  let output, target, aspect
  const scene = {
    renderer: { getContext: () => gl, capabilities: { maxTextureSize: 16384 } },
    resize(w, h, ratio) { output = [w, h]; aspect = ratio },
    resizeTargets(w, h) { target = [w, h] },
  }
  function check(w, h, limited = false) {
    assert.deepEqual(output, [w, h])
    assert.deepEqual(target, output)
    assert.equal(display.info().limited, limited)
  }
  display.bind(scene)
  function frame(dt) {
    doc.timeline.currentTime += dt
    display.before(false, false)
    display.after()
    return display.info()
  }
  return { display, win, doc, pref, scene, check, frame, get aspect() { return aspect } }
}

test('manual viewport sizes are identical at every density, quality and window size', () => {
  const sizes = [[0.25, 432, 279], [0.5, 864, 558], [0.75, 1296, 837], [1, 1728, 1117],
    [1.5, 2592, 1675], [2, 3456, 2234]]
  for (const dpr of [1, 1.25, 2, 3]) {
    const view = viewportDisplay(dpr)
    const { display, pref, check } = view
    for (const tier of ['high', 'medium', 'low', { maxDpr: 0.75, maxPixels: 640000 }]) {
      display.resize(1728, 1117, tier)
      for (const [mode, w, h] of sizes) {
        pref.set(mode)
        display.reset()
        display.before(false, true)
        check(w, h)
        assert.equal(view.aspect, 1728 / 1117)
      }
    }
    display.resize(608, 400, 'low')
    check(1216, 800)
    display.bind(view.scene)
    check(1216, 800)
    display.resize(608, 400, 1.5)
    display.before(true, false, true)
    check(912, 600)
    display.resize(608, 400, 'low')
    check(1216, 800)
  }
})

test('High Auto can use a measured ceiling without exceeding DPR or changing other profiles', () => {
  const { display, win, pref, check } = viewportDisplay()
  display.resize(1728, 1117)
  check(1728, 1117)
  for (const n of [1, 1.5, 2]) {
    pref.setAutoCeiling(n)
    display.reset()
    check(1728 * n, Math.floor(1117 * n))
  }
  win.devicePixelRatio = 1
  display.before(false, true)
  check(1728, 1117)
  win.devicePixelRatio = 2
  display.before(false, true)
  check(3456, 2234)
  for (const tier of ['medium', 'low', { maxDpr: 1.2, maxPixels: 480000 }]) {
    display.resize(1728, 1117, tier)
    check(...outputSize(1728, 1117, 1, tier))
  }
})

test('manual and measured sizes respect texture, drawing buffer and area limits', () => {
  for (const view of [viewportDisplay(2, 2048), viewportDisplay(2, 4096, 2048)]) {
    view.pref.set(2)
    view.display.resize(1600, 900)
    view.check(2048, 1152, true)
    assert.equal(view.display.info().mode, 2)
    view.display.resize(960, 540)
    view.check(1920, 1080)
  }
  const { pref, display, check } = viewportDisplay()
  pref.set(2)
  display.resize(4096, 2048)
  check(4096, 2048, true)
  pref.setAutoCeiling(2)
  pref.set('auto')
  display.reset()
  check(4096, 2048)
  pref.set(0.25)
  display.resize(1, 1)
  check(1, 1)
})

test('opening draws measure the fastest sustainable eligible Auto tier and cache it separately', () => {
  for (const [dpr, best] of [[2, 2], [2, 1.5], [2, 1], [1.5, 1.5], [3, 2]]) {
    const { display, pref, frame, check } = viewportDisplay(dpr)
    assert.deepEqual(pref.modes, ['auto', 2, 1.5, 1, 0.75, 0.5, 0.25])
    display.resize(1200, 800)
    const tried = new Set()
    let elapsed = 0
    while (display.info().testing && elapsed < 1000) {
      const ratio = display.info().width / 1200
      tried.add(ratio)
      assert.ok(ratio <= dpr)
      const dt = ratio <= best ? 1000 / 60 : 1000 / 30
      elapsed += dt
      assert.equal(frame(dt).mode, 'auto')
    }
    assert.ok(tried.has(1) && tried.has(best))
    assert.ok(elapsed < 900)
    assert.equal(pref.autoCeiling, best)
    assert.equal(pref.saved, false)
    check(1200 * best, 800 * best)
    display.resize(1200, 800)
    assert.equal(display.info().testing, false)
    check(1200 * best, 800 * best)
  }
})

test('manual selection, hiding, reload and capture cannot save an unfinished benchmark', () => {
  const { display, doc, pref, check, frame, scene } = viewportDisplay()
  display.resize(800, 600)
  for (let i = 0; i < 20 && display.info().width === 800; i++) frame(16)
  check(1600, 1200)
  doc.hidden = true
  frame(30)
  assert.equal(pref.autoCeiling, null)
  check(800, 600)
  doc.hidden = false
  display.bind(scene)
  for (let i = 0; i < 6; i++) frame(16)
  display.before(true, false, true)
  check(800, 600)
  assert.equal(pref.autoCeiling, null)
  pref.set(0.75)
  display.reset()
  for (let i = 0; i < 40; i++) frame(16)
  check(600, 450)
  assert.equal(pref.autoCeiling, null)
  assert.equal(display.info().testing, false)
})

test('Auto avoids allocations above display and GPU limits', () => {
  for (const [dpr, limit] of [[1, 16384], [2, 1024]]) {
    const { display, pref, check } = viewportDisplay(dpr, limit)
    display.resize(960, 600)
    check(960, 600)
    assert.equal(display.info().testing, false)
    assert.equal(pref.autoCeiling, null)
  }
})

test('opening calibration ignores duplicate draws and compares against CPU-bound cadence', () => {
  const { display, frame, pref } = viewportDisplay()
  display.resize(800, 600)
  for (let i = 0; i < 32; i++) frame(0)
  assert.equal(display.info().width, 800)
  for (let i = 0; i < 32; i++) frame(1000 / 30)
  assert.equal(pref.autoCeiling, 2)
  assert.equal(display.info().testing, false)
})

test('a stalled or sporadic opening cannot leave an oversized trial running', () => {
  const { display, frame, check, pref } = viewportDisplay()
  display.resize(800, 600)
  for (let i = 0; i < 12; i++) frame(16)
  check(1600, 1200)
  for (let i = 0; i < 6; i++) frame(180)
  check(800, 600)
  assert.equal(display.info().testing, false)
  assert.equal(pref.autoCeiling, null)
})

test('a cold shader and two slow candidates can complete within a second', () => {
  const { display, pref, frame, check } = viewportDisplay()
  display.resize(1728, 1117)
  let elapsed = 0, previous
  const samples = new Set()
  frame(0)
  while (display.info().testing && elapsed < 1000) {
    const w = display.info().width
    // Cold first draw, then two expensive buffer reallocations.
    const cost = w === 1728 ? 184 : w === 3456 ? 84 : 134
    const dt = w !== previous ? cost : w === 1728 ? 1000 / 60 : 1000 / 30
    elapsed += dt
    samples.add(w)
    previous = w
    frame(dt)
  }
  assert.deepEqual([...samples], [1728, 3456, 2592])
  assert.equal(pref.autoCeiling, 1)
  check(1728, 1117)
})

test('a hidden or unmeasurable first frame does not permanently skip calibration', () => {
  const { display, doc, frame, pref } = viewportDisplay()
  doc.hidden = true
  display.resize(800, 600)
  frame(30)
  doc.hidden = false
  for (let i = 0; i < 32; i++) frame(16)
  assert.equal(pref.autoCeiling, 2)
})

test('a calibrated ceiling still adapts to GPU pressure while manual stays locked', () => {
  const { win, doc, display, pref, scene, check } = viewportDisplay()
  let pending
  win.setTimeout = callback => { pending = callback }
  win.clearTimeout = () => { pending = undefined }
  Object.assign(scene.renderer.getContext(), {
    TIMEOUT_EXPIRED: 1, fenceSync: () => ({}), flush() {}, deleteSync() {}, clientWaitSync: () => 1,
  })
  const render = (count, fps) => {
    for (let i = 0; i < count; i++) {
      pending?.()
      pending = undefined
      doc.timeline.currentTime += 1000 / fps
      display.before(false, true)
      display.after()
    }
  }
  display.resize(800, 600)
  render(40, 60)
  check(1600, 1200)
  render(56, 30)
  assert.equal(display.info().width, 1440)
  assert.equal(display.info().outputWidth, 1600)
  assert.equal(pref.mode, 'auto')
  assert.equal(pref.autoCeiling, 2)
  pref.set(1)
  display.reset()
  render(150, 30)
  check(800, 600)
  assert.equal(pending, undefined)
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

test('WebGPU completion sampling is asynchronous, cancellable and ignores a late CPU timer', async () => {
  const { completionProbe } = await import('../engine/render/display.js')
  let pending, timer, now = 0, requests = 0
  const win = {
    performance: { now: () => now },
    setTimeout(fn) { timer = fn },
    clearTimeout() { timer = undefined },
  }
  const probe = completionProbe(() => new Promise(resolve => { requests++; pending = resolve }), win, 16)
  probe.submit(0)
  pending()
  await Promise.resolve()
  assert.equal(probe.read(), false)
  probe.submit(50)
  assert.equal(requests, 1)
  probe.submit(120)
  now += 16
  timer()
  assert.equal(probe.read(), true)
  const old = pending
  probe.cancel()
  probe.submit(240)
  old()
  await Promise.resolve()
  now += 44
  timer()
  assert.equal(probe.read(), undefined)
  probe.submit(400)
  probe.cancel()
  pending()
  await Promise.resolve()
  assert.equal(probe.read(), undefined)
})
