import { programKey } from './programs.js'
import { copy, overlay } from './native/copies.js'
import { mesh } from './native/mesh.js'
import { reflections } from './native/reflections.js'
import { sky } from './native/sky.js'
import { atmosphere } from './native/atmosphere.js'
import { temporal, bloom, finish } from './native/post.js'
import { sprites } from './native/sprites.js'
import { volume } from './native/volume.js'
import { mist } from './native/mist.js'

const passes = {
  scene: mesh, glass: mesh, blend: mesh, panel: mesh, shadow: mesh,
  reflections, sky, air: atmosphere, clouds: atmosphere,
  copy, overlay, temporal, prefilter: bloom, bloom, finish, lens: finish, sprites, mist, volume,
}

// Strictly native. An unsupported scene must fail before presentation,
// so auto can start the original renderer with a clean canvas and world.
export function nativeShader(mat) {
  if (!Object.hasOwn(passes, mat.pass))
    throw Error('Unrecognized native WebGPU pass ' + (mat.pass ?? 'without a name'))
  return passes[mat.pass](mat)
}

export function nativePack(materials) {
  if (!materials.length) throw Error('Empty native WebGPU material list')
  const shaders = {}, skies = new Map()
  for (const mat of materials) {
    const key = programKey(mat)
    if (mat.pass === 'sky') {
      const signature = JSON.stringify([mat.skyWGSL, !!mat.horizonCache])
      if (skies.has(key) && skies.get(key) !== signature)
        throw Error('Conflicting WGSL atmospheres for the same GLSL sky')
      skies.set(key, signature)
    }
    shaders[key] ??= nativeShader(mat)
  }
  return shaders
}
