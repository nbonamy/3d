import assert from 'node:assert/strict'
import { launch, local } from './browser.mjs'

const { browser, page, errors } = await launch(1024, 620)
const requests = []
page.on('request', (r) => {
  if (r.url().startsWith('http')) requests.push(r.url())
})
const ready = async (id) => {
  await page.waitForSelector('canvas[data-scene="' + id + '"]')
  await page.waitForSelector('footer')
  assert.equal(await page.locator('#scene').inputValue(), id)
}
try {
  await page.goto(local)
  await page.waitForSelector('footer')
  assert.equal(await page.locator('#scene option').count(), 2)
  await ready('heliostat')
  await page.keyboard.press('m')
  await page.waitForFunction(() => document.querySelector('#score').currentTime > 0.3)
  const score = await page.locator('#score').elementHandle()
  await page.selectOption('#scene', 'meridian')
  await ready('meridian')
  assert.equal(new URL(page.url()).searchParams.get('scene'), 'meridian')
  assert.equal(await page.title(), 'Meridian')
  assert.ok(
    await score.evaluate((s) => s.isConnected && !s.paused && s.currentTime > 0.3),
    'music carries over',
  )
  await page.click('#tour')
  assert.equal(await page.getAttribute('#tour', 'aria-pressed'), 'true')
  await page.keyboard.press('w')
  assert.equal(await page.getAttribute('#tour', 'aria-pressed'), 'false')
  await page.keyboard.press('1')
  await page.click('#pause')
  await page.keyboard.press('m')
  await page.waitForFunction(() => document.querySelector('#score').paused)
  await page.goBack()
  await ready('heliostat')
  await page.goForward()
  await ready('meridian')
  assert.ok(await score.evaluate((s) => s.paused), 'a scene change respects mute')
  await page.reload()
  await ready('meridian')
  await page.setViewportSize({ width: 320, height: 680 })
  await page.mouse.move(102, 271)
  const box = await page.locator('nav').boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 320)
  await page.selectOption('#scene', 'heliostat')
  await ready('heliostat')
  await page.goto(local + '?scene=meridian&capture')
  await page.waitForFunction(() => window.app?.scene === 'meridian')
  assert.ok(await page.evaluate(() => !window.app.waves && window.app.duration === 42))
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  console.log('Offline scene changes, music, browser history, portrait layout and dry capture passed')
} finally {
  await browser.close()
}
