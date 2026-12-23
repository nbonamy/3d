import { outputSize, resolutionController } from './resolution.js'

// Leave a fence only during sustained slow play. Check it once, a frame
// budget later, with a zero timeout. No readback or wait on the render path.
function gpuProbe(gl, win, budget) {
  let fence, timer, result, next = 0
  function cancel() {
    if (fence) {
      win.clearTimeout(timer)
      if (!gl.isContextLost()) gl.deleteSync(fence)
      fence = undefined
    }
    result = undefined
    next = 0
  }
  function submit(now) {
    if (fence || now < next) return
    next = now + 100
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!fence) return
    gl.flush()
    timer = win.setTimeout(() => {
      if (!gl.isContextLost()) {
        const status = gl.clientWaitSync(fence, 0, 0)
        if (status !== gl.WAIT_FAILED) result = status === gl.TIMEOUT_EXPIRED
        gl.deleteSync(fence)
      }
      fence = undefined
    }, budget)
  }
  function read() {
    const value = result
    result = undefined
    return value
  }
  return { submit, read, cancel }
}

// Keep output sizing and the adaptive clock common to both renderers.
// The scene only needs to know when to resize its output and scene targets.
export function createDisplay(canvas, preference, { adaptiveResolution, renderScale = 1 } = {}) {
  const doc = canvas.ownerDocument
  const win = doc?.defaultView
  const controller = resolutionController(adaptiveResolution ?? true, renderScale)
  let scene, viewport, probe, dpr, automatic, time, capturing
  let scale = renderScale, width = 0, height = 0, outputWidth = 0, outputHeight = 0

  function apply(value) {
    scale = value
    const w = Math.max(1, Math.floor(outputWidth * scale))
    const h = Math.max(1, Math.floor(outputHeight * scale))
    if (width !== w || height !== h) {
      width = w
      height = h
      scene.resizeTargets(w, h)
    }
  }
  function reset() {
    capturing = false
    probe?.cancel()
    controller?.reset()
    const { mode } = preference
    scale = mode === 'auto' ? renderScale : mode
    if (!viewport) return
    // An explicit numeric ratio can already be driven by another controller.
    automatic = controller && mode === 'auto' && (viewport.managed || !!adaptiveResolution)
    apply(scale)
  }
  function resize(w, h, profile = 'high') {
    w = Math.max(1, w)
    h = Math.max(1, h)
    const density = win?.devicePixelRatio || 1
    const [ow, oh] = outputSize(w, h, density, profile, scene.renderer.capabilities.maxTextureSize)
    viewport = { w, h, profile, managed: typeof profile !== 'number' }
    dpr = density
    outputWidth = ow
    outputHeight = oh
    width = height = 0
    scene.resize(ow, oh, w / h)
    reset()
  }
  function bind(next) {
    probe?.cancel()
    scene = next
    if (controller && win) probe = gpuProbe(scene.renderer.getContext(), win, controller.frameBudget)
    if (viewport) resize(viewport.w, viewport.h, viewport.profile)
    else reset()
  }
  function before(still, playing, capture) {
    if (viewport?.managed && dpr !== (win?.devicePixelRatio || 1))
      resize(viewport.w, viewport.h, viewport.profile)
    if (capture) {
      if (!capturing) {
        probe?.cancel()
        capturing = true
        apply(1)
      }
      return
    }
    if (capturing) reset()
    if (!automatic) return
    if (still) {
      reset()
      return
    }
    time = doc?.timeline?.currentTime ?? performance.now()
    const value = controller.sample(time, !playing || doc?.hidden, probe?.read())
    if (!controller.measuring) probe?.cancel()
    if (value !== scale) apply(value)
  }
  function after() {
    if (automatic && !capturing && controller.measuring) probe?.submit(time)
  }
  function info() {
    return { mode: preference.mode, scale, width, height, outputWidth, outputHeight }
  }
  return { bind, resize, reset, before, after, info, dispose: () => probe?.cancel() }
}
