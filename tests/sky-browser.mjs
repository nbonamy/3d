import assert from 'node:assert/strict'
import { launch, local } from './browser.mjs'

const { browser, page, errors } = await launch(832, 520)
try {
  await page.goto(local + '?capture')
  await page.waitForFunction(() => !!window.app)
  const stats = await page.evaluate(() => {
    const { renderer, camera, uniforms: u, reset, relight, render } = window.app
    let probe, mirror, reflections = 0
    const bind = renderer.setRenderTarget.bind(renderer)
    renderer.setRenderTarget = (target, ...args) => {
      if (target?.isWebGLCubeRenderTarget) probe = target
      if (mirror && target === mirror) reflections++
      return bind(target, ...args)
    }
    camera.position.set(0, 1.32, 4)
    camera.lookAt(-8, -5, 2)
    relight({ sun: u.solar.value, moon: u.lunar.value, weather: u.skyWeather.value.toArray() })
    render(5, true)
    // Read raw half-float bits. The two renders have identical geometry, lights
    // and camera jitter. Only the background and its reflections should change.
    function read(rt, face = 0) {
      const bits = new Uint16Array(rt.width * rt.height * 4)
      renderer.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, bits, face)
      return bits
    }
    function snapshot() {
      return [read(u.mirror.value.renderTarget), ...Array.from({ length: 6 }, (_, i) => read(probe, i))]
    }
    const changed = (a, b) => {
      let count = 0
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i + 2] - b[i + 2]) > 400) count++
      return count
    }
    const before = snapshot()
    const sun = u.solar.value.clone()
    const moon = u.lunar.value.clone()
    const full = u.skyMap.value
    const same = { sun, moon, weather: u.skyWeather.value.toArray() }
    relight(same)
    render(5, true)
    const reused = full === u.skyMap.value
    relight({ sun: moon, moon: sun, weather: [0.08, 0, 0, 0] })
    render(5, true)
    const preview = u.skyMap.value.image.width
    // With no further edits, the third stable frame returns to the full map.
    const settling = []
    for (let i = 0; i < 3; i++) {
      render(5, true)
      settling.push(u.skyMap.value === full)
    }
    reset()
    render(5, true)
    const after = snapshot()
    const counts = before.map((a, i) => changed(a, after[i]))
    const night = { sun: moon, moon: sun, weather: [0.08, 0, 0, 0] }
    relight({ ...night, rotation: 0.5 })
    render(5, true)
    const rotated = u.starAngle.value === 0.5 && u.skyMap.value === full
    relight({ ...night, weather: [0.78, 0.6, 0, 0.1] })
    render(5, true)
    const weatherPreview = u.skyMap.value.image.width
    mirror = u.mirror.value.renderTarget
    camera.lookAt(0, 10, 4)
    render(5, true)
    const lookingUp = reflections
    camera.lookAt(-8, -5, 2)
    render(5, true)
    return {
      mirrorDraws: [lookingUp, reflections - lookingUp],
      full: full.image.width,
      preview,
      reused,
      settling,
      rotated,
      weatherPreview,
      mirror: counts[0],
      probe: counts.slice(1).reduce((a, b) => a + b, 0),
      error: renderer.getContext().getError(),
    }
  })
  console.log('Sky reflection and cache checks', stats)
  assert.deepEqual(errors, [])
  assert.equal(stats.error, 0)
  assert.deepEqual(stats.mirrorDraws, [0, 1], 'the pool reflection resumes when the camera looks back down')
  assert.ok(stats.reused && stats.preview < stats.full)
  assert.deepEqual(stats.settling, [false, false, true])
  assert.ok(stats.rotated, 'rotating the stars reuses the atmosphere and cloud maps')
  assert.equal(stats.weatherPreview, stats.preview, 'changing only the weather rebuilds the sky')
  assert.ok(stats.mirror > 100, 'planar reflection includes the sky')
  assert.ok(stats.probe > 100, 'environment probe sees the sky through openings')
} finally {
  await browser.close()
}
