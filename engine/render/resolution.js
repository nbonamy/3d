// Ceilings for the display buffer. A numeric ratio is the original explicit
// resize API, including off-screen captures that deliberately supersample.
const profiles = {
  high: { maxDpr: 2, maxPixels: 2_350_000 },
  medium: { maxDpr: 1.25, maxPixels: 2_000_000 },
  low: { maxDpr: 1, maxPixels: 640_000 },
}

export function outputSize(width, height, dpr, profile = 'high', limit = Infinity) {
  let ratio = profile
  if (typeof profile === 'string') profile = profiles[profile]
  if (profile && typeof profile === 'object') {
    const { maxDpr, maxPixels } = profile
    if (!(Number.isFinite(maxDpr) && maxDpr > 0 && Number.isFinite(maxPixels) && maxPixels > 0))
      throw RangeError('Expected positive maxDpr and maxPixels')
    ratio = Math.min(dpr, maxDpr, Math.sqrt(maxPixels / (width * height)), limit / Math.max(width, height))
  }
  if (!(Number.isFinite(ratio) && ratio > 0)) throw RangeError('Expected a positive pixel ratio or resolution profile')
  return [Math.max(1, Math.floor(width * ratio)), Math.max(1, Math.floor(height * ratio))]
}

export function resolutionPreference(win, key) {
  let mode = 'auto'
  if (key) {
    try {
      const value = Number(win.localStorage.getItem(key))
      if (value > 0 && value <= 1) mode = value
    } catch { /* Storage is optional in private windows and embeds. */ }
  }
  return {
    get mode() { return mode },
    set(value) {
      if (value !== 'auto' && !(Number.isFinite(value) && value > 0 && value <= 1))
        throw RangeError('Expected auto or a resolution scale in (0, 1]')
      mode = value
      if (key) {
        try {
          win.localStorage.setItem(key, String(value))
        } catch { /* The preference still applies for this engine's lifetime. */ }
      }
    },
  }
}

// Frame cadence tells us when to check the GPU. Only lower the scale after
// multiple late GPU completions and keep the change only if cadence improves.
export function resolutionController(options, ceiling = 1) {
  if (options == null || options === false) return null
  if (options !== true && (typeof options !== 'object' || Array.isArray(options)))
    throw TypeError('Expected adaptiveResolution settings or a boolean')
  const { targetFPS = 60, minScale = Math.min(0.65, ceiling) } = options
  if (
    !(Number.isFinite(targetFPS) && targetFPS > 0) ||
    !(Number.isFinite(minScale) && minScale > 0 && minScale <= ceiling)
  )
    throw RangeError('Invalid adaptive resolution target or scale')
  let scale, cooldown, blocked, raising, trial
  let slow, fast, start, last, frames, warmup, checks, late

  function restart() {
    start = last = undefined
    frames = slow = fast = checks = late = 0
    warmup = 6
  }
  function reset() {
    scale = ceiling
    cooldown = 6
    blocked = 0
    raising = false
    trial = undefined
    restart()
  }
  function sample(now, inactive, busy) {
    if (inactive || now == null || (last != null && (now < last || now - last > 150))) {
      // Pauses and still views give us no evidence for a pending reduction.
      if (trial) scale = trial.previous
      trial = undefined
      restart()
      if (inactive || now == null) return scale
    }
    if (last === now) return scale
    last = now
    if (warmup > 0) {
      warmup--
      start = now
      return scale
    }
    if (busy != null) {
      checks++
      if (busy) late++
    }
    frames++
    const elapsed = now - start
    if (elapsed < 750) return scale
    const ratio = (frames * 1000) / (elapsed * targetFPS)
    const pressure = late >= 3 && late * 3 >= checks * 2
    const clear = checks >= 3 && late === 0
    checks = late = frames = 0
    start = now

    if (trial) {
      const { previous, before } = trial
      trial = undefined
      if (ratio < 0.95 && ratio < before * 1.05) {
        // CPU work or fixed-cost passes can dominate even on a busy GPU.
        scale = previous
        blocked = 10
        restart()
        return scale
      }
    }
    // Sample less often when a CPU-limited scene keeps missing its target.
    if (blocked) blocked--
    else if (clear) blocked = 2
    slow = ratio < 0.9 ? slow + 1 : 0
    fast = ratio > 0.97 ? fast + 1 : 0
    if (slow >= 2 && !blocked && scale > minScale && pressure) {
      trial = { previous: scale, before: ratio }
      scale = Math.max(minScale, step(raising ? -0.05 : -0.1))
      cooldown = raising ? Math.min(40, cooldown * 2) : 6
      raising = false
      restart()
    } else if (fast >= cooldown && scale < ceiling) {
      scale = Math.min(ceiling, step(0.05))
      raising = true
      restart()
    } else if (raising && fast >= 3) {
      raising = false
      cooldown = 6
    }
    return scale
  }
  // Avoid losing a pixel to rounding error after several changes of scale.
  function step(delta) {
    return Math.round((scale + delta) * 10000) / 10000
  }
  reset()
  return {
    sample,
    reset,
    frameBudget: 1000 / targetFPS,
    get measuring() { return slow > 0 && !blocked && scale > minScale },
    get scale() { return scale },
  }
}
