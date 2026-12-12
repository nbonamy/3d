import { launch, local } from '../tests/browser.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'

const w = Number(process.env.W || 1920),
  h = Number(process.env.H || 1080)
const fps = 24,
  samples = Number(process.env.SAMPLES || 6),
  duration = Number(process.env.SECONDS_TO_RENDER || 54)
const { browser, page, errors } = await launch(w, h)
mkdirSync('renders', { recursive: true })
const encode = spawn(
  'ffmpeg',
  [
    '-v',
    'error',
    '-y',
    '-f',
    'image2pipe',
    '-framerate',
    String(fps),
    '-c:v',
    'mjpeg',
    '-i',
    'pipe:0',
    '-vf',
    'scale=in_range=full:out_range=limited:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-c:v',
    'libx264',
    '-crf',
    '16',
    '-threads',
    '4',
    '-preset',
    'fast',
    '-movflags',
    '+faststart',
    process.env.OUT || 'renders/Heliostat.mp4',
  ],
  { stdio: ['pipe', 'ignore', 'inherit'] },
)
const done = once(encode, 'close')
const start = performance.now()
try {
  await page.goto(local + '?capture')
  await page.waitForFunction(() => window.app !== undefined)
  await page.evaluate(() => {
    window.app.resize(innerWidth, innerHeight)
    window.app.uniforms.steps.value = 72
  })
  for (let i = 0; i < duration * fps; i++) {
    const frame = await page.evaluate(
      ([index, samples, fps]) => {
        const { camera, render, tour, setView, reset } = window.app
        reset()
        // Stratify across half a frame for a 180 degree shutter.
        for (let j = 0; j < samples; j++) {
          const t = (index + (0.5 * (j + 0.5)) / samples) / fps
          setView(camera, tour(t))
          render(t + 5, true)
        }
        return document.querySelector('canvas').toDataURL('image/jpeg', 0.98).split(',')[1]
      },
      [i, samples, fps],
    )
    if (errors.length || !frame) throw Error('Invalid WebGL frame ' + i)
    if (!encode.stdin.write(Buffer.from(frame, 'base64'))) await once(encode.stdin, 'drain')
    if ((i + 1) % (fps * 3) === 0)
      console.log((i + 1) / fps, 'seconds rendered in', Math.round((performance.now() - start) / 1000), 's')
  }
} finally {
  encode.stdin.end()
  await browser.close()
}
if ((await done)[0] !== 0) throw Error('ffmpeg failed')
