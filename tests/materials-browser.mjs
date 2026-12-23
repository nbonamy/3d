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
  const {
    layers,
    custom,
    coverage,
    gallery: results,
  } = await page.evaluate(async () => {
    const { createEngine, createModelBuilder } = await import('/engine/index.js')
    const print = document.createElement('canvas')
    print.width = print.height = 32
    const ctx = print.getContext('2d')
    ctx.fillStyle = 'red'
    ctx.fillRect(0, 0, 32, 16)
    ctx.fillStyle = 'blue'
    ctx.fillRect(0, 16, 32, 16)
    const artwork = print.toDataURL()
    async function gallery(mode, reflection) {
      const engine = createEngine(document.createElement('canvas'), { mode })
      // Two prints share a texture. Use IDs that would otherwise select stock emitters.
      const scene = await engine.load({
        build() {
          const b = createModelBuilder(64)
          b.box(-1, 1, 0, 1.3, 1.8, 0.1, [1, 1, 1, 4])
          b.box(1, 1, 0, 1.3, 1.8, 0.1, [1, 1, 1, 5])
          b.box(0, -0.05, 0, 12, 0.1, 12, [0.05, 0.05, 0.05, 12])
          return b.finish()
        },
        aperture: 0,
        lighting: { sunlight: [0, 0, 0], skyTint: [1, 1, 1], ambient: 0.8 },
        environment: { resolution: 32, center: [0, 4, 0], far: 1 },
        textures: { 'art-print': artwork, unused: 'does-not-exist.png' },
        rendering: {
          shadow: { size: 128 },
          volumetrics: false,
          temporal: false,
          materials: {
            surfaces: [
              { id: 4, texture: 'art-print', projection: 'uv' },
              { id: 5, texture: 'art-print', projection: 'triplanar', tileSize: 2, relief: 0.002 },
              { id: 12, roughness: 0.08, reflection },
            ],
          },
          reflections: { ripple: 0, distance: 10 },
        },
      })
      const { renderer, camera } = scene
      camera.position.set(0, 1.5, 5)
      camera.lookAt(0, 0.5, 0)
      scene.resize(480, 320)
      scene.render(1)
      const gl = renderer.getContext()
      const pixels = new Uint8Array(480 * 320 * 4)
      gl.readPixels(0, 0, 480, 320, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      const panels = [
        [0, 0],
        [0, 0],
      ]
      let reflected = 0
      for (let i = 0; i < pixels.length; i += 4) {
        const x = (i / 4) % 480,
          y = Math.floor(i / 1920)
        const delta = pixels[i] - pixels[i + 2]
        if (Math.abs(delta) < 60) continue
        if (y > 140) panels[+(x > 240)][+(delta > 0)]++
        if (y < 90) reflected++
      }
      const result = { mode: scene.mode, panels, reflected, error: gl.getError() }
      engine.dispose()
      return result
    }
    async function layered(mode) {
      const engine = createEngine(document.createElement('canvas'), { mode })
      const part = {}
      const pixels = []
      for (const mask of [null, 'black', 'red', 'lime', 'blue', 'detail']) {
        const detail = mask === 'detail'
        ctx.fillStyle = detail ? 'black' : (mask ?? 'black')
        ctx.fillRect(0, 0, 32, 32)
        const scene = await engine.load({
          build() {
            const b = createModelBuilder(64)
            b.box(4.75, 0, 8, 0.48, 0.6, 0.05, [0.45, 0.45, 0.45, 10])
            b.movable(part, () => b.box(5.25, 0, 8, 0.48, 0.6, 0.05, [0.15, 0.18, 0.35, 11]))
            return b.finish()
          },
          textures: { surfaceData: print.toDataURL() },
          aperture: 0,
          lighting: { sun: [0.4, 0.1, 0.9], sunlight: [0.55, 0.55, 0.55], ambient: 0.45 },
          environment: { resolution: 32, center: [0, 0, 4], far: 1 },
          rendering: {
            shadow: { size: 128 },
            volumetrics: false,
            temporal: false,
            materials: {
              types: { wetAsphalt: 10, clearcoat: 11 },
              layers: mask
                ? [
                    { id: 10, mask: 'surfaceData' },
                    { id: 11, flakes: detail ? 0.4 : 0, beads: detail ? 0.6 : 0 },
                  ]
                : [],
            },
            asphalt: { tileSize: 2 },
          },
        })
        scene.camera.position.set(5, 0, 9)
        scene.resize(480, 320)
        const gl = scene.renderer.getContext()
        scene.render(1)
        const img = new Uint8Array(480 * 320 * 4)
        gl.readPixels(0, 0, 480, 320, gl.RGBA, gl.UNSIGNED_BYTE, img)
        pixels.push(img)
        if (scene.mode !== (mode === 'auto' ? 'hdr' : 'basic') || gl.getError())
          throw Error('Layer rendering failed')
        const { restPosition, position } = scene.model.geometry.attributes
        if (!detail && restPosition) throw Error('Unexpected detail attribute')
        if (detail) {
          const i = position.count - 1
          const x = restPosition.getX(i)
          scene.model.updateTransform(part, scene.camera.matrix.clone().makeTranslation(3, 0, 0))
          if (restPosition.getX(i) !== x || Math.abs(position.getX(i) - x - 3) > 0.001)
            throw Error('Moving detail origin')
        }
      }
      engine.dispose()
      function diff(a, b, left) {
        let total = 0
        for (let x = left; x < left + 120; x++)
          for (let y = 70; y < 250; y++) {
            const i = (480 * y + x) * 4
            total += Math.abs(pixels[a][i] - pixels[b][i])
          }
        return total
      }
      return {
        neutral: diff(0, 1, 80),
        detail: diff(1, 5, 280),
        channels: [2, 3, 4].map((i) => diff(1, i, 80)),
      }
    }
    async function customSurface(mode) {
      const engine = createEngine(document.createElement('canvas'), { mode })
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, 32, 32)
      ctx.clearRect(0, 0, 16, 32)
      ctx.fillStyle = 'rgba(255,255,255,0.12)'
      ctx.fillRect(0, 0, 16, 32)
      const uColors = { value: new Float32Array([1, 0, 0, 0, 1, 0]) }
      const scene = await engine.load({
        build() {
          const b = createModelBuilder(64)
          b.box(-0.5, 0, 0, 0.9, 1, 0.1, [1, 1, 1, 21])
          b.box(0.5, 0, 0, 0.9, 1, 0.1, [0, 0, 0.35, 22])
          return b.finish()
        },
        aperture: 0,
        textures: { panel: print.toDataURL() },
        lighting: { sunlight: [0, 0, 0], skyTint: [0, 0, 0], ambient: 0 },
        environment: { resolution: 32 },
        rendering: {
          shadow: { size: 128 },
          volumetrics: false,
          temporal: false,
          materials: {
            surfaces: [{ id: 22, texture: 'panel', emission: 2 }],
            shader: {
              uniforms: { uColors },
              fragment: `
                uniform vec3 uColors[2];
                bool shadeSurface(float id, vec3 p, vec3 n, vec3 viewDir, vec3 albedo, vec2 uv, out vec3 rgb) {
                  if(id != 21.) return false;
                  #ifdef SURFACE_HDR
                  if(pass == 2) return false;
                  #endif
                  rgb = uColors[int(time)] * albedo * max(0.,dot(n,viewDir));
                  return true;
                }`,
            },
          },
        },
      })
      scene.resize(240, 160)
      scene.camera.position.set(0, 0, 3)
      const gl = scene.renderer.getContext()
      function pixel(x) {
        const data = new Uint8Array(4)
        gl.readPixels(x, 80, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return [...data]
      }
      scene.render(0)
      const red = pixel(86)
      const blue = [pixel(140), pixel(169)].sort((a, b) => a[2] - b[2])
      scene.render(1)
      const green = pixel(86)
      uColors.value.set([0, 0, 1], 3)
      scene.render(1)
      const changed = pixel(86)
      const result = { mode: scene.mode, red, green, blue, changed, error: gl.getError() }
      engine.dispose()
      return result
    }
    async function filteredAlpha(mode) {
      const { DataUtils, PlaneGeometry, Matrix4 } = await import('/node_modules/three/build/three.module.js')
      const canvas = document.createElement('canvas')
      const engine = createEngine(canvas, { mode })
      const screen = {}
      // Transparent, half covered, opaque, then a subpixel grating with 50% coverage.
      print.width = 1024
      ctx.fillStyle = 'rgba(255,255,255,.5)'
      ctx.fillRect(256, 0, 256, 32)
      ctx.fillStyle = 'white'
      ctx.fillRect(512, 0, 256, 32)
      for (let x = 768; x < 1024; x += 2) ctx.fillRect(x, 0, 1, 32)
      const scene = await engine.load({
        build() {
          const b = createModelBuilder(32)
          b.movable({}, () => b.box(0, 0, -0.5, 6, 3, 0.1, [0, 0, 0.8, 8]))
          b.section(2, () => b.movable({}, () => b.box(0, 0.38, 0.4, 6, 0.3, 0.1, [0, 0.8, 0, 8])))
          b.section(1, () => b.movable(screen, () => b.emit(new PlaneGeometry(4, 2), [1, 0, 0, 19])))
          return b.finish()
        },
        textures: { fabric: print.toDataURL() },
        aperture: 0,
        lighting: { sun: [0, 0, 1], sunlight: [0.8, 0.8, 0.8], ambient: 0.4 },
        rendering: {
          camera: { fov: 90 },
          sections: { stride: 32, scenery: [2] },
          materials: { surfaces: [{ id: 19, texture: 'fabric', alphaMode: 'blend' }] },
          shadow: { size: 128 },
          temporal: false,
          volumetrics: false,
          environmentReflections: false,
          occlusion: { strength: 0 },
        },
      })
      scene.resize(320, 160)
      scene.camera.position.set(0, 0, 2)
      const gl = scene.renderer.getContext()
      function pixel(x, y = 80) {
        const out = new Uint8Array(4)
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out)
        return [...out].slice(0, 3)
      }
      scene.render(0)
      const samples = [100, 140, 180, 220].map((x) => pixel(x))
      const front = pixel(180, 99)
      // HDR alpha belongs to the opaque object behind the sheet, or the scenery in front.
      function tag(x, y) {
        const rgba = new Uint16Array(4)
        scene.renderer.readRenderTargetPixels(scene.uniforms.sceneImage.value.renderTarget, x, y, 1, 1, rgba)
        return DataUtils.fromHalfFloat(rgba[3])
      }
      const tags = scene.mode === 'hdr' ? [tag(140, 80), tag(180, 99)] : []
      // A stream can shrink its active range or overwrite the triangle list.
      // The translucent sheet must disappear with the rest of that range.
      const { geometry } = scene.model
      const { first, length } = scene.model.movableRanges(screen)[0]
      geometry.setDrawRange(0, first)
      scene.render(0)
      const clipped = pixel(180)
      geometry.setDrawRange(0, Infinity)
      const original = geometry.index.array.slice(first, first + length)
      geometry.index.array.copyWithin(first, 0, length)
      geometry.index.needsUpdate = true
      scene.render(0)
      const reindexed = pixel(180)
      geometry.index.array.set(original, first)
      geometry.index.needsUpdate = true
      scene.render(0)
      const restored = pixel(180)
      scene.model.updateTransform(screen, new Matrix4().makeTranslation(4, 0, 0))
      scene.render(1)
      const behind = pixel(180)
      const result = {
        mode: scene.mode,
        supported: engine.supportsSurfaceAlpha,
        samples,
        front,
        tags,
        clipped, reindexed, restored,
        behind,
        error: gl.getError(),
      }
      engine.dispose()
      return result
    }
    const custom = [await customSurface('auto'), await customSurface('basic')]
    const layers = [await layered('auto'), await layered('basic')]
    return {
      layers,
      custom,
      gallery: [await gallery('auto', 1), await gallery('auto', 0), await gallery('basic', 1)],
      coverage: [await filteredAlpha('auto'), await filteredAlpha('basic')],
    }
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(
    coverage.map((c) => c.mode),
    ['hdr', 'basic'],
  )
  assert.deepEqual(coverage[0].tags, [2, 1])
  for (const { supported, samples, front, behind, clipped, reindexed, restored, error } of coverage) {
    const [clear, half, solid, fine] = samples
    const details = JSON.stringify({ samples, front, behind })
    assert.equal(error, 0)
    assert.ok(clear[2] > half[2] + 10 && half[2] > solid[2] + 20, details)
    assert.ok(clear[0] + 20 < half[0] && half[0] + 10 < solid[0], details)
    assert.ok(Math.abs(fine[2] - half[2]) < 15, details)
    assert.ok(front[1] > front[0] + 60 && behind[2] > behind[0] + 60, details)
    for (const pixel of [clipped, reindexed]) assert.ok(pixel[2] > pixel[0] + 60, JSON.stringify(pixel))
    assert.ok(restored[0] > restored[2] + 60, JSON.stringify(restored))
    assert.equal(supported, true)
  }
  console.log('✓ mapped alpha preserves fine coverage, depth and live transforms in HDR and basic')
  assert.deepEqual(
    custom.map((r) => r.mode),
    ['hdr', 'basic'],
  )
  for (const { red, green, blue, changed, error } of custom) {
    assert.equal(error, 0)
    assert.ok(red[0] > red[1] + 70 && red[0] > red[2] + 70, JSON.stringify(custom))
    assert.ok(green[1] > green[2] + 70 && green[1] > green[0] + 70, JSON.stringify(custom))
    assert.ok(blue[1][2] > blue[0][2] + 55 && blue[0][2] > 25, JSON.stringify(custom))
    for (const pixel of [blue[1], changed])
      assert.ok(pixel[2] > pixel[0] + 70 && pixel[2] > pixel[1] + 70, JSON.stringify(custom))
  }
  console.log('✓ live surface uniforms and alpha-masked emission render in HDR and basic')
  for (const layer of layers) {
    assert.equal(layer.neutral, 0)
    assert.ok(layer.detail > 1000 && layer.channels.every((n) => n > 1000), JSON.stringify(layer))
  }
  assert.deepEqual(
    results.map((r) => r.mode),
    ['hdr', 'hdr', 'basic'],
  )
  for (const { panels, error } of results) {
    assert.equal(error, 0)
    assert.ok(
      panels.flat().every((n) => n > 500),
      JSON.stringify(results),
    )
  }
  assert.ok(results[0].reflected > results[1].reflected + 500, JSON.stringify(results))
  console.log(
    '✓ gallery prints share a texture across UV and triplanar projections, with independent floor reflections',
  )
} finally {
  await browser.close()
  await server.close()
}
