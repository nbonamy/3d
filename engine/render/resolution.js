// Judge sustained presentation cadence, independent of the simulation clock.
// Drop a step after two slow windows. Require a longer stable period to raise
// quality and back off if probing a higher resolution immediately costs frames.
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
  let scale = ceiling,
    slow,
    fast,
    start,
    last,
    frames,
    warmup,
    cooldown,
    probing
  function restart() {
    start = last = undefined
    frames = slow = fast = 0
    warmup = 6
  }
  function reset() {
    scale = ceiling
    cooldown = 6
    probing = false
    restart()
  }
  function sample(now, hidden) {
    if (hidden || now == null) {
      restart()
      return scale
    }
    if (last === now) return scale
    if (last == null || now < last || now - last > 150) restart()
    last = now
    if (warmup > 0) {
      warmup--
      start = now
      return scale
    }
    frames++
    const elapsed = now - start
    if (elapsed < 750) return scale
    const ratio = (frames * 1000) / (elapsed * targetFPS)
    slow = ratio < 0.9 ? slow + 1 : 0
    fast = ratio > 0.97 ? fast + 1 : 0
    frames = 0
    start = now
    if (slow >= 2 && scale > minScale) {
      scale = Math.max(minScale, scale - (probing ? 0.05 : 0.1))
      cooldown = probing ? Math.min(40, cooldown * 2) : 6
      probing = false
      restart()
    } else if (fast >= cooldown && scale < ceiling) {
      scale = Math.min(ceiling, scale + 0.05)
      probing = true
      restart()
    } else if (probing && fast >= 3) {
      probing = false
      cooldown = 6
    }
    return scale
  }
  reset()
  return {
    sample,
    reset,
    get scale() {
      return scale
    },
  }
}
