import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { PNG } from 'pngjs'
import { launch } from './browser.mjs'
import { compile } from '../tools/webgpu/compile.mjs'

// The native renderer only needs a WebGPU adapter. TRANSLATED=1 also
// compares with archived paths using glslc and naga on PATH.
const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0, watch: null } })
await server.listen()
const { browser, page, errors } = await launch(320, 240)
try {
  await page.route('**/preview.html', r => r.fulfill({ contentType: 'text/html', body: '<body></body>' }))
  await page.goto(server.resolvedUrls.local[0] + 'preview.html')
  await page.evaluate(async () => {
    const { makePartition } = await import('/engine/webgpu/partition.js')
    const device = await (await navigator.gpu.requestAdapter()).requestDevice()
    // Enable readback in the test only. More than 256 blocks exercises
    // the local and global parts of the prefix scan, including a short tail.
    const { STORAGE, COPY_DST, COPY_SRC, MAP_READ } = GPUBufferUsage
    const create = device.createBuffer.bind(device)
    device.createBuffer = desc => create({ ...desc, usage: desc.usage | COPY_SRC })
    const partition = await makePartition(device)
    const rules = { stride: 64, alpha: 55, glass: 51, blended: [4] }
    const length = 16421 * 3, index = { count: length, array: new Uint32Array(length), version: 0 }
    const pigment = { itemSize: 4, array: new Float32Array(length * 4), version: 0 }
    const drawRange = { start: 0, count: Infinity }
    const geometry = { index, attributes: { pigment }, drawRange }
    for (let i = 0; i < length; i++) {
      index.array[i] = i
      pigment.array[4 * i + 3] = 128 + [55, 1, 51, 2, 3, 51, 4][Math.floor(i / 3) % 7]
    }
    const buffers = new Map()
    const upload = attr => {
      if (!buffers.has(attr)) buffers.set(attr, create({ size: attr.array.byteLength, usage: STORAGE | COPY_DST }))
      const buffer = buffers.get(attr)
      device.queue.writeBuffer(buffer, 0, attr.array)
      return buffer
    }
    async function check() {
      const { start, count } = drawRange
      const end = start + Math.floor(Math.min(count, length - start) / 3) * 3
      const bins = [[], [], []]
      for (let i = start; i < end; i += 3) {
        const type = pigment.array[4 * index.array[i] + 3] % rules.stride
        bins[type === 55 ? 1 : type === 51 || type === 4 ? 2 : 0].push(...index.array.subarray(i, i + 3))
      }
      const encoder = device.createCommandEncoder()
      const { commands, packed } = partition(encoder, geometry, upload, rules)
      const result = create({ size: 60 + (end - start) * 4, usage: COPY_DST | MAP_READ })
      encoder.copyBufferToBuffer(commands, 0, result, 0, 60)
      encoder.copyBufferToBuffer(packed, 0, result, 60, result.size - 60)
      device.queue.submit([encoder.finish()])
      await result.mapAsync(GPUMapMode.READ)
      const actual = new Uint32Array(result.getMappedRange())
      let offset = 0
      for (const [i, indices] of bins.entries()) {
        const args = [indices.length, 1, offset, 0, 0]
        if (args.some((v, j) => v !== actual[5 * i + j])) throw Error('Wrong indirect arguments for ' + i)
        if (indices.some((v, j) => v !== actual[15 + offset + j])) throw Error('Index order changed in ' + i)
        offset += indices.length
      }
      result.destroy()
    }
    try {
      await check()
      await check()
      drawRange.start = 9
      drawRange.count = 301
      await check()
      index.array.reverse()
      index.version++
      await check()
      for (let i = 3; i < pigment.array.length; i += 4) pigment.array[i] = 55
      pigment.version++
      await check()
    } finally { device.destroy() }
  })
  console.log('✓ Stable GPU index grouping, cached and streamed ranges, live material edits and empty streams')
  // Sample the presented image. A WebGPU canvas texture may have expired by
  // the time a queue completion promise resolves, even on a successful draw.
  await page.exposeFunction('presentedPixel', async () => {
    const { width, height, data } = PNG.sync.read(await page.locator('canvas').screenshot())
    assert.deepEqual([width, height], [160, 120])
    const offset = (60 * width + 80) * 4
    return Array.from(data.subarray(offset, offset + 4))
  })
  const sources = await page.evaluate(async () => {
    const { collectPrograms } = await import('/engine/webgpu/scene.js')
    const { openPreview } = await import('/engine/webgpu/preview.js')
    const { createModelBuilder, createRig } = await import('/engine/index.js')
    const { BoxGeometry, BufferAttribute, DynamicDrawUsage, Matrix4 } = await import('/node_modules/three/build/three.module.js')
    const item = {}
    const image = document.createElement('canvas')
    image.width = image.height = 4
    image.getContext('2d').fillRect(0, 0, 2, 4)
    const cutout = image.toDataURL()
    function describe(short = false, gpuTransforms = false) {
      return {
        build() {
          const b = createModelBuilder(1, { gpuTransforms })
          b.box(0, -0.5, 0, 7, 0.1, 5, [0.07, 0.09, 0.11, 26])
          b.box(-1.3, 0, 0, 0.4, 1, 1, [1, 1, 1, 25])
          b.box(1.7, 0, 0, 0.2, 1, 1, [0.1, 0.18, 0.22, 30])
          b.movable(item, () => b.box(0, 0, 0, 1, 1, 1, [1, 0.02, 0.01, 8]))
          const model = b.finish()
          const Indices = short ? Uint16Array : Uint32Array
          model.geometry.setIndex(new BufferAttribute(new Indices(model.geometry.index.array), 1))
          model.geometry.index.setUsage(DynamicDrawUsage)
          return model
        },
        aperture: 0, textures: { cutout },
        lighting: { ambient: 1, skyTint: [1, 1, 1], sunlight: [1, 1, 1] },
        sky: 'vec3 atmosphere(vec3 d){return vec3(.014,.08,.51);}',
        skyWGSL: 'fn atmosphere(d: vec3f, air: vec3f) -> vec3f { return vec3f(.014,.08,.51); }',
        environment: { resolution: 32 }, rendering: {
          shadow: { size: 128 }, volumetrics: false,
          materials: { types: { wetAsphalt: 26, cutout: 25, tintedGlass: 30 } }, asphalt: { wetness: 1 },
          sprites: { capacity: 4, sharp: true }, lens: { capacity: 2 },
        },
      }
    }
    const original = HTMLCanvasElement.prototype.getContext
    const contexts = []
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type !== '2d') contexts.push(type)
      return original.call(this, type, ...args)
    }
    const renderPass = GPURenderPassEncoder.prototype
    const draw = renderPass.drawIndexedIndirect
    const offsets = []
    renderPass.drawIndexedIndirect = function (buffer, offset) {
      offsets.push(offset)
      return draw.call(this, buffer, offset)
    }
    window.run = async (backend, shaders, short, unsupported, rigid, weather) => {
      contexts.length = 0
      let builds = 0
      const result = await openPreview(() => {
        const world = describe(short, rigid)
        if (unsupported) delete world.skyWGSL
        if (weather) {
          delete world.sky
          delete world.skyWGSL
          world.lighting.fog = .42
          world.lighting.fogRange = 35
          world.rendering.volumetrics = { steps: 10, adaptive: true }
          world.rendering.sunMask = { origin: [-6, -6], size: [12, 12], strength: .8 }
          world.textures.sunMask = cutout
          world.rendering.haze = { density: .004, height: { base: 1, falloff: 5 } }
          if (weather === 'mist') {
            world.lighting.lamps = [[1, 2, -3]]
            world.lighting.lampColor = [1, .9, .8]
            world.rendering.lighting = { fixtures: { lights: [{ spot: { direction: [0, -1, 0], inner: 15, outer: 30 } }] } }
            world.rendering.mist = { density: .002, distance: 45, steps: 8 }
          }
        }
        builds++
        return world
      }, {
        width: 120, height: 96, backend, shaders,
        configure({ camera }) { camera.position.set(0, 0.25, 4); camera.lookAt(0, 0, 0) },
      })
      const { scene, canvas } = result
      document.body.replaceChildren(canvas)
      scene.resize(160, 120)
      scene.setSprites([{ x: -1, y: 0.5, z: 0, size: 0.2, opacity: 0.7 }])
      scene.setLensDrops([{ x: 0.2, y: 0.23, size: 0.1 }])
      // WebKit presents each WebGPU canvas texture once per browser frame.
      await new Promise(resolve => requestAnimationFrame(resolve))
      offsets.length = 0
      scene.render(1)
      await result.completed()
      const before = await window.presentedPixel()
      await new Promise(resolve => requestAnimationFrame(resolve))
      scene.model.updateTransform(item, new Matrix4().makeTranslation(1.2, 0, 0))
      scene.reset()
      scene.render(2)
      await result.completed()
      const after = await window.presentedPixel()
      const info = {
        contexts: [...contexts], backend: result.backend, fallback: result.fallback, builds,
        size: [canvas.width, canvas.height], before, after, offsets: [...offsets],
      }
      result.dispose()
      return info
    }
    // The WebGL reference repeats three images. The native variants bind
    // a distinct image per panel without spending a sampler on each one.
    window.panels = async (backend, shaders) => {
      const world = describe()
      const tex = image.getContext('2d')
      const many = backend !== 'webgl2'
      const surfaces = Array.from({ length: 20 }, (_, i) => {
        const key = 'tile' + (many ? i : i % 3)
        const rgb = [i, i, i]
        rgb[i % 3] = 238
        tex.fillStyle = 'rgb(' + rgb.join(',') + ')'
        tex.fillRect(0, 0, 4, 4)
        tex.fillStyle = 'black'
        tex.fillRect(0, 0, 4, 1)
        if (!world.textures[key]) world.textures[key] = image.toDataURL()
        return { id: 8 + i, texture: key, projection: 'triplanar', emission: .5 }
      })
      world.lighting.sunlight = [0, 0, 0]
      world.rendering.materials = { surfaces }
      world.rendering.temporal = false
      world.build = () => {
        const b = createModelBuilder(1)
        for (const [i, { id }] of surfaces.entries()) {
          const x = i % 5 - 2, y = 1.5 - Math.floor(i / 5)
          b.box(x, y, -.1, .95, .95, .2, [1, 1, 1, id])
        }
        return b.finish()
      }
      if (backend === 'collect') return collectPrograms(world)
      const result = await openPreview(() => world, {
        backend, width: 200, height: 160, shaders,
        configure({ camera }) {
          camera.position.set(0, 0, 4)
          camera.lookAt(0, 0, 0)
          camera.fov = 2 * Math.atan(.5) * 180 / Math.PI
        },
      })
      document.body.replaceChildren(result.canvas)
      await new Promise(resolve => requestAnimationFrame(resolve))
      result.scene.render(1)
      await result.completed()
      window.closePanels = result.dispose
    }
    window.checkLayers = async (backend, cells) => {
      const { Box3, Vector3 } = await import('/node_modules/three/build/three.module.js')
      const tex = image.getContext('2d')
      tex.clearRect(0, 0, 4, 4)
      tex.fillStyle = 'rgba(255,255,255,.35)'
      tex.fillRect(0, 0, 4, 4)
      const world = describe()
      world.textures.mask = image.toDataURL()
      world.lighting.sunlight = [0, 0, 0]
      Object.assign(world.rendering, {
        cameraFeed: { material: 19, resolution: [64, 32], fps: 20 },
        horizonCache: true, temporal: false,
        materials: { ...world.rendering.materials, surfaces: [{ id: 21, texture: 'mask', alphaMode: 'blend' }] },
      })
      world.build = () => {
        const b = createModelBuilder(1)
        b.box(0, 0, 7, 12, 8, .1, [0, 0, 1, 8])
        b.patch(1, 1, (u, v) => [4 * u - 2, 4 * v - 2, 0], [1, 0, 0, 19])
        b.patch(1, 1, (u, v) => [4 * u - 2, 4 * v - 2, 1], [0, 1, 0, 21])
        const model = b.finish()
        const index = model.geometry.index
        model.geometry.setIndex(new BufferAttribute(new Uint32Array(index.array), 1).setUsage(DynamicDrawUsage))
        return model
      }
      const result = await openPreview(() => world, {
        backend, width: 160, height: 120,
        configure({ camera, model, setDrawCells }) {
          camera.position.set(0, 0, 4)
          camera.lookAt(0, 0, 0)
          if (cells) {
            const indices = model.geometry.index.array
            const bounds = new Box3(new Vector3(-6, -4, -1), new Vector3(6, 4, 8))
            setDrawCells([{ bounds, indices }], indices.length)
          }
        },
      })
      document.body.replaceChildren(result.canvas)
      const { scene } = result
      const rear = scene.camera.clone()
      rear.aspect = 2
      rear.lookAt(0, 0, 7)
      rear.updateProjectionMatrix()
      rear.updateMatrixWorld()
      const pixels = []
      for (const [t, feed] of [[1, null], [2, rear], [3, null]]) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        scene.setCameraFeed(feed)
        scene.render(t)
        await result.completed()
        pixels.push(await window.presentedPixel())
      }
      result.dispose()
      return pixels
    }
    window.channels = async backend => {
      const world = describe()
      world.lighting.sunlight = [0, 0, 0]
      Object.assign(world.rendering, {
        temporal: false, materials: { types: { led: 28 }, leds: [29, 31] },
        groundShadow: { size: [1, 1] }, groundShadows: [{ size: [2, 2], opacity: .9 }],
      })
      const marker = {}
      world.build = () => {
        const b = createModelBuilder(1)
        b.box(0, -.05, 0, 12, .1, 12, [.4, .4, .4, 8])
        b.movable(marker, () => b.box(0, .6, 0, 1, 1, 1, [.6, 0, 0, 31]))
        return b.finish()
      }
      const view = await openPreview(() => world, {
        backend, width: 160, height: 120,
        configure({ camera }) { camera.position.set(0, 4, .1); camera.lookAt(0, 0, 0) },
      })
      const { model, uniforms } = view.scene
      document.body.replaceChildren(view.canvas)
      const pixels = []
      for (let i = 0; i < 4; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        uniforms.ledIntensity.value = 0
        uniforms.ledIntensities.value.set([0, i === 0 ? 1 : 0])
        uniforms.groundTransform.value.makeTranslation(8, 0, 0)
        uniforms.groundTransforms.value[0].makeTranslation(i === 3 ? 0 : 7, 0, 0)
        if (i === 2) model.updateTransform(marker, new Matrix4().makeTranslation(7, 0, 0))
        view.scene.render(i)
        await view.completed()
        pixels.push(await window.presentedPixel())
      }
      // The opaque marker is now offscreen. Overlap a red rigid copy
      // and an independent green rig, then move them behind the floor.
      const rig = createRig([{ name: 'body' }])
      const ghost = { mesh: rig.bind(new BoxGeometry(1, .2, 1), 'body'), material: [0, 1, 0, 8] }
      const replay = { item: marker, matrix: new Matrix4() }
      for (let i = 0; i < 4; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        rig.bone('body').position.set(i === 0 ? 0 : 7, 1.5, 0)
        if (i === 2) replay.matrix.makeTranslation(0, -2, 0)
        view.scene.setTranslucentCopies(i === 3 ? [] : [replay, ghost], { opacity: .6 })
        view.scene.render(4 + i)
        await view.completed()
        pixels.push(await window.presentedPixel())
      }
      view.dispose()
      return pixels
    }
    return collectPrograms(describe())
  })
  const nativeShaders = compile(sources, { native: 'all' })
  assert.ok(Object.values(nativeShaders).every(s => s.native))
  const live = await page.evaluate(() => window.run('webgpu'))
  const native = await page.evaluate(pack => window.run('webgpu', pack), nativeShaders)
  const short = await page.evaluate(pack => window.run('webgpu', pack, true), nativeShaders)
  const gl = await page.evaluate(() => window.run('webgl2'))
  const fallback = await page.evaluate(() => window.run('auto', {}))
  const unsupported = await page.evaluate(() => window.run('auto', undefined, false, true))
  assert.equal(unsupported.backend, 'webgl2')
  assert.match(unsupported.fallback, /skyWGSL/)
  assert.equal(unsupported.builds, 2)
  assert.equal(live.builds, 1)
  assert.deepEqual(live.contexts, ['webgpu'])
  assert.equal(live.backend, 'webgpu')
  assert.deepEqual(live.offsets, native.offsets)
  assert.deepEqual(native.contexts, ['webgpu'])
  assert.equal(native.backend, 'webgpu')
  assert.deepEqual(native.offsets, [0, 20, 40, 0, 20, 40])
  assert.deepEqual(short.offsets, [])
  assert.equal(short.backend, 'webgpu')
  assert.equal(gl.backend, 'webgl2')
  assert.equal(fallback.backend, 'webgl2')
  assert.match(fallback.fallback, /variant|pack/i)
  const rigid = await page.evaluate(() => window.run('webgpu', undefined, false, false, true))
  const paths = [native, short, live, rigid]
  if (process.env.TRANSLATED === '1') {
    const gpu = await page.evaluate(pack => window.run('webgpu', pack), compile(sources))
    assert.deepEqual(gpu.offsets, [])
    assert.deepEqual(gpu.contexts, ['webgpu'])
    assert.equal(gpu.backend, 'webgpu')
    const partial = compile(sources, { native: ['scene', 'reflections', 'sky'] })
    paths.push(gpu, await page.evaluate(pack => window.run('webgpu', pack), partial))
  }
  for (const result of [...paths, gl, fallback, unsupported]) {
    assert.deepEqual(result.size, [160, 120])
    assert.ok(result.before[0] > result.before[2] + 45, JSON.stringify(result))
    assert.ok(result.after[2] > result.after[0] + 20, JSON.stringify(result))
  }
  for (const pixel of ['before', 'after']) for (const result of paths)
    assert.ok(gl[pixel].every((v, i) => Math.abs(v - result[pixel][i]) < 8), JSON.stringify({ gl, result }))
  const [stock, standard, mist] = await page.evaluate(async () => [
    await window.run('webgl2', undefined, false, false, false, 'fog'),
    await window.run('webgpu', undefined, false, false, false, 'fog'),
    await window.run('webgpu', undefined, false, false, false, 'mist'),
  ])
  for (const pixel of ['before', 'after'])
    assert.ok(stock[pixel].every((v, i) => Math.abs(standard[pixel][i] - v) < 10), JSON.stringify({ stock, standard }))
  assert.ok(mist.before[0] > mist.before[1] + 45, JSON.stringify(mist))
  assert.deepEqual(mist.contexts, ['webgpu'])
  console.log('✓ Stock sky, visibility map, height haze, volumetric shadows and local scattering')
  const panels = compile(await page.evaluate(() => window.panels('collect')), { native: 'all' })
  for (const [backend, shaders] of [['webgl2'], ['webgpu'], ['webgpu', panels]]) {
    await page.evaluate(([api, pack]) => window.panels(api, pack), [backend, shaders])
    const { width, height, data } = PNG.sync.read(await page.locator('canvas').screenshot())
    for (let i = 0; i < 20; i++) {
      const x = Math.floor((i % 5 + .5) * width / 5)
      const y = Math.floor((Math.floor(i / 5) + .5) * height / 4)
      const j = (y * width + x) * 4
      const rgb = data.subarray(j, j + 3)
      assert.ok(rgb[i % 3] > Math.max(rgb[(i + 1) % 3], rgb[(i + 2) % 3]) + 60, [backend, i, ...rgb].join(' '))
    }
    await page.evaluate(() => window.closePanels())
  }
  console.log('✓ Twenty independently mapped triplanar panels on live and packed WebGPU')
  const layers = await page.evaluate(() => window.checkLayers('webgl2', false))
  for (const cells of [false, true]) {
    const next = await page.evaluate(on => window.checkLayers('webgpu', on), cells)
    for (const [i, pixel] of next.entries()) {
      assert.ok(pixel[1] > 45 && pixel[i === 1 ? 2 : 0] > pixel[1], JSON.stringify(next))
      assert.ok(pixel.every((value, j) => Math.abs(layers[i][j] - value) < 8), JSON.stringify({ layers, next }))
    }
  }
  console.log('✓ Camera feed behind a filtered layer, with and without independent visibility cells')
  const baseline = await page.evaluate(() => window.channels('webgl2'))
  const channels = await page.evaluate(() => window.channels('webgpu'))
  assert.ok(channels[0][0] > channels[1][0] + 80, JSON.stringify(channels))
  assert.ok(channels[2][1] > channels[3][1] + 30, JSON.stringify(channels))
  assert.ok(channels[4][1] > channels[4][0] + 75, JSON.stringify(channels))
  assert.ok(channels[5][0] > channels[5][1] + 75, JSON.stringify(channels))
  assert.deepEqual(channels[6], channels[7])
  for (const [i, pixel] of channels.entries())
    assert.ok(pixel.every((v, j) => Math.abs(baseline[i][j] - v) < 8), JSON.stringify({ baseline, channels }))
  console.log('✓ Independent LED brightness, moving contact shadows, depth-tested rigid and skinned copies')
  assert.deepEqual(errors, [])
  console.log('✓ Live and packed native HDR, wet surface, cutout, glass, moving mesh, sprites, lens, resize and WebGL2 fallback')
} finally {
  await browser.close()
  await server.close()
}
