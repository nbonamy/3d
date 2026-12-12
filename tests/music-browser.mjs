import assert from 'node:assert/strict'
import { launch, local } from './browser.mjs'

const { browser, page, errors } = await launch(800, 540)
const network = []
page.on('request', (request) => {
  if (request.url().startsWith('http')) network.push(request.url())
})
const score = page.locator('#score')
const playing = async () => {
  await page.waitForFunction(() => {
    const song = document.querySelector('#score')
    return !song.paused && song.currentTime > 0.3 && song.volume > 0
  })
  assert.equal(await page.getAttribute('#music', 'aria-pressed'), 'true')
}
try {
  await page.goto(local)
  await page.waitForSelector('footer')
  assert.equal(await score.count(), 1, 'standalone score')
  assert.ok(await score.evaluate((song) => song.paused && song.currentTime === 0 && song.loop))
  await page.mouse.click(350, 340)
  await playing()
  await score.evaluate((song) => (song.currentTime = 12))
  await page.mouse.move(225, 343)
  await page.click('#music')
  await page.waitForFunction(() => document.querySelector('#score').paused)
  const position = await score.evaluate((song) => song.currentTime)
  await page.keyboard.press('w')
  await page.mouse.click(330, 310)
  assert.ok(await score.evaluate((song) => song.paused), 'walking and clicking respect mute')
  assert.equal(await page.getAttribute('#music', 'aria-pressed'), 'false')
  await page.keyboard.press('m')
  assert.ok(await score.evaluate((song, time) => song.currentTime >= time, position), 'resume in place')
  await playing()
  await page.waitForFunction(
    (position) => document.querySelector('#score').currentTime > position + 0.2,
    position,
  )
  await score.evaluate((song) => (song.currentTime = song.duration - 0.35))
  await page.waitForFunction(() => {
    const song = document.querySelector('#score')
    return song.currentTime > 0.1 && song.currentTime < 2 && !song.paused
  })
  assert.deepEqual(network, [])
  assert.deepEqual(errors, [])
  console.log('Offline soundtrack playback, mute, resume and loop passed')
} finally {
  await browser.close()
}
