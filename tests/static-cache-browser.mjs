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
  for (const gpuTransforms of [false, true]) {
    const result = await page.evaluate(async (gpuTransforms) => {
      const { createEngine, createModelBuilder } = await import('/engine/index.js')
      const T = await import('/node_modules/three/build/three.module.js')
      const canvas = document.querySelector('canvas')
      const engine = createEngine(canvas, { mode: 'basic', rendererOptions: { antialias: true } })
      const moving = {},
        obstacle = {}
      const capture = { value: false },
        tint = { value: 0.6 },
        line = { value: 0 }
      const patch = new T.PlaneGeometry(1.6, 1)
      const pigment = new T.Float32BufferAttribute(Array(4).fill([0, 1, 0, 8]).flat(), 4)
      patch.setAttribute('pigment', pigment)
      patch.deleteAttribute('uv')
      const world = {
        build() {
          const b = createModelBuilder(32, { gpuTransforms })
          b.box(0, 0, -0.05, 2.8, 2.2, 0.1, [0, 1, 0, 8])
          b.movable(moving, () => b.box(0, 0, 0.2, 0.9, 0.14, 0.1, [0, 0, 1, 9]))
          b.movable(obstacle, () => b.box(0, 0, 0.5, 0.23, 0.56, 0.1, [1, 0, 0, 10]))
          return b.finish()
        },
        rendering: {
          staticCache: { dynamic: [moving], patches: [patch, patch], capture },
          materials: {
            shader: {
              uniforms: { uCapture: capture, uTint: tint, uLine: line },
              fragment: `
                uniform bool uCapture;
                uniform float uTint,uLine;
                bool shadeSurface(float id,vec3 p,vec3 n,vec3 v,vec3 a,vec2 uv,out vec3 rgb){
                  rgb=a*uTint;
                  if(id==8.&&!uCapture&&abs(p.x-uLine)<.08&&abs(p.y)<.45)rgb=vec3(1.,1.,0.);
                  return true;
                }`,
            },
          },
        },
      }
      const scene = await engine.load(world)
      const { renderer, camera, model } = scene
      const gl = renderer.getContext()
      let triangles = 0
      const draw = gl.drawElements
      gl.drawElements = function (mode, count, ...args) {
        if (mode === this.TRIANGLES) triangles += count / 3
        return draw.call(this, mode, count, ...args)
      }
      const passes = {}
      function render(key) {
        triangles = 0
        scene.render(1)
        passes[key] = triangles
        if (capture.value || renderer.getRenderTarget()) throw Error('Capture state leaked')
        if (gl.getError()) throw Error('WebGL error in ' + key)
      }
      function pixels() {
        const data = new Uint8Array(canvas.width * canvas.height * 4)
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return data
      }
      const pixel = (buf, x, y) => Array.from(buf.slice((y * 320 + x) * 4, (y * 320 + x) * 4 + 3))
      camera.position.z = 3
      scene.resize(320, 240)
      render('full')
      const reference = pixels()
      scene.setStaticCache(true)
      render('capture')
      const first = pixels()
      render('reuse')
      const repeated = pixels()
      // Both inactive and active regions must match a single full draw.
      let changed = 0
      for (let i = 0; i < first.length; i += 4) {
        let diff = 0
        for (let j = i; j < i + 4; j++) {
          diff = Math.max(diff, Math.abs(first[j] - reference[j]))
          if (first[j] !== repeated[j]) throw Error('Unstable cached frame')
        }
        if (diff > 3) changed++
      }
      engine.setResolution(0.5)
      render('scaledCapture')
      render('scaledReuse')
      const smaller = pixels()
      for (const [x, y] of [[160, 120], [191, 120], [160, 161], [100, 120]]) {
        const fixed = pixel(reference, x, y)
        const resized = pixel(smaller, x, y)
        if (resized.some((v, i) => Math.abs(v - fixed[i]) > 2))
          throw Error('Scaled cache mismatch ' + JSON.stringify({ x, y, fixed, resized }))
      }
      engine.setResolution('auto')
      render('fullCapture')
      const move = (item, x) => model.updateTransform(item, new T.Matrix4().makeTranslation(x, 0, 0))
      move(moving, 0.65)
      line.value = -0.35
      render('move')
      const moved = pixels()
      patch.setDrawRange(0, 0)
      render('hide')
      const hidden = pixels()
      patch.setDrawRange(0, 6)
      patch.translate(0, 0, 0.1)
      render('above')
      const above = pixels()
      patch.translate(0, 0, -0.1)
      for (let i = 0; i < 4; i++) pigment.setW(i, 11)
      pigment.needsUpdate = true
      render('otherSurface')
      const other = pixels()
      for (let i = 0; i < 4; i++) pigment.setW(i, 8)
      pigment.needsUpdate = true
      move(obstacle, -0.4)
      render('obstacle')
      const open = pixels()
      tint.value = 0.15
      scene.reset()
      render('reset')
      const dim = pixels()
      model.geometry.attributes.pigment.needsUpdate = true
      render('material')
      const { index } = model.geometry
      model.geometry.setIndex(index.clone())
      render('swap')
      model.geometry.setIndex(index)
      render('return')
      scene.setStaticCache(true)
      render('still')
      camera.position.y = 0.12
      render('camera')
      camera.zoom = 1.1
      camera.updateProjectionMatrix()
      render('projection')
      scene.resize(240, 160)
      render('resize')
      render('resized')
      scene.setStaticCache(false)
      render('disabled')
      scene.setStaticCache(true)
      render('enabled')
      const samples = gl.getParameter(gl.SAMPLES)
      const extension = gl.getExtension('WEBGL_lose_context')
      if (extension) {
        const event = (name) =>
          new Promise((resolve) => canvas.addEventListener(name, resolve, { once: true }))
        engine.setResolution(0.7)
        render('beforeLoss')
        const lost = event('webglcontextlost')
        extension.loseContext()
        await lost
        await new Promise(requestAnimationFrame)
        const restored = event('webglcontextrestored')
        extension.restoreContext()
        await restored
        await new Promise(requestAnimationFrame)
        render('restored')
        if (engine.getResolution().width !== 168 || canvas.width !== 240) throw Error('Resolution was lost')
      }
      await engine.load({ build: world.build })
      const textures = renderer.info.memory.textures
      patch.dispose()
      engine.dispose()
      if (gl.getError()) throw Error('WebGL error releasing the restored scene')
      return {
        changed,
        passes,
        samples,
        textures,
        recovery: !!extension,
        blocked: pixel(first, 160, 120),
        foreground: pixel(first, 191, 120),
        mark: pixel(first, 160, 161),
        cleared: pixel(moved, 160, 161),
        moved: pixel(moved, 124, 155),
        hidden: pixel(hidden, 124, 155),
        above: pixel(above, 124, 155),
        open: pixel(open, 160, 120),
        dim: pixel(dim, 160, 120),
        other: pixel(other, 124, 155),
      }
    }, gpuTransforms)
    const { passes, changed, blocked, foreground, mark, cleared, moved, hidden, above, open, dim } = result
    assert.equal(passes.full, 36)
    assert.equal(passes.disabled, 36)
    assert.equal(passes.scaledCapture, 44)
    assert.equal(passes.scaledReuse, 20)
    assert.equal(passes.fullCapture, 42)
    for (const key of [
      'capture',
      'obstacle',
      'reset',
      'material',
      'swap',
      'return',
      'camera',
      'projection',
      'resize',
      'enabled',
    ])
      assert.equal(passes[key], 42, key)
    for (const key of ['reuse', 'move', 'above', 'otherSurface', 'still', 'resized'])
      assert.equal(passes[key], 18, key)
    if (result.recovery) assert.equal(passes.restored, 20, 'Cache was lost on context restoration')
    assert.equal(passes.hide, 14)
    // Resolving multisample depth selects one sample along mixed silhouettes.
    assert.ok(changed <= (result.samples ? 100 : 0), 'Unexpected cached pixel differences: ' + changed)
    assert.ok(blocked[0] > 170 && blocked[1] + blocked[2] === 0)
    assert.ok(foreground[2] > 170 && foreground[0] + foreground[1] === 0)
    assert.ok(mark[0] > 200 && mark[1] > 200)
    assert.deepEqual(moved, mark)
    assert.deepEqual(hidden, cleared)
    assert.deepEqual(above, cleared)
    assert.deepEqual(result.other, cleared)
    assert.deepEqual(open, cleared)
    assert.ok(dim[1] < open[1] - 50)
    assert.equal(result.textures, 0)
  }
  assert.deepEqual(errors, [])
  console.log('✓ fixed view, live ranges, receiver patches, occlusion, invalidation and recovery')
} finally {
  await browser.close()
  await server.close()
}
