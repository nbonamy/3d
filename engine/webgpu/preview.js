import { createEngine } from '../index.js'
import { createRenderer } from './renderer.js'
import { describeDraw, preparePreview } from './scene.js'

// Experimental, fixed at 100% of the supplied viewport. A fresh canvas and
// world per attempt keep WebGL usable even after WebGPU claims its canvas.
export async function openPreview(describe, {
  backend = 'auto', shaders, width, height, configure, onProgress, onLoss,
} = {}) {
  if (!['auto', 'webgl2', 'webgpu'].includes(backend)) throw RangeError('Invalid backend')
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw RangeError('Invalid viewport')
  let fallback
  if (backend !== 'webgl2') {
    let device, renderer, scene, disposed = false
    function dispose() {
      if (disposed) return
      disposed = true
      scene?.dispose()
      renderer?.dispose()
      device?.destroy()
    }
    try {
      const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
      if (!adapter) throw Error('WebGPU is unavailable')
      const programs = typeof shaders === 'function' ? await shaders() : shaders ?? {}
      const requiredLimits = {}
      let live, description
      if (shaders == null) {
        const { nativeShader } = await import('./native.js')
        description = await describe()
        if (description.sky && !description.skyWGSL) throw Error('A custom sky requires skyWGSL')
        live = {
          cutout: description.rendering?.materials?.types?.cutout != null,
          shader: (draw, target) => nativeShader(describeDraw(draw, target, description)),
        }
        // Live layouts are discovered at the first draw. A material-heavy
        // scene can exceed the default per-stage binding count.
        for (const limit of ['maxSampledTexturesPerShaderStage', 'maxSamplersPerShaderStage']) {
          if (adapter.limits[limit] > 16) requiredLimits[limit] = adapter.limits[limit]
        }
      }
      for (const { fs, vs } of Object.values(programs)) {
        for (const stage of [vs, fs]) {
          const count = stage.match(/: texture_\w+/g)?.length ?? 0
          if (count > 16) requiredLimits.maxSampledTexturesPerShaderStage =
            Math.max(count, requiredLimits.maxSampledTexturesPerShaderStage ?? 0)
        }
      }
      device = await adapter.requestDevice({ requiredLimits })
      let failure, ready = false
      function fail(error) {
        if (failure || disposed) return
        // GPUValidationError is a WebIDL object, not a JS Error. Preserve
        // the compiler message when it crosses an async or worker boundary.
        failure = error instanceof Error ? error : Error(error.message, { cause: error })
        if (ready) onLoss?.(failure)
      }
      device.lost.then(info => fail(Error('WebGPU device lost. ' + info.message)))
      device.addEventListener('uncapturederror', event => fail(event.error))
      device.pushErrorScope('validation')
      description ??= await describe()
      renderer = await createRenderer(device, programs, navigator.gpu.getPreferredCanvasFormat(), live, description.rendering?.flatMaterial)
      const canvas = document.createElement('canvas')
      scene = await preparePreview(renderer, description, onProgress)
      renderer.attach(canvas)
      configure?.(scene)
      function resize(w, h) {
        scene.resize(w, h, w / h)
        scene.resizeTargets(w, h)
      }
      function render(time, still = false) {
        if (failure) throw failure
        scene.model.skinning?.update()
        renderer.begin()
        scene.render(time, still)
        renderer.finish()
      }
      resize(width, height)
      render(0)
      const error = await device.popErrorScope()
      if (error) fail(error)
      if (failure) throw failure
      ready = true
      return {
        canvas, backend: 'webgpu', scene: { ...scene, resize, render, dispose }, dispose,
        async completed() {
          await device.queue.onSubmittedWorkDone()
          if (failure) throw failure
        },
        adapter: adapter.info,
      }
    } catch (error) {
      dispose()
      if (backend === 'webgpu') throw error
      fallback = error.message
    }
  }
  const canvas = document.createElement('canvas')
  const engine = createEngine(canvas)
  try {
    engine.setResolution(1, { persist: false })
    const scene = await engine.load(await describe(), { onProgress })
    configure?.(scene)
    const resize = (w, h) => scene.resize(w, h, 1)
    resize(width, height)
    scene.render(0)
    const pixel = new Uint8Array(4)
    // Keep the live view (including mode) when WebGL restores its context
    // and falls back to basic. Never count that as a completed HDR run.
    const view = Object.assign(Object.create(scene), { resize, dispose: engine.dispose })
    return {
      canvas, backend: 'webgl2', fallback, scene: view, dispose: engine.dispose,
      completed() {
        const gl = scene.renderer.getContext()
        if (gl.isContextLost()) throw Error('WebGL context lost')
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      },
    }
  } catch (error) {
    engine.dispose()
    throw error
  }
}
