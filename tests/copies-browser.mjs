import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(320, 240)
try {
  await page.route('**/fixture.html', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  for (const [mode, gpuTransforms] of [['auto', false], ['basic', false], ['auto', true], ['basic', true]]) {
    const result = await page.evaluate(async ({ mode, gpuTransforms }) => {
      const { createEngine, createModelBuilder } = await import('/engine/index.js')
      const engine = createEngine(document.querySelector('canvas'), { mode })
      const panel = {},
        inset = {},
        decal = {}
      const map = document.createElement('canvas')
      map.width = map.height = 32
      const ctx = map.getContext('2d')
      ctx.fillStyle = '#00ff00'
      ctx.fillRect(0, 0, 16, 32)
      const scene = await engine.load({
        textures: { cutout: map.toDataURL() },
        rendering: {
          materials: { types: { cutout: 12 } },
          sections: { stride: 32 },
          temporal: false,
          renderScale: gpuTransforms ? 0.625 : 1,
          shadow: { size: 64 },
          volumetrics: false,
        },
        environment: { resolution: 32 },
        build() {
          const b = createModelBuilder(1, { gpuTransforms })
          b.box(0, 0, 1.5, 0.4, 2, 0.1, [0.05, 0.05, 0.05, 0])
          b.movable(panel, () => b.box(-0.5, 0, 0, 1, 1, 0.2, [1, 0, 0, 2]))
          b.movable(inset, () => b.box(0, 0, 0, 1.9, 0.9, 0.1, [0, 1, 0, 2]))
          b.movable(panel, () => b.box(0.5, 0, 0, 1, 1, 0.2, [0, 0, 1, 2]))
          b.section(1, () =>
            b.movable(decal, () => b.patch(1, 1, (u, v) => [u * 2 - 1, v - 0.5, 0.3], [1, 1, 1, 12])),
          )
          return b.finish()
        },
      })
      const { model, camera, renderer } = scene
      const gl = renderer.getContext()
      const matrix = camera.matrix.clone().identity()
      scene.resize(320, 240)
      camera.position.set(0, 0, 5)
      camera.lookAt(0, 0, 0)
      for (const key of [panel, inset, decal]) model.updateTransform(key, matrix.makeTranslation(20, 0, 0))
      const pos = model.geometry.attributes.position
      const version = pos.version
      function draw() {
        scene.render(0)
        const bytes = new Uint8Array(4 * gl.drawingBufferWidth * gl.drawingBufferHeight)
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
        const sample = (x) => {
          const i = 4 * ((gl.drawingBufferHeight / 2) * gl.drawingBufferWidth + gl.drawingBufferWidth / 2 + x)
          return Array.from(bytes.slice(i, i + 3))
        }
        return [sample(-30), sample(0), sample(30), sample(90)]
      }
      const before = draw()
      const item = { item: panel, matrix: matrix.identity() }
      scene.setTranslucentCopies([item], { opacity: 1 })
      const solid = draw()
      engine.setResolution(0.5)
      const reduced = draw()
      scene.setTranslucentCopies([])
      const reducedBase = draw()
      engine.setResolution('auto')
      scene.setTranslucentCopies([item, { item: decal, matrix }], { opacity: 1 })
      const pattern = draw()
      scene.setTranslucentCopies([item], { opacity: 0.5 })
      const half = draw()
      scene.setTranslucentCopies([{ item: inset, matrix }, item, item], { opacity: 0.5 })
      const layered = draw()
      scene.setTranslucentCopies([{ item: inset, matrix: matrix.clone().makeTranslation(0, 0, 0.4) }, item], {
        opacity: 1,
      })
      const front = draw()
      scene.setTranslucentCopies([item], { opacity: 0 })
      const hidden = draw()
      scene.resize(400, 300)
      scene.setTranslucentCopies([{ item: panel, matrix: matrix.makeRotationZ(Math.PI) }], {
        opacity: 1,
        color: [0, 1, 1],
      })
      matrix.makeTranslation(20, 0, 0)
      const rotated = draw()
      scene.resize(320, 240)
      scene.setTranslucentCopies([])
      const clear = draw()
      const state = {
        mode: scene.mode,
        before,
        solid,
        reduced,
        reducedBase,
        pattern,
        half,
        layered,
        front,
        hidden,
        rotated,
        clear,
        unchanged: version === pos.version,
        err: gl.getError(),
      }
      engine.dispose()
      return state
    }, { mode, gpuTransforms })
    const { before, solid, pattern, half, layered, front, hidden, rotated, clear } = result
    assert.equal(result.mode, mode === 'auto' ? 'hdr' : 'basic')
    assert.equal(result.err, 0)
    assert.ok(result.unchanged)
    assert.deepEqual(clear, before)
    assert.deepEqual(hidden, before)
    assert.deepEqual(half, layered)
    assert.deepEqual(solid[1], before[1])
    assert.deepEqual(solid[3], before[3])
    assert.deepEqual(result.reduced, [solid[0], result.reducedBase[1], solid[2], result.reducedBase[3]])
    assert.ok(solid[0][0] > solid[0][2] + 100 && solid[2][2] > solid[2][0] + 100)
    assert.deepEqual(pattern[2], solid[2])
    assert.ok(pattern[0][1] > pattern[0][0] + 100)
    assert.ok(front[0][1] > front[0][0] + 100)
    assert.ok(rotated[2][0] > rotated[2][2] + 50 && rotated[2][1] > solid[0][1])
    for (const i of [0, 2])
      for (let c = 0; c < 3; c++) assert.ok(Math.abs((solid[i][c] + before[i][c]) / 2 - half[i][c]) < 2)
  }
  assert.deepEqual(errors, [])
  console.log(
    '✓ translucent copies preserve depth, color, transforms and single-layer opacity in HDR and basic',
  )
} finally {
  await browser.close()
  await server.close()
}
