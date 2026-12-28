import { bindings } from './bindings.js'
import { skin, normalTransform } from './mesh.js'

// Work in the same camera and jitter space as the opaque depth buffer.
// All parts share a separate color + depth target, including replay skins.
export function copy(mat) {
  const { uniform, texture, program, storage } = bindings()
  const { stride, types = {} } = mat.profile
  const skinned = mat.defines.BONE_PALETTE
  const cutout = types.cutout != null
  uniform('projectionMatrix', 'mat4')
  uniform('modelViewMatrix', 'mat4')
  uniform('jitter', 'vec2')
  uniform('tint', 'vec3')
  if (skinned) {
    uniform('skinStart', 'int')
    storage('skinInfluences', 'mat2x4f')
    storage('skinMatrices', 'mat4x4f')
  }
  if (cutout) texture('cutoutMap')
  const layout = /* wgsl */ `
struct Surface {
  @builtin(position) clip: vec4f,
  @location(0) base: vec3f,
  @location(1) axis: vec3f,
  @location(2) eye: vec3f,
  @location(3) coord: vec2f,
  @location(4) @interpolate(flat) kind: u32,
}
`
  const vertex = /* wgsl */ `
${layout}
${skinned ? skin : normalTransform}
@vertex fn main(@builtin(vertex_index) index: u32, @location(0) position: vec3f, @location(1) normal: vec3f,
                @location(2) pigment: vec4f, @location(3) uv: vec2f) -> Surface {
  var p = position;
  var n = normal;
  ${skinned ? `if (index >= u32(u.skinStart)) {
    let pose = transform(index - u32(u.skinStart));
    p = (pose * vec4f(p, 1)).xyz;
    n = transformNormal(pose, n);
  }` : ''}
  let eye = u.modelViewMatrix * vec4f(p, 1);
  let clip = u.projectionMatrix * eye;
  let xy = clip.xy + u.jitter * clip.w;
  let kind = u32(pigment.w + .5)${stride ? ` % ${stride}u` : ''};
  return Surface(vec4f(xy.x, -xy.y, .5 * (clip.z + clip.w), clip.w), pigment.rgb,
                 transformNormal(u.modelViewMatrix, n), -eye.xyz, uv, kind);
}
`
  const fragment = /* wgsl */ `
${layout}
@fragment fn main(v: Surface) -> @location(0) vec4f {
  var albedo = v.base;
  ${cutout ? `let dx = dpdx(v.coord);
  let dy = dpdy(v.coord);
  if (v.kind == ${types.cutout}u) {
    let texel = textureSampleGrad(cutoutMap, cutoutMapSampler, v.coord, dx, dy);
    if (texel.a < .45) { discard; }
    albedo *= texel.rgb;
  }` : ''}
  let n = normalize(v.axis);
  let light = .48 + .52 * abs(dot(n, normalize(vec3f(.35, .65, .7))));
  let rim = pow(max(0.0, 1.0 - abs(dot(n, normalize(v.eye)))), 2.0);
  return vec4f(albedo * light * .84 + u.tint * (.16 + .94 * rim), 1);
}
`
  return program(mat, ['position', 'normal', 'pigment', 'uv'], vertex, fragment)
}

// The display has already been graded. Composite just the nearest visible
// copy surface, once, without contributing to reflections or temporal AA.
export function overlay(mat) {
  const { uniform, texture, fullscreen } = bindings()
  uniform('opacity', 'float')
  texture('image', 'sampler2D', false)
  texture('depth', 'depth')
  texture('sceneDepth', 'depth')
  return fullscreen(mat, /* wgsl */ `
@fragment fn main(@location(0) st: vec2f) -> @location(0) vec4f {
  let pixel = vec2i(st * vec2f(textureDimensions(depth)));
  let z = textureLoad(depth, pixel, 0);
  let at = vec2i(st * vec2f(textureDimensions(sceneDepth)));
  if (z >= 1.0 || z > textureLoad(sceneDepth, at, 0)) { discard; }
  let c = textureLoad(image, pixel, 0).rgb;
  let rgb = select(c * 12.92, pow(c, vec3f(.41666)) * 1.055 - .055, c > vec3f(.0031308));
  return vec4f(rgb, u.opacity);
}
`)
}
