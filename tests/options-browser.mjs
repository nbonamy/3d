import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

// Exercise the public entry point without any gallery code, bakes or images.
// Loading several combinations in one context catches stale uniforms and passes.
const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(640, 420)
try {
  const assets = []
  page.on('request', (r) => {
    if (/\.(jpg|bin|mp3|webp)(\?|$)/.test(r.url())) assets.push(r.url())
  })
  await page.route('**/fixture.html', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  const result = await page.evaluate(async () => {
    const { createEngine, createBuilder, createModelBuilder, createSunPath, daylight } =
      await import('/engine/index.js')
    const engine = createEngine(document.querySelector('canvas'))
    const world = {
      build() {
        const b = createBuilder(64, 123)
        b.box(0, 0, 0, 1, 1, 1, [0.83, 0.26, 0.07, 8], 0)
        b.box(0, -0.55, 0, 3, 0.1, 3, [0.26, 0.52, 0.53, 1], 0)
        return b.finish()
      },
    }
    const results = []
    const sun = createSunPath({ latitude: 45, longitude: 0 }).sunlightAt('2026-05-01', 700)
    for (const options of [
      {},
      {
        camera: { fov: 51, near: 0.03, far: 120 },
        sections: { stride: 12, overview: { height: 9, levels: [{}, {}, { hide: [2] }] } },
      },
      {
        materials: { types: { paint: 8 } },
        weather: { particles: { count: 100, min: [-2, 0, -2], size: [4, 3, 4] } },
      },
      {
        lighting: { circuits: 1, zones: [{ id: 0 }] },
        occlusion: { temporal: true },
        contacts: { bounds: [-2, -2, 2, 2], planes: [{ height: -0.5 }] },
      },
    ]) {
      const app = await engine.load({ ...world, rendering: { shadow: { size: 256 }, ...options } })
      app.resize(320, 240)
      app.camera.position.set(1.8, 1.3, 2.6)
      app.camera.lookAt(0, 0, 0)
      app.setLevel(3)
      app.environment.change(
        daylight({
          minutes: 700,
          solar: sun,
          weather: options.weather ? 'snow' : 'clear',
          switches: options.lighting ? [1] : [],
        }),
      )
      app.environment.update({ seconds: 1 })
      app.moved()
      app.render(1)
      const gl = app.renderer.getContext(),
        data = new Uint8Array(4)
      gl.readPixels(160, 120, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, data)
      results.push([app.camera.fov, app.camera.near, app.camera.far, gl.getError(), ...data])
    }
    // A half-transparent sign in front of a red wall. Check that the open
    // half reveals the wall, and that vertical faces respond to sky fill.
    const atlas = document.createElement('canvas')
    atlas.width = atlas.height = 32
    const ctx = atlas.getContext('2d')
    ctx.fillStyle = '#00ff00'
    ctx.fillRect(0, 0, 16, 32)
    function loadSign(viewer, hemisphere) {
      return viewer.load({
        build() {
          const b = createModelBuilder(64)
          b.patch(1, 1, (u, v) => [2 * u - 1, 2 * v - 1, 0], [1, 1, 1, 25])
          b.box(0, 0, -1.5, 6, 4, 0.02, [1, 0, 0, 8], 0)
          return b.finish()
        },
        aperture: 0,
        textures: { cutout: atlas.toDataURL() },
        lighting: { sun: [-1, 0, 1], sunlight: [0, 0, 0], skyTint: [0.5, 0.5, 0.5], shadowRadius: 3 },
        rendering: {
          hemisphere,
          materials: { types: { cutout: 25 } },
          temporal: false,
          volumetrics: false,
          shadow: { size: 128 },
        },
      })
    }
    const cutouts = []
    for (const hemisphere of [0, 1]) {
      const fixture = await loadSign(engine, hemisphere)
      fixture.resize(320, 240)
      fixture.camera.position.set(0, 0, 3)
      fixture.render(0)
      const gl = fixture.renderer.getContext()
      const pixel = (x) => {
        const rgba = new Uint8Array(4)
        gl.readPixels(x, 120, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
        return Array.from(rgba)
      }
      const left = pixel(110),
        right = pixel(210)
      fixture.uniforms.sunlight.value.set(1, 1, 1)
      fixture.render(1)
      cutouts.push([fixture.mode, left, right, pixel(228), pixel(295)])
    }
    const beam = await engine.load({
      build() {
        const b = createModelBuilder(64)
        b.box(0, 0, 0, 5, 3, 0.1, [0.6, 0.6, 0.6, 8])
        return b.finish()
      },
      aperture: 0,
      lighting: {
        lamps: [
          [0, 0, 2],
          [0, 0, 2],
        ],
        lampColor: [8, 8, 8],
        lampRange: [0.25, 1],
        sunlight: [0, 0, 0],
        ambient: 0,
      },
      rendering: {
        lighting: {
          fixtures: {
            lights: [
              { cone: 1, color: [0, 1, 0] },
              { color: [1, 0, 0], spot: { direction: [-1, 0, -2], inner: 4, outer: 10, range: [3, 5] } },
            ],
          },
        },
        shadow: { size: 128 },
        temporal: false,
        volumetrics: false,
      },
    })
    beam.resize(320, 240)
    beam.camera.position.set(0, 0, 4)
    function sampleBeam(still = false) {
      beam.render(1, still)
      const gl = beam.renderer.getContext()
      return [85, 160, 235].map((x) => {
        const pixel = new Uint8Array(4)
        gl.readPixels(x, 120, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        return pixel[0]
      })
    }
    const leftBeam = sampleBeam()
    beam.uniforms.fixtureDirection.value[1].set(1, 0, -2).normalize()
    const rightBeam = sampleBeam()
    beam.uniforms.fixtureColor.value[1].set(0, 0, 0, 0)
    const off = sampleBeam()
    // Start with no history targets, then alternate views. A still frame
    // would retain the previous beam if the history survived the switch.
    const { camera } = beam
    const projection = camera.projectionMatrix.clone()
    const inverse = camera.projectionMatrixInverse.clone()
    const stable = () =>
      projection.equals(camera.projectionMatrix) && inverse.equals(camera.projectionMatrixInverse)
    beam.setTemporal(true)
    sampleBeam(true)
    const jittered = camera.projectionMatrix.clone()
    beam.setTemporal(true)
    sampleBeam(true)
    const accumulated = !jittered.equals(camera.projectionMatrix) && beam.uniforms.frame.value === 1
    beam.setTemporal(false)
    const restored = stable()
    beam.uniforms.fixtureColor.value[1].set(1, 0, 0, 0)
    const direct = sampleBeam(true)
    beam.setTemporal(false)
    const repeat = sampleBeam(true)
    const unjittered = stable()
    beam.setTemporal(true)
    const fresh = sampleBeam(true)
    const restarted = jittered.equals(camera.projectionMatrix) && beam.uniforms.frame.value === 0
    const temporal = { accumulated, restored, direct, repeat, unjittered, fresh, restarted }
    const [first, second] = await Promise.all([engine.load(world), engine.load(world)])
    const superseded = first === null && !!second
    engine.dispose()
    engine.dispose()
    let disposed = false
    try {
      await engine.load(world)
    } catch {
      disposed = true
    }
    // A replacement renderer allocates 3D textures before loading its first scene.
    const canvas = document.createElement('canvas')
    const reuse = []
    for (const hemisphere of [0, 1]) {
      const viewer = createEngine(canvas, { mode: 'basic' })
      const gl = canvas.getContext('webgl2')
      const init = gl.getError()
      const sign = await loadSign(viewer, hemisphere)
      sign.resize(320, 240)
      sign.camera.position.set(0, 0, 3)
      sign.render(0)
      const pixel = new Uint8Array(4)
      gl.readPixels(110, 120, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      viewer.dispose()
      reuse.push({
        init,
        error: gl.getError(),
        green: pixel[1] > pixel[0],
        flip: gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),
        premultiply: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
      })
    }
    return { results, superseded, disposed, cutouts, leftBeam, rightBeam, off, temporal, reuse }
  })
  assert.deepEqual(
    result.reuse,
    Array(2).fill({ init: 0, error: 0, green: true, flip: false, premultiply: false }),
  )
  const { leftBeam, rightBeam, off } = result
  const { accumulated, restored, direct, repeat, unjittered, fresh, restarted } = result.temporal
  assert.ok(accumulated && restored && unjittered && restarted, JSON.stringify(result.temporal))
  assert.deepEqual(direct, rightBeam)
  assert.deepEqual(repeat, rightBeam)
  assert.ok(Math.abs(fresh[2] - rightBeam[2]) < 5, JSON.stringify({ fresh, rightBeam }))
  assert.ok(leftBeam[0] > leftBeam[2] + 100 && rightBeam[2] > rightBeam[0] + 100)
  assert.ok(leftBeam[1] < 30 && rightBeam[1] < 30 && off.every((red) => red < 30))
  for (const [mode, left, right, shadow, lit] of result.cutouts) {
    assert.equal(mode, 'hdr')
    assert.ok(lit[0] > shadow[0] + 30, JSON.stringify({ shadow, lit }))
    assert.ok(left[1] > left[0] + 50 && right[0] > right[1] + 50)
  }
  assert.ok(result.cutouts[0][1][1] > result.cutouts[1][1][1] + 15)
  assert.deepEqual(errors, [])
  assert.deepEqual(assets, [])
  assert.ok(result.superseded && result.disposed)
  assert.deepEqual(result.results[1].slice(0, 3), [51, 0.03, 120])
  for (const [, , , err, r, g, b, a] of result.results) {
    assert.equal(err, 0)
    assert.ok(r > g && g > b && a === 255, 'the center pixel should be on the lit orange box')
  }
  console.log('✓ independent scenes, optional passes, asset-free rendering, replacement and cleanup')
} finally {
  await browser.close()
  await server.close()
}
