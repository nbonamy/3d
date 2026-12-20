import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(400, 240)
try {
  await page.route('**/fixture.html', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  const results = await page.evaluate(async () => {
    const { createEngine, createModelBuilder } = await import('/engine/index.js')
    function map(fill, width = 32) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 32
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = fill
      ctx.fillRect(0, 0, width, 32)
      return canvas.toDataURL()
    }
    const results = []
    for (const mode of ['auto', 'basic']) {
      const engine = createEngine(document.createElement('canvas'), { mode })
      const part = {}
      const scene = await engine.load({
        build() {
          const b = createModelBuilder(64)
          b.box(-1.1, 0, 0, 0.7, 1, 0.1, [1, 1, 1, 23])
          b.box(1.1, 0, 0, 0.7, 1, 0.1, [1, 1, 1, 24])
          b.box(0, -0.8, 0, 4, 0.2, 6, [0.2, 0.2, 0.2, 26])
          b.box(1, -0.69, 0, 0.25, 0.02, 6, [1, 1, 1, 29])
          b.movable(part, () => {
            b.box(0, 0, 0, 0.65, 0.6, 0.1, [1, 0, 0, 28])
            b.patch(1, 1, (u, v) => [u - 0.5, v - 0.5, 0.2], [0, 0.1, 0.3, 30])
          })
          // A terrain seam can share vertices with rock. Keep the snow ID
          // on the provoking vertex while the RGB tint remains interpolated.
          const built = b.finish()
          const { index, attributes } = built.geometry
          for (let i = 0; i < 24; i++) attributes.pigment.setW(i, 0)
          for (let i = 2; i < 36; i += 3) attributes.pigment.setW(index.getX(i), 23)
          return built
        },
        aperture: 0,
        textures: {
          sky: map('#00ffff'),
          snow: map('#ff0000'),
          ice: map('#00ff00'),
          asphalt: map('#808080'),
          sprite: map('#ffffff', 16),
        },
        sky: 'vec3 atmosphere(vec3 d){ return texture(panorama,d.xy*.5+.5).rgb; }',
        environment: { center: [0, 1.7, 0], resolution: 32 },
        lighting: { sunlight: [0, 0, 0], skyTint: [1, 1, 1], shadowRadius: 4 },
        rendering: {
          shadow: { size: 128 },
          temporal: false,
          volumetrics: false,
          motionBlur: 0.9,
          sprites: { capacity: 4, color: [3, 0, 3] },
          asphalt: { tileSize: 4 },
          glassOpacity: 0.4,
          materials: {
            types: { snow: 23, ice: 24, wetAsphalt: 26, led: 28, roadPaint: 29, tintedGlass: 30 },
          },
        },
      })
      const { renderer, camera, uniforms } = scene
      const gl = renderer.getContext()
      scene.resize(400, 240)
      camera.position.set(0, 0, 3)
      function draw() {
        scene.render(1)
        const pixels = new Uint8Array(400 * 240 * 4)
        gl.readPixels(0, 0, 400, 240, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        return pixels
      }
      const at = (data, x, y) => Array.from(data.slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 3))
      scene.setShadowCenter(0, 0, 0)
      const first = draw()
      const matrix = uniforms.lightMatrix?.value.clone()
      scene.setShadowCenter(0.001, 0, 0)
      const stable =
        !matrix ||
        [12, 13].every((i) => Math.abs(matrix.elements[i] - uniforms.lightMatrix.value.elements[i]) < 1e-6)
      scene.setShadowCenter(10, 0, -10)
      const moved = !matrix || !uniforms.lightMatrix.value.equals(matrix)
      function footprint(rotation, textured) {
        scene.setSprites([{ x: 0, y: 0, z: 1, size: 0.2, opacity: 1, aspect: 4, rotation, textured }])
        const p = draw()
        let x0 = 400,
          x1 = 0,
          y0 = 240,
          y1 = 0
        for (let y = 55; y < 185; y++)
          for (let x = 135; x < 265; x++) {
            const i = 4 * (400 * y + x)
            if (p[i] > 190 && p[i + 2] > 190 && p[i + 1] < 90) {
              x0 = Math.min(x0, x)
              x1 = Math.max(x1, x)
              y0 = Math.min(y0, y)
              y1 = Math.max(y1, y)
            }
          }
        return [x1 - x0, y1 - y0]
      }
      const horizontal = footprint(0, true),
        vertical = footprint(Math.PI / 2, true),
        smooth = footprint(0, false)
      scene.setSprites([])
      camera.position.x = 0.25
      const blurred = draw()
      scene.reset()
      const sharp = draw()
      // A horizontal colour boundary must survive projection onto vertical faces.
      const bands = document.createElement('canvas')
      bands.width = bands.height = 32
      const ctx = bands.getContext('2d')
      ctx.fillStyle = 'red'
      ctx.fillRect(0, 0, 32, 16)
      ctx.fillStyle = 'blue'
      ctx.fillRect(0, 16, 32, 16)
      const cliff = bands.toDataURL()
      ctx.fillStyle = 'lime'
      ctx.fillRect(0, 0, 32, 16)
      const walls = await engine.load({
        build() {
          const b = createModelBuilder(64)
          b.box(-1, 0, 0, 1, 2, 0.1, [1, 1, 1, 31])
          b.box(1, 0, 0, 1, 2, 0.1, [1, 1, 1, 24])
          b.box(0, 0, -0.2, 5, 3, 0.1, [0.03, 0.03, 0.03, 0])
          return b.finish()
        },
        textures: { cliff, ice: bands.toDataURL() },
        lighting: { sun: [0, 0, -1], sunlight: [1, 0.45, 0.1], skyTint: [1, 1, 1] },
        aperture: 0,
        environment: { resolution: 32 },
        rendering: {
          temporal: false,
          volumetrics: false,
          shadow: { size: 128 },
          materials: { types: { cliff: 31, ice: 24 } },
          cliff: { tileSize: 2 },
          ice: { tileSize: 2 },
          haze: { color: [0.01, 0.01, 0.01], density: 0.06, sunGlow: 1 },
        },
      })
      walls.resize(400, 240)
      walls.camera.position.set(0, 0, 3)
      walls.render(1)
      const wallImage = new Uint8Array(400 * 240 * 4)
      gl.readPixels(0, 0, 400, 240, gl.RGBA, gl.UNSIGNED_BYTE, wallImage)
      results.push({
        mode: scene.mode,
        wallMode: walls.mode,
        bands: [98, 302].map((x) => [at(wallImage, x, 170), at(wallImage, x, 70)]),
        center: at(wallImage, 200, 120),
        side: at(wallImage, 20, 120),
        stable,
        moved,
        horizontal,
        vertical,
        smooth,
        sky: at(first, 200, 215),
        snow: at(first, 85, 120),
        ice: at(first, 315, 120),
        glass: at(first, 200, 120),
        changed: blurred.reduce((n, x, i) => n + (Math.abs(x - sharp[i]) > 10), 0),
        error: gl.getError(),
      })
      engine.dispose()
    }
    return results
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(
    results.map((r) => r.mode),
    ['hdr', 'basic'],
  )
  for (const r of results) {
    assert.equal(r.wallMode, r.mode)
    for (const [channel, [upper, lower]] of r.bands.entries()) {
      assert.ok(upper[2] > upper[channel] + 50 && lower[channel] > lower[2] + 50, JSON.stringify(r))
    }
    assert.ok(r.stable && r.moved && r.error === 0)
    assert.ok(r.sky[2] > r.sky[0] + 80)
    assert.ok(r.snow[0] > r.snow[1] + 50 && r.ice[1] > r.ice[0] + 50)
    assert.ok(r.horizontal[0] > r.horizontal[1] && r.vertical[1] > r.vertical[0])
    assert.ok(r.smooth[0] > 3 * r.smooth[1])
  }
  const { center, side } = results[0]
  assert.ok(center[0] > side[0] + 45 && center[0] > center[2] + 45, JSON.stringify(results))
  assert.ok(results[0].glass[0] > results[1].glass[0] + 50)
  assert.ok(results[0].changed > 100)
  console.log(
    '✓ panoramic sky, snow, triplanar ice and cliffs, sun haze, shadow tracking, sprites, glass and camera blur',
  )
} finally {
  await browser.close()
  await server.close()
}
