import * as T from 'three'
import { prepareScene } from './renderer.js'
import { cloudVolume } from './sky.js'

export { Walker } from './walk.js'
export { Footsteps } from './ripples.js'

// Viewer pages live one level below the gallery. The offline build supplies data URLs.
function asset(path) {
  return path.startsWith('/') ? '..' + path : path
}

async function readBuffer(path, compressed) {
  const response = await fetch(asset(path))
  if (!response.ok) throw Error('Light data unavailable (' + response.status + ')')
  if (!compressed) return response.arrayBuffer()
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

// One WebGL context and one set of material maps per viewer. Scene resources
// are replaced only after the incoming geometry and lighting are both ready.
export function createEngine(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false })
  if (!renderer.extensions.has('EXT_color_buffer_float'))
    throw Error('HDR requires floating-point WebGL 2 render targets.')

  const loader = new T.TextureLoader()
  async function texture(path) {
    const map = await loader.loadAsync(asset(path))
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.anisotropy = 4
    return map
  }
  const stone = texture('/stone.jpg')
  const bronze = texture('/bronze.jpg')
  const volume = cloudVolume()
  let active,
    generation = 0
  async function load(world) {
    const serial = ++generation
    const resources = await Promise.all([
      stone,
      bronze,
      readBuffer(world.assets.irradiance, true),
      readBuffer(world.assets.probes, false),
    ])
    if (serial !== generation) return null
    const next = prepareScene(renderer, world, ...resources, volume)
    active?.dispose()
    active = next
    return next
  }
  function dispose() {
    generation++
    active?.dispose()
    active = null
    volume.dispose()
    for (const map of [stone, bronze])
      map.then(
        (texture) => texture.dispose(),
        () => {},
      )
    renderer.dispose()
  }
  return { load, dispose }
}
