import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(480, 320)
try {
  await page.route('**/fixture.html', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  const results = await page.evaluate(async () => {
    const { createEngine, createModelBuilder } = await import('/engine/index.js')
    const engine = createEngine(document.querySelector('canvas'))
    async function check(distance, temporal) {
      const scene = await engine.load({
        build() {
          const b = createModelBuilder(64)
          b.box(0, -0.05, -28, 40, 0.1, 80, [0.05, 0.05, 0.05, 26])
          b.box(0, 4, -44, 8, 2, 0.1, [3, 0, 0, 28])
          return b.finish()
        },
        aperture: 0,
        sky: 'vec3 atmosphere(vec3 d){return vec3(.01);}',
        environment: { resolution: 32, center: [0, 1, 0], far: 5 },
        lighting: { sunlight: [0, 0, 0] },
        rendering: {
          camera: { far: 100, near: 0.2 },
          shadow: { size: 128 },
          volumetrics: false,
          temporal,
          motionBlur: 1,
          materials: { types: { wetAsphalt: 26, led: 28 } },
          reflections: { distance, ripple: 0 },
          sprites: { capacity: 2, sharp: true, color: [0, 3, 0] },
        },
      })
      const { renderer, camera } = scene
      camera.position.set(0, 2, 0)
      scene.resize(480, 320)
      const gl = renderer.getContext()
      function draw() {
        scene.render(1)
        const pixels = new Uint8Array(480 * 320 * 4)
        gl.readPixels(0, 0, 480, 320, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        let red = 0,
          green = 0
        for (let i = 0; i < pixels.length; i += 4) {
          if (i < 480 * 4 * 125 && pixels[i] > pixels[i + 1] + 80) red++
          if (pixels[i + 1] > pixels[i] + 80) green++
        }
        return { red, green }
      }
      const clear = draw()
      const mist = { x: 1.55, y: 1, z: -4, size: 0.16, opacity: 1, aspect: 0.34 }
      scene.setSprites([mist])
      const still = draw()
      camera.position.x = -0.25
      mist.x -= 0.25
      scene.setSprites([mist])
      const moving = draw()
      scene.setSprites([{ ...mist, y: -1 }])
      const hidden = draw()
      scene.setSprites([])
      const removed = draw()
      return { clear, still, moving, hidden, removed, mode: scene.mode, error: gl.getError() }
    }
    const result = [await check(23, false), await check(45, false), await check(45, true)]
    engine.dispose()
    return result
  })
  assert.deepEqual(errors, [])
  assert.ok(results[1].clear.red > results[0].clear.red + 40, JSON.stringify(results))
  for (const { mode, still, moving, hidden, removed, error } of results) {
    assert.equal(mode, 'hdr')
    assert.equal(error, 0)
    assert.ok(
      still.green > 20 && Math.abs(still.green - moving.green) <= 2,
      JSON.stringify({ still, moving }),
    )
    assert.equal(hidden.green + removed.green, 0)
  }
  console.log('✓ long wet reflections and depth-tested sharp spray with camera motion and temporal AA')
} finally {
  await browser.close()
  await server.close()
}
