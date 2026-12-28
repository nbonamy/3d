import { displaySize, openingTrial, resolutionController } from './resolution.js'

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

// A WebGPU queue fence resolves asynchronously. Ignore late timer callbacks
// (a busy main thread) and old completions after a resize or device change.
export function completionProbe(completed, win, budget) {
  let pending, result, next = 0
  function cancel() {
    if (pending) win.clearTimeout(pending.timer)
    pending = result = undefined
    next = 0
  }
  function submit(now) {
    if (pending || now < next) return
    next = now + 100
    const start = win.performance.now()
    const sample = pending = {}
    function settle(busy) {
      if (pending !== sample) return
      win.clearTimeout(sample.timer)
      pending = undefined
      result = busy
    }
    sample.timer = win.setTimeout(() => {
      settle(win.performance.now() - start <= budget + 3 ? true : undefined)
    }, budget)
    completed().then(() => settle(false), () => settle())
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
  let scene, viewport, probe, dpr, automatic, time, capturing, trial, limit
  let limited = false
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
    scale = mode === 'auto' ? renderScale : preference.viewport ? 1 : mode
    if (!viewport) return
    // An explicit numeric ratio can already be driven by another controller.
    automatic = controller && mode === 'auto' && (viewport.managed || !!adaptiveResolution)
    apply(scale)
  }
  function sizeOutput(force = false) {
    const { w, h, profile } = viewport
    const size = displaySize(w, h, dpr, profile, limit, preference, trial?.ceiling)
    limited = size.limited
    if (force || size.width !== outputWidth || size.height !== outputHeight) {
      outputWidth = size.width
      outputHeight = size.height
      width = height = 0
      scene.resize(outputWidth, outputHeight, w / h)
    }
    reset()
  }
  function startTrial() {
    const { w, h, profile } = viewport
    trial = openingTrial(w, h, dpr, profile, limit, preference, controller?.frameBudget)
  }
  function resize(w, h, profile = 'high') {
    w = Math.max(1, w)
    h = Math.max(1, h)
    viewport = { w, h, profile, managed: typeof profile !== 'number' }
    dpr = win?.devicePixelRatio || 1
    startTrial()
    sizeOutput(true)
  }
  function preferenceChanged() {
    if (preference.viewport && viewport) resize(viewport.w, viewport.h, viewport.profile)
    else reset()
  }
  function bind(next) {
    probe?.cancel()
    scene = next
    limit = scene.renderer.capabilities.maxTextureSize
    if (scene.renderer.completed) {
      if (controller && win) probe = completionProbe(scene.renderer.completed, win, controller.frameBudget)
    } else {
      const gl = scene.renderer.getContext()
      if (preference.viewport && !gl.isContextLost())
        limit = Math.min(limit, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS))
      if (controller && win) probe = gpuProbe(gl, win, controller.frameBudget)
    }
    if (viewport) resize(viewport.w, viewport.h, viewport.profile)
    else reset()
  }
  function before(still, playing, capture) {
    const followsDensity = viewport?.managed && (!preference.viewport || preference.mode === 'auto')
    if (followsDensity && dpr !== (win?.devicePixelRatio || 1))
      resize(viewport.w, viewport.h, viewport.profile)
    if (trial) {
      if (still || capture || doc?.hidden) {
        if (trial.started) {
          startTrial()
          sizeOutput()
        }
      } else {
        const previous = trial.ceiling
        const winner = trial.sample(doc?.timeline?.currentTime ?? performance.now())
        if (winner !== undefined) {
          if (winner !== null) preference.setAutoCeiling(winner)
          trial = undefined
        }
        if (previous !== trial?.ceiling) sizeOutput()
        return
      }
    }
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
    if (automatic && !trial && !capturing && controller.measuring) probe?.submit(time)
  }
  function info() {
    const result = { mode: preference.mode, scale, width, height, outputWidth, outputHeight }
    if (preference.viewport) Object.assign(result, { limited, testing: !!trial })
    return result
  }
  return { bind, resize, reset: preferenceChanged, before, after, info, dispose: () => probe?.cancel() }
}
