import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(320, 240)
try {
  await page.route('**/fixture.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  for (const cause of [
    'shader',
    'no-hdr',
    'restore',
    'shader+restore',
    'manual',
    'manual-broken',
    'surface',
  ]) {
    const result = await page.evaluate(async (cause) => {
      const { createEngine, createModelBuilder } = await import('/engine/index.js')
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true })
      if (cause === 'no-hdr') {
        const get = gl.getExtension.bind(gl)
        gl.getExtension = (name) => (name === 'EXT_color_buffer_float' ? null : get(name))
      }
      const engine = createEngine(canvas, { mode: cause.startsWith('manual') ? 'basic' : 'auto' })
      let builds = 0
      const broken = cause.startsWith('shader') || cause === 'manual-broken'
      const world = {
        build() {
          builds++
          const b = createModelBuilder(64)
          b.section(1, () => b.box(0, 0, 0, 1, 1, 1, [0.86, 0.1, 0.04, 8]))
          b.section(2, () => b.box(0, 0, 0, 1, 1, 1, [0.04, 0.12, 0.86, 8]))
          return b.finish()
        },
        rendering: {
          basicSky: true,
          materials:
            cause.endsWith('restore') || cause === 'surface'
              ? {
                  shader: {
                    uniforms: { uGreen: { value: 0.6 } },
                    fragment:
                      cause === 'surface'
                        ? 'invalid surface'
                        : `uniform float uGreen;
                   bool shadeSurface(float id,vec3 p,vec3 n,vec3 v,vec3 a,vec2 uv,out vec3 rgb){
                     rgb = vec3(a.r,uGreen,a.b);
                     return true;
                   }`,
                  },
                }
              : undefined,
          shadow: { size: 128 },
          sections: { stride: 32, overview: { height: 1, levels: [{ hide: [2] }, { hide: [1] }] } },
        },
        // A genuine link failure during the first frame, after load() has resolved.
        sky: broken
          ? 'vec3 atmosphere(vec3 d){return unknownColor;}'
          : `vec3 atmosphere(vec3 d){
               vec3 cloud = skyRadiance(d)*.05 + vec3(noise(d.xz*4.+time)*.02);
               return cloud + (solar.x>0. ? vec3(0.,1.,0.) : vec3(1.,0.,0.));
             }`,
      }
      const app = await engine.load(world)
      const { camera, model } = app
      app.resize(240, 160)
      camera.position.set(0, 2, 2)
      camera.lookAt(0, 0, 0)
      app.setLevel(2)
      function pixel(x = 120, y = 80) {
        const p = new Uint8Array(4)
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p)
        return [...p]
      }
      app.render(1)
      const initial = app.mode
      if (cause.endsWith('restore')) {
        const ext = gl.getExtension('WEBGL_lose_context')
        const once = (name) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('Timed out waiting for ' + name)), 8000)
            canvas.addEventListener(
              name,
              () => {
                clearTimeout(timer)
                resolve()
              },
              { once: true },
            )
          })
        const lost = once('webglcontextlost')
        ext.loseContext()
        await lost
        // The loss event must finish dispatching before restoration can be requested.
        await new Promise(requestAnimationFrame)
        app.render(1)
        const restored = once('webglcontextrestored')
        ext.restoreContext()
        await restored
        // An idle viewer might never ask the engine for another frame.
        await new Promise(requestAnimationFrame)
      }
      const blue = pixel()
      const sky = pixel(8, 150)
      app.setTemporal(false)
      app.setTemporal(true)
      app.uniforms.sun.value.x = -1
      const same = camera === app.camera && model === app.model && builds === 1
      if (cause.endsWith('restore')) app.uniforms.uGreen.value = 0
      app.setLevel(1)
      app.render(2)
      const red = pixel()
      const sunset = pixel(8, 150)
      const err = gl.getError()
      let x = 0
      const next = await engine.load({
        build() {
          const b = createModelBuilder(64)
          b.box(0, -0.05, 0, 3, 0.1, 3, [0.7, 0.5, 0.3, 7])
          return b.finish()
        },
        rendering: {
          materials: { types: { hardwood: 7 } },
          contacts: {
            bounds: [-1.5, -1.5, 1.5, 1.5],
            planes: [{ height: 0 }],
            moving: () => [{ x, z: 0, w: 0.6, d: 0.6, height: 0.06, opacity: 0.75 }],
          },
        },
      })
      next.resize(240, 160)
      next.camera.position.set(0, 2, 0)
      next.camera.lookAt(0, 0, 0)
      next.render(0)
      const shadow = pixel()[0]
      x = 1
      next.moved()
      next.render(0)
      const lit = pixel()[0]
      const row = new Uint8Array(100 * 4)
      gl.readPixels(70, 80, 100, 1, gl.RGBA, gl.UNSIGNED_BYTE, row)
      const samples = row.filter((_, i) => i % 4 === 0)
      const grain = Math.max(...samples) - Math.min(...samples)
      const mode = next.mode
      // Only a user preference can be overridden. GPU failures persist even
      // when a later world explicitly requests automatic selection.
      const retry = await engine.load(
        { build: world.build, rendering: { shadow: { size: 128 } } },
        { mode: 'auto' },
      )
      retry.resize(240, 160)
      retry.camera.position.z = 3
      retry.render(0)
      const automatic = retry.mode
      engine.dispose()
      return { initial, mode, automatic, same, blue, red, err, shadow, lit, grain, broken, sky, sunset }
    }, cause)
    assert.equal(result.initial, cause === 'restore' ? 'hdr' : 'basic')
    assert.equal(result.mode, 'basic')
    assert.equal(result.automatic, cause.startsWith('manual') ? 'hdr' : 'basic')
    assert.ok(result.same, 'preserve the live model and camera')
    assert.ok(result.blue[2] > result.blue[0] + 30, cause + ' level 2 ' + result.blue)
    assert.ok(result.red[0] > result.red[2] + 30, cause + ' level 1 ' + result.red)
    if (cause.endsWith('restore')) assert.ok(result.blue[1] > result.red[1] + 70, 'uniform survives fallback')
    if (result.broken) {
      assert.deepEqual(result.sky, result.sunset, 'invalid sky falls back to the background')
    } else {
      assert.ok(result.sky[1] > result.sky[0] + 100, cause + ' procedural sky ' + result.sky)
      assert.ok(result.sunset[0] > result.sunset[1] + 100, cause + ' solar tracks sun ' + result.sunset)
    }
    assert.equal(result.err, 0)
    assert.ok(result.grain > 15, 'wood grain is visible in basic mode')
    assert.ok(result.lit > result.shadow + 30, 'contact shadows move with the model')
    console.log('✓', cause, 'renders both levels and selects', result.automatic, 'on explicit auto reload')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
