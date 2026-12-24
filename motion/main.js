import './style.css'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createEngine } from '../engine/index.js'
import { createPlayback } from './playback.js'
import { motions } from './stride.js'
import { track } from './world.js'
import { skeletonView } from './overlay.js'
import { orbit } from './camera.js'

const get = (id) => document.getElementById(id)
const status = get('status')

async function start() {
  const canvas = get('scene')
  const engine = createEngine(canvas, {
    mode: new URLSearchParams(location.search).has('basic') ? 'basic' : 'auto',
  })
  const { scene: runner } = await new GLTFLoader().loadAsync(new URL('./athlete.glb', import.meta.url).href)
  const player = createPlayback(runner)
  const scene = await engine.load(track(runner))
  const drawBones = skeletonView(get('bones'), runner)
  const camera = orbit(canvas, scene.camera, invalidate)
  const feet = ['ball_l', 'ball_r'].map((name) => runner.getObjectByName(name))
  const play = get('play'),
    timeline = get('timeline')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const buttons = motions.map(({ name }, i) => {
    const button = document.createElement('button')
    button.textContent = name
    button.title = name + ' (' + (i + 1) + ')'
    button.setAttribute('aria-keyshortcuts', i + 1)
    button.onclick = () => select(i)
    get('motions').append(button)
    return button
  })
  let speed = 1,
    dirty = true,
    last,
    playing
  function invalidate() {
    dirty = true
  }
  function resize() {
    const ratio = Math.min(
      2,
      Math.max(1.35, devicePixelRatio),
      Math.sqrt(3200000 / (innerWidth * innerHeight)),
    )
    scene.resize(innerWidth, innerHeight, ratio)
    camera.measure()
    invalidate()
  }
  function pause(paused) {
    playing = !paused
    play.classList.toggle('stopped', paused)
    play.title = (paused ? 'Play' : 'Pause') + ' (Space)'
    play.setAttribute('aria-label', paused ? 'Play' : 'Pause')
    last = undefined
  }
  function select(index) {
    player.select(index, playing && !reduced ? 0.24 : 0)
    timeline.max = player.duration
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', i === index))
    invalidate()
  }
  function seek(t, delta) {
    pause(true)
    player.seek(t, delta)
    invalidate()
  }
  function step(direction) {
    seek(player.time + direction / 60, direction / 60)
  }
  function changeSpeed() {
    speed = speed === 1 ? 0.5 : speed === 0.5 ? 0.25 : 1
    get('speed').textContent = speed + '×'
  }
  function toggleSkeleton() {
    const layer = get('bones')
    layer.hidden = !layer.hidden
    get('skeleton').setAttribute('aria-pressed', !layer.hidden)
    get('skeleton').title = (layer.hidden ? 'Show' : 'Hide') + ' skeleton (S)'
    invalidate()
  }
  function toggleFullScreen() {
    if (!document.fullscreenEnabled) return
    if (document.fullscreenElement) document.exitFullscreen()
    else document.documentElement.requestFullscreen()
  }
  get('fullscreen').hidden = !document.fullscreenEnabled
  get('fullscreen').onclick = toggleFullScreen
  get('view').onclick = camera.change
  get('skeleton').onclick = toggleSkeleton
  get('previous').onclick = () => step(-1)
  get('next').onclick = () => step(1)
  get('speed').onclick = changeSpeed
  play.onclick = () => pause(playing)
  timeline.oninput = () => seek(timeline.valueAsNumber)
  addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === ' ') pause(playing)
    else if (key === 'arrowright') step(1)
    else if (key === 'arrowleft') step(-1)
    else if (key === 's') toggleSkeleton()
    else if (key === 'c') camera.change()
    else if (key === 'f') toggleFullScreen()
    else if (/^[1-4]$/.test(key)) select(Number(key) - 1)
    else return
    event.preventDefault()
  })
  addEventListener('resize', resize)
  document.addEventListener('visibilitychange', () => {
    last = undefined
  })

  function render() {
    const z = runner.position.z
    const { jump, time, duration } = player
    scene.setShadowCenter(0, 0.8, z)
    feet.forEach((bone, i) => {
      const p = bone.matrixWorld.elements
      const lift = Math.max(0, p[13] - 0.03)
      scene.uniforms.groundTransforms.value[i].makeTranslation(p[12], -0.08 - 1.4 * lift, p[14] - 0.065)
    })
    camera.follow(z, jump, scene.focus)
    scene.render(0)
    if (canvas.dataset.mode !== scene.mode) canvas.dataset.mode = scene.mode
    drawBones(scene.camera)
    timeline.value = time
    timeline.parentNode.style.setProperty('--fraction', time / duration)
    const stamp = time.toFixed(2) + ' / ' + duration.toFixed(2) + ' s'
    timeline.setAttribute('aria-valuetext', stamp)
    get('clock').textContent = stamp
    dirty = false
  }
  function frame(now) {
    if (playing) {
      const dt = Math.min(0.08, (now - (last ?? now)) / 1000) * speed
      last = now
      player.update(dt)
      invalidate()
    }
    if (dirty) render()
    requestAnimationFrame(frame)
  }
  pause(reduced)
  select(1)
  resize()
  render()
  status.hidden = true
  document.querySelector('main').classList.add('ready')
  requestAnimationFrame(frame)
}

start().catch((error) => {
  status.textContent = 'Could not load the athlete. Check WebGL 2 and reload.'
  console.error(error)
})
