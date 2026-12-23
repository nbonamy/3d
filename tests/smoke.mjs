import { mkdirSync } from 'node:fs'
import { launch, local } from './browser.mjs'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'
mkdirSync('.bake', { recursive: true })
const { browser, page, errors } = await launch(1600, 900)
page.on('console', (m) => {
  if (m.type() === 'warning' && /shader failure/i.test(m.text())) errors.push(m.text())
})
const network = []
page.on('request', (r) => {
  if (r.url().startsWith('http')) network.push(r.url())
})
const frames = (n) =>
  page.evaluate(
    (n) =>
      new Promise((res) => {
        function loop() {
          if (n-- > 0) requestAnimationFrame(loop)
          else res(performance.now())
        }
        loop()
      }),
    n,
  )
const snap = async () => {
  const png = PNG.sync.read(await page.screenshot())
  return png.data
}
const change = (a, b) => {
  let delta = 0
  for (let i = 0; i < a.length; i += 4) delta += Math.abs(a[i + 1] - b[i + 1])
  return (delta * 4) / a.length
}
try {
  await page.goto(local)
  await page.waitForSelector('footer', { state: 'visible' })
  const gpu = await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2')
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  })
  const t = await frames(20)
  console.log(gpu, '1600x900, mean RAF over 120 frames:', (120000 / ((await frames(120)) - t)).toFixed(1))
  assert.deepEqual(errors, [], 'initial HDR draw')
  const a = await snap()
  await frames(10)
  const b = await snap()
  assert.ok(change(a, b) > 0.11, 'animation')
  await page.mouse.move(800, 450)
  await page.click('#tour')
  assert.equal(await page.getAttribute('#tour', 'aria-pressed'), 'true')
  await frames(22)
  await page.mouse.move(400, 400)
  await page.mouse.down()
  await page.mouse.move(600, 460, { steps: 4 })
  await page.mouse.up()
  await page.mouse.wheel(0, -145)
  await frames(12)
  assert.equal(await page.getAttribute('#tour', 'aria-pressed'), 'false')
  assert.ok(change(b, await snap()) > 6, 'camera')
  await page.keyboard.press('1')
  await page.keyboard.press('Space')
  await page.waitForFunction(() => document.querySelector('#pause').getAttribute('aria-label') === 'Resume')
  await page.waitForTimeout(2000)
  await page.mouse.move(101, 301)
  await page.click('#lighting')
  await page.waitForSelector('#settings')
  await page.mouse.move(101, 302)
  await frames(18)
  const lit = await snap()
  await frames(5)
  assert.ok(change(lit, await snap()) < 0.08, 'pause')
  await page.uncheck('#bounce')
  await page.mouse.move(101, 302)
  await frames(18)
  const direct = await snap()
  console.log('Average channel change on GI toggle:', change(lit, direct))
  assert.ok(change(lit, direct) > 0.5, 'bounce lighting')
  await page.uncheck('#shafts')
  await page.mouse.move(101, 302)
  await frames(18)
  assert.ok(change(direct, await snap()) > 1, 'volumes')
  await page.check('#bounce')
  await page.check('#shafts')
  await page.focus('#exposure')
  await page.keyboard.press('End')
  await frames(18)
  assert.ok(change(lit, await snap()) > 10, 'exposure')
  await page.locator('#exposure').evaluate((el) => {
    el.value = 0
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.keyboard.press('Escape')
  assert.ok(await page.isHidden('#settings'))
  // With the mechanism paused, only the player can change the frame.
  await page.mouse.move(320, 300)
  await frames(17)
  const start = await snap()
  await page.keyboard.down('w')
  await frames(21)
  await page.keyboard.up('w')
  await frames(16)
  const walked = await snap()
  assert.ok(change(start, walked) > 4, 'held W moves while paused')
  await frames(5)
  assert.ok(change(walked, await snap()) < 0.1, 'keyup stops movement')
  await page.keyboard.down('Shift')
  await page.keyboard.down('a')
  await frames(15)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.move(320, 301)
  await frames(16)
  const strafed = await snap()
  assert.ok(change(walked, strafed) > 4, 'Shift+A strafes')
  await frames(5)
  assert.ok(change(strafed, await snap()) < 0.1, 'focus loss stops movement')
  await page.keyboard.up('a')
  await page.keyboard.up('Shift')
  await page.mouse.down()
  await page.mouse.move(495, 251, { steps: 4 })
  await page.mouse.up()
  await frames(16)
  assert.ok(change(strafed, await snap()) > 5, 'first-person drag look')
  await page.keyboard.press('1')
  await frames(16)
  assert.ok(change(start, await snap()) < 0.1, 'preset restores orbit view')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.mouse.move(180, 300)
  await frames(17)
  await page.screenshot({ path: '.bake/mobile.png' })
  assert.ok(await page.evaluate(() => document.body.scrollWidth === 390))
  await page.click('#next')
  await frames(30)
  await page.click('#pause')
  assert.equal(await page.getAttribute('#pause', 'aria-label'), 'Pause')
  assert.deepEqual(network, [])
  assert.deepEqual(errors, [])
  console.log('Offline browser smoke test passed')
} finally {
  await browser.close()
}
