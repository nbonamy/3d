import { Footsteps } from './ripples.js'
import { Walker } from './walk.js'
import { engine } from './renderer.js'
import { move, presets, tour, setView } from './views.js'

const $ = (s) => document.querySelector(s)
const load = $('#load'),
  canvas = $('canvas'),
  bar = $('footer')
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
const capture = new URLSearchParams(location.search).has('capture')

async function start() {
  const app = await engine(canvas)
  const { camera, uniforms, resize, render, reset } = app
  const size = () =>
    resize(
      innerWidth,
      innerHeight,
      Math.min(devicePixelRatio, 2, Math.sqrt(2900000 / (innerWidth * innerHeight))),
    )
  size()
  let current = presets[0],
    goal = current,
    index = 0,
    time = 5,
    tourTime = 0
  let paused = reduce,
    touring = false,
    settled = 0,
    previous = 0
  let walker = null,
    feet = null
  const locked = () => document.pointerLockElement === canvas
  function beginWalk() {
    if (walker) return
    tourOn(false)
    goal = current
    setView(camera, current)
    walker = new Walker(camera)
    feet = new Footsteps(camera.position)
    settings(false)
    invalidate()
  }
  function leaveWalk() {
    if (locked()) document.exitPointerLock()
    walker = null
  }
  function invalidate() {
    settled = 0
    reset()
  }
  function paint(still) {
    if (!walker) setView(camera, current)
    render(time, still)
  }
  if (capture) {
    window.app = { ...app, tour, setView }
    paint(true)
    load.hidden = true
    return
  }
  function tick(now) {
    requestAnimationFrame(tick)
    const dt = Math.min(0.1, Math.max(0, (now - previous) / 1e3))
    previous = now
    if (document.hidden) return
    if (!paused) {
      time += dt
      if (touring) {
        tourTime += dt
        goal = tour(tourTime)
      }
    }
    if (current !== goal) {
      const factor = reduce ? 1 : 1 - Math.exp(-dt * 9)
      current = current.map((c, i) => c + (goal[i] - c) * factor)
      if (current.every((c, i) => Math.abs(goal[i] - c) < 0.0001)) current = goal
      settled = 0
    }
    const moving = walker?.update(dt)
    if (walker)
      feet.travel(camera.position, (x, z) => {
        if (!paused) app.impacts.add(x, z, 0.82)
      })
    if (moving) settled = 0
    if (paused && current === goal && !moving) {
      if (settled >= 12) return
      if (settled === 0) reset()
      settled++
      paint(true)
    } else paint(false)
    if (!load.hidden) {
      load.hidden = true
      bar.hidden = false
      wake()
    }
  }
  function tourOn(on) {
    touring = on
    $('#tour').setAttribute('aria-pressed', String(on))
    if (on) {
      if (walker) {
        leaveWalk()
        current = goal = presets[0]
        index = 0
      }
      pause(false)
      tourTime = 0
    }
  }
  function pause(on) {
    paused = on
    const btn = $('#pause')
    btn.setAttribute('aria-label', on ? 'Resume' : 'Pause')
    btn.title = (on ? 'Resume' : 'Pause') + ' (Space)'
    btn.querySelector('path').setAttribute('d', on ? 'M7 5v14l12-7z' : 'M8 5v14M16 5v14')
    invalidate()
  }
  function choose(i) {
    tourOn(false)
    index = i
    goal = presets[i]
    if (walker) {
      leaveWalk()
      current = goal
    }
    invalidate()
  }
  function manual(yaw, h, scale) {
    tourOn(false)
    goal = move(goal, yaw, h, scale)
    settled = 0
  }
  function settings(show) {
    $('#settings').hidden = !show
    $('#lighting').setAttribute('aria-expanded', String(show))
  }
  $('#next').onclick = () => choose((index + 1) % presets.length)
  $('#tour').onclick = () => tourOn(!touring)
  $('#pause').onclick = () => pause(!paused)
  $('#lighting').onclick = () => settings($('#settings').hidden)
  $('#full').hidden = !document.fullscreenEnabled
  $('#full').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }
  $('#settings').oninput = () => {
    uniforms.bounce.value = Number($('#bounce').checked)
    uniforms.shafts.value = Number($('#shafts').checked)
    uniforms.exposure.value = 0.91 * 2 ** Number($('#exposure').value)
    invalidate()
  }
  let timeout
  function wake() {
    if (locked()) return
    bar.classList.remove('idle')
    clearTimeout(timeout)
    timeout = setTimeout(() => {
      if ($('#settings').hidden) bar.classList.add('idle')
    }, 2900)
  }
  window.addEventListener('pointermove', wake)
  window.addEventListener('pointerdown', wake)
  bar.addEventListener('click', (e) => {
    if (e.detail > 0 && e.target.closest('button')) e.target.closest('button').blur()
    wake()
  })
  const pointers = new Map()
  let clickStart = null
  let hitWater = false
  function look(dx, dy) {
    walker.look(dx * 0.0022, -dy * 0.0022)
    settled = 0
  }
  document.addEventListener('pointerlockchange', () => {
    if (locked()) {
      bar.hidden = true
      pointers.clear()
    } else {
      bar.hidden = false
      walker?.clear()
      wake()
    }
  })
  document.addEventListener('mousemove', (e) => {
    if (walker && locked()) look(e.movementX, e.movementY)
  })
  canvas.onpointerdown = (e) => {
    if (locked()) {
      if (e.button === 0 && !paused) app.splash(0, 0)
      return
    }
    hitWater = false
    clickStart = pointers.size === 0 && e.button === 0 ? [e.clientX, e.clientY] : null
    settings(false)
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, [e.clientX, e.clientY])
  }
  canvas.onpointermove = (e) => {
    if (locked() || !pointers.has(e.pointerId)) return
    const [x, y] = pointers.get(e.pointerId)
    const [a, b] = [e.clientX, e.clientY]
    if (clickStart && Math.hypot(a - clickStart[0], b - clickStart[1]) > 3) clickStart = null
    if (walker) look(a - x, b - y)
    else if (pointers.size === 2) {
      const [px, py] = [...pointers].find(([id]) => id !== e.pointerId)[1]
      manual(0, 0, Math.max(1, Math.hypot(x - px, y - py)) / Math.max(1, Math.hypot(a - px, b - py)))
    } else manual(((x - a) * 3) / innerWidth, ((b - y) * 7) / innerHeight, 1)
    pointers.set(e.pointerId, [a, b])
  }
  canvas.onpointerup = async (e) => {
    if (!clickStart || locked()) return
    clickStart = null
    const rect = canvas.getBoundingClientRect()
    if (!paused)
      hitWater = app.splash(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (e.clientY - rect.top)) / rect.height,
      )
    if (!walker || e.pointerType !== 'mouse') return
    try {
      await canvas.requestPointerLock?.()
    } catch {
      /* Drag-look remains available. */
    }
  }
  canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId)
  canvas.onwheel = (e) => {
    e.preventDefault()
    if (walker) {
      walker.move(Math.max(-1, Math.min(1, -e.deltaY * 0.003)), 0)
      settled = 0
      return
    }
    manual(0, 0, Math.exp(e.deltaY * (e.ctrlKey ? 0.007 : 0.0012)))
  }
  canvas.ondblclick = () => {
    if (!locked() && !hitWater) choose(0)
  }
  const walkKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD'])
  const shifts = new Set()
  window.onkeyup = (e) => {
    shifts.delete(e.code)
    walker?.release(e.code)
  }
  function clearControls() {
    shifts.clear()
    walker?.clear()
    pointers.clear()
    clickStart = null
  }
  window.addEventListener('blur', clearControls)
  document.addEventListener('visibilitychange', clearControls)
  window.onkeydown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      shifts.add(e.code)
      walker?.press(e.code)
      return
    }
    if (walkKeys.has(e.code)) {
      e.preventDefault()
      if (e.repeat) return
      beginWalk()
      for (const shift of shifts) walker.press(shift)
      walker.press(e.code)
      return
    }
    const key = e.key.toLowerCase()
    if (key === 'escape') {
      if (locked()) document.exitPointerLock()
      settings(false)
      return
    }
    if (
      e.target.matches('input,button') &&
      [' ', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)
    )
      return
    if (walker && key.startsWith('arrow')) {
      const x = Number(key === 'arrowright') - Number(key === 'arrowleft')
      const y = Number(key === 'arrowup') - Number(key === 'arrowdown')
      walker.look(x * 0.055, y * 0.055)
      settled = 0
      e.preventDefault()
      return
    }
    if (key === 'l' && locked()) document.exitPointerLock()
    const shortcuts = {
      ' ': 'pause',
      c: 'next',
      t: 'tour',
      g: 'bounce',
      v: 'shafts',
      l: 'lighting',
      f: 'full',
    }
    if (Object.hasOwn(shortcuts, key)) $('#' + shortcuts[key]).click()
    else if (/^[1-4]$/.test(key)) choose(Number(key) - 1)
    else if (key === 'arrowleft') manual(-0.075, 0, 1)
    else if (key === 'arrowright') manual(0.075, 0, 1)
    else if (key === 'arrowup') manual(0, 0, 0.92)
    else if (key === 'arrowdown') manual(0, 0, 1.08)
    else return
    wake()
    e.preventDefault()
  }
  window.onresize = () => {
    size()
    invalidate()
  }
  pause(paused)
  requestAnimationFrame(tick)
}
start().catch((e) => {
  console.error(e)
  load.textContent = e.message
})
