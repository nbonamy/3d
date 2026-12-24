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

const standard = Object.freeze(['auto', 1, 0.75, 0.5, 0.25])
const extended = Object.freeze(['auto', 2, 1.5, ...standard.slice(1)])
const relative = Object.freeze(['auto', 1, 0.85, 0.7, 0.5])
const maxPixels = 8_388_608

// A manual viewport setting is relative to CSS pixels. Only Auto follows
// density and quality budgets. Numeric export ratios stay explicit.
export function displaySize(w, h, dpr, profile, limit, preference, trial) {
  const { viewport, mode, autoCeiling } = preference
  if (viewport && typeof profile !== 'number') {
    const manual = mode !== 'auto'
    const ceiling = manual ? mode : trial ?? autoCeiling
    if (manual || (profile === 'high' && ceiling)) {
      const [width, height] = outputSize(w, h, manual ? mode : dpr, { maxDpr: ceiling, maxPixels }, limit)
      const limited = manual && (width < Math.floor(w * mode) || height < Math.floor(h * mode))
      return { width, height, limited }
    }
    dpr = Math.min(dpr, 1)
  }
  const [width, height] = outputSize(w, h, dpr, profile, limit)
  return { width, height, limited: false }
}

export function resolutionPreference(win, key, {
  allowSupersampling = false, resolutionBasis = allowSupersampling ? 'viewport' : 'output',
} = {}) {
  if (resolutionBasis !== 'output' && resolutionBasis !== 'viewport')
    throw RangeError('Expected output or viewport resolution basis')
  const viewport = resolutionBasis === 'viewport'
  if (typeof allowSupersampling !== 'boolean' || (allowSupersampling && !viewport))
    throw RangeError('allowSupersampling requires viewport resolution')
  const modes = allowSupersampling ? extended : viewport ? standard : relative
  const valid = value => viewport ? modes.includes(value) : Number.isFinite(value) && value > 0 && value <= 1
  const validCeiling = value => allowSupersampling && modes.includes(value) && value >= 1
  let mode = 'auto', saved = false, autoCeiling = null

  function remember(name, value) {
    if (!key) return
    try {
      win.localStorage.setItem(name, String(value))
    } catch { /* The preference still applies for this engine's lifetime. */ }
  }

  if (key) {
    try {
      const raw = win.localStorage.getItem(key)
      const value = Number(raw)
      if (viewport && (value === 0.85 || value === 0.7)) {
        mode = 0.75
        remember(key, mode)
      } else if (valid(value)) mode = value
      saved = raw === 'auto' || mode !== 'auto'
      if (allowSupersampling) {
        const ceiling = Number(win.localStorage.getItem(key + '.autoCeiling'))
        if (validCeiling(ceiling)) autoCeiling = ceiling
      }
    } catch { /* Storage is optional in private windows and embeds. */ }
  }
  return {
    viewport, modes, allowSupersampling,
    get mode() { return mode },
    get saved() { return saved },
    get autoCeiling() { return autoCeiling },
    set(value, { persist = true } = {}) {
      if (value !== 'auto' && !valid(value))
        throw RangeError(viewport ? 'Expected a resolution of ' + modes.join(', ')
          : 'Expected auto or a resolution scale in (0, 1]')
      mode = value
      if (persist) {
        saved = true
        remember(key, value)
      }
    },
    setAutoCeiling(value) {
      if (!validCeiling(value)) throw RangeError('Expected a viewport Auto ceiling of 1, 1.5 or 2')
      autoCeiling = value
      remember(key + '.autoCeiling', value)
    },
  }
}

// Sample actual opening frames, with no second draw loop or GPU readback.
// Compare against the 1x cadence so a CPU-bound scene or a 30 Hz display
// can still use a denser image when it costs no additional frames.
export function openingTrial(w, h, dpr, profile, limit, preference, budget = 1000 / 60) {
  if (!preference.allowSupersampling || preference.mode !== 'auto' ||
      preference.autoCeiling != null || profile !== 'high') return
  const candidates = preference.modes.filter(n => n > 1 && n <= dpr &&
    Math.max(w, h) * n <= limit && w * h * n * n <= maxPixels)
  if (!candidates.length) return

  const warmup = 3, baselineFrames = 6, testFrames = 8
  let ceiling = 1, frames = 0, last, first, start, target
  function sample(now) {
    if (now === last) return
    // Abandon an interrupted or extremely slow trial without saving it.
    // Never leave an expensive candidate selected in a sparse render loop.
    first ??= now
    if (now < last || now - first > 1000) return null
    last = now
    // Discard the first few frames after compilation or a buffer resize.
    if (++frames <= warmup) {
      start = now
      return
    }
    const elapsed = now - start
    if (ceiling === 1) {
      if (frames < warmup + baselineFrames) return
      target = Math.max(budget, elapsed / baselineFrames)
    } else {
      // Allow a missed refresh. Reject a consistently slow tier early so
      // there is still time to measure the next one after reallocating.
      const count = frames - warmup
      if (count < 4 || elapsed <= (count + 1) * target + 0.5) {
        if (frames < warmup + testFrames) return
        return ceiling
      }
      if (!candidates.length) return 1
    }
    ceiling = candidates.shift()
    frames = 0
  }
  return { sample, get ceiling() { return ceiling }, get started() { return first !== undefined } }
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
