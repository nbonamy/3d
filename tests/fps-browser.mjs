import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(320, 240)
try {
  await page.route('**/fixture.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<canvas></canvas><input><textarea></textarea><div contenteditable></div>',
    }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  await page.evaluate(async () => {
    const { createEngine, createModelBuilder } = await import('/engine/index.js')
    window.refresh = window.requestAnimationFrame.bind(window)
    window.engine = createEngine(document.querySelector('canvas'))
    window.load = async (mode) => {
      window.scene = await engine.load(
        {
          build() {
            const b = createModelBuilder(32)
            b.box(0, 0, 0, 1, 1, 1, [1, 0, 0, 8])
            return b.finish()
          },
          rendering: { shadow: false, temporal: false },
        },
        { mode },
      )
      scene.resize(160, 120)
      scene.camera.position.z = 3
      scene.render(0)
    }
    await load('auto')
  })
  const badge = page.locator('[data-engine-fps]')
  const toggle = () => page.keyboard.press('Backquote')
  assert.equal(await badge.count(), 0)
  for (const selector of ['input', 'textarea', '[contenteditable]']) {
    await page.focus(selector)
    await toggle()
    assert.equal(await badge.count(), 0)
  }
  await page.evaluate(() => document.activeElement.blur())
  for (const mod of ['Control', 'Alt', 'Meta', 'Shift']) await page.keyboard.press(mod + '+Backquote')
  await page.evaluate(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backquote', isComposing: true })),
  )
  assert.equal(await badge.count(), 0)

  // Measure simulated half-second windows, independent of GPU or display speed.
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:05Z'))
  await page.keyboard.down('Backquote')
  await page.keyboard.down('Backquote')
  await page.keyboard.up('Backquote')
  assert.equal(await badge.count(), 1)
  assert.equal(await badge.evaluate((el) => getComputedStyle(el).pointerEvents), 'none')
  for (const mode of ['hdr', 'basic']) {
    if (mode === 'basic') await page.evaluate(() => load('basic'))
    assert.equal(await page.evaluate(() => scene.mode), mode)
    await page.clock.runFor(500)
    // Several passes and repeated renders within one refresh are one frame.
    await page.evaluate(async () => {
      await new Promise(refresh)
      for (let i = 0; i < 4; i++) scene.render(i, true)
    })
    await page.clock.runFor(500)
    assert.equal(await badge.textContent(), '2 FPS')
    await page.clock.runFor(500)
    assert.equal(await badge.textContent(), '0 FPS')
  }
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise(refresh)
      scene.render(i)
    }
  })
  await page.clock.runFor(500)
  assert.equal(await badge.textContent(), '6 FPS')
  await page.evaluate(() => {
    scene.render(4)
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.runFor(500)
  assert.equal(await badge.textContent(), '0 FPS')

  // Replacing an engine can briefly leave two renderers in the same document.
  await page.evaluate(async () => {
    const { createEngine } = await import('/engine/index.js')
    window.next = createEngine(document.createElement('canvas'), { mode: 'basic' })
  })
  await toggle()
  assert.equal(await badge.count(), 0)
  await toggle()
  assert.equal(await badge.count(), 1)
  await page.evaluate(() => {
    engine.dispose()
    engine.dispose()
  })
  assert.equal(await badge.count(), 1)
  await toggle()
  assert.equal(await badge.count(), 0)
  await page.evaluate(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backquote', key: '²' })),
  )
  assert.equal(await badge.count(), 1)
  await page.evaluate(() => next.dispose())
  assert.equal(await badge.count(), 0)
  await toggle()
  assert.equal(await badge.count(), 0)
  assert.deepEqual(errors, [])
  console.log('FPS shortcut, input focus, render cadence, idle, mode changes and disposal passed')
} finally {
  await browser.close()
  await server.close()
}
