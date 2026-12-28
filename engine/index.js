import * as T from 'three'
import { prepareScene } from './renderer.js'
import { createCopies } from './render/copies.js'
import { basicScene } from './render/basic.js'
import { createDisplay } from './render/display.js'
import { resolutionPreference } from './render/resolution.js'
import { trackFPS } from './fps.js'
import { cloudVolume } from './sky.js'
import { assetURL, readBuffer } from './assets.js'
import { textureLibrary, surfaceMaps, stoneNeutral, metalNeutral } from './render/maps.js'
import { lightLayers } from './layers.js'
import { sceneOptions, ambientSample } from './world.js'

export { resolutionPreference }
export { createBuilder } from './geometry.js'
export { createModelBuilder } from './model.js'
export { createRig } from './rig.js'
export { createAnimator } from './animation.js'
export { solveTwoBoneIK } from './ik.js'
export { createSunPath } from './solar.js'
export { daylight, lightWeights } from './daylight.js'

export { Walker } from './walk.js'
export { Footsteps } from './ripples.js'
export { createContactMap } from './contacts.js'

class ShaderError extends Error {}

// A canvas keeps its first context type, even after its engine is disposed.
const contexts = new WeakMap()

function validateMode(mode) {
  if (mode !== 'auto' && mode !== 'basic') throw RangeError('Expected auto or basic rendering')
}

function validateBackend(backend) {
  if (backend !== 'webgl2' && backend !== 'webgpu') throw RangeError('Expected webgl2 or webgpu backend')
}

