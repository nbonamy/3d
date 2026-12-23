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
    const { createEngine, createModelBuilder } = await import('/engine/index.js')
    const canvas = document.querySelector('canvas')
    const engine = createEngine(canvas)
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
    engine.dispose()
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
  assert.deepEqual(result.slow, [100, 80, 80])
  assert.deepEqual(result.recovered, [100, 80, 85])
  assert.deepEqual(result.photo, [100, 80, 100])
  assert.deepEqual(errors, [])
  console.log('✓ inactive passes, shadow invalidation, temporal switching and internal resolution')
} finally {
  await browser.close()
  await server.close()
}
