import { chromium, webkit } from 'playwright'
import { pathToFileURL } from 'node:url'

export const local = pathToFileURL('Heliostat.html').href
export const flags =
  process.platform === 'darwin'
    ? ['--use-gl=angle', '--use-angle=metal', '--enable-gpu']
    : ['--enable-unsafe-swiftshader']
export async function launch(width, height) {
  const browser = process.env.WEBKIT === '1' ? await webkit.launch() : await chromium.launch({ args: flags })
  const page = await browser.newPage({ viewport: { width, height } })
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text())
      console.error(m.text())
    }
  })
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  return { browser, page, errors }
}
