import { setupMusic } from './music.js'
import { textures } from './textures.js'
import { createEngine, Footsteps, Walker } from '../engine/index.js'
import { findScene, scenes } from '../demos/index.js'

const $ = (s) => document.querySelector(s)
const load = $('#load'),
  canvas = $('canvas'),
  bar = $('footer')
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
const params = new URLSearchParams(location.search)
const capture = params.has('capture')
const offline = location.protocol === 'file:'

function sceneAtLocation() {
  const url = new URL(location.href)
  const id = offline ? url.searchParams.get('scene') : url.pathname.split('/').at(-2)
  return findScene(id || undefined)
}

async function start() {
  const picker = $('#scene')
  for (const scene of scenes) picker.add(new Option(scene.title, scene.id))
  const engine = createEngine(canvas, {
    assetBase: '../',
    textures,
    embedded: JSON.parse($('#scene-assets')?.textContent ?? '{}'),
  })
  let world = sceneAtLocation()
  $('#gallery').hidden = offline
  load.textContent = world.title.toUpperCase()
  let app = await engine.load(world)
  function identify() {
    document.title = world.title
    picker.value = world.id
    canvas.dataset.scene = world.id
    canvas.setAttribute('aria-label', world.title + '. ' + instructions)
  }
  const instructions = canvas.getAttribute('aria-label')
  identify()
  const size = () =>
    app.resize(
      innerWidth,
      innerHeight,
      Math.min(devicePixelRatio, 2, Math.sqrt(2900000 / (innerWidth * innerHeight))),
    )
  size()
  let current = world.views.presets[0],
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
    world.views.setView(app.camera, current)
    walker = new Walker(app.camera, world.navigation)
    feet = world.water ? new Footsteps(app.camera.position, world.water.waterAt) : null
    settings(false)
    invalidate()
  }
  function leaveWalk() {
    if (locked()) document.exitPointerLock()
    walker = null
  }
  function invalidate() {
    settled = 0
    app.reset()
  }
  function paint(still) {
    if (!walker) world.views.setView(app.camera, current)
    app.render(time, still)
  }
  if (capture) {
    window.app = { ...app, ...world.views, scene: world.id }
    paint(true)
    load.hidden = true
    return
  }
  const startMusic = setupMusic($('#score'), $('#music'))
  canvas.addEventListener('pointerup', startMusic, { once: true })
  async function changeScene(next, push = true) {
    picker.blur()
    startMusic()
    if (locked()) document.exitPointerLock()
    settings(false)
    clearControls()
    try {
      const loaded = await engine.load(next)
      if (!loaded) return
      app = loaded
      world = next
      leaveWalk()
      tourOn(false)
      index = 0
      current = goal = world.views.presets[0]
      time = 5
      size()
      updateLighting()
      identify()
      if (push) {
        const url = new URL(location.href)
        if (offline) url.searchParams.set('scene', next.id)
        else url.pathname = new URL('../' + next.id + '/', url).pathname
        history.pushState(null, '', url)
      }
      wake()
    } catch (error) {
      picker.value = world.id
      console.error(error)
      load.textContent = 'Could not open ' + next.title
      load.hidden = false
      setTimeout(() => {
        load.hidden = true
      }, 2200)
    }
  }
  picker.onchange = () => changeScene(findScene(picker.value))
  window.onpopstate = () => changeScene(sceneAtLocation(), false)
  function tick(now) {
    requestAnimationFrame(tick)
    const dt = Math.min(0.1, Math.max(0, (now - previous) / 1e3))
    previous = now
    if (document.hidden) return
    if (!paused) {
      time += dt
      if (touring) {
        tourTime += dt
        goal = world.views.tour(tourTime)
      }
    }
    if (current !== goal) {
      const factor = reduce ? 1 : 1 - Math.exp(-dt * 9)
      current = world.views.approach(current, goal, factor)
      if (current.every((c, i) => Math.abs(goal[i] - c) < 0.0001)) current = goal
      settled = 0
    }
    const moving = walker?.update(dt)
    if (walker && feet)
      feet.travel(app.camera.position, (x, z) => {
        if (!paused) app.waves?.impacts.add(x, z, 0.82)
      })
    if (moving) settled = 0
    if (paused && current === goal && !moving) {
      if (settled >= 12) return
      if (settled === 0) app.reset()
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
        current = goal = world.views.presets[0]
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
    goal = world.views.presets[i]
    if (walker) {
      leaveWalk()
      current = goal
    }
    invalidate()
  }
  function manual(yaw, h, scale) {
    tourOn(false)
    goal = world.views.move(goal, yaw, h, scale)
    settled = 0
  }
  function settings(show) {
    $('#settings').hidden = !show
    $('#lighting').setAttribute('aria-expanded', String(show))
  }
  $('#next').onclick = () => choose((index + 1) % world.views.presets.length)
  $('#tour').onclick = () => tourOn(!touring)
  $('#pause').onclick = () => pause(!paused)
  $('#lighting').onclick = () => settings($('#settings').hidden)
  $('#full').hidden = !document.fullscreenEnabled
  $('#full').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }
  $('#settings').oninput = updateLighting
  function updateLighting() {
    app.uniforms.bounce.value = Number($('#bounce').checked)
    app.uniforms.shafts.value = Number($('#shafts').checked)
    app.uniforms.exposure.value = world.lighting.exposure * 2 ** Number($('#exposure').value)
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
    if (e.target.closest('a')) return
    startMusic()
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
      if (e.button === 0 && !paused) app.waves?.splash(0, 0)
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
      hitWater = app.waves?.splash(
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
    if (e.metaKey || e.ctrlKey || e.altKey || e.target === picker) return
    if (e.key.toLowerCase() === 'n') {
      if (!e.repeat) changeScene(scenes[(scenes.indexOf(world) + 1) % scenes.length])
      return
    }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      shifts.add(e.code)
      walker?.press(e.code)
      return
    }
    if (walkKeys.has(e.code)) {
      e.preventDefault()
      if (e.repeat) return
      startMusic()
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
    if (key === 'm' && e.repeat) return
    const shortcuts = {
      m: 'music',
      ' ': 'pause',
      c: 'next',
      t: 'tour',
      g: 'bounce',
      v: 'shafts',
      l: 'lighting',
      f: 'full',
    }
    if (Object.hasOwn(shortcuts, key)) $('#' + shortcuts[key]).click()
    else if (/^[1-9]$/.test(key) && Number(key) <= world.views.presets.length) choose(Number(key) - 1)
    else if (key === 'arrowleft') manual(-0.075, 0, 1)
    else if (key === 'arrowright') manual(0.075, 0, 1)
    else if (key === 'arrowup') manual(0, 0, 0.92)
    else if (key === 'arrowdown') manual(0, 0, 1.08)
    else return
    startMusic()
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
