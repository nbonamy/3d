import assert from 'node:assert/strict'
import { launch } from './browser.mjs'

const home = new URL(process.env.SITE || 'http://127.0.0.1:5183/')
const { browser, page, errors } = await launch(1440, 900)
const requests = []
const failures = []
page.on('request', (r) => {
  if (r.url().startsWith('http')) requests.push(new URL(r.url()))
})
page.on('response', (r) => {
  if (r.status() >= 400) failures.push([r.status(), r.url()])
})

async function gallery() {
  await page.waitForSelector('main a')
  assert.deepEqual(
    await page.locator('main a').evaluateAll((links) => links.map((a) => a.href)),
    ['heliostat/', 'meridian/'].map((path) => new URL(path, home).href),
  )
  assert.equal(await page.locator('canvas').count(), 0)
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())))
}

async function ready(name) {
  await page.waitForSelector('canvas[data-scene="' + name + '"]')
  await page.waitForSelector('footer')
  assert.equal(new URL(page.url()).pathname, new URL(name + '/', home).pathname)
  assert.equal(await page.locator('#scene').inputValue(), name)
}

try {
  await page.goto(home.href)
  assert.equal(await page.locator('main a').count(), 2)
  await gallery()
  assert.ok(!requests.some((url) => /\.(js|bin|mp3)$/.test(url.pathname)), 'lightweight homepage')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await ready('heliostat')
  await page.keyboard.press('n')
  await ready('meridian')
  await page.goBack()
  await ready('heliostat')
  await page.mouse.move(250, 200)
  await page.click('#gallery')
  await gallery()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('main a').nth(1).click()
  await ready('meridian')
  await page.reload()
  await ready('meridian')
  await page.mouse.move(52, 213)
  await page.click('#gallery')
  await gallery()
  assert.deepEqual(failures, [])
  assert.deepEqual(errors, [])
  assert.ok(requests.every((r) => r.origin === home.origin && r.pathname.startsWith(home.pathname)))
  console.log(
    'Both demo links, keyboard navigation, URLs, browser history, mobile layout and return links passed',
  )
} finally {
  await browser.close()
}
