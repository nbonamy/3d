import * as T from 'three'
import { resolveAssets } from '../assets.js'

// Maps can be shared by worlds. Release the previous world's references
// only when the incoming geometry and lighting have both loaded.
export function textureLibrary() {
  const loader = new T.TextureLoader(),
    cache = new Map()
  function acquire(url, neutral, { srgb, panorama, field } = {}) {
    const key = field ? `field:${url}` : panorama ? `sky:${url}` : srgb ? `srgb:${url}` : (url ?? neutral)
    let entry = cache.get(key)
    if (!entry) {
      const ready = url
        ? loader.loadAsync(url)
        : Promise.resolve(new T.DataTexture(new Uint8Array(neutral), 1, 1))
      entry = {
        count: 0,
        ready: ready.then((map) => {
          if (srgb) map.colorSpace = T.SRGBColorSpace
          if (field) {
            // Bounded linear data, with the first image row at the minimum Z.
            map.flipY = false
            map.format = T.RedFormat
          } else {
            map.wrapS = T.RepeatWrapping
            map.wrapT = panorama ? T.ClampToEdgeWrapping : T.RepeatWrapping
            map.anisotropy = 4
          }
          map.needsUpdate = true
          entry.map = map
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
  function resetMaps() {
    // Keep decoded images and pending requests, release context-local handles.
    for (const entry of cache.values()) entry.map?.dispose()
  }
  return { acquire, resetMaps }
}
export const stoneNeutral = [195, 195, 195, 255],
  metalNeutral = [124, 87, 60, 255]

export function surfaceMaps(world, maps, acquire, url, refs) {
  const types = world.rendering?.materials?.types ?? {}
  if (types.cutout != null && !maps.cutout) throw Error('A cutout material requires textures.cutout')
  const requests = [...world.surfaces.maps]
  if (types.cutout != null) requests.push({ key: 'cutout', srgb: true })
  if (world.rendering?.sprites && maps.sprite) requests.push({ key: 'sprite' })
  if (world.sky && maps.sky) requests.push({ key: 'sky', srgb: true, panorama: true })
  const bindings = []
  for (const request of requests) {
    const { key, uniform, mapDefine } = request
    if (!Object.hasOwn(maps, key) || !maps[key]) {
      if (mapDefine) continue
      throw Error('Missing surface texture: ' + key)
    }
    const ref = acquire(url(maps[key]), null, request)
    refs.push(ref)
    bindings.push({ uniform, mapDefine, key })
  }
  return async (hdr = [], onProgress) => {
    const assets = [...refs.map((ref) => ref.ready), ...hdr]
    const values = await resolveAssets(assets, onProgress)
    for (const [i, { uniform, mapDefine, key }] of bindings.entries()) {
      const value = values[i]
      if (uniform) {
        world.surfaces.uniforms[uniform] = { value }
        if (mapDefine) world.surfaces.defines[mapDefine] = 1
      } else world[key + 'Map'] = value
    }
    return values.slice(bindings.length)
  }
}
