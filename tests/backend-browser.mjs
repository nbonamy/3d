import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0, watch: null } })
await server.listen()
const { browser, page, errors } = await launch(400, 240)
try {
  await page.route('**/engine.html', r => r.fulfill({ contentType: 'text/html', body: '<body></body>' }))
  await page.goto(server.resolvedUrls.local[0] + 'engine.html')
  const results = await page.evaluate(async () => {
    const { createEngine, createModelBuilder } = await import('/engine/index.js')
    const check = (v, message) => { if (!v) throw Error(message) }
    const result = []
    const canvas = () => {
      const c = document.createElement('canvas')
      c.id = 'game'
      document.body.replaceChildren(c)
      return c
    }
    const adapter = await navigator.gpu?.requestAdapter()
    check(adapter, 'Need a WebGPU adapter to run this test')
    let device, requests = 0, reject = false, panels = 0
    const proto = Object.getPrototypeOf(adapter)
    const request = proto.requestDevice
    proto.requestDevice = async function (opts) {
      requests++
      if (reject) throw Error('Device unavailable')
      device = await request.call(this, opts)
      const pipeline = device.createRenderPipelineAsync.bind(device)
      device.createRenderPipelineAsync = desc => {
        if (desc.label === 'panel') panels++
        return pipeline(desc)
      }
      return device
    }
    async function loseDevice(scene) {
      check(scene.backend === 'webgpu', 'Expected native rendering before device loss')
      device.destroy()
      for (let i = 0; i < 60 && scene.backend === 'webgpu'; i++)
        await new Promise(resolve => requestAnimationFrame(resolve))
      check(scene.backend === 'webgl2' && scene.mode === 'hdr', 'Live WebGL2 HDR fallback ' + scene.fallback)
    }
    let built = 0
    const item = {}
    const description = {
      rendering: { temporal: false, volumetrics: false, shadow: { size: 128 } },
      environment: { resolution: 32 }, aperture: 0,
      build() {
        built++
        const b = createModelBuilder(2)
        b.movable(item, () => b.box(0, 0, 0, 1, 1, 1, [1, .05, .02, 11]))
        return b.finish()
      },
    }
    function draw(scene) {
      scene.camera.position.set(0, 0, 3)
      scene.camera.lookAt(0, 0, 0)
      scene.resize(400, 240, 1)
      scene.render(1)
    }
    async function center(url) {
      const img = new Image()
      img.src = url
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(img, img.width / 2 - 1, img.height / 2 - 1, 1, 1, 0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }
    const original = createEngine(canvas())
    const baseline = await original.load(description)
    draw(baseline)
    check(baseline.backend === 'webgl2' && !requests, 'Default backend must stay WebGL2')
    const pixel = await center(original.canvas.toDataURL())
    original.dispose()
    let swaps = 0
    const engine = createEngine(canvas(), { backend: 'webgpu', onCanvasChange(next, previous) {
      check(next === engine.canvas && next.isConnected && !previous.isConnected, 'Invalid canvas change')
      swaps++
    } })
    const scene = await engine.load(description)
    check(scene.backend === 'webgpu' && requests === 1, 'Expected WebGPU, got ' + scene.fallback)
    engine.setResolution(.5)
    draw(scene)
    const res = engine.getResolution()
    check(res.width === 200 && res.height === 120 && engine.canvas.width === 400, 'Manual resolution')
    scene.renderCapture(1)
    check(engine.getResolution().width === 400, 'Capture resolution')
    const actual = await center(engine.canvas.toDataURL())
    check(actual[0] > actual[1] + 30 && actual.every((v, i) => Math.abs(v - pixel[i]) < 9),
      JSON.stringify({ actual, pixel }))
    scene.render(2)
    check(engine.getResolution().width === 200, 'Manual mode after capture')
    result.push({ pixel, actual })
    const { model, camera, uniforms } = scene
    scene.setTranslucentCopies([{ item, matrix: camera.matrixWorld.clone().makeTranslation(1, 0, 0) }])
    scene.setTemporal(true)
    for (let i = 0; i < 7; i++) scene.render(2)
    const projection = camera.projectionMatrix.clone(), phase = uniforms.frame.value
    check(phase === 6, 'Temporal sequence did not advance')
    const previous = engine.canvas
    await loseDevice(scene)
    check(swaps === 1 && !previous.isConnected, 'WebGL2 canvas replacement')
    check(engine.canvas.id === 'game' && scene.camera === camera && scene.model === model &&
      scene.uniforms === uniforms && built === 2, 'Scene rebuilt on loss')
    check(uniforms.frame.value === phase && camera.projectionMatrix.equals(projection),
      'Loss changed the temporal projection on the recovery redraw')
    scene.render(3)
    check(uniforms.frame.value === phase + 1, 'Temporal sequence after loss')
    const recovered = await center(engine.canvas.toDataURL())
    check(recovered[0] > recovered[1] + 30 && engine.getResolution().width === 200, 'No image after fallback')
    result.push({ backend: scene.backend, recovered, swaps })
    const basic = await engine.load(description, { mode: 'basic' })
    draw(basic)
    check(basic.backend === 'webgl2' && basic.mode === 'basic', 'Basic fallback')
    engine.dispose()
    engine.dispose()

    const custom = createEngine(canvas(), { backend: 'webgpu', resolutionBasis: 'viewport' })
    const progress = []
    const unsupported = await custom.load({ ...description, sky: 'vec3 atmosphere(vec3 d){return vec3(1.);}' },
      { onProgress: p => progress.push(p) })
    draw(unsupported)
    check(unsupported.backend === 'webgl2' && unsupported.fallback && built === 4, 'No fallback for unsupported sky')
    check(progress.length === 1 && progress[0].completed === 0 && progress[0].total === 0, 'Duplicate progress on fallback')
    reject = true
    const missing = await custom.load(description)
    draw(missing)
    check(missing.backend === 'webgl2' && missing.fallback && built === 5, 'Missing adapter')
    reject = false
    const recoveredGPU = await custom.load(description)
    check(recoveredGPU.backend === 'webgpu' && custom.canvas.isConnected, 'Retry failed ' + recoveredGPU.fallback)
    draw(recoveredGPU)
    for (const n of [1, .75, .5, .25, 'auto']) {
      custom.setResolution(n)
      recoveredGPU.resize(400, 240, 'high')
      recoveredGPU.render(5)
      const w = 400 * (n === 'auto' ? 1 : n)
      check(custom.getResolution().width === w && custom.canvas.width === w, 'Viewport ' + n)
    }
    custom.canvas.dataset.revision = 'current'
    const stale = custom.load(description)
    const current = custom.load(description, { mode: 'basic' })
    check(await stale === null, 'Stale scene committed')
    const view = await current
    draw(view)
    check(view.mode === 'basic' && custom.canvas.isConnected, 'Load after WebGPU')
    check(custom.canvas.dataset.revision === 'current', 'Switched back to a stale canvas')
    const invalid = await custom.load({ ...description, sky: 'vec3 atmosphere(vec3 d){return vec3(1.);}',
      skyWGSL: 'THIS IS NOT A SHADER' })
    draw(invalid)
    check(invalid.backend === 'webgl2' && invalid.mode === 'hdr' && invalid.fallback, 'Pipeline fallback')
    const pending = custom.load(description)
    custom.dispose()
    check(await pending === null, 'Load after disposal')
    const reused = createEngine(canvas(), { backend: 'webgpu' })
    const fog = {
      ...description, lighting: { fog: .015, fogRange: 24 },
      rendering: { ...description.rendering, mist: { density: .002, distance: 45, steps: 8 } },
    }
    const mist = await reused.load(fog)
    draw(mist)
    check(mist.backend === 'webgpu' && mist.uniforms.fogRange.value === 45 &&
      mist.uniforms.steps.value === 8 && mist.uniforms.shafts.value === 1, 'Native mist')
    await loseDevice(mist)
    check(mist.uniforms.fogRange.value === 24 &&
      mist.uniforms.fogDensity.value === .015 && mist.uniforms.shafts.value === 0, 'WebGL fog settings')
    check(fog.rendering.volumetrics === false && fog.lighting.fog === .015, 'Mutated world description')
    check(panels === 0, 'Unused camera feed compiled')
    const last = await reused.load({
      ...description, rendering: { ...description.rendering, cameraFeed: { material: 11 } },
    })
    check(panels === 1, 'First camera feed would block on shader compilation')
    const monitor = last.camera.clone()
    last.setCameraFeed(monitor)
    draw(last)
    check(last.backend === 'webgpu', 'Camera feed fallback')
    last.render(1.02)
    await loseDevice(last)
    const render = last.renderer.render.bind(last.renderer)
    let captures = 0
    last.renderer.render = (root, eye) => {
      if (eye === monitor) captures++
      render(root, eye)
    }
    last.render(1.04)
    check(captures === 0, 'Early feed capture after loss')
    last.render(1.05)
    check(captures === 1, 'Recovery shifted the feed capture times')
    const retry = await reused.load(description)
    check(retry.backend === 'webgpu', 'Device was not reacquired')
    reused.setResolution(.5)
    const savedRequests = requests
    const glHDR = await reused.load(description, { backend: 'webgl2' })
    draw(glHDR)
    check(glHDR.backend === 'webgl2' && glHDR.mode === 'hdr' && !glHDR.fallback &&
      requests === savedRequests && reused.canvas.isConnected, 'Per-load WebGL2 HDR override')
    const preferred = await reused.load(description)
    draw(preferred)
    check(preferred.backend === 'webgpu' && requests === savedRequests + 1 &&
      reused.getResolution().width === 200, 'Per-load override persisted or changed resolution')
    const badBackend = await reused.load(description, { backend: 'other' }).catch(error => error)
    check(badBackend instanceof RangeError, 'Invalid backend silently accepted')
    const old = reused.canvas
    reused.dispose()
    const again = createEngine(old)
    const reloaded = await again.load(description)
    draw(reloaded)
    check(again.canvas.isConnected && reloaded.backend === 'webgl2', 'Reuse after disposal')
    // This load has started resolving HDR maps, unlike the request that was
    // disposed before the WebGPU module could finish loading above.
    const loading = again.load(description)
    again.dispose()
    check(await loading === null, 'Disposed WebGL2 load committed')
    return result
  })
  console.log(results)
  assert.deepEqual(errors, [])
  console.log('✓ createEngine backend choice, photos, resize, pending loads and device recovery')
} finally {
  await browser.close()
  await server.close()
}
