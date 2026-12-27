import * as T from 'three'
import { sections } from './sections.js'
import { materialDefines, sceneryDefines, surfaceCode } from './surfaces.js'
import { lightingCode } from './lights.js'
import { weatherCode } from './weather.js'
import { indexOf } from './regions.js'
import base from '../shaders/common.glsl.js'
import water from '../shaders/surface.glsl.js'
import vertex from '../shaders/stone.vert.js'
import mesh from '../shaders/mesh.glsl.js'
import fragment from '../shaders/stone.frag.js'
import textile from '../shaders/textile.glsl.js'
import glazing from '../shaders/glazing.glsl.js'
import emission from '../shaders/emission.glsl.js'
import scenery from '../shaders/scenery.glsl.js'
import precipitationVertex from '../shaders/precipitation.vert.js'
import precipitationFragment from '../shaders/precipitation.frag.js'
import weather from '../shaders/weather.glsl.js'
import responses from '../shaders/responses.glsl.js'
import dustVertex from '../shaders/motes.vert.js'
import dustFragment from '../shaders/motes.frag.js'

const prop = (value) => ({ value })
const shared = `
uniform float dayLight,weatherTime,leafCover;
uniform vec4 conditions;
uniform vec3 horizon;
`
const surfaces = `
uniform float contactStrength,activeMirror;
uniform sampler2D contacts,planarImage;
uniform vec4 contactUV;
#if CIRCUITS > 0
uniform float circuitPower[CIRCUITS];
#endif
`
const baked = `
vec3 indirectLight(vec3 p,vec2 uv){
  return uv.x<0.?decodeGI(probe(p)):decodeGI(texture(lightmap,uv));
}`
// Without a bake both lookups return the same sky visibility. Leave
// the lightmap and probe texture units free for material and skin data.
const unbaked = `
uniform float skyVisibility;
vec3 indirectLight(vec3 p,vec2 uv){
  return skyTint*skyVisibility;
}`

// Match the lamp indices even in mixed arrays. A negative inner cosine
// selects the original omnidirectional or downward fixture.
function spotlights(lights) {
  const directions = [],
    limits = []
  const cosine = (degrees) => Math.cos((degrees * Math.PI) / 180)
  for (const { spot } of lights) {
    if (spot == null) {
      directions.push(new T.Vector3())
      limits.push(new T.Vector4(0, -1, 0, -1))
      continue
    }
    const { direction = [0, 0, -1], inner = 8, outer = 22, range } = spot
    const axis = direction?.isVector3 ? direction.clone() : new T.Vector3().fromArray(direction ?? [])
    if (!Number.isFinite(axis.lengthSq()) || !axis.lengthSq())
      throw RangeError('Spotlight direction must be a nonzero vector')
    if (![inner, outer].every(Number.isFinite) || inner < 0 || outer <= inner || outer > 90)
      throw RangeError('Spotlight angles require 0 <= inner < outer <= 90 degrees')
    if (
      range != null &&
      (!Array.isArray(range) ||
        range.length !== 2 ||
        !range.every(Number.isFinite) ||
        range[0] < 0 ||
        range[0] >= range[1])
    )
      throw RangeError('Spotlight range must be two increasing distances in metres')
    directions.push(axis.normalize())
    limits.push(
      new T.Vector4(cosine(outer), cosine(inner), range ? range[0] ** 2 : 0, range ? range[1] ** 2 : -1),
    )
  }
  return { fixtureDirection: prop(directions), fixtureSpot: prop(limits) }
}

