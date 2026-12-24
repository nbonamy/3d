import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(400, 300)
try {
  await page.route('**/fixture.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  const result = await page.evaluate(async () => {
    const { createEngine, createModelBuilder, resolutionPreference } = await import('/engine/index.js')
    const canvas = document.querySelector('canvas')
    const resolutionKey = 'test.resolution'
    resolutionPreference(window, resolutionKey).set(1)
    const engine = createEngine(canvas, { resolutionKey })
    if (engine.getResolution().mode !== 1) throw Error('Missing pre-load resolution')
    engine.setResolution('auto')
    const item = { x: 0, z: 0 }
    const world = {
      build() {
        const b = createModelBuilder(32)
        b.box(0, -0.75, 0, 3, 0.5, 3, [0.2, 0.35, 0.4, 8])
        b.movable(item, () => b.box(0, 0, 0, 1, 1, 1, [1, 0, 0, 8]))
        return b.finish()
      },
      rendering: { shadow: { size: 128 }, temporal: false, environmentReflections: false },
    }
    const scene = await engine.load(world)
    const { renderer } = scene
    const gl = renderer.getContext()
    let draws = []
    const draw = gl.drawElements
    gl.drawElements = function (mode, count, ...args) {
      const [, , w, h] = this.getParameter(this.VIEWPORT)
      draws.push([w, h, count / 3])
      return draw.call(this, mode, count, ...args)
    }
    const reports = {}
    function setup(view) {
      view.resize(320, 200)
      view.camera.position.set(1, 1, 3)
      view.camera.lookAt(0, 0, 0)
    }
    function measure(name, t, view = scene) {
      draws = []
      view.render(t)
      const pixel = new Uint8Array(4)
      gl.readPixels(160, 100, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      if (gl.getError() || view.mode !== 'hdr' || pixel[0] < 30) throw Error('Bad output for ' + name)
      reports[name] = {
        shadow: draws.filter(([w, h]) => w === 128 && h === 128).length,
        casterTriangles: draws.filter(([w, h]) => w === 128 && h === 128).reduce((sum, d) => sum + d[2], 0),
        opaque: draws.filter(([w, h, count]) => w === 320 && h === 200 && count > 2).map((d) => d[2]),
        half: draws.filter(([w, h]) => w === 160 && h === 100).length,
        reduced: draws.filter(([w, h]) => w === 120 && h === 75).length,
        full: draws.filter(([w, h]) => w === 320 && h === 200).length,
        pixel: [...pixel],
      }
    }
    setup(scene)
    for (let i = 0; i < 6; i++) scene.render(0)
    measure('idle', 1)
    scene.uniforms.fogDensity.value = 0.5
    measure('fog', 1)
    scene.uniforms.fogDensity.value = 0
    measure('clear', 1)
    item.x = 0.1
    scene.model.updatePosition(item)
    measure('moved', 1)
    scene.model.geometry.index.needsUpdate = true
    measure('indices', 1)
    scene.model.geometry.setDrawRange(0, 69)
    measure('range', 1)
    scene.setShadowCenter(0, 0, 0)
    measure('center', 1)
    scene.setShadowCenter(0, 0, 0)
    measure('same', 2)
    scene.setShadowCenter(2, 3, 4)
    measure('shift', 2)
    scene.uniforms.aoStrength.value = 0
    measure('direct', 2)
    scene.setTemporal(true)
    measure('taa', 3)
    const reduced = await engine.load({
      ...world,
      rendering: {
        ...world.rendering,
        volumetrics: false,
        occlusion: { scale: 0.5 },
        shadow: false,
        renderScale: 0.75,
      },
    })
    setup(reduced)
    for (let i = 0; i < 6; i++) reduced.render(0)
    measure('scaled', 1, reduced)
    if (canvas.width !== 320 || canvas.height !== 200) throw Error('Render scale changed the canvas')
    const layered = await engine.load({
      build() {
        const b = createModelBuilder(32, { gpuTransforms: true })
        b.box(0, 0, 0, 1, 1, 1, [1, 0, 0, 8])
        b.section(1, () => b.box(-1, 0, 0, 1, 1, 1, [0, 1, 0, 8]))
        b.movable(item, () => b.box(1, 0, 0, 1, 1, 1, [0, 0, 1, 9]))
        b.box(0, 1, 0, 1, 1, 1, [1, 1, 1, 11])
        return b.finish()
      },
      rendering: {
        ...world.rendering,
        sections: {
          stride: 32,
          hidden: [1],
          nonCasters: [9],
          rotors: [{ material: 11, axis: [0, 1, 0], pivot: [0, 0, 0], hand: 0 }],
        },
        materials: { types: { mesh: 11 }, frontSide: [8] },
        depthPrepass: true,
        volumetrics: { steps: 12, adaptive: true },
      },
      lighting: { fog: 0.1 },
    })
    setup(layered)
    measure('batched', 1, layered)
    measure('steady', 2, layered)
    layered.uniforms.clockAngles.value.x = 0.5
    measure('hands', 2, layered)
    item.x += 1
    layered.model.updatePosition(item)
    measure('palette', 2, layered)
    layered.model.geometry.setDrawRange(0, 36)
    measure('stream', 2, layered)
    const adaptive = await engine.load({
      ...world,
      rendering: {
        ...world.rendering,
        temporal: true,
        shadow: false,
        volumetrics: false,
        adaptiveResolution: { minScale: 0.8 },
      },
    })
    let now = 0
    Object.defineProperty(document.timeline, 'currentTime', { configurable: true, get: () => now })
    adaptive.resize(100, 80)
    for (let i = 0; i < 140; i++) {
      now += 1000 / 30
      adaptive.render(i / 30)
    }
    const size = () => [canvas.width, canvas.height, adaptive.uniforms.sceneImage.value.image.width]
    reports.slow = size()
    for (let i = 0; i < 340; i++) {
      now += 1000 / 60
      adaptive.render(5 + i / 60)
    }
    reports.recovered = size()
    adaptive.render(12, true)
    reports.photo = size()
    if (gl.getError() || adaptive.mode !== 'hdr') throw Error('Adaptive rendering failed')
    delete document.timeline.currentTime
    // Test actual render targets, independently of the size reported by the API.
    let dpr = 2
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => dpr })
    for (const mode of ['auto', 'basic']) {
      const current = await engine.load(world, { mode })
      engine.setResolution('auto')
      current.resize(320, 200)
      current.camera.position.set(1, 1, 3)
      current.camera.lookAt(0, 0, 0)
      const sizes = []
      for (const scale of ['auto', 0.7, 0.5, 1, 'auto']) {
        engine.setResolution(scale)
        draws = []
        current.render(0, false, false)
        const info = engine.getResolution()
        const { width, height } = info
        if (!draws.some(([w, h, tris]) => w === width && h === height && tris === 24))
          throw Error('Incorrect geometry target ' + JSON.stringify({ mode, info, draws }))
        if (gl.getError() || canvas.width !== 640 || canvas.height !== 400) throw Error('Display changed')
        sizes.push(info)
      }
      dpr = 1
      current.render(1)
      sizes.push(engine.getResolution())
      current.resize(320, 200, 1.5)
      current.render(2)
      sizes.push(engine.getResolution())
      engine.setResolution(0.5)
      for (const capture of [false, true, true, false]) {
        draws = []
        if (capture) current.renderCapture(3)
        else current.render(3, true)
        const { mode: saved, width, height } = engine.getResolution()
        if (saved !== 0.5 || localStorage.getItem(resolutionKey) !== '0.5') throw Error('Capture changed the lock')
        const w = capture ? 480 : 240, h = capture ? 300 : 150
        if (width !== w || height !== h || !draws.some(([x, y, tris]) => x === w && y === h && tris === 24))
          throw Error('Wrong photo resolution ' + JSON.stringify({ width, height, capture, mode }))
      }
      current.renderCapture(4)
      current.render(5)
      if (engine.getResolution().width !== 240) throw Error('Did not return to gameplay resolution')
      dpr = 2
      reports[current.mode] = sizes
    }
    engine.dispose()
    // Viewport percentages must reach the actual geometry pass as well as
    // the canvas, without moving the CSS layout or changing the saved mode.
    canvas.style.cssText = 'width:320px;height:201px'
    const options = { resolutionBasis: 'viewport', allowSupersampling: true, resolutionKey: 'fixture.viewport' }
    const app = createEngine(canvas, options)
    if (!app.supportsViewportResolution || app.getResolution().saved) throw Error('Expected first-use Auto')
    if (app.resolutionModes.join() !== 'auto,2,1.5,1,0.75,0.5,0.25') throw Error('Missing resolution modes')
    app.setResolution(1, { persist: false })
    app.setResolution(1)
    if (!app.getResolution().saved || localStorage.getItem(options.resolutionKey) !== '1')
      throw Error('Could not commit an unchanged trial')
    for (const mode of ['auto', 'basic']) {
      const current = await app.load(world, { mode })
      setup(current)
      const expected = mode === 'auto' ? 'hdr' : 'basic'
      for (const density of [1, 2]) {
        dpr = density
        current.resize(320, 201, density === 1 ? 'high' : 'low')
        for (const factor of [2, 1.5, 1, 0.75, 0.5, 0.25]) {
          app.setResolution(factor)
          draws = []
          current.render(3, false, false)
          const w = 320 * factor, h = Math.floor(201 * factor)
          const info = app.getResolution()
          if (current.mode !== expected || gl.getError() || info.limited || info.testing ||
              info.mode !== factor || info.width !== w || info.height !== h ||
              canvas.width !== w || canvas.height !== h || canvas.clientWidth !== 320 || canvas.clientHeight !== 201 ||
              !draws.some(([x, y, tris]) => x === w && y === h && tris === 24))
            throw Error('Viewport mismatch ' + JSON.stringify({ expected, info, draws }))
        }
      }
    }
    const opening = await app.load(world)
    setup(opening)
    let ms = 0
    Object.defineProperty(document.timeline, 'currentTime', { configurable: true, get: () => ms })
    app.setResolution('auto')
    for (let i = 0; i < 10; i++) opening.render((ms += 17) / 1000)
    if (!app.getResolution().testing || canvas.width !== 640) throw Error('Expected the 2x trial')
    app.setResolution(0.75)
    opening.render(ms / 1000)
    if (canvas.width !== 240 || app.getResolution().testing || localStorage.getItem(options.resolutionKey + '.autoCeiling'))
      throw Error('Manual override did not cancel the trial')
    app.setResolution('auto')
    for (let i = 0; i < 50 && app.getResolution().testing; i++) {
      ms += canvas.width > 480 ? 1000 / 30 : 1000 / 60
      opening.render(ms / 1000, false, false)
    }
    const info = app.getResolution()
    if (info.testing || info.autoCeiling !== 1.5 || info.mode !== 'auto' || canvas.width !== 480 ||
        localStorage.getItem(options.resolutionKey) !== 'auto' || gl.getError())
      throw Error('Unexpected Auto decision ' + JSON.stringify(info))
    app.dispose()
    const reload = createEngine(canvas, options)
    setup(await reload.load(world, { mode: 'basic' }))
    if (reload.getResolution().testing || canvas.width !== 480) throw Error('Forgot measured ceiling')
    reload.dispose()
    const standard = createEngine(canvas, { ...options, allowSupersampling: false })
    setup(await standard.load(world, { mode: 'basic' }))
    if (canvas.width !== 320 || standard.resolutionModes.some(n => n > 1)) throw Error('Unexpected supersampling')
    standard.dispose()
    delete document.timeline.currentTime
    delete window.devicePixelRatio
    return reports
  })
  const { idle, fog, clear, moved, indices, range, same, shift, direct, taa, scaled } = result
  assert.equal(idle.half, 2, 'empty fog must only leave the two half-size bloom draws')
  assert.equal(fog.half, 3)
  assert.deepEqual(clear, idle)
  assert.equal(idle.shadow, 0)
  for (const step of [moved, indices, range, shift]) assert.equal(step.shadow, 1)
  assert.equal(same.shadow, 0)
  assert.equal(direct.full, idle.full - 1)
  assert.equal(taa.full, direct.full + 1)
  assert.equal(scaled.full, 1)
  assert.equal(scaled.reduced, 3, 'half-resolution AO and two bloom draws')
  assert.equal(result.batched.casterTriangles, 24)
  assert.deepEqual(
    result.batched.opaque,
    [12, 12, 12, 12, 12, 12],
    'two solids, their depth, the mesh and the sky',
  )
  assert.equal(result.steady.shadow, 0)
  for (const step of [result.hands, result.palette]) assert.equal(step.casterTriangles, 24)
  assert.equal(result.stream.casterTriangles, 12)
  assert.deepEqual(result.slow, [100, 80, 100], 'slow timestamps alone are not GPU pressure')
  assert.deepEqual(result.recovered, [100, 80, 100])
  assert.deepEqual(result.photo, [100, 80, 100])
  for (const pipeline of ['hdr', 'basic']) {
    const expected = ['auto', 0.7, 0.5, 1, 'auto', 'auto', 'auto'].map((mode, i) => {
      const outputWidth = i < 5 ? 640 : i === 5 ? 320 : 480
      const outputHeight = (outputWidth * 5) / 8
      const scale = mode === 'auto' ? 1 : mode
      return { mode, scale, width: outputWidth * scale, height: outputHeight * scale, outputWidth, outputHeight }
    })
    assert.deepEqual(result[pipeline], expected)
  }
  assert.deepEqual(errors, [])
  console.log('✓ inactive passes, shadow invalidation, temporal switching, resolution and Auto calibration')
} finally {
  await browser.close()
  await server.close()
}
