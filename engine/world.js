import { surfacePlan } from './render/mapped.js'
import { PerspectiveCamera, Vector2, Vector3, Vector4 } from 'three'

export function sceneCamera({ fov = 43, near = 0.075, far = 85 } = {}) {
  return new PerspectiveCamera(fov, 1, near, far)
}

function vec(value) {
  return value?.isVector3 ? value.clone() : new Vector3(...value)
}

// Basic and HDR share the same world coordinates, texture lifetime and uniforms.
function outdoorLighting({ sunMask, haze } = {}, { maps, uniforms, defines }) {
  if (sunMask != null) {
    const { origin, size, strength = 1 } = sunMask
    const pair = (v) => v?.length === 2 && Number.isFinite(v[0]) && Number.isFinite(v[1])
    if (!pair(origin) || !pair(size) || size[0] <= 0 || size[1] <= 0 ||
        !Number.isFinite(strength) || strength < 0 || strength > 1)
      throw RangeError('Invalid sun mask origin, size or strength')
    if (strength > 0) {
      maps.push({ key: 'sunMask', uniform: 'sunMaskMap', field: true })
      defines.SUN_MASK = 1
      uniforms.sunMaskBounds = { value: new Vector4(origin[0], origin[1], 1 / size[0], 1 / size[1]) }
      uniforms.sunMaskStrength = { value: strength }
    }
  }
  if (haze?.height != null) {
    const { base, falloff } = haze.height
    if (!Number.isFinite(base) || !Number.isFinite(falloff) || falloff <= 0)
      throw RangeError('Invalid haze height base or falloff')
    defines.HEIGHT_HAZE = 1
    uniforms.hazeHeight = { value: new Vector2(base, 1 / falloff) }
  }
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
  const { renderScale = 1, occlusion, reflections, volumetrics, shadow } = world.rendering ?? {}
  if (!Number.isFinite(renderScale) || renderScale <= 0 || renderScale > 1)
    throw RangeError('Render scale must be in (0, 1]')
  for (const effect of [occlusion, reflections])
    if (effect?.scale != null && ![0.5, 1].includes(effect.scale)) throw RangeError('Effect scale must be 0.5 or 1')
  if (volumetrics?.steps != null && (!Number.isSafeInteger(volumetrics.steps) || volumetrics.steps < 1))
    throw RangeError('Expected a positive volumetric step count')
  if (shadow?.secondarySamples != null && ![1, 9].includes(shadow.secondarySamples))
    throw RangeError('Secondary shadows require 1 or 9 samples')
  const { glassOpacity = 0.45, motionBlur = 0 } = world.rendering ?? {}
  if (!Number.isFinite(glassOpacity) || glassOpacity < 0 || glassOpacity > 1)
    throw RangeError('Glass opacity must be in [0, 1]')
  if (!Number.isFinite(motionBlur) || motionBlur < 0 || motionBlur > 1)
    throw RangeError('Motion blur must be in [0, 1]')
  const { distance = 23, ripple = 1 } = world.rendering?.reflections ?? {}
  if (!Number.isFinite(distance) || distance <= 0 || !Number.isFinite(ripple) || ripple < 0)
    throw RangeError('Invalid reflection distance or ripple scale')
  const sunGlow = world.rendering?.haze?.sunGlow ?? 0
  if (!Number.isFinite(sunGlow) || sunGlow < 0) throw RangeError('Invalid haze sun glow')
  const hemisphere = world.rendering?.hemisphere ?? 0
  if (!Number.isFinite(hemisphere) || hemisphere < 0 || hemisphere > 1)
    throw RangeError('Hemisphere strength must be in [0, 1]')
  const r = lighting.shadowRadius
  if (!(r > 0)) throw RangeError('Expected positive shadow radius')
  const grid = baked
    ? world.probes
    : {
        lo: focus.clone().addScalar(-r).toArray(),
        hi: focus.clone().addScalar(r).toArray(),
        dims: [1, 1, 1],
      }
  const surfaces = surfacePlan(world.rendering)
  const { cameraFeed, materials, sections } = world.rendering ?? {}
  if (cameraFeed) {
    const { material, resolution, fps = 20 } = cameraFeed
    const { cutout, mesh, tintedGlass } = materials?.types ?? {}
    if (
      !Number.isSafeInteger(material) || material < 0 || material >= (sections?.stride ?? Infinity) ||
      [cutout, mesh, tintedGlass].includes(material) || surfaces.blended.has(material)
    )
      throw RangeError('Expected an opaque camera feed material ID')
    const pixels = (n) => Number.isSafeInteger(n) && n > 0
    if (resolution !== undefined && (
      !Array.isArray(resolution) || resolution.length !== 2 || !pixels(resolution[0]) || !pixels(resolution[1])
    ))
      throw RangeError('Invalid camera feed resolution')
    if (!Number.isFinite(fps) || fps <= 0) throw RangeError('Invalid camera feed frame rate')
  }
  outdoorLighting(world.rendering, surfaces)
  return {
    ...world,
    surfaces,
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
