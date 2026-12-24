import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { preview } from 'vite'
import { PNG } from 'pngjs'
import { launch } from './browser.mjs'

// Smoke the built viewer with a prefix. A root-relative GLB or shared
// gallery chunk would break on a static host.
const server = await preview({
  configFile: false,
  base: '/examples/',
  preview: { host: '127.0.0.1', port: 0 },
})
const { browser, page, errors } = await launch(960, 600)
const url = new URL('motion/', server.resolvedUrls.local[0])
const timeline = page.locator('#timeline')
const time = async () => Number(await timeline.inputValue())
const gl = () => page.evaluate(() => document.getElementById('scene').getContext('webgl2').getError())
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
async function seek(t) {
  await timeline.evaluate((el, t) => {
    el.value = t
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, t)
  await frame()
}
function difference(before, after) {
  const a = PNG.sync.read(before),
    b = PNG.sync.read(after)
  let changed = 0
  for (let i = 0; i < a.data.length; i += 4) if (Math.abs(a.data[i + 1] - b.data[i + 1]) > 12) changed++
  return changed
}

async function layout() {
  const issues = await page.evaluate(() => {
    const elements = [...document.querySelectorAll('button,#clock,#timeline,h1')].filter(
      (el) => el.offsetWidth,
    )
    const errors = []
    for (const [i, el] of elements.entries()) {
      const a = el.getBoundingClientRect()
      if (a.left < 0 || a.right > innerWidth || a.bottom > innerHeight) errors.push(el.outerHTML)
      for (const other of elements.slice(i + 1)) {
        const b = other.getBoundingClientRect()
        if (
          a.right > b.left + 0.1 &&
          a.left < b.right - 0.1 &&
          a.bottom > b.top + 0.1 &&
          a.top < b.bottom - 0.1
        )
          errors.push([el.id || el.textContent, other.id || other.textContent])
      }
    }
    return errors
  })
  assert.deepEqual(issues, [])
}

try {
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  page.on('console', (m) => {
    if (m.text().includes('shader failure')) errors.push(m.text())
  })
  await page.goto(url.href)
  await page.waitForSelector('main.ready')
  await page.waitForFunction(() => document.querySelector('#timeline').valueAsNumber > 0.35)
  assert.equal(await page.getAttribute('#scene', 'data-mode'), 'hdr')
  await layout()
  await page.keyboard.press('Space')
  const paused = await time()
  await frame()
  assert.equal(await time(), paused)
  // Keep the frame-step check independent of when playback happened to pause.
  await seek(0.5)
  await page.keyboard.press('ArrowRight')
  await frame()
  assert.ok(Math.abs((await time()) - 0.5 - 1 / 60) < 0.00001)
  await page.click('#previous')
  await frame()
  assert.ok(Math.abs((await time()) - 0.5) < 0.00001)
  await page.click('#speed')
  assert.equal(await page.innerText('#speed'), '0.5×')
  await page.keyboard.press('4')
  assert.equal(await page.innerText('#motions [aria-pressed=true]'), 'Jump')
  const clip = { x: 325, y: 54, width: 310, height: 440 }
  await seek(0.55)
  const crouch = await page.screenshot({ clip })
  await seek(1.08)
  const apex = await page.screenshot({ clip })
  assert.ok(difference(crouch, apex) > 3500, 'pose should change at a fixed camera and time')
  await page.keyboard.press('s')
  await frame()
  assert.ok(await page.isVisible('#bones'))
  const head = await page.evaluate(() => {
    const c = document.querySelector('#bones')
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    return data.findIndex((a, i) => i % 4 === 3 && a > 100) / (4 * c.width * c.height)
  })
  assert.ok(head > 0.03 && head < 0.3, 'raised wrists inside the top of the frame')
  const opening = await page.screenshot({ clip })
  await page.click('#view')
  await frame()
  const profile = await page.screenshot({ clip })
  await page.mouse.move(400, 300)
  await page.mouse.down()
  await page.mouse.move(610, 290, { steps: 5 })
  await page.mouse.up()
  await frame()
  const orbit = await page.screenshot({ clip })
  assert.ok(difference(profile, orbit) > 3500, 'drag orbit')
  await page.mouse.move(480, 380)
  await page.mouse.wheel(0, -420)
  await frame()
  assert.ok(difference(orbit, await page.screenshot({ clip })) > 3500, 'wheel zoom')
  await page.mouse.dblclick(480, 380)
  await frame()
  assert.ok(difference(opening, await page.screenshot({ clip })) < 500, 'restore opening camera')
  assert.equal(await time(), 1.08)
  for (const key of ['1', '2', '3']) {
    await page.keyboard.press(key)
    await page.click('#next')
    await frame()
  }
  assert.equal(await gl(), 0)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const requests = []
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url())
  })
  await page.context().setOffline(true)
  await page.goto(pathToFileURL('Stride.html').href + '?basic')
  await page.waitForSelector('main.ready')
  assert.equal(await page.getAttribute('#scene', 'data-mode'), 'basic')
  assert.equal(await page.getAttribute('#play', 'aria-label'), 'Play')
  const still = await time()
  await frame()
  assert.equal(await time(), still)
  for (const [width, height] of [
    [390, 844],
    [320, 568],
    [844, 390],
    [568, 320],
  ]) {
    await page.setViewportSize({ width, height })
    await frame()
    await layout()
  }
  await page.click('#skeleton')
  await page.click('#play')
  await page.waitForFunction((t) => document.querySelector('#timeline').valueAsNumber !== t, still)
  assert.equal(await gl(), 0)
  assert.deepEqual(requests, [])
  await page.goto(pathToFileURL('Stride.html').href)
  await page.waitForSelector('main.ready')
  assert.equal(await page.getAttribute('#scene', 'data-mode'), 'hdr')
  assert.equal(await gl(), 0)
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
  console.log(
    '✓ Stride playback, stepping, skeleton, orbit, mobile layout, reduced motion and offline playback',
  )
} finally {
  await browser.close()
  await server.close()
}
