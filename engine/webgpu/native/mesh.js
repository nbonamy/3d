import { bindings } from './bindings.js'
import { forward, coverage } from './surface.js'

const supported = new Set([
  'NO_SHADOWS', 'NO_ENVIRONMENT_REFLECTIONS', 'SUN_MASK', 'HEIGHT_HAZE', 'OBJECT_DETAIL', 'SCATTER_HIGHLIGHTS',
  'CLIFF_MAP', 'ASPHALT_MAP', 'SNOW_MAP', 'ICE_MAP', 'LIGHTMAP', 'LAMP_COUNT', 'HAS_TINTED_GLASS', 'HAS_BEVEL',
  'SECTION_TRANSFORM', 'SECONDARY_CLIP', 'FINISHES', 'HAS_CUTOUT', 'SPOTLIGHTS',
  'HAS_SPIN', 'BONE_PALETTE', 'RIGID_PALETTE', 'DEPTH_ONLY', 'GLASS_PASS', 'SOLID_BATCH', 'BLENDED_SURFACE', 'BLEND_PASS',
])
const finishes = new Set([
  'cliff', 'snow', 'ice', 'wetAsphalt', 'roadPaint', 'clearcoat', 'metallicPaint',
  'cutout', 'steel', 'tintedGlass', 'led', 'rug', 'damask',
])

function checkProfile({ profile, defines }) {
  const { unsupported = [], types = {}, surfaces = [], asphalt } = profile
  const errors = [...unsupported]
  for (const [name, value] of Object.entries(defines))
    if (value && !name.startsWith('MAT_') && !supported.has(name)) errors.push(name)
  for (const name of Object.keys(types)) if (!finishes.has(name)) errors.push(name)
  if ((types.wetAsphalt != null || types.roadPaint != null) && !asphalt) errors.push('wet finish without asphalt')
  for (const { projection = 'uv' } of surfaces) if (!['uv', 'xz', 'triplanar'].includes(projection)) errors.push(projection)
  if (errors.length) throw Error('Unsupported native scene features: ' + errors.join(', '))
}

const skinMatrices = /* wgsl */ `
fn transform(i: u32) -> mat4x4f {
  let influence = skinInfluences[i];
  let ids = vec4u(influence[0]);
  let w = influence[1];
  var m = skinMatrices[ids.x] * w.x;
  if (w.y > 0.0) { m += skinMatrices[ids.y] * w.y; }
  if (w.z > 0.0) { m += skinMatrices[ids.z] * w.z; }
  if (w.w > 0.0) { m += skinMatrices[ids.w] * w.w; }
  return m;
}
`
export const normalTransform = /* wgsl */ `
fn transformNormal(m: mat4x4f, normal: vec3f) -> vec3f {
  let a = m[0].xyz;
  let b = m[1].xyz;
  let c = m[2].xyz;
  let cofactor = mat3x3f(cross(b, c), cross(c, a), cross(a, b));
  let n = cofactor * normal;
  if (dot(n, n) <= 1e-14) { return normal; }
  return normalize(n) * select(1.0, -1.0, dot(a, cofactor[0]) < 0.0);
}
`

export const skin = skinMatrices + normalTransform

const glassFragment = reflections => /* wgsl */ `
@fragment fn main(v: Vertex) -> @location(0) vec4f {
  let view = normalize(u.cameraPosition - v.p);
  let normal = normalize(v.n);
  let edge = pow(1.0 - abs(dot(view, normal)), 4.0);
  ${reflections ? `let env = textureSampleLevel(radiance, radianceSampler, reflect(-view, normal), .65).rgb;
  let reflection = .11 + .82 * edge;
  let alpha = mix(u.opacity, 1.0, reflection);
  let color = v.tint * u.opacity * (1.0 - reflection) + env * reflection;
  return vec4f(color / alpha, alpha);` : 'return vec4f(v.tint, mix(u.opacity, .72, edge));'}
}
`

