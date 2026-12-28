// Fixed simulation steps are deliberately independent of the wall clock.
// Include the interval *after* the final draw and exclude startup/compilation.
export function statistics(samples) {
  if (!samples.length || samples.some(n => !Number.isFinite(n) || n < 0))
    throw RangeError('Expected finite frame times in milliseconds')
  const sorted = Array.from(samples).sort((a, b) => a - b)
  const percentile = f => sorted[Math.ceil(sorted.length * f) - 1]
  return {
    median: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99),
    max: sorted.at(-1), mean: sorted.reduce((total, ms) => total + ms, 0) / sorted.length,
    overBudget: sorted.filter(ms => ms > 1000 / 60).length,
    spikes: sorted.filter(ms => ms >= 25).length,
    stalls: sorted.filter(ms => ms >= 50).length,
  }
}

export function sameDrive(reference, sample) {
  if (reference.width !== sample.width || reference.height !== sample.height)
    throw Error('Output sizes differ')
  const a = reference.states, b = sample.states
  if (!a.length || a.length !== b.length) throw Error('Different drive lengths')
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || a[i] !== b[i])
      throw Error('Unmatched simulation or camera at sample ' + i)
  }
  return true
}

const paint = () => new Promise(resolve => requestAnimationFrame(resolve))

export async function measureDrive(drive, {
  frames, warmup = 60, batch = 0, stride, observe, signal,
  now = () => performance.now(), next = paint,
}) {
  if (!Number.isSafeInteger(frames) || frames < 1 || !Number.isSafeInteger(stride) || stride < 1 ||
      !Number.isSafeInteger(warmup) || warmup < 0 || !Number.isSafeInteger(batch) || batch < 0)
    throw RangeError('Invalid drive settings')
  const cpu = new Float64Array(frames), intervals = [], states = new Float64Array(frames * stride)
  // The animation clock can advance regularly while the main thread is late.
  // Record both clocks without waiting on the GPU between individual frames.
  const callbackGaps = batch ? undefined : []
  let lastCallback
  const { width, height } = drive.canvas
  function checkRun() {
    signal?.throwIfAborted()
    if (drive.canvas.width !== width || drive.canvas.height !== height) throw Error('Viewport changed during drive')
  }
  for (let i = 0; i < warmup; i++) {
    await next()
    checkRun()
    drive.frame()
  }
  await drive.completed()
  let previous = await next()
  let start = now()
  for (let i = 0; i < frames; i++) {
    checkRun()
    const before = now()
    if (!batch) {
      if (i) callbackGaps.push(before - lastCallback)
      lastCallback = before
    }
    drive.frame()
    cpu[i] = now() - before
    drive.sample(states, i * stride)
    if (batch) {
      if ((i + 1) % batch === 0 || i + 1 === frames) {
        await drive.completed()
        intervals.push((now() - start) / ((i % batch) + 1))
        observe?.(i + 1)
        await next()
        start = now()
      }
    } else {
      observe?.(i + 1)
      const current = await next()
      intervals.push(current - previous)
      previous = current
    }
  }
  if (!batch) callbackGaps.push(now() - lastCallback)
  await drive.completed()
  checkRun()
  return {
    backend: drive.backend, width, height, frames, warmup, batch, states, stride,
    times: statistics(intervals), submission: statistics(cpu), intervals, cpu: Array.from(cpu), callbackGaps,
  }
}
