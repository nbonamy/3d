import * as T from 'three'
import { prepareScene } from './renderer.js'
import { createCopies } from './render/copies.js'
import { basicScene } from './render/basic.js'
import { cloudVolume } from './sky.js'
import { assetURL, readBuffer, resolveAssets } from './assets.js'
import { lightLayers } from './layers.js'
import { sceneOptions, ambientSample } from './world.js'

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

// Maps can be shared by worlds. Release the previous world's references
// only when the incoming geometry and lighting have both loaded.
function textureLibrary() {
  const loader = new T.TextureLoader(),
    cache = new Map()
  function acquire(url, neutral, srgb = false, panorama = false) {
    const key = panorama ? `sky:${url}` : srgb ? `srgb:${url}` : (url ?? neutral)
    let entry = cache.get(key)
    if (!entry) {
      const ready = url
        ? loader.loadAsync(url)
        : Promise.resolve(new T.DataTexture(new Uint8Array(neutral), 1, 1))
      entry = {
        count: 0,
        ready: ready.then((map) => {
          if (srgb) map.colorSpace = T.SRGBColorSpace
          map.wrapS = T.RepeatWrapping
          map.wrapT = panorama ? T.ClampToEdgeWrapping : T.RepeatWrapping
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
      const error = new ShaderError(log.filter(Boolean).join('\n') || 'Shader link failed')
      error.customSurface = gl.getShaderSource(fragment)?.includes('#define CUSTOM_SURFACE')
      throw error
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
  async function loadHDR(world, serial, url, maps, waitForAssets) {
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
  async function load(description, { onProgress } = {}) {
    if (disposed) throw Error('Engine disposed')
    const world = sceneOptions(description)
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
    let scene
    try {
      const types = world.rendering?.materials?.types ?? {}
      if (types.cutout != null && !maps.cutout) throw Error('A cutout material requires textures.cutout')
      const requests = [...world.surfaces.maps]
      if (types.cutout != null) requests.push({ key: 'cutout', srgb: true })
      if (world.rendering?.sprites && maps.sprite) requests.push({ key: 'sprite' })
      if (world.sky && maps.sky) requests.push({ key: 'sky', srgb: true, panorama: true })
      const bindings = []
      for (const { key, uniform, mapDefine, srgb, panorama } of requests) {
        if (!Object.hasOwn(maps, key) || !maps[key]) {
          if (mapDefine) continue
          throw Error('Missing surface texture: ' + key)
        }
        const ref = acquire(url(maps[key]), null, srgb, panorama)
        refs.push(ref)
        bindings.push({ uniform, mapDefine, key })
      }
      async function waitForAssets(hdr = []) {
        const assets = [...refs.map((ref) => ref.ready), ...hdr]
        const values = await resolveAssets(
          assets,
          onProgress &&
            ((event) => {
              if (serial === generation) onProgress(event)
            }),
        )
        for (const [i, { uniform, mapDefine, key }] of bindings.entries()) {
          const value = values[i]
          if (uniform) {
            world.surfaces.uniforms[uniform] = { value }
            if (mapDefine) world.surfaces.defines[mapDefine] = 1
          } else world[key + 'Map'] = value
        }
        return values.slice(bindings.length)
      }
      if (basic) await waitForAssets()
      else scene = await loadHDR(world, serial, url, maps, waitForAssets)
      if (serial !== generation) {
        scene?.dispose()
        releaseMaps()
        return null
      }
      if (basic) {
        scene?.dispose()
        scene = basicScene(renderer, world)
      }
    } catch (error) {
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
    function disposeView() {
      copies?.dispose()
      scene.dispose()
      releaseMaps()
    }
    const view = { ...scene, render, setTranslucentCopies, dispose: disposeView }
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
      Object.assign(view, scene, { render, dispose: disposeView })
    }
    function render(time, still) {
      lastTime = time
      const gl = renderer.getContext()
      if (gl.isContextLost()) return
      scene.model.skinning?.update()
      // Retry HDR in basic mode, then drop only the failing extension.
      for (;;) {
        try {
          return scene.render(time, still, copies)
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
    active = {
      simplify,
      dispose: disposeView,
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
