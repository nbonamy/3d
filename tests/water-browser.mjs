import { launch, local } from './browser.mjs'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

// Compare matching animation frames with and without a pointer impact.
// Separate clocks give both WebGL scenes the same animation and TAA phase.
const { browser, page, errors } = await launch(960, 600)
const x = 625,
  y = 483
async function take(tab, gesture) {
  const origin = new Date('2026-01-01T00:00:00Z')
  await tab.clock.install({ time: origin })
  await tab.clock.pauseAt(new Date(+origin + 10000))
  await tab.goto(local)
  await tab.clock.runFor(144)
  await tab.waitForSelector('footer', { state: 'attached' })
  await tab.mouse.move(x, y)
  if (gesture === 'click') await tab.mouse.click(x, y)
  if (gesture === 'tap') await tab.touchscreen.tap(x, y)
  const frames = []
  for (const ms of [208, 544]) {
    await tab.clock.runFor(ms)
    frames.push(PNG.sync.read(await tab.screenshot()))
  }
  await tab.close()
  return frames
}
try {
  const reference = await take(page, 'none')
  for (const gesture of ['click', 'tap']) {
    const tab = await browser.newPage({ viewport: { width: 960, height: 600 }, hasTouch: gesture === 'tap' })
    tab.on('pageerror', (e) => errors.push(e.message))
    tab.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    const frames = await take(tab, gesture)
    const distances = frames.map(({ data, width }, index) => {
      let water = 0,
        above = 0,
        distance = 0
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(reference[index].data[i + 1] - data[i + 1]) < 5) continue
        if (i / 4 / width < 310) above++
        else {
          water++
          distance += Math.abs(((i / 4) % width) - x)
        }
      }
      assert.ok(above < 50, 'The camera and hall should stay still between runs')
      assert.ok(water > 500, 'Impact should disturb the surface')
      return distance / water
    })
    assert.ok(distances[1] > distances[0] * 1.5, 'The wavefront should expand beyond the impact')
    console.log(gesture, 'mean horizontal distance from impact, pixels:', distances.map(Math.round))
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
