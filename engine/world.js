import { PerspectiveCamera, Vector3 } from 'three'

export function sceneCamera({ fov = 43, near = 0.075, far = 85 } = {}) {
  return new PerspectiveCamera(fov, 1, near, far)
}

function vec(value) {
  return value?.isVector3 ? value.clone() : new Vector3(...value)
}

// Normalize the public scene description without mutating data shared by
// the editor, a pending load or a second canvas.
export function sceneOptions(world) {
  if (typeof world?.build !== 'function') throw TypeError('A scene must supply build()')
  const focus = vec(world.focus ?? [0, 0, 0])
  const lighting = {
    sunlight: [1.1, 1, 0.86],
    skyTint: [0.62, 0.72, 0.91],
    shadowCenter: focus.toArray(),
    shadowRadius: 12,
    background: [0.04, 0.06, 0.08],
    fog: 0,
    exposure: 1,
    ...world.lighting,
  }
  lighting.sun = vec(lighting.sun ?? [0.4, 0.85, 0.3])
  if (!lighting.sun.lengthSq()) throw RangeError('Sun direction must be nonzero')
  lighting.sun.normalize()
  lighting.core = vec(lighting.core ?? focus)
  lighting.lamps = (lighting.lamps ?? []).map(vec)
  const environment = { exclude: 0, ...world.environment, center: vec(world.environment?.center ?? focus) }
  const assets = world.assets ?? {}
  const { irradiance, probes, relight } = assets
  const baked = !!irradiance
  if (baked !== !!probes || (baked && (!world.atlasSize || !world.probes)))
    throw Error('Supply irradiance, probes, atlasSize and probe bounds together')
  if (world.rendering?.responses && (!baked || !relight))
    throw Error('Lighting responses require a base bake and a relight asset')
  const { near = 0.075, far = 85, fov = 43 } = world.rendering?.camera ?? {}
  if (!(near > 0 && far > near && fov > 0 && fov < 180)) throw RangeError('Invalid camera frustum')
  const r = lighting.shadowRadius
  if (!(r > 0)) throw RangeError('Expected positive shadow radius')
  const grid = baked
    ? world.probes
    : {
        lo: focus.clone().addScalar(-r).toArray(),
        hi: focus.clone().addScalar(r).toArray(),
        dims: [1, 1, 1],
      }
  return {
    ...world,
    focus,
    lighting,
    environment,
    assets,
    probes: grid,
    atlasSize: baked ? world.atlasSize : 1,
  }
}

// Without a bake, static and movable geometry receive the same uniform sky
// visibility. Direct lights, dynamic shadows and reflections still run.
export function ambientSample(visibility = 0.4) {
  if (!(visibility >= 0 && visibility <= 1)) throw RangeError('Sky visibility must be in [0, 1]')
  return new Uint8Array([0, 0, 0, Math.round(visibility * 255)]).buffer
}
