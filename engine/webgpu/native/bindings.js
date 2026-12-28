// Generate both the WGSL interface and the renderer binding plan from the
// same declaration. writeUniforms uses 16-byte slots, including for scalars.
const types = {
  mat4: 'mat4x4f', vec4: 'vec4f', vec3: 'vec3f', vec2: 'vec2f', float: 'f32', int: 'i32',
}
const images = {
  sampler2D: 'texture_2d<f32>', sampler2DShadow: 'texture_depth_2d',
  samplerCube: 'texture_cube<f32>', sampler3D: 'texture_3d<f32>', depth: 'texture_depth_2d',
}

export function bindings() {
  const members = [], resources = [], buffers = [], fields = [], textures = []
  let floats = 0, slot = 1
  function uniform(name, type, count) {
    // A scalar array also needs a 16-byte stride in uniform storage.
    // The writer puts each value in the first component of its slot.
    const value = count && type === 'float' ? 'vec4f' : types[type]
    if (!value || count && !['float', 'mat4', 'vec4', 'vec3'].includes(type)) throw Error('Unsupported uniform ' + name)
    const field = name === 'pass' ? 'mode' : name
    fields.push({ name, type, offset: floats, count: count ?? 1 })
    members.push(`  @align(16) ${field}: ${count ? `array<${value}, ${count}>` : value},`)
    floats += (type === 'mat4' ? 16 : 4) * (count ?? 1)
  }
  function texture(name, type = 'sampler2D', sampler = type !== 'depth') {
    textures.push({ name, type, slot, sampler })
    resources.push(`@group(0) @binding(${slot++}) var ${name}: ${images[type]};`)
    if (sampler) resources.push(`@group(0) @binding(${slot++}) var ${name}Sampler: ${
      type === 'sampler2DShadow' ? 'sampler_comparison' : 'sampler'};`)
  }
  function storage(name, type) {
    textures.push({ name, type: 'storage', slot, sampler: false })
    buffers.push(`@group(0) @binding(${slot++}) var<storage, read> ${name}: array<${type}>;`)
  }
  function program(mat, attributes, vertex, fragment) {
    const header = `struct Frame {\n${members.join('\n')}\n}\n@group(0) @binding(0) var<uniform> u: Frame;\n`
    return {
      native: mat.pass, state: mat.state, screen: mat.screen, fields, floats, attributes, textures,
      vs: (attributes.length ? header : '') + buffers.join('\n') + vertex,
      fs: header + resources.join('\n') + fragment,
    }
  }
  function fullscreen(mat, fragment) {
    // Targets use the same row order as the shared depth and HDR data.
    // Only the canvas flips to the browser's top-left presentation origin.
    const vertex = /* wgsl */ `
struct Surface {
  @builtin(position) clip: vec4f,
  @location(0) st: vec2f,
}
@vertex fn main(@builtin(vertex_index) i: u32) -> Surface {
  let uv = 2.0 * vec2f(f32(i & 1u), f32(i >> 1u));
  let p = 2.0 * uv - 1.0;
  return Surface(vec4f(p.x, ${mat.screen ? 'p.y' : '-p.y'}, .5, 1), uv);
}
`
    return { ...program(mat, [], vertex, fragment), vertices: 3 }
  }
  return { uniform, texture, storage, program, fullscreen }
}

// Keep the hash and polynomial shared. Both passes perturb the same world
// coordinates, so even a small change here can move a highlight to another pixel.
export const noise = /* wgsl */ `
fn hash(p: vec2f) -> f32 {
  let a = fract(p.xyx * vec3f(.1031, .1030, .0973));
  let b = a + dot(a, a.yzx + 33.33);
  return fract((b.x + b.y) * b.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let t = fract(p);
  let f = t * t * (3.0 - 2.0 * t);
  return mix(mix(hash(i), hash(i + vec2f(1, 0)), f.x),
             mix(hash(i + vec2f(0, 1)), hash(i + 1.0), f.x), f.y);
}
fn basis(m: mat4x4f) -> mat3x3f { return mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz); }
`
