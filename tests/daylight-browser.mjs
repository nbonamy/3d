import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(201, 201)
try {
  await page.route('**/fixture.html', (r) => r.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }))
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  const results = await page.evaluate(async () => {
    const { createEngine, createModelBuilder } = await import('/engine/index.js')
    const engine = createEngine(document.querySelector('canvas'))
    const image = document.createElement('canvas')
    image.width = image.height = 32
    const ctx = image.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 32, 32)
    const cutout = image.toDataURL()
    ctx.fillStyle = 'cyan' // red = 0, other channels ignored
    ctx.fillRect(0, 0, 16, 16)
    ctx.fillStyle = '#800000'
    ctx.fillRect(0, 16, 16, 16)
    const sunMask = image.toDataURL()
    const result = []
    const rendering = {
      camera: { fov: 53.13 }, shadow: false, temporal: false, volumetrics: false,
      environmentReflections: false, reflections: false, occlusion: { strength: 0 },
    }
    function draw(scene) {
      scene.render(0)
      const gl = scene.renderer.getContext()
      const pixels = new Uint8Array(201 * 201 * 4)
      gl.readPixels(0, 0, 201, 201, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      if (gl.getError()) throw Error('WebGL error')
      return (x, y) => pixels[4 * (201 * y + x) + 1]
    }
    for (const mode of ['auto', 'basic']) {
      const part = {}
      const world = {
        build() {
          const b = createModelBuilder(64)
          b.movable(part, () => {
            for (const [i, id] of [0, 25, 26, 27].entries())
              b.patch(1, 1, (u, v) => [4 * u - 2, i + v - 2, 0], [0.35, 0.35, 0.35, id])
          })
          return b.finish()
        },
        aperture: 0,
        textures: { sunMask, cutout },
        lighting: {
          sun: [0, 0, 1], sunlight: [1, 1, 1], skyTint: [0.42, 0.42, 0.42],
          core: [0.6, 1, 1.8], bulb: [0.6, 0.5, 0.4],
        },
        rendering: {
          ...rendering, shadow: { size: 128 },
          materials: { types: { cutout: 25, wetAsphalt: 26, clearcoat: 27 } },
          sunMask: { origin: [-1, -0.5], size: [2, 2] },
        },
      }
      const scene = await engine.load(world, { mode })
      scene.resize(201, 201)
      scene.camera.position.set(0, 0, 4)
      if (mode === 'basic') scene.uniforms.lampsOn.value = 1
      const dark = draw(scene)
      // Check the linked programs. WebGL may report no error even when
      // Three.js warns about exceeding the hardware texture unit budget.
      if (scene.mode === 'hdr') {
        const gl = scene.renderer.getContext()
        const shaders = scene.renderer.info.programs.map(({ program }) =>
          Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) },
            (_, i) => gl.getActiveUniform(program, i).name))
        const masked = shaders.filter((names) => names.includes('sunMaskMap'))
        if (!masked.length || masked.some((names) => names.includes('grid') || names.includes('lightmap')))
          throw Error('Unexpected sampler use for uniform sky fill')
      }
      scene.setShadowCenter(100, 8, 40)
      const stable = draw(scene)
      scene.uniforms.sunMaskStrength.value = 0.5
      const partial = draw(scene)
      scene.uniforms.sunMaskStrength.value = 0
      const lit = draw(scene)
      // Black must remove just the sun. Keep lamp power and sky fill fixed.
      const direct = (scene.uniforms.sunlight ?? scene.uniforms.sun).value
      const original = direct.clone()
      direct.set(0, 0, mode === 'basic' ? -1 : 0)
      const indirect = draw(scene)
      direct.copy(original)
      scene.model.updateTransform(part, scene.camera.matrixWorld.clone().makeTranslation(0, 0, 1))
      scene.camera.position.z += 1
      const moved = draw(scene)
      scene.uniforms.sunMaskStrength.value = 1
      const half = draw(scene)
      // Move the black quadrant under the same geometry at half strength.
      // Its brightness must match the linear mid-grey row for every finish.
      scene.uniforms.sunMaskBounds.value.y += 1
      scene.uniforms.sunMaskStrength.value = 0.5
      const expected = draw(scene)
      const samples = [25, 75, 125, 175].map((y) => ({
        dark: dark(75, y), stable: stable(75, y), partial: partial(75, y),
        lit: lit(75, y), indirect: indirect(75, y),
        whiteDelta: stable(125, y) - lit(125, y),
        outsideDelta: stable(25, y) - lit(25, y),
        half: half(75, y), moved: moved(75, y), expected: expected(75, y),
      }))
      const unshadowed = await engine.load({
        ...world, rendering: { ...world.rendering, shadow: false },
      }, { mode })
      unshadowed.resize(201, 201)
      unshadowed.camera.position.z = 4
      if (mode === 'basic') unshadowed.uniforms.lampsOn.value = 1
      const maskOnly = draw(unshadowed)
      for (const [i, sample] of samples.entries()) sample.maskOnly = maskOnly(75, 25 + 50 * i)
      const haze = []
      for (const strength of mode === 'auto' ? [0, 1] : [0]) {
        const load = (height) => engine.load({
          build() {
            const b = createModelBuilder(64)
            b.box(0, 0, -0.05, 2, 10, 0.1, [0, 0, 0, 0])
            return b.finish()
          },
          aperture: 0,
          lighting: { sun: [0, 0, -1] },
          rendering: {
            ...rendering, occlusion: { strength },
            haze: { density: 0.16, color: [0, 0.65, 0], sunGlow: 0.17, height },
          },
        }, { mode })
        const paths = [[-2, -1], [1, 1], [1, 1.00001], [-2, 2], [2, -2], [3, 1], [1, 3]]
        function sample(view, reference) {
          view.resize(201, 201)
          return paths.map(([from, to]) => {
            view.camera.position.set(0, from, 4)
            view.camera.lookAt(0, to, 0)
            if (reference) {
              // Independent midpoint quadrature of the density along this ray.
              let sum = 0
              for (let i = 0; i < 256; i++)
                sum += Math.exp(-Math.max(0, from + (to - from) * (i + 0.5) / 256))
              view.uniforms.hazeDensity.value = 0.16 * sum / 256
            }
            const at = draw(view)
            return [at(100, 100), at(5, 100)]
          })
        }
        const integrated = sample(await load({ base: 0, falloff: 1 }), false)
        const reference = sample(await load(), true)
        haze.push({ integrated, reference })
      }
      result.push({ mode: scene.mode, samples, haze })
    }
    engine.dispose()
    return result
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(results.map((r) => r.mode), ['hdr', 'basic'])
  for (const { samples, haze } of results) {
    for (const sample of samples) {
      const { dark, stable, partial, lit, indirect, half, moved, expected } = sample
      assert.equal(dark, stable)
      assert.equal(dark, sample.maskOnly)
      assert.ok(Math.abs(dark - indirect) <= 1, JSON.stringify(sample))
      assert.ok(dark > 0 && dark < partial && partial < lit, JSON.stringify(sample))
      assert.ok(Math.abs(expected - half) <= 1 && half < moved, JSON.stringify(sample))
      assert.ok(Math.abs(sample.whiteDelta) <= 1 && Math.abs(sample.outsideDelta) <= 1, JSON.stringify(sample))
    }
    for (const { integrated, reference } of haze) {
      for (let i = 0; i < integrated.length; i++) {
        assert.ok(Math.abs(integrated[i][0] - reference[i][0]) <= 2, JSON.stringify({ integrated, reference }))
        assert.equal(integrated[i][1], reference[i][1])
      }
      assert.ok(integrated[0][0] > integrated[1][0] + 10)
    }
  }
  console.log('✓ world sun visibility, moving surfaces and integrated height haze in both renderers')
} finally {
  await browser.close()
  await server.close()
}
