import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(200, 200)
page.on('console', (m) => {
  if (/texture units|feedback loop/i.test(m.text())) errors.push(m.text())
})
try {
  await page.route('**/feed.html', (r) => r.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }))
  await page.goto(server.resolvedUrls.local[0] + 'feed.html')
  const results = await page.evaluate(async () => {
    const { createEngine, createModelBuilder } = await import('/engine/index.js')
    const engine = createEngine(document.querySelector('canvas'))
    const item = {}
    const world = {
      build() {
        const b = createModelBuilder(1)
        // Two colored walls behind the viewer. A nearer blue post occludes the screens.
        b.box(2, 0, 8, 4, 4, 0.1, [1, 0, 0, 0])
        b.box(-2, 0, 8, 4, 4, 0.1, [0, 1, 0, 0])
        b.box(0, 0, 1, 0.18, 2, 0.1, [0, 0, 1, 0])
        b.section(2, () => b.movable(item, () => {
          for (const sign of [-1, 1])
            b.patch(1, 1, (u, v) => [sign * (1 - u), v - 0.5, 0], [0.01, 0.01, 0.01, 19])
        }))
        return b.finish()
      },
      aperture: 0,
      lighting: { sunlight: [0, 0, 0], skyTint: [1, 1, 1], ambient: 1 },
      rendering: {
        sections: { stride: 32 }, camera: { fov: 53.13 }, shadow: false,
        environmentReflections: false, temporal: false, volumetrics: false,
        occlusion: { strength: 0 }, reflections: false,
        cameraFeed: { material: 19, resolution: [128, 64], fps: 20 },
      },
    }
    const scene = await engine.load(world)
    if (scene.mode !== 'hdr' || !scene.setCameraFeed) throw Error('Missing HDR camera feed')
    scene.resize(200, 200)
    scene.camera.position.z = 4
    const camera = scene.camera.clone()
    camera.position.z = 6
    camera.lookAt(0, 0, 8)
    camera.aspect = 2
    camera.updateProjectionMatrix()
    const { renderer } = scene
    const gl = renderer.getContext()
    renderer.info.autoReset = false
    const original = renderer.render
    let captures = 0, released = 0, target
    renderer.render = function (object, eye) {
      if (eye === scene.camera) {
        const panel = object.children.find(child => child.visible && child.material?.uniforms?.cameraImage)
        if (panel && !panel.geometry.boundingSphere)
          throw Error('Camera activation would scan the entire scene to sort the receiver')
      }
      if (eye === camera) {
        captures++
        const current = renderer.getRenderTarget()
        if (current.width !== 128 || current.height !== 64) throw Error('Unexpected capture size')
        if (!target) current.addEventListener('dispose', () => released++)
        else if (target !== current) throw Error('Reallocated camera feed')
        target = current
      }
      return original.call(this, object, eye)
    }
    function draw(time) {
      renderer.info.reset()
      scene.render(time)
      const pixels = new Uint8Array(200 * 4)
      gl.readPixels(0, 100, 200, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      if (gl.getError()) throw Error('Camera feed rendering error')
      return [62, 87, 100, 112, 137, 162].map((x) => [...pixels.slice(x * 4, x * 4 + 3)])
    }
    for (let i = 0; i < 6; i++) draw(0)
    const off = draw(0)
    const baseline = renderer.info.render.calls
    const textures = renderer.info.memory.textures
    scene.setCameraFeed(camera)
    const on = draw(1)
    if (renderer.info.memory.textures !== textures + 1) throw Error('Expected one shared color texture')
    const samplers = renderer.info.programs.map(({ program }) =>
      Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) },
        (_, i) => gl.getActiveUniform(program, i)).filter((u) => u.type === gl.SAMPLER_2D).map((u) => u.name))
    const panel = samplers.filter((names) => names.includes('cameraImage'))
    if (panel.length !== 1 || panel[0].length !== 1) throw Error('Feed sampler leaked into a scene pass')
    camera.position.x = 2
    scene.setCameraFeed(camera)
    const held = draw(1.03)
    if (renderer.info.render.calls !== baseline + 1) throw Error('Expected only the small surface draw')
    const refreshed = draw(1.05)
    camera.position.x = 0
    scene.model.updateTransform(item, camera.matrix.clone().makeTranslation(0.5, 0, 0))
    const moved = draw(0.5)
    scene.setCameraFeed(null)
    const disabled = draw(2)
    if (renderer.info.render.calls !== baseline) throw Error('Disabled feed still drawing')
    scene.setCameraFeed(camera)
    draw(2)
    const basic = await engine.load(world, { mode: 'basic' })
    basic.resize(200, 200)
    basic.camera.position.z = 4
    basic.render(0)
    engine.dispose()
    return { off, on, held, refreshed, moved, disabled, captures, released, basic: !!basic.setCameraFeed }
  })
  assert.deepEqual(errors, [])
  const { off, on, held, refreshed, moved, disabled, captures, released, basic } = results
  const colors = (row) => row.map(([r, g, b]) =>
    r > g + 40 && r > b + 40 ? 'R' : g > r + 40 && g > b + 40 ? 'G' : b > r + 40 && b > g + 40 ? 'B' : '-')
  assert.equal(colors(on).slice(0, 5).join(''), 'RGBGR', JSON.stringify(results))
  assert.deepEqual(colors(held), colors(on))
  assert.equal(colors(refreshed).slice(0, 5).join(''), 'RRBRR')
  assert.equal(colors(moved).slice(1).join(''), 'RBGGR')
  assert.ok(Math.max(...off[0], ...disabled[5]) < 90)
  assert.deepEqual({ captures, released, basic }, { captures: 4, released: 1, basic: false })
  console.log('✓ shared HDR camera, UV reversal, occlusion, motion, update rate and disposal')
} finally {
  await browser.close()
  await server.close()
}
