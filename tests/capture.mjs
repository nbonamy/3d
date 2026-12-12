import { launch, local } from './browser.mjs'
import { mkdirSync } from 'node:fs'
const width = Number(process.env.W || 3840),
  height = Number(process.env.H || 2160)
const { browser, page, errors } = await launch(width, height)
const shots = process.argv.slice(2)
if (!shots.length) shots.push('Heliostat,5.3,1.32,12.8,-.6,1.32,0,1,1,.91,5')
mkdirSync('renders', { recursive: true })
try {
  await page.goto((process.env.URL || local) + '?capture', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!window.app, undefined, { timeout: 60000 })
  await page.evaluate(() => {
    window.app.resize(innerWidth, innerHeight)
    window.app.uniforms.steps.value = 96
  })
  for (const item of shots) {
    const [name, ...args] = item.split(',')
    const options = args.map(Number)
    await page.evaluate(
      ([samples, x, y, z, tx, ty, tz, bounce = 1, shafts = 1, exposure = 0.91, t = 5]) => {
        const { camera, render, uniforms, reset } = window.app
        if (x !== undefined) {
          camera.position.set(x, y, z)
          camera.lookAt(tx, ty, tz)
        }
        uniforms.bounce.value = bounce
        uniforms.shafts.value = shafts
        uniforms.exposure.value = exposure
        reset()
        for (let i = 0; i < samples; i++) render(t, true)
      },
      [Number(process.env.SAMPLES || 16), ...options],
    )
    await page.screenshot({ path: 'renders/' + name + '.png', timeout: 60000 })
    console.log('Saved', name)
  }
  if (errors.length) throw Error('WebGL or browser errors')
} finally {
  await browser.close()
}
