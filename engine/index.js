import * as T from 'three'
import { prepareScene } from './renderer.js'
import { basicScene } from './render/basic.js'
import { cloudVolume } from './sky.js'
import { assetURL, readBuffer } from './assets.js'
import { lightLayers } from './layers.js'
import { sceneOptions, ambientSample } from './world.js'

export { createBuilder } from './geometry.js'
export { createModelBuilder } from './model.js'
export { createSunPath } from './solar.js'
export { daylight, lightWeights } from './daylight.js'

export { Walker } from './walk.js'
export { Footsteps } from './ripples.js'
export { createContactMap } from './contacts.js'

// Maps can be shared by worlds. Release the previous world's references
// only when the incoming geometry and lighting have both loaded.
function textureLibrary() {
  const loader = new T.TextureLoader(),
    cache = new Map()
  function acquire(url, neutral) {
    const key = url ?? neutral
    let entry = cache.get(key)
    if (!entry) {
      const ready = url
        ? loader.loadAsync(url)
        : Promise.resolve(new T.DataTexture(new Uint8Array(neutral), 1, 1))
      entry = {
        count: 0,
        ready: ready.then((map) => {
          map.wrapS = map.wrapT = T.RepeatWrapping
          map.anisotropy = 4
          map.needsUpdate = true
          return map
        }),
      }
      cache.set(key, entry)
    }
    entry.count++
    return {
      ready: entry.ready,
      release() {
        if (--entry.count === 0) {
          cache.delete(key)
          entry.ready.then(
            (map) => map.dispose(),
            () => {},
          )
        }
      },
    }
  }
  return acquire
}
const stoneNeutral = [195, 195, 195, 255],
  metalNeutral = [124, 87, 60, 255]

class ShaderError extends Error {}

export function createEngine(
  canvas,
  { assetBase = './', textures = {}, embedded = {}, rendererOptions = {}, mode = 'auto' } = {},
) {
  if (mode !== 'auto' && mode !== 'basic') throw RangeError('Expected auto or basic rendering')
  function createRenderer() {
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
      throw new ShaderError(log.filter(Boolean).join('\n') || 'Shader link failed')
    }
    canvas.addEventListener('webglcontextlost', lost)
    canvas.addEventListener('webglcontextrestored', restored)
    return renderer
  }
  function disposeRenderer() {
    canvas.removeEventListener('webglcontextlost', lost)
    canvas.removeEventListener('webglcontextrestored', restored)
    renderer.dispose()
  }
  let renderer = createRenderer()
  let basic = mode === 'basic' || !renderer.extensions.has('EXT_color_buffer_float')
  const acquire = textureLibrary()
  let volume,
    active,
    generation = 0,
    disposed = false
  function lost() {
    // Drop old GPU handles before Three installs the restored context.
    basic = true
    active?.simplify()
  }
  function restored() {
    // An idle viewer may never request another frame.
    active?.redraw()
  }
  async function loadHDR(world, serial) {
    const url = (path) =>
      Object.hasOwn(embedded, path) ? embedded[path] : assetURL(path, world.assetBase ?? assetBase)
    const maps = { ...textures, ...world.textures }
    const stone = acquire(maps.stone && url(maps.stone), stoneNeutral)
    const bronze = acquire(maps.bronze && url(maps.bronze), metalNeutral)
    let layers, scene, released = false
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
      const [rock, metal, atlas, grid, extra] = await Promise.all([
        stone.ready,
        bronze.ready,
        irradiance ? readBuffer(url(irradiance), true) : ambientSample(world.lighting.ambient),
        probes ? readBuffer(url(probes)) : ambientSample(world.lighting.ambient),
        world.rendering?.responses ? readBuffer(url(relight), true) : null,
      ])
      if (renderer.getContext().isContextLost()) basic = true
      if (serial !== generation || basic) {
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
      scene = prepareScene(renderer, world, rock, metal, atlas, grid, volume, layers)
    } catch (error) {
      release()
      throw error
    }
    return { ...scene, mode: 'hdr', dispose: release }
  }
  async function load(description) {
    if (disposed) throw Error('Engine disposed')
    const world = sceneOptions(description)
    const serial = ++generation
    let scene = await (basic ? null : loadHDR(world, serial))
    if (serial !== generation) {
      scene?.dispose()
      return null
    }
    if (basic) {
      scene?.dispose()
      scene = basicScene(renderer, world)
    }
    let lastTime = 0
    const view = { ...scene, render }
    function simplify(error) {
      basic = true
      scene.dispose()
      volume?.dispose()
      volume = null
      if (error) {
        console.warn('Using basic rendering after a shader failure:', error.message)
        // A throw from inside a render pass interrupts Three's render stack.
        // Rebuild its state on the same canvas and WebGL context.
        renderer.resetState()
        disposeRenderer()
        renderer = createRenderer()
      }
      scene = basicScene(renderer, world, scene)
      Object.assign(view, scene, { render })
    }
    function render(time, still) {
      lastTime = time
      const gl = renderer.getContext()
      if (gl.isContextLost()) return
      try {
        scene.render(time, still)
      } catch (error) {
        if (gl.isContextLost()) return
        if (!(error instanceof ShaderError) || scene.mode === 'basic') throw error
        simplify(error)
        scene.render(time)
      }
    }
    active?.dispose()
    active = {
      simplify,
      dispose: () => scene.dispose(),
      redraw: () => render(lastTime),
    }
    return view
  }
  function dispose() {
    if (disposed) return
    disposed = true
    generation++
    active?.dispose()
    active = null
    volume?.dispose()
    disposeRenderer()
  }
  return { load, dispose }
}
