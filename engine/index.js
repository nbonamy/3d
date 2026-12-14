import * as T from 'three'
import { prepareScene } from './renderer.js'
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

export function createEngine(
  canvas,
  { assetBase = './', textures = {}, embedded = {}, rendererOptions = {} } = {},
) {
  const renderer = new T.WebGLRenderer({
    canvas,
    powerPreference: 'high-performance',
    antialias: false,
    ...rendererOptions,
  })
  if (!renderer.extensions.has('EXT_color_buffer_float')) {
    renderer.dispose()
    throw Error('HDR requires floating-point WebGL 2 render targets.')
  }
  const acquire = textureLibrary()
  const volume = cloudVolume()
  let active,
    generation = 0,
    disposed = false
  async function load(description) {
    if (disposed) throw Error('Engine disposed')
    const world = sceneOptions(description)
    const serial = ++generation
    const url = (path) =>
      Object.hasOwn(embedded, path) ? embedded[path] : assetURL(path, world.assetBase ?? assetBase)
    const maps = { ...textures, ...world.textures }
    const stone = acquire(maps.stone && url(maps.stone), stoneNeutral)
    const bronze = acquire(maps.bronze && url(maps.bronze), metalNeutral)
    let layers, scene
    function release() {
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
      if (serial !== generation) {
        release()
        return null
      }
      if (extra) {
        const gl = renderer.getContext()
        layers = lightLayers(world, world.rendering.responses, extra, gl.getParameter(gl.MAX_3D_TEXTURE_SIZE))
        if (layers.atlas.image.depth > gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS))
          throw Error('Lighting layers exceed this GPU’s texture limits')
      }
      scene = prepareScene(renderer, world, rock, metal, atlas, grid, volume, layers)
    } catch (error) {
      release()
      throw error
    }
    active?.()
    active = release
    return scene
  }
  function dispose() {
    if (disposed) return
    disposed = true
    generation++
    active?.()
    active = null
    volume.dispose()
    renderer.dispose()
  }
  return { load, dispose }
}
