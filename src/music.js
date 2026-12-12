// Only start from a user gesture. Once the listener mutes, other controls leave it muted.
export function setupMusic(score, button) {
  let enabled = null
  let fade
  function setMusic(on) {
    enabled = on
    button.setAttribute('aria-pressed', String(on))
    button.title = on ? 'Mute music (M)' : 'Play music (M)'
    cancelAnimationFrame(fade)
    if (document.hidden) {
      score.pause()
      return
    }
    if (on) {
      if (score.paused) score.volume = 0
      score.play().catch((error) => {
        if (enabled && !document.hidden && error.name !== 'AbortError') setMusic(false)
      })
    }
    const from = score.volume
    const start = performance.now()
    function step(now) {
      const t = Math.max(0, Math.min(1, (now - start) / (on ? 800 : 250)))
      score.volume = from + (Number(on) - from) * t
      if (t < 1) fade = requestAnimationFrame(step)
      else if (!on) score.pause()
    }
    fade = requestAnimationFrame(step)
  }
  button.onclick = () => setMusic(!enabled)
  document.addEventListener('visibilitychange', () => {
    if (enabled !== null) setMusic(enabled)
  })
  return () => {
    if (enabled === null) setMusic(true)
  }
}
