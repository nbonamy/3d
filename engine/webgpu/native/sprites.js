import { bindings } from './bindings.js'

export function sprites(mat) {
  const { SHARP_SPRITES: sharp, SPRITE_MAP: textured } = mat.defines
  const { uniform, texture, program } = bindings()
  uniform('modelViewMatrix', 'mat4')
  uniform('projectionMatrix', 'mat4')
  if (sharp) {
    uniform('jitter', 'vec2')
    texture('opaqueDepth', 'depth')
  }
  if (textured) texture('spriteMap')
  const vertex = /* wgsl */ `
struct Sprite {
  @builtin(position) clip: vec4f,
  @location(0) tint: vec3f,
  @location(1) particle: vec4f,
}

@vertex fn main(@location(0) position: vec3f, @location(1) uv: vec2f, @location(2) tint: vec3f,
                @location(3) centerSize: vec4f, @location(4) appearance: vec4f) -> Sprite {
  let p = u.modelViewMatrix * vec4f(centerSize.xyz, 1);
  let c = cos(appearance.z);
  let s = sin(appearance.z);
  let offset = mat2x2f(c, s, -s, c) * (position.xy * vec2f(appearance.y, 1) * centerSize.w);
  let clip = u.projectionMatrix * vec4f(p.xy + offset, p.zw);
  let xy = clip.xy${sharp ? ' + u.jitter * clip.w' : ''};
  let screen = vec4f(xy.x, -xy.y, .5 * (clip.z + clip.w), clip.w);
  return Sprite(screen, tint, vec4f(uv, appearance.x, appearance.w));
}
`
  const fragment = /* wgsl */ `
@fragment fn main(@builtin(position) coord: vec4f, @location(0) tint: vec3f,
                  @location(1) particle: vec4f) -> @location(0) vec4f {
  ${textured ? 'let dx = dpdx(particle.xy); let dy = dpdy(particle.xy);' : ''}
  ${sharp ? 'if (coord.z > textureLoad(opaqueDepth, vec2i(coord.xy), 0)) { discard; }' : ''}
  let p = particle.xy * 2.0 - 1.0;
  let falloff = max(0.0, 1.0 - dot(p, p));
  var a = falloff * falloff;
  ${textured ? `if (particle.w > .5) {
    a = textureSampleGrad(spriteMap, spriteMapSampler, particle.xy, dx, dy).a;
  }` : ''}
  return vec4f(tint, particle.z * a);
}
`
  return program(mat, ['position', 'uv', 'particleColor', 'centerSize', 'appearance'], vertex, fragment)
}
