// Re-render the gallery directly from a packed viewer after changing a scene.
import { launch, local } from '../tests/browser.mjs'
import { execFileSync } from 'node:child_process'
import { scenes } from '../demos/index.js'

const sizes = [
  ['narrow', 1080, 1800],
  ['portrait', 1440, 1600],
  ['landscape', 1520, 950],
]
const { browser, page, errors } = await launch(1440, 1600)
try {
  for (const { id } of scenes) {
    await page.goto(local + '?capture&scene=' + id)
    await page.waitForFunction(() => !!window.app)
    for (const [shape, width, height] of sizes) {
      await page.setViewportSize({ width, height })
      await page.evaluate(
        (offset) => {
          const { camera, presets, setView, resize, render, reset, uniforms } = window.app
          camera.clearViewOffset()
          resize(innerWidth, innerHeight)
          setView(camera, presets[0])
          camera.setViewOffset(innerWidth, innerHeight, 0, innerHeight * offset, innerWidth, innerHeight)
          reset()
          uniforms.steps.value = 88
          for (let i = 0; i < 20; i++) render(5, true)
        },
        id === 'meridian' ? 0.085 : 0.012,
      )
      const input = await page.screenshot()
      if (errors.length) throw Error('Poster render failed')
      const dest = 'src/posters/' + id + '-' + shape + '.webp'
      execFileSync('cwebp', ['-quiet', '-q', '88', '-m', '6', '-o', dest, '--', '-'], { input })
      console.log('Saved', dest)
    }
  }
} finally {
  await browser.close()
}
