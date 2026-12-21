import { Matrix4 } from 'three'
import { surfaceLayers } from './detail.js'
import detail from '../shaders/detail.glsl.js'
import { scalar as f } from './regions.js'
import { addTerrainPresets } from '../materials/terrain.js'
import projectionCode from '../shaders/projection.glsl.js'
import finishes from '../shaders/finishes.glsl.js'

// Keep the application's uniform objects live across frames and renderer changes.
function customSurface(shader, uniforms) {
  if (shader == null) return ''
  const { fragment, uniforms: bindings = {} } = shader
  if (typeof fragment !== 'string' || !fragment.trim()) throw TypeError('Expected surface fragment source')
  if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings))
    throw TypeError('Expected a surface uniform dictionary')
  for (const [name, binding] of Object.entries(bindings)) {
    if (!/^u[A-Za-z0-9_]+$/.test(name) || !binding || !Object.hasOwn(binding, 'value'))
      throw TypeError('Invalid surface uniform: ' + name)
    uniforms[name] = binding
  }
  return '#define CUSTOM_SURFACE\n' + fragment
}

// Resolve one palette per world. Texture keys are application data and never
// become GLSL identifiers. Share samplers across materials using the same map.
export function surfacePlan(rendering = {}) {
  const { materials = {}, groundShadows = [] } = rendering
  const { types = {}, surfaces = [], leds = [] } = materials
  const plan = { uniforms: {}, defines: {}, maps: [], helpers: [], cases: [] }
  addTerrainPresets(plan, rendering)
  const ids = new Set(Object.values(types))
  const slots = new Map()
  const unit = (x) => Number.isFinite(x) && x >= 0 && x <= 1
  if (!Array.isArray(leds)) throw TypeError('Expected an LED material array')
  for (const id of leds) {
    if (!Number.isSafeInteger(id) || id < 0 || ids.has(id))
      throw RangeError('Invalid or duplicate LED material ID')
    ids.add(id)
  }
  if (leds.length) plan.uniforms.ledIntensities = { value: new Float32Array(leds.length).fill(1) }
  if (!Array.isArray(groundShadows)) throw TypeError('Expected a ground shadow array')
  for (const shadow of groundShadows) {
    const size = shadow?.size
    if (
      size?.length !== 2 ||
      !Array.from(size).every((x) => Number.isFinite(x) && x > 0) ||
      !unit(shadow.opacity ?? 0.8)
    )
      throw RangeError('Invalid ground shadow size or opacity')
  }
  if (groundShadows.length) plan.uniforms.groundTransforms = { value: groundShadows.map(() => new Matrix4()) }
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
      emission = 0,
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
      !unit(reflection) ||
      !Number.isFinite(emission) ||
      emission < 0
    )
      throw RangeError('Invalid surface parameters')
    let texel = 'vec4(1.)'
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
        texel = `triplanar(${map},P/${f(tileSize)},projectionWeights())`
      } else {
        const uv = projection === 'xz' ? 'P.xz' : 'coord'
        texel = `texture(${map},${uv}/${f(tileSize)})`
      }
    }
    plan.reflections ||= reflection > 0
    plan.cases.push(`if(kind==${f(id)}){
        vec4 texel=${texel};
        diffuse=mat.rgb*texel.rgb;
        ${emission ? `emitted=diffuse*texel.a*${f(emission)};` : ''}
        n=normalize(N)*(gl_FrontFacing?1.:-1.);
        ${relief ? `n=bump(n,${f(relief)}*dot(texel.rgb,vec3(.2126,.7152,.0722)));` : ''}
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
    custom: customSurface(rendering.materials?.shader, uniforms),
    shader: rendering.materials
      ? [...plan.helpers, finishes(plan.cases.join('\n')), detail(rules)].join('\n')
      : '',
  }
}
