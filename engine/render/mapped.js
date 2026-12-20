import { surfaceLayers } from './detail.js'
import detail from '../shaders/detail.glsl.js'
import { scalar as f } from './regions.js'
import { addTerrainPresets } from '../materials/terrain.js'
import projectionCode from '../shaders/projection.glsl.js'
import finishes from '../shaders/finishes.glsl.js'

// Resolve one palette per world. Texture keys are application data and never
// become GLSL identifiers. Share samplers across materials using the same map.
export function surfacePlan(rendering = {}) {
  const { materials: { types = {}, surfaces = [] } = {} } = rendering
  const plan = { uniforms: {}, defines: {}, maps: [], helpers: [], cases: [] }
  addTerrainPresets(plan, rendering)
  const ids = new Set(Object.values(types))
  const slots = new Map()
  const unit = (x) => Number.isFinite(x) && x >= 0 && x <= 1
  if (!Array.isArray(surfaces)) throw TypeError('Expected a surface array')
  for (const surface of surfaces) {
    const {
      id,
      texture,
      projection = 'uv',
      tileSize = 1,
      relief = 0,
      roughness = 0.65,
      reflection = 0,
    } = surface
    if (!Number.isSafeInteger(id) || id < 0 || ids.has(id))
      throw RangeError('Invalid or duplicate surface ID')
    ids.add(id)
    if (!['uv', 'xz', 'triplanar'].includes(projection)) throw RangeError('Invalid surface projection')
    if (
      !Number.isFinite(tileSize) ||
      tileSize <= 0 ||
      !Number.isFinite(relief) ||
      relief < 0 ||
      !unit(roughness) ||
      !unit(reflection)
    )
      throw RangeError('Invalid surface parameters')
    let tint = 'vec3(1.)'
    if (texture != null) {
      if (typeof texture !== 'string' || !texture) throw TypeError('Expected a surface texture key')
      if (!slots.has(texture)) {
        const uniform = 'surfaceMap' + slots.size
        slots.set(texture, uniform)
        plan.maps.push({ key: texture, uniform, srgb: true })
        plan.helpers.push('uniform sampler2D ' + uniform + ';')
      }
      const map = slots.get(texture)
      if (projection === 'triplanar') {
        plan.triplanar = true
        tint = `triplanar(${map},P/${f(tileSize)},projectionWeights())`
      } else {
        const uv = projection === 'xz' ? 'P.xz' : 'coord'
        tint = `texture(${map},${uv}/${f(tileSize)}).rgb`
      }
    }
    plan.reflections ||= reflection > 0
    plan.cases.push(`if(kind==${f(id)}){
        vec3 tint=${tint};
        diffuse=mat.rgb*tint;
        n=normalize(N)*(gl_FrontFacing?1.:-1.);
        ${relief ? `n=bump(n,${f(relief)}*dot(tint,vec3(.2126,.7152,.0722)));` : ''}
        rough=${f(roughness)};
        f0=vec3(.04);
        reflection=${f(reflection)};
        return;
    }`)
  }
  const rules = surfaceLayers(plan, rendering.materials?.layers)
  const scatter = rendering.reflections?.scatter ?? plan.scatter
  if (typeof scatter !== 'boolean') throw TypeError('Expected boolean reflections.scatter')
  if (plan.reflections && scatter) plan.defines.SCATTER_HIGHLIGHTS = 1
  if (plan.triplanar) plan.helpers.unshift(projectionCode)
  const { maps, uniforms, defines, reflections } = plan
  return {
    maps,
    uniforms,
    defines,
    reflections,
    shader: rendering.materials
      ? [...plan.helpers, finishes(plan.cases.join('\n')), detail(rules)].join('\n')
      : '',
  }
}
