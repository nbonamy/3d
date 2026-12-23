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
    const canvas = document.querySelector('canvas')
    async function check(mode, reflections, compact = false) {
      const engine = createEngine(canvas, { mode })
      const part = {}
      const second = {}
      const scene = await engine.load({
        build() {
          const b = createModelBuilder(64, { gpuTransforms: compact })
          b.box(0, -0.05, 0, 20, 0.1, 50, [0.08, 0.08, 0.08, 26], 0, [0.12, 0, 0])
          b.movable(part, () => {
            b.box(0, 0.68, 0, 2, 0.8, 1, [0.025, 0.04, 0.15, 27])
            b.box(0, 0.78, 0.51, 1.6, 0.18, 0.04, [1, 0, 0, 28])
          })
          b.movable(second, () => b.box(0, 0.78, 0.51, 1.6, 0.18, 0.04, [1, 0, 0, 29]))
          return b.finish()
        },
        aperture: 0,
        environment: { center: [4, 2, 0], resolution: 64 },
        rendering: {
          renderScale: compact ? 0.75 : 1,
          compactHDR: compact,
          shadow: { size: 128, secondarySamples: compact ? 1 : 9 },
          temporal: false,
          volumetrics: false,
          reflections,
          occlusion: { strength: 0 },
          materials: { types: { wetAsphalt: 26, clearcoat: 27, led: 28 }, leds: [29] },
          groundShadow: { size: [2, 4], opacity: 0.9 },
          groundShadows: [{ size: [2, 4], opacity: 0.9 }],
          lens: { capacity: 2 },
          sprites: { capacity: 8, color: [0, 3, 0] },
          haze: { density: 0.004, color: [0.1, 0.2, 0.3] },
        },
      })
      const { camera, model, uniforms, renderer } = scene
      scene.resize(480, 320)
      camera.position.set(0, 1.5, 6)
      camera.lookAt(0, 0.1, 0)
      const pose = uniforms.groundTransform.value.makeRotationX(0.12)
      model.updateTransform(part, pose)
      const other = uniforms.groundTransforms.value[0].makeTranslation(-10, 0, 0)
      model.updateTransform(second, other)
      const gl = renderer.getContext()
      function draw(raw = false) {
        scene.render(1)
        const pixels = new Uint8Array(480 * 320 * 4)
        gl.readPixels(0, 0, 480, 320, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        if (raw) return pixels
        const count = { red: 0, reflection: 0, green: 0, ground: 0 }
        for (let i = 0; i < pixels.length; i += 4) {
          const x = (i / 4) % 480,
            y = Math.floor(i / 1920)
          if (pixels[i] > pixels[i + 1] + 60) {
            if (y > 170) count.red++
            if (y < 132) count.reflection++
          }
          if (pixels[i + 1] > pixels[i] + 90) count.green++
          if (x > 215 && x < 265 && y > 115 && y < 130) count.ground += pixels[i + 2]
        }
        return count
      }
      uniforms.ledIntensity.value = 0
      const dark = draw()
      uniforms.ledIntensity.value = 5
      const lit = draw()
      // A bead centred above the midpoint should bend the red LED strip
      // into neighbouring pixels without changing the frame outside its ellipse.
      const clear = draw(true)
      scene.setLensDrops([{ x: 0.5, y: 0.68, size: 0.1, aspect: 0.7 }])
      const wet = draw(true)
      scene.setLensDrops([])
      const dry = draw(true)
      const drops = { changed: 0, spill: 0, red: 0, residue: 0 }
      for (let i = 0; i < clear.length; i += 4) {
        const x = (i / 4) % 480,
          y = Math.floor(i / 1920)
        if (Math.abs(clear[i] - wet[i]) > 10) {
          drops.changed++
          if (Math.abs(x - 240) > 12 || Math.abs(y - 217.6) > 17) drops.spill++
          if (wet[i] > wet[i + 1] + 70 && clear[i] < clear[i + 1] + 40) drops.red++
        }
        if (clear[i] !== dry[i]) drops.residue++
      }
      pose.setPosition(10, 0, 0)
      const uncovered = draw()
      uniforms.hazeDensity.value = 1
      const hazy = draw()
      uniforms.hazeDensity.value = 0.004
      scene.setSprites([{ x: 0, y: 1, z: 2, size: 1, opacity: 0.95 }])
      const spray = draw()
      scene.setSprites([
        { x: -0.65, y: 1, z: 2, size: 0.7, opacity: 1, color: [3, 0, 0] },
        { x: 0.65, y: 1, z: 2, size: 0.7, opacity: 1 },
      ])
      const tints = draw(true)
      const readTint = (x) => Array.from(tints.slice(4 * (205 * 480 + x), 4 * (205 * 480 + x) + 3))
      const colors = [readTint(172), readTint(308)]
      scene.setSprites([])
      model.updateTransform(part, pose)
      const gone = draw()
      // Move only the contact footprints, keeping both emitters in view.
      model.updateTransform(part, pose.makeTranslation(-1.5, 0, 0))
      model.updateTransform(second, other.makeTranslation(1.5, 0, 0))
      function pair(left, right) {
        uniforms.ledIntensity.value = left
        uniforms.ledIntensities.value[0] = right
        const pixels = draw(true)
        const red = [0, 0],
          floor = [0, 0]
        for (let i = 0; i < pixels.length; i += 4) {
          const x = (i / 4) % 480,
            y = Math.floor(i / 1920)
          const side = x < 240 ? 0 : 1
          if (y > 170 && pixels[i] > pixels[i + 1] + 60) red[side]++
          if (Math.abs(Math.abs(x - 240) - 108) < 14 && y > 115 && y < 130)
            floor[side] += pixels[i + 2]
        }
        return { red, floor }
      }
      const both = pair(0, 0)
      other.setPosition(10, 0, 0)
      const left = pair(5, 0)
      pose.setPosition(-10, 0, 0)
      other.setPosition(1.5, 0, 0)
      const right = pair(0, 5)
      const result = {
        both,
        left,
        right,
        mode: scene.mode,
        colors,
        drops,
        err: gl.getError(),
        dark,
        lit,
        uncovered,
        hazy,
        spray,
        gone,
      }
      engine.dispose()
      return result
    }
    return [
      await check('auto', true), await check('auto', false), await check('basic', false),
      await check('auto', { scale: 0.5 }, true), await check('basic', false, true),
    ]
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(
    results.map((r) => r.mode),
    ['hdr', 'hdr', 'basic', 'hdr', 'basic'],
  )
  for (const { err, dark, lit, uncovered, hazy, spray, gone } of results) {
    assert.equal(err, 0)
    assert.ok(lit.red > dark.red + 200 && gone.red < 20)
    assert.ok(spray.green > 100 && gone.green < 10)
    assert.ok(uncovered.ground > lit.ground * 1.15)
    assert.ok(hazy.red < lit.red / 2)
  }
  for (const { mode, both, left, right } of results) {
    const info = JSON.stringify({ mode, both, left, right })
    for (const [i, active, inactive] of [[0, left, right], [1, right, left]]) {
      assert.ok(active.red[i] > both.red[i] + 200 && inactive.red[i] < both.red[i] + 20, info)
      assert.ok(inactive.floor[i] > active.floor[i] * 1.15, info)
      assert.ok(Math.abs(active.floor[i] - both.floor[i]) < both.floor[i] * 0.1, info)
    }
  }
  for (const {
    mode,
    drops,
    colors: [red, green],
  } of results) {
    assert.ok(red[0] > red[1] + 50 && green[1] > green[0] + 50, JSON.stringify({ red, green }))
    assert.equal(drops.spill + drops.residue, 0)
    if (mode === 'hdr') assert.ok(drops.changed > 200 && drops.red > 20, JSON.stringify(drops))
    else assert.equal(drops.changed, 0)
  }
  assert.ok(results[0].lit.reflection > results[1].lit.reflection + 100)
  console.log(
    '✓ rigid motion, independent LEDs and ground shadows, sloped wet reflections, haze, spray tints and lens refraction',
  )
} finally {
  await browser.close()
  await server.close()
}