// Assemble each pass from explicit modules. The depth, reflection and main
// passes share the same vertex transform, geometry and material bindings.
export function programs(world, lamps, layers, contacts) {
  const r = world.rendering ?? {}

  const { colors = [], seasons = [] } = r.responses ?? {}
  const circuitCount = r.lighting?.circuits ?? colors.length
  if (!Number.isSafeInteger(circuitCount) || circuitCount < 0 || (layers && circuitCount !== colors.length))
    throw RangeError('Circuit count must match baked response colors')
  if (r.lighting?.primary?.circuit != null) indexOf(r.lighting.primary.circuit, circuitCount)
  const parts = sections(r.sections)
  const air = weatherCode(r.weather)
  const filters = lightingCode(r.lighting, circuitCount)
  const details = surfaceCode(r, circuitCount)
  const common = (r.tintBounce ? '#define TINT_BOUNCE\n' : '') +
    (r.shadow === false ? '#define NO_SHADOWS\n' : '') +
    (r.environmentReflections === false ? '#define NO_ENVIRONMENT_REFLECTIONS\n' : '') + base + '\n'
  const useWeather = !!r.weather?.particles
  const defines = {
    ...world.surfaces.defines,
    LAMP_COUNT: lamps.length,
    CIRCUITS: circuitCount,
    LIGHT_BANKS: seasons.length + Math.ceil(circuitCount / 4),
    SUN_LAYERS: seasons.length,
  }
  if (r.materials?.types?.tintedGlass != null) defines.HAS_TINTED_GLASS = 1
  if (world.water) defines.HAS_WATER = 1
  if (r.shadow?.secondarySamples === 1) defines.SINGLE_SECONDARY_SHADOW = 1
  if (r.sections) defines.SECTION_TRANSFORM = 1
  if (world.water || (r.environmentReflections !== false && world.environment.exclude > 0))
    defines.SECONDARY_CLIP = 1
  if (r.sections?.overview?.levels?.some((level) => level.opening)) defines.FLOOR_OPENINGS = 1
  if (r.materials?.types?.mesh != null) defines.MESH_CUTOUT = 1
  if (r.sections?.scenery?.length) Object.assign(defines, { SCENERY: 1 }, sceneryDefines(r.scenery?.types))
  if (r.weather) defines.WEATHER = 1
  if (r.materials) Object.assign(defines, { FINISHES: 1 }, materialDefines(r.materials.types))
  const lights = r.lighting?.fixtures?.lights ?? lamps.map(() => ({}))
  if (lights.length !== lamps.length) throw RangeError('Fixture count must match the lamp positions')
  if (lights.some(({ spot }) => spot != null)) defines.SPOTLIGHTS = 1
  const fixtureGroup = lights.map(({ room = -1, circuit = -1, band = -1 }) => {
    if (circuit !== -1) indexOf(circuit, circuitCount)
    return new T.Vector3(circuit, room, band)
  })
  const fixtureColor = lights.map(({ color = [1, 1, 1], cone = 0 }) => new T.Vector4(...color, cone))
  const uniforms = {
    ...world.surfaces.uniforms,
    motionBlur: prop(r.motionBlur ?? 0),
    hemisphere: prop(r.hemisphere ?? 0),
    cutoutMap: prop(world.cutoutMap),
    groundTransform: prop(new T.Matrix4()),
    ledIntensity: prop(1),
    conditions: prop(new T.Vector4()),
    dayLight: prop(1),
    weatherTime: prop(0),
    leafCover: prop(1),
    horizon: prop(new T.Vector3(...world.lighting.skyTint)),
    floorIndex: prop(1),
    clockAngles: prop(new T.Vector2()),
    shadowPass: prop(false),
    aoRotation: prop(r.occlusion?.temporal ? 0.61803399 : 0),
    aoStrength: prop(r.occlusion?.strength ?? 1),
    activeMirror: prop(0),
    planarImage: prop(null),
    contacts: prop(contacts?.texture ?? null),
    contactUV: prop(contacts?.uv ?? new T.Vector4()),
    contactStrength: prop(r.lighting?.contactStrength ?? 1),
    ...(defines.SPOTLIGHTS ? spotlights(lights) : {}),
    fixtureGroup: prop(fixtureGroup),
    fixtureColor: prop(fixtureColor),
    circuitPower: prop(new Float32Array(circuitCount).fill(1)),
    circuitColor: prop(colors.map((c) => new T.Vector3(...c))),
    responseAtlas: prop(layers?.atlas),
    responseGrid: prop(layers?.grid),
    seasonKeys: prop(new T.Vector3()),
    sunWeights: prop(new T.Vector4(1, 0, 0, 0)),
  }
  const code = [
    common,
    shared,
    parts.shared,
    parts.fragment,
    mesh,
    surfaces,
    textile,
    air.surfaces,
    layers ? responses : world.assets.irradiance ? baked : unbaked,
    filters,
    details,
    world.surfaces.shader,
    r.materials && emission(r.materials),
    r.materials && glazing(r.materials),
    r.weather && weather,
    defines.SCENERY && scenery,
    world.surfaces.custom && '#define SURFACE_HDR',
    world.surfaces.custom,
    fragment,
  ]
  return {
    common,
    uniforms,
    defines,
    depth: defines.HAS_CUTOUT
      ? parts.shared +
        `
      flat in float materialCode;
      in vec2 coord;
      uniform sampler2D cutoutMap;
      out vec4 frag;
      void main(){
        if(materialOf(materialCode)==MAT_CUTOUT && texture(cutoutMap,coord).a<.45)discard;
        frag=vec4(1.);
      }`
      : 'out vec4 frag; void main(){frag=vec4(1.);}',
    vertex: [water, r.sections ? parts.vertex : parts.shared, vertex].join('\n'),
    fragment: code.filter(Boolean).join('\n'),
    atmosphere: world.sky ?? shared + parts.shared + parts.sky,
    dustVertex:
      common + (useWeather ? shared + parts.shared + air.particles + precipitationVertex : dustVertex),
    dustFragment: useWeather ? precipitationFragment : dustFragment,
  }
}
