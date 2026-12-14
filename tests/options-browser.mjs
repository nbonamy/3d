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
    const { createEngine, createBuilder, createSunPath, daylight } = await import('/engine/index.js')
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
    return { results, superseded, disposed }
  })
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
