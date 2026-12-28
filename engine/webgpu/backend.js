import { createRenderer } from './renderer.js'
import { describeDraw, checkWorld, cellControls, configureMist } from './scene.js'
import { nativeShader } from './native.js'

// Only request a device for an eligible HDR world. Do not claim a canvas
// until its shaders have compiled and the load is still current.
export async function createBackend(world) {
  checkWorld(world)
  if (world.sky && !world.skyWGSL) throw Error('A custom sky requires skyWGSL')
  if (world.surfaces.custom && !world.rendering.materials.shader.wgsl)
    throw Error('A custom surface requires shader.wgsl')
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw Error('WebGPU is unavailable')
  const requiredLimits = {}
  for (const limit of ['maxSampledTexturesPerShaderStage', 'maxSamplersPerShaderStage']) {
    if (adapter.limits[limit] > 16) requiredLimits[limit] = adapter.limits[limit]
  }
  const device = await adapter.requestDevice({ requiredLimits })
  let renderer, disposed, failure, onLoss, restoreMist
  function fail(error) {
    if (disposed || failure) return
    failure = error instanceof Error ? error : Error(error.message)
    onLoss?.(failure)
  }
  function dispose(uniforms) {
    if (disposed) return
    disposed = true
    onLoss = null
    restoreMist?.(uniforms)
    renderer?.dispose()
    device.destroy()
  }
  device.lost.then(info => fail(Error('WebGPU device lost. ' + info.message)))
  device.addEventListener('uncapturederror', event => fail(event.error))
  try {
    const live = {
      cutout: world.rendering?.materials?.types?.cutout != null && !world.surfaces.custom,
      shader: (draw, target) => nativeShader(describeDraw(draw, target, world)),
    }
    renderer = await createRenderer(device, {}, navigator.gpu.getPreferredCanvasFormat(), live, world.rendering?.flatMaterial)
    if (failure) throw failure
    restoreMist = configureMist(world)
    return {
      renderer, dispose,
      controls: scene => cellControls(renderer, scene, world),
      async prepare(scene, maps) {
        device.pushErrorScope('validation')
        try {
          await Promise.all([scene.compile(), renderer.prepareImages(maps)])
        } finally {
          const error = await device.popErrorScope()
          if (error) fail(error)
        }
        if (failure) throw failure
      },
      attach(canvas, handleLoss) {
        if (failure) throw failure
        renderer.attach(canvas)
        onLoss = handleLoss
      },
    }
  } catch (error) {
    dispose()
    throw error
  }
}
