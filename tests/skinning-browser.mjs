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
    const { createEngine, createModelBuilder, createRig } = await import('/engine/index.js')
    const { Matrix4, PlaneGeometry, Vector3 } = await import('/node_modules/three/build/three.module.js')
    const results = []
    for (const mode of ['basic', 'auto']) {
      const canvas = document.createElement('canvas')
      document.body.replaceChildren(canvas)
      const engine = createEngine(canvas, { mode })
      const gl = canvas.getContext('webgl2')
      const rig = createRig([{ name: 'fixed' }, { name: 'tip', parent: 'fixed' }])
      const other = createRig([{ name: 'fixed' }])
      const replay = createRig([{ name: 'body' }, { name: 'arm', parent: 'body' }])
      const item = {}
      const garment = createModelBuilder(16)
      garment.box(0, 1, 0, 0.48, 0.46, 0.08, [0, 1, 0, 8])
      garment.box(0, 0.6, 0, 0.4, 0.32, 0.08, [1, 0, 0, 15])
      const copy = replay.bind(garment.finish().geometry, { body: 1, arm: 1 })
      const world = {
        build() {
          const b = createModelBuilder(64)
          b.box(0, -0.05, 0, 9, 0.1, 8, [0.25, 0.25, 0.25, 8])
          // More than one row of influence texels. The quad follows half
          // of the tip translation. The second rig has its own palette.
          const g = new PlaneGeometry(0.7, 0.7, 48, 48).translate(0, 1, 0)
          b.skinned(rig.bind(g, { fixed: 1, tip: 1 }), [1, 0, 0, 8])
          b.group(0, 0, 0, 0, () => b.skinned(other.bind(g, 'fixed'), [0, 0, 1, 8]))
          b.movable(item, () => b.box(0, -2, 0, 0.3, 0.3, 0.3, [0, 1, 0, 8]))
          return b.finish()
        },
        aperture: 0,
        lighting: { sunlight: [4, 4, 4], ambient: 0.1, sun: [0.1, 1, 0.57], shadowRadius: 3 },
        textures: { cutout: document.createElement('canvas').toDataURL() },
        rendering: {
          materials: { types: { cutout: 19 } },
          shadow: { size: 512 }, temporal: false, volumetrics: false, occlusion: { strength: 0 },
        },
      }
      other.root.position.x = -1.25
      const scene = await engine.load(world)
      scene.resize(400, 300)
      scene.camera.position.set(0, 2.8, 5)
      scene.camera.lookAt(0, 0.8, 0)
      function sample(x, y, z) {
        const p = new Vector3(x, y, z).project(scene.camera)
        const pixel = new Uint8Array(4)
        gl.readPixels(
          Math.floor(200 * (p.x + 1)),
          Math.floor(150 * (p.y + 1)),
          1,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          pixel,
        )
        return [...pixel]
      }
      scene.render(1)
      const initial = sample(0, 1, 0)
      const shadow = sample(-0.1, 0, -0.57)
      rig.bone('tip').position.x = 2.5
      scene.render(1) // Scrub without advancing the render clock.
      const moved = sample(1.25, 1, 0)
      const vacated = sample(0, 1, 0)
      const blue = sample(-1.25, 1, 0)
      const light = sample(-0.1, 0, -0.57)
      const next = sample(1.15, 0, -0.57)
      scene.setTranslucentCopies([
        { mesh: copy },
        { item, matrix: new Matrix4().makeTranslation(0, 3.66, 0) },
      ])
      scene.render(1)
      const ghost = sample(0, 1, 0)
      const lower = sample(0, 0.6, 0)
      const gear = sample(0, 1.66, 0)
      const clean = sample(-0.1, 0, -0.57)
      replay.bone('arm').position.x = 1.24
      scene.render(1)
      const posed = sample(0.62, 1, 0)
      const posedLower = sample(0.62, 0.6, 0)
      const unposed = sample(0, 1, 0)
      const player = sample(1.25, 1, 0)
      scene.setTranslucentCopies([
        { mesh: copy, matrix: new Matrix4().makeTranslation(-0.62, 0, 0) },
        { mesh: copy, material: [1, 0, 0, 8] },
      ])
      scene.render(1)
      const placed = sample(0, 1, 0)
      const recolored = sample(0.62, 1, 0)
      scene.setTranslucentCopies([])
      scene.render(1)
      const cleared = sample(0, 1, 0)
      results.push({
        mode: scene.mode,
        initial,
        moved,
        vacated,
        blue,
        shadow,
        light,
        next,
        ghost,
        lower,
        posedLower,
        gear,
        clean,
        posed,
        unposed,
        player,
        placed,
        recolored,
        cleared,
        error: gl.getError(),
      })
      if (mode === 'auto') {
        scene.setTranslucentCopies([{ mesh: copy }])
        scene.focus.set(0, 0.8, 1)
        scene.render(1)
        const ext = gl.getExtension('WEBGL_lose_context')
        const once = (name) =>
          new Promise((resolve) => canvas.addEventListener(name, resolve, { once: true }))
        const lost = once('webglcontextlost')
        ext.loseContext()
        await lost
        await new Promise(requestAnimationFrame)
        rig.bone('tip').position.x = 0
        replay.bone('arm').position.x = 2.5
        const back = once('webglcontextrestored')
        ext.restoreContext()
        await back
        scene.render(1)
        results.at(-1).recovered = {
          mode: scene.mode,
          body: sample(0, 1, 0),
          copy: sample(1.25, 1, 0),
          focus: scene.focus.toArray(),
          error: gl.getError(),
        }
      }
      engine.dispose()
      await Promise.resolve()
      results.at(-1).releaseError = gl.getError()
    }
    return results
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(
    result.map((r) => r.mode),
    ['basic', 'hdr'],
  )
  for (const row of result) {
    const { initial, moved, vacated, blue, shadow, light, next, error } = row
    const info = JSON.stringify(row)
    assert.equal(error, 0, info)
    assert.equal(row.releaseError, 0, 'Releasing restored replay and material data')
    for (const p of [initial, moved]) assert.ok(p[0] > p[1] + 60 && p[0] > p[2] + 60, info)
    assert.ok(blue[2] > blue[0] + 60 && vacated[0] < vacated[1] + 40, info)
    if (row.mode === 'hdr') assert.ok(light[1] > Math.max(shadow[1], next[1]) + 55, info)
    for (const p of [row.ghost, row.gear, row.posed, row.placed]) assert.ok(p[1] > p[0] + 30, info)
    for (const p of [row.lower, row.posedLower, row.recolored]) assert.ok(p[0] > p[1] + 30, info)
    assert.deepEqual(row.clean, light, info)
    assert.deepEqual(row.player, moved, info)
    assert.deepEqual(row.unposed, vacated, info)
    assert.deepEqual(row.cleared, vacated, info)
  }
  const { mode, body, copy, focus, error } = result.at(-1).recovered
  assert.equal(error, 0)
  assert.equal(mode, 'basic')
  assert.deepEqual(focus, [0, 0.8, 1])
  assert.ok(body[0] > body[1] + 60)
  assert.ok(copy[1] > copy[0] + 30)
  console.log(
    '✓ GPU rigs, blended weights, shadow scrubbing, independent translucent poses and WebGL recovery',
  )
} finally {
  await browser.close()
  await server.close()
}
