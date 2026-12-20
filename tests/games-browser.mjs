import assert from 'node:assert/strict'
import { launch } from './browser.mjs'

const site = process.env.SITE ?? 'http://127.0.0.1:5194/3d-games/'
const { browser, page, errors } = await launch(1440, 900)
try {
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  await page.goto(site)
  await page.evaluate(() => document.fonts.ready)
  const links = page.locator('main a')
  assert.deepEqual(await links.allTextContents().then((texts) => texts.map((s) => s.trim())), [
    'Rainline',
    'Alpenglow',
  ])
  assert.deepEqual(
    await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((r) => r.initiatorType === 'script')
        .map((r) => r.name),
    ),
    [],
  )
  for (const [width, height] of [
    [1440, 900],
    [844, 390],
    [390, 844],
    [320, 568],
    [768, 1024],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width, height })
    const layout = await page.evaluate(() => {
      const { scrollHeight, scrollWidth } = document.documentElement
      const valid = [...document.querySelectorAll('a')].every((a) => {
        const img = a.querySelector('img')
        const play = a.querySelector('.play').getBoundingClientRect()
        return (
          img.naturalWidth > 0 &&
          a.scrollWidth <= a.clientWidth + 1 &&
          document.elementFromPoint(play.x + play.width / 2, play.y + play.height / 2)?.closest('a') === a
        )
      })
      return { scrollHeight, scrollWidth, valid }
    })
    assert.deepEqual(layout, { scrollHeight: height, scrollWidth: width, valid: true })
  }
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.waitForURL(new URL('rainline/', site).href)
  await page.waitForSelector('#loading', { state: 'detached' })
  await page.keyboard.down('ArrowUp')
  await page.waitForFunction(() => Number(document.querySelector('#speed').textContent) > 25)
  await page.keyboard.up('ArrowUp')
  await page.goBack()
  await page.waitForURL(site)
  await page.setViewportSize({ width: 390, height: 844 })
  await links.last().click()
  await page.waitForURL(new URL('alpenglow/', site).href)
  await page.click('#go')
  await page.waitForSelector('body[data-state=riding]')
  await page.waitForFunction(
    () => parseFloat(document.querySelector('#progress').style.transform.slice(7)) > 0,
  )
  await page.goBack()
  await page.waitForURL(site)
  assert.deepEqual(errors, [])
  console.log(
    '✓ selector loads without game scripts, fits six sizes, launches both games and returns via Back',
  )
} finally {
  await browser.close()
}
