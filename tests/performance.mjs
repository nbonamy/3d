// Compare two packed viewers on identical camera paths, including GPU completion.
// Run after npm run pack. Pass an earlier Heliostat.html as the first argument.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'
import { launch, local } from './browser.mjs'

const reference = process.argv[2] ? pathToFileURL(process.argv[2]).href : local
const { browser, page, errors } = await launch(1920, 1200)
const candidate = await browser.newPage({ viewport: page.viewportSize() })
candidate.on('pageerror', (error) => errors.push(error.message))
candidate.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
for (const tab of [page, candidate]) {
  tab.on('console', (m) => {
    if (/shader failure/i.test(m.text())) errors.push(m.text())
  })
}
const percentile = (values, p) => values.toSorted((a, b) => a - b)[Math.floor(p * values.length)]
const median = (a) => percentile(a, 0.5)

async function batch(tab, warm = false) {
  return tab.evaluate((warm) => {
    const { renderer, render, reset, camera, presets, setView } = window.app
    const gl = renderer.getContext()
    const pixel = new Uint8Array(4)
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    setView(camera, presets[0])
    reset()
    sync()
    const n = warm ? 24 : 48
    const cpu = []
    const start = performance.now()
    for (let i = 0; i < n; i++) {
      const before = performance.now()
      render(5 + i / 60)
      cpu.push(performance.now() - before)
    }
    sync()
    const ms = (performance.now() - start) / n
    if (gl.getError() || gl.isContextLost() || window.app.mode !== 'hdr')
      throw Error('Benchmark requires a working HDR context')
    return { ms, cpu }
  }, warm)
}

async function capture(tab, preset) {
  return tab.evaluate((preset) => {
    const { renderer, render, reset, camera, presets, setView } = window.app
    const gl = renderer.getContext()
    setView(camera, presets[preset])
    reset()
    for (let i = 0; i < 7; i++) render(5, true)
    let triangles = 0,
      bytes = 0,
      draws = 0
    const elements = gl.drawElements,
      arrays = gl.drawArrays,
      upload = gl.bufferSubData
    gl.drawElements = function (mode, count, ...args) {
      draws++
      if (mode === this.TRIANGLES) triangles += count / 3
      return elements.call(this, mode, count, ...args)
    }
    gl.drawArrays = function (mode, start, count) {
      draws++
      if (mode === this.TRIANGLES) triangles += count / 3
      return arrays.call(this, mode, start, count)
    }
    gl.bufferSubData = function (...args) {
      bytes += args[4] ? args[4] * args[2].BYTES_PER_ELEMENT : args[2].byteLength
      return upload.apply(this, args)
    }
    try {
      render(5, true)
      return { draws, triangles, bytes, image: gl.canvas.toDataURL().split(',')[1] }
    } finally {
      Object.assign(gl, { drawElements: elements, drawArrays: arrays, bufferSubData: upload })
    }
  }, preset)
}

async function compare(preset) {
  const { image: a, ...before } = await capture(page, preset)
  const { image: b, ...after } = await capture(candidate, preset)
  const [left, right] = [a, b].map((image) => PNG.sync.read(Buffer.from(image, 'base64')).data)
  assert.equal(left.length, right.length)
  let delta = 0,
    changed = 0
  for (let i = 0; i < left.length; i += 4) {
    let d = 0
    for (let c = i; c < i + 3; c++) d = Math.max(d, Math.abs(left[c] - right[c]))
    delta += d
    if (d > 12) changed++
  }
  console.log({ preset, before, after, changed, meanPeakDelta: delta / (left.length / 4) })
}

try {
  for (const id of ['heliostat', 'meridian']) {
    for (const [tab, file] of [
      [page, reference],
      [candidate, local],
    ]) {
      await tab.goto(file + '?capture&scene=' + id)
      await tab.waitForFunction(() => window.app?.mode === 'hdr')
      await batch(tab, true)
    }
    const samples = [],
      noise = []
    for (let i = 0; i < 8; i++) {
      const [first, second] = i % 2 ? [candidate, page] : [page, candidate]
      const outer = await batch(first)
      const inner = [await batch(second), await batch(second)]
      const pair = [outer, await batch(first)]
      const [[a, repeat], [b, candidateRepeat]] = i % 2 ? [inner, pair] : [pair, inner]
      const base = (a.ms + repeat.ms) / 2
      const next = (b.ms + candidateRepeat.ms) / 2
      noise.push(Math.max(Math.abs(a.ms - repeat.ms) / base, Math.abs(b.ms - candidateRepeat.ms) / next))
      if (noise.at(-1) <= 0.1) samples.push({ base, next, cpu: [...b.cpu, ...candidateRepeat.cpu] })
    }
    console.log(id)
    await compare(0)
    await compare(1)
    // Both repeats can be slow during a sustained load spike. Reject those
    // groups too, always keeping or dropping the paired observations together.
    const fastA = percentile(
      samples.map((s) => s.base),
      0.25,
    )
    const fastB = percentile(
      samples.map((s) => s.next),
      0.25,
    )
    const stable = samples.filter((s) => s.base <= 1.15 * fastA && s.next <= 1.15 * fastB)
    console.log('Stable groups', stable.length, 'of', noise.length, 'median repeat drift', median(noise))
    if (stable.length < 4) {
      console.warn('Too much contention to compare frame times')
      continue
    }
    const cpu = stable.flatMap((s) => s.cpu)
    console.log({
      referenceMs: median(stable.map((s) => s.base)),
      candidateMs: median(stable.map((s) => s.next)),
      cpuMedianMs: median(cpu),
      cpuP95Ms: percentile(cpu, 0.95),
    })
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
