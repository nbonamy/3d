// Views can overlap during a quality change. Share one shortcut and one
// readout per page, independent of how many engines are currently drawing.
const counters = new WeakMap()

export function trackFPS(canvas) {
  const doc = canvas.ownerDocument
  const win = doc?.defaultView
  if (!win) return
  const existing = counters.get(doc)
  if (existing) {
    existing.users++
    return existing
  }

  let badge, timer, start, last, frames
  function reset() {
    win.clearInterval(timer)
    start = win.performance.now()
    frames = 0
    last = undefined
    badge.textContent = '— FPS'
    if (!doc.hidden) timer = win.setInterval(sample, 500)
  }
  function sample() {
    const now = win.performance.now()
    const text = Math.round((frames * 1000) / (now - start)) + ' FPS'
    if (badge.textContent !== text) badge.textContent = text
    start = now
    frames = 0
  }
  function hide() {
    win.clearInterval(timer)
    doc.removeEventListener('visibilitychange', reset)
    badge?.remove()
    badge = null
  }
  function toggle(event) {
    if (event.code !== 'Backquote' || event.repeat || event.isComposing || event.defaultPrevented) return
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const target = event.composedPath()[0]
    if (target.isContentEditable || target.matches?.('input, textarea, select, [role="textbox"]')) return
    event.preventDefault()
    if (badge) return hide()
    badge = doc.createElement('div')
    badge.dataset.engineFps = ''
    badge.setAttribute('aria-hidden', 'true')
    badge.style.cssText = `
      all:initial;position:fixed;top:50%;transform:translateY(-50%);left:max(8px,env(safe-area-inset-left));
      z-index:2147483647;pointer-events:none;user-select:none;background:rgb(0 0 0 / 75%);color:white;
      border-radius:4px;padding:4px 7px;font:600 12px/1.2 ui-monospace,monospace;font-variant-numeric:tabular-nums`
    doc.body.append(badge)
    reset()
    doc.addEventListener('visibilitychange', reset)
  }
  const counter = {
    users: 1,
    frame(renderer) {
      if (!badge || renderer.getRenderTarget() || doc.hidden) return
      // The document timeline is shared by all draws in one display refresh.
      const time = doc.timeline?.currentTime ?? win.performance.now()
      if (time !== last) frames++
      last = time
    },
    dispose() {
      if (--counter.users) return
      hide()
      win.removeEventListener('keydown', toggle, true)
      counters.delete(doc)
    },
  }
  counters.set(doc, counter)
  win.addEventListener('keydown', toggle, true)
  return counter
}
