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
import finishes from '../shaders/finishes.glsl.js'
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
const simple = `
vec3 indirectLight(vec3 p,vec2 uv){
  return uv.x<0.?decodeGI(probe(p)):decodeGI(texture(lightmap,uv));
}`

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
  const common = (r.tintBounce ? '#define TINT_BOUNCE\n' : '') + base + '\n'
  const useWeather = !!r.weather?.particles
  const defines = {
    LAMP_COUNT: lamps.length,
    CIRCUITS: circuitCount,
    LIGHT_BANKS: seasons.length + Math.ceil(circuitCount / 4),
    SUN_LAYERS: seasons.length,
  }
  if (world.water) defines.HAS_WATER = 1
  if (r.sections) defines.SECTION_TRANSFORM = 1
  if (r.sections?.scenery?.length) Object.assign(defines, { SCENERY: 1 }, sceneryDefines(r.scenery?.types))
  if (r.weather) defines.WEATHER = 1
  if (r.materials) Object.assign(defines, { FINISHES: 1 }, materialDefines(r.materials.types))
  const lights = r.lighting?.fixtures?.lights ?? lamps.map(() => ({}))
  if (lights.length !== lamps.length) throw RangeError('Fixture count must match the lamp positions')
  const fixtureGroup = lights.map(({ room = -1, circuit = -1, band = -1 }) => {
    if (circuit !== -1) indexOf(circuit, circuitCount)
    return new T.Vector3(circuit, room, band)
  })
  const fixtureColor = lights.map(({ color = [1, 1, 1], cone = 0 }) => new T.Vector4(...color, cone))
  const uniforms = {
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
    layers ? responses : simple,
    filters,
    details,
    r.materials && finishes,
    r.materials && emission,
    r.materials && glazing,
    r.weather && weather,
    defines.SCENERY && scenery,
    fragment,
  ]
  return {
    common,
    uniforms,
    defines,
    vertex: [water, r.sections ? parts.vertex : '', vertex].join('\n'),
    fragment: code.filter(Boolean).join('\n'),
    atmosphere: world.sky ?? shared + parts.shared + parts.sky,
    dustVertex:
      common + (useWeather ? shared + parts.shared + air.particles + precipitationVertex : dustVertex),
    dustFragment: useWeather ? precipitationFragment : dustFragment,
  }
}