// Receivers reuse the exact same transform as the base mesh. Both the
// depth-only and camera feed pipelines can omit normals and cofactors.
export function mesh(mat) {
  checkProfile(mat)
  const { types = {}, stride, surfaces = [] } = mat.profile
  const blended = surfaces.filter(s => s.alphaMode === 'blend').map(s => s.id)
  const { BONE_PALETTE: skinned, RIGID_PALETTE: rigid, OBJECT_DETAIL: detail } = mat.defines
  const spin = mat.defines.HAS_SPIN
  const shadow = mat.pass === 'shadow', glass = mat.pass === 'glass'
  const panel = mat.pass === 'panel', blend = mat.pass === 'blend'
  const solid = mat.pass === 'solid', alpha = mat.pass === 'cutout'
  const scene = solid || blend || mat.pass === 'scene'
  const cutout = types.cutout != null && !blend && !panel
  const normal = !shadow && !panel
  const plan = bindings()
  const { storage, uniform, texture, program } = plan
  uniform('projectionMatrix', 'mat4')
  uniform('viewMatrix', 'mat4')
  if (skinned) {
    uniform('skinStart', 'int')
    storage('skinInfluences', 'mat2x4f')
    storage('skinMatrices', 'mat4x4f')
  }
  if (rigid) storage('rigidMatrices', 'mat4x4f')
  const attributes = [], inputs = [], outputs = [], assignments = []
  function input(name, type) {
    inputs.push(`@location(${attributes.length}) ${name}: ${type}`)
    attributes.push(name)
  }
  function varying(name, type, value) {
    const flat = type === 'u32' ? '@interpolate(flat) ' : ''
    outputs.push(`  @location(${outputs.length}) ${flat}${name}: ${type},`)
    assignments.push(`  v.${name} = ${value};`)
  }
  input('position', 'vec3f')
  if (spin) {
    input('spin', 'vec4f')
    if (!scene) uniform('time', 'float')
    uniform('spinCenter', 'vec3')
  }
  if (!panel) input('pigment', 'vec4f')
  if (normal) {
    input('normal', 'vec3f')
    varying('p', 'vec3f', 'world')
    varying('n', 'vec3f', 'axis')
    varying('tint', 'vec3f', 'pigment.rgb')
    if (!alpha) {
      uniform('cameraPosition', 'vec3')
      if (!mat.defines.NO_ENVIRONMENT_REFLECTIONS) texture('radiance', 'samplerCube')
    }
  }
  if (scene || alpha || panel || (shadow && cutout)) {
    input('uv', 'vec2f')
    if (!alpha && !panel) varying('kind', 'u32', 'kind')
    varying('uv', 'vec2f', 'uv')
    if (cutout && !solid) texture('cutoutMap')
  }
  const atlas = scene || (alpha && mat.defines.LIGHTMAP)
  if (atlas || panel || rigid) input('lm', 'vec2f')
  if (atlas) varying('atlas', 'vec2f', 'lm')
  if (panel) varying('motion', 'f32', 'lm.y')
  if (scene) {
    if (mat.defines.HAS_BEVEL) {
      input('edge', 'vec2f')
      varying('dimensions', 'vec2f', 'edge')
    }
    if (skinned) {
      varying('localP', 'vec3f', rigid ? 'localP' : 'position')
      varying('localN', 'vec3f', rigid ? 'localN' : 'normal')
    }
    if (detail) {
      input('restPosition', 'vec3f')
      varying('rest', 'vec3f', 'restPosition')
    }
  }
  const layout = /* wgsl */ `
struct Vertex {
  @builtin(position) clip: vec4f,
${outputs.join('\n')}
}
`
  // The opaque streams exclude both transparent layers. GPU compaction
  // combines the latter in one stream, then each shader selects its IDs.
  const transparent = types.tintedGlass == null ? blended : [types.tintedGlass, ...blended]
  if (shadow && mat.profile.nonCasters) transparent.push(...mat.profile.nonCasters)
  const only = glass ? [types.tintedGlass] : blend ? blended : null
  const reject = panel || solid || alpha ? '' : only
    ? only.map(id => `kind != ${id}u`).join(' && ')
    : transparent.map(id => `kind == ${id}u`).join(' || ')
  const vertex = /* wgsl */ `
${layout}
${skinned ? skin : ''}
@vertex fn main(@builtin(vertex_index) index: u32, ${inputs.join(',\n  ')}) -> Vertex {
  var v: Vertex;
  ${panel ? '' : `let kind = u32(pigment.w + .5)${stride ? ` % ${stride}u` : ''};`}
  ${!reject ? '' : `if (${reject}) {
    v.clip = vec4f(2, -2, 1.5, 1);
    return v;
  }`}
  var world = position;
  ${normal ? 'var axis = normal;' : ''}
  ${rigid ? `if (lm.y < -2.5) {
    let m = rigidMatrices[u32(-lm.y - 3.0)];
    let point = m * vec4f(world, 1);
    world = point.xyz / point.w;
    ${normal ? `axis = (m * vec4f(axis, 0)).xyz;
    if (dot(axis, axis) > 0.0) { axis = normalize(axis); }` : ''}
  }` : ''}
  ${rigid && skinned && scene ? 'let localP = world; let localN = axis;' : ''}
  ${skinned ? `if (index >= u32(u.skinStart)) {
    let pose = transform(index - u32(u.skinStart));
    world = (pose * vec4f(position, 1)).xyz;
    ${normal ? 'axis = transformNormal(pose, normal);' : ''}
  }` : ''}
  ${spin ? `if (spin.w != 0.0) {
    let c = cos(spin.w * u.time);
    let s = sin(spin.w * u.time);
    let a = spin.xyz;
    let p = world - u.spinCenter;
    world = u.spinCenter + p * c + cross(a, p) * s + a * dot(a, p) * (1.0 - c);
    ${normal ? 'axis = axis * c + cross(a, axis) * s + a * dot(a, axis) * (1.0 - c);' : ''}
  }` : ''}
${assignments.join('\n')}
  let clip = u.projectionMatrix * u.viewMatrix * vec4f(world, 1);
  v.clip = vec4f(clip.x, -clip.y, .5 * (clip.z + clip.w), clip.w);
  return v;
}
`
  let fragment
  if (shadow) {
    fragment = /* wgsl */ `
@fragment fn main(v: Vertex) {
  ${cutout ? `if (v.kind == ${types.cutout}u && textureSample(cutoutMap, cutoutMapSampler, v.uv).a < .45) { discard; }` : ''}
}
`
  } else if (panel) {
    texture('cameraImage')
    fragment = /* wgsl */ `
@fragment fn main(v: Vertex) -> @location(0) vec4f {
  let rgb = textureSample(cameraImage, cameraImageSampler, v.uv).rgb;
  return vec4f(rgb, select(1.0, 2.0, v.motion < -1.5));
}
`
  } else if (glass) {
    uniform('opacity', 'float')
    fragment = glassFragment(!mat.defines.NO_ENVIRONMENT_REFLECTIONS)
  } else fragment = alpha ? coverage(mat, plan) : forward(mat, plan)
  const shader = program(mat, attributes, vertex, layout + fragment)
  // Materials are constant per primitive. Derivatives for surface relief
  // and mip selection are taken within the primitive's helper quad.
  shader.fs = 'diagnostic(off, derivative_uniformity);\n' + shader.fs
  // Cube captures retain their exclusion volume. In the main view a
  // separate alpha-tested draw keeps discard out of the solid pipeline.
  if (mat.pass === 'scene' && cutout && !mat.profile.custom) {
    shader.partition = { stride, alpha: types.cutout, glass: types.tintedGlass }
    if (blended.length) shader.partition.blended = blended
    shader.layers = [
      mesh({ ...mat, pass: 'solid', defines: { ...mat.defines, SOLID_BATCH: 1 } }),
      mesh({ ...mat, pass: 'cutout' }),
    ]
  }
  return shader
}