export function createEngine(canvas, options = {}) {
  const { assetBase = './', textures = {}, embedded = {}, rendererOptions = {}, mode = 'auto', resolutionKey } = options
  validateMode(mode)
  const { backend = 'webgl2', onCanvasChange } = options
  validateBackend(backend)
  const preference = resolutionPreference(canvas.ownerDocument?.defaultView, resolutionKey, options)
  function setResolution(value, settings) {
    const changed = value !== preference.mode
    preference.set(value, settings)
    if (changed) active?.display.reset()
  }
  function getResolution() {
    const { mode } = preference
    const info = active?.display.info() ?? {
      mode, scale: mode === 'auto' || preference.viewport ? 1 : mode, width: 0, height: 0, outputWidth: 0, outputHeight: 0,
    }
    if (!preference.viewport) return info
    return { saved: preference.saved, autoCeiling: preference.autoCeiling, limited: false, testing: false, ...info }
  }
  // Swap only on a real transition, keeping controls and HUD intact.
  function canvasFor(kind) {
    const contextType = contexts.get(canvas)
    if (!contextType || contextType === kind) return canvas
    return canvas.cloneNode(false)
  }
  function present(next, kind) {
    contexts.set(next, kind)
    if (canvas === next) return
    const previous = canvas
    canvas = next
    previous.replaceWith(canvas)
    onCanvasChange?.(canvas, previous)
  }
  function createRenderer(canvas) {
    const renderer = new T.WebGLRenderer({
      canvas,
      powerPreference: 'high-performance',
      antialias: false,
      ...rendererOptions,
    })
    // Three checks link status on first use, often well after load() resolves.
    // Stop before it tries to draw with an invalid program.
    renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      const log = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)]
      const error = new ShaderError(log.filter(Boolean).join('\n') || 'Shader link failed')
      error.customSurface = gl.getShaderSource(fragment)?.includes('#define CUSTOM_SURFACE')
      throw error
    }
    canvas.addEventListener('webglcontextlost', lost)
    canvas.addEventListener('webglcontextrestored', restored)
    return renderer
  }
  function disposeRenderer() {
    if (!renderer) return
    const canvas = renderer.domElement
    canvas.removeEventListener('webglcontextlost', lost)
    canvas.removeEventListener('webglcontextrestored', restored)
    // The canvas retains its context. Clear 2D unpack flags before the next
    // renderer allocates its placeholder 3D textures on that same context.
    renderer.resetState()
    renderer.dispose()
    renderer = undefined
  }
  let renderer, hdrUnavailable = false
  function webgl() {
    if (!renderer) {
      const target = canvasFor('webgl2')
      renderer = createRenderer(target)
      contexts.set(target, 'webgl2')
      if (!renderer.extensions.has('EXT_color_buffer_float')) hdrUnavailable = true
    }
    return renderer
  }
  if (backend === 'webgl2') webgl()
  const fps = trackFPS(canvas)
  const { acquire, resetMaps } = textureLibrary()
  let volume,
    active,
    generation = 0,
    disposed = false
  function lost() {
    // Drop old GPU handles before Three installs the restored context.
    hdrUnavailable = true
    if (active?.scene.backend === 'webgl2') active.simplify()
  }
  function restored() {
    // An idle viewer may never request another frame.
    if (active?.scene.backend === 'webgl2') active.redraw()
  }
  async function loadHDR(world, serial, url, maps, waitForAssets, gpu) {
    const stone = acquire(maps.stone && url(maps.stone), stoneNeutral)
    const bronze = acquire(maps.bronze && url(maps.bronze), metalNeutral)
    let layers,
      scene,
      released = false
    function release() {
      if (released) return
      released = true
      scene?.dispose()
      layers?.dispose()
      stone.release()
      bronze.release()
    }
    try {
      const { irradiance, probes, relight } = world.assets
      const [atlas, grid, extra] = await waitForAssets([
        irradiance ? readBuffer(url(irradiance), true) : ambientSample(world.lighting.ambient),
        probes ? readBuffer(url(probes)) : ambientSample(world.lighting.ambient),
        world.rendering?.responses ? readBuffer(url(relight), true) : null,
        maps.stone && stone.ready,
        maps.bronze && bronze.ready,
      ])
      const [rock, metal] = await Promise.all([stone.ready, bronze.ready])
      // Disposal or a newer WebGPU load may have retired the GL renderer.
      if (serial === generation && !gpu && renderer.getContext().isContextLost()) hdrUnavailable = true
      if (serial !== generation || (!gpu && hdrUnavailable)) {
        release()
        return null
      }
      if (extra) {
        const gl = renderer.getContext()
        layers = lightLayers(world, world.rendering.responses, extra, gl.getParameter(gl.MAX_3D_TEXTURE_SIZE))
        if (layers.atlas.image.depth > gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS))
          throw Error('Lighting layers exceed this GPU’s texture limits')
      }
      volume ??= cloudVolume()
      scene = prepareScene(gpu?.renderer ?? renderer, world, rock, metal, atlas, grid, volume, layers)
    } catch (error) {
      release()
      throw error
    }
    return { ...scene, mode: 'hdr', dispose: release }
  }
  async function load(description, { mode: requestedMode = mode, backend: requestedBackend = backend, onProgress } = {}) {
    if (disposed) throw Error('Engine disposed')
    validateMode(requestedMode)
    validateBackend(requestedBackend)
    const world = sceneOptions(description)
    const display = createDisplay(canvas, preference, world.rendering)
    const serial = ++generation
    const url = (path) =>
      Object.hasOwn(embedded, path) ? embedded[path] : assetURL(path, world.assetBase ?? assetBase)
    const maps = { ...textures, ...world.textures }
    // Coverage and material maps stay alive across fallback and context restoration.
    const refs = []
    function releaseMaps() {
      for (const ref of refs) ref.release()
      refs.length = 0
    }
    let scene, gpu, fallback
    function retireGPU(error) {
      fallback = error?.message ?? String(error)
      gpu?.dispose(scene?.uniforms)
      gpu = undefined
      webgl()
      if (scene) {
        scene.replaceRenderer(renderer)
        scene.renderer = renderer
        if (hdrUnavailable) {
          scene.dispose()
          scene = basicScene(renderer, world, scene)
        }
      }
    }
    try {
      if (requestedBackend === 'webgpu' && requestedMode !== 'basic') {
        try {
          const { createBackend } = await import('./webgpu/backend.js')
          if (serial === generation) gpu = await createBackend(world)
        } catch (error) {
          if (serial === generation) retireGPU(error)
        }
      } else webgl()
      if (serial === generation) {
        const resolve = surfaceMaps(world, maps, acquire, url, refs)
        const progress = onProgress && ((event) => {
          if (serial === generation) onProgress(event)
        })
        const waitForAssets = (hdr) => resolve(hdr, progress)
        if (requestedMode === 'basic' || (!gpu && hdrUnavailable)) await waitForAssets()
        else scene = await loadHDR(world, serial, url, maps, waitForAssets, gpu)
      }
      if (gpu && scene && serial === generation) {
        try {
          const images = new Set(await Promise.all(refs.map(ref => ref.ready)))
          images.add(scene.uniforms.stoneMap.value).add(scene.uniforms.bronzeMap.value)
          await gpu.prepare(scene, images)
        } catch (error) {
          if (serial === generation) retireGPU(error)
        }
      }
      if (serial !== generation) {
        scene?.dispose()
        gpu?.dispose()
        releaseMaps()
        return null
      }
      scene ??= basicScene(renderer, world)
    } catch (error) {
      scene?.dispose()
      gpu?.dispose()
      releaseMaps()
      throw error
    }
    let lastTime = 0,
      copies
    function setTranslucentCopies(items, options) {
      if (!copies && !items.length) return
      if (!scene.model.copyParts) throw TypeError('Translucent copies require createModelBuilder')
      copies ??= createCopies(scene.model, world)
      copies.set(items, options)
    }
    let released = false
    function disposeView() {
      if (released) return
      released = true
      gpu?.dispose()
      display.dispose()
      copies?.dispose()
      scene.dispose()
      releaseMaps()
    }
    const view = { setTranslucentCopies, renderCapture: (time) => render(time, true, false, true) }
    let cacheEnabled = false
    function bindScene() {
      display.bind(scene)
      const { resizeTargets, replaceRenderer, compile, ...api } = scene
      delete view.setDrawCells
      delete view.setCameraFeed
      Object.assign(view, api, gpu?.controls(scene), {
        backend: gpu ? 'webgpu' : 'webgl2', fallback, render, resize: display.resize, dispose: disposeView,
      })
      if (scene.setStaticCache) {
        // Keep the requested mode across a context restore, never the old GPU images.
        scene.setStaticCache(cacheEnabled)
        view.setStaticCache = (enabled) => {
          cacheEnabled = !!enabled
          scene.setStaticCache(cacheEnabled)
        }
      }
    }
    function recover(error) {
      if (released || !gpu) return
      retireGPU(error)
      bindScene()
      present(renderer.domElement, 'webgl2')
    }
    function simplify(error) {
      if (scene.mode === 'hdr') hdrUnavailable = true
      // Drop the replay's GPU bindings as well. Its CPU pose, geometry
      // and settings stay live for the first draw on the new context.
      copies?.dispose()
      resetMaps()
      scene.dispose()
      volume?.dispose()
      volume = null
      if (error) {
        console.warn('Using basic rendering after a shader failure:', error.message)
        // A throw from inside a render pass interrupts Three's render stack.
        // Rebuild its state on the same canvas and WebGL context.
        disposeRenderer()
        renderer = createRenderer(canvas)
      }
      scene = basicScene(renderer, world, scene)
      bindScene()
    }
    function render(time, still, playing = true, capture = false) {
      lastTime = time
      if (released) return
      scene.model.skinning?.update()
      if (gpu) {
        display.before(still, playing, capture)
        try {
          gpu.renderer.begin(capture)
          scene.render(time, still, copies)
          gpu.renderer.finish()
          display.after()
          fps?.frame(gpu.renderer)
          return
        } catch (error) {
          recover(error)
        }
      }
      const gl = renderer.getContext()
      if (gl.isContextLost()) return
      // Retry HDR in basic mode, then drop only the failing extension.
      for (;;) {
        try {
          display.before(still, playing, capture)
          scene.render(time, still, copies)
          display.after()
          fps?.frame(renderer)
          return
        } catch (error) {
          if (gl.isContextLost()) return
          if (!(error instanceof ShaderError)) throw error
          if (scene.mode === 'basic') {
            if (error.customSurface && world.surfaces.custom) world.surfaces.custom = ''
            else if (world.sky && (world.skyMap || world.rendering?.basicSky)) world.sky = undefined
            else throw error
          }
          simplify(error)
        }
      }
    }
    active?.dispose()
    let target
    if (gpu) {
      target = canvasFor('webgpu')
      try {
        gpu.attach(target, error => {
          if (released) return
          recover(error)
          render(lastTime, false, false)
        })
      } catch (error) {
        contexts.set(target, 'webgpu')
        retireGPU(error)
      }
      if (gpu) disposeRenderer()
    }
    bindScene()
    active = {
      scene: view,
      display,
      simplify,
      dispose: disposeView,
      redraw: () => render(lastTime),
    }
    present(gpu ? target : renderer.domElement, view.backend)
    return view
  }
  function dispose() {
    if (disposed) return
    disposed = true
    fps?.dispose()
    generation++
    active?.dispose()
    active = null
    volume?.dispose()
    disposeRenderer()
  }
  return {
    get canvas() { return canvas },
    load, dispose, setResolution, getResolution, resolutionModes: preference.modes,
    supportsViewportResolution: true, supportsLoadMode: true, supportsSurfaceAlpha: true,
  }
}
