import { bindings, noise } from './bindings.js'
import { decodeGI } from './light.js'

// The standard bounded volume shares the unbaked scene's one sky sample.
// Clip once to its world bounds before walking the directional shadow map.
const interval = /* wgsl */ `
fn fogInterval(origin: vec3f, dir: vec3f, extent: f32) -> vec2f {
  let inv = 1.0 / select(vec3f(1e-6), dir, abs(dir) > vec3f(1e-6));
  let a = (u.gridLo - origin) * inv;
  let b = (u.gridHi - origin) * inv;
  let lo = min(a, b);
  let hi = max(a, b);
  let start = max(0.0, max(lo.x, max(lo.y, lo.z)));
  let end = min(extent, min(hi.x, min(hi.y, hi.z)));
  return vec2f(start, max(0.0, end - start));
}
`

export function volume(mat) {
  const { uniform, texture, fullscreen } = bindings()
  const shadow = !mat.defines.NO_SHADOWS
  for (const name of ['toWorld', 'inverseProjection']) uniform(name, 'mat4')
  for (const name of ['gridLo', 'gridHi', 'sunlight', 'sun', 'eye', 'core', 'bulb', 'skyTint']) uniform(name, 'vec3')
  const baked = mat.defines.LIGHTMAP
  for (const name of [baked ? 'bounce' : 'skyVisibility', 'fogRange', 'fogDensity', 'frame']) uniform(name, 'float')
  if (baked) texture('grid', 'sampler3D')
  uniform('steps', 'int')
  texture('zBuffer', 'depth')
  if (shadow) {
    uniform('lightMatrix', 'mat4')
    texture('shadowAtlas', 'sampler2DShadow')
  }
  return fullscreen(mat, /* wgsl */ `
${noise}
${interval}
${baked ? decodeGI : ''}
@fragment fn main(@builtin(position) coord: vec4f, @location(0) st: vec2f) -> @location(0) vec4f {
  let z = textureLoad(zBuffer, vec2i(st * vec2f(textureDimensions(zBuffer))), 0);
  let clip = u.inverseProjection * vec4f(st * 2.0 - 1.0, z * 2.0 - 1.0, 1);
  let world = basis(u.toWorld) * clip.xyz;
  let ray = normalize(world);
  let distance = min(u.fogRange, length(world) / max(1e-6, clip.w));
  let segment = fogInterval(u.eye, ray, distance);
  if (segment.y <= .0001) { return vec4f(0, 0, 0, distance); }
  var count = u.steps;
  ${mat.defines.ADAPTIVE_VOLUME ? `let fraction = segment.y / max(.0001, min(u.fogRange, length(u.gridHi - u.gridLo)));
  count = i32(ceil(f32(u.steps) * clamp(fraction, .25, 1.0)));` : ''}
  let spacing = segment.y / f32(count);
  let start = segment.x + fract(hash(coord.xy) + u.frame * .61803398875) * spacing;
  let p = u.eye + ray * start;
  let step = ray * spacing;
  var delta = u.core - p;
  ${shadow ? `var shadow = (u.lightMatrix * vec4f(p, 1)).xyz * .5 + .5;
  let shift = basis(u.lightMatrix) * step * .5;` : ''}
  let decay = exp(-spacing * .038);
  var attenuation = exp(-start * .038) * spacing * .0125 * u.fogDensity;
  let phase = .36 + .11 / pow(max(.05, 1.3 - 1.1 * dot(ray, u.sun)), 1.5);
  let direct = u.sunlight * phase * .89;
  ${baked ? `let size = vec3f(textureDimensions(grid));
  let scale = (size - 1.0) / size / (u.gridHi - u.gridLo);
  var uv = (p - u.gridLo) * scale + .5 / size;
  let stepUV = step * scale;` : 'let sky = u.skyTint * u.skyVisibility * .86;'}
  var scatter = vec3f(0);
  for (var i = 0; i < count; i++) {
    let light = ${shadow ? 'textureSampleCompareLevel(shadowAtlas, shadowAtlasSampler, shadow.xy, shadow.z)' : '1.0'};
    ${baked ? `let sky = decodeGI(textureSampleLevel(grid, gridSampler, uv, 0.0)) * .86;
    uv += stepUV;` : ''}
    scatter += (light * direct + sky + u.bulb / (dot(delta, delta) + .08) * .65) * attenuation;
    attenuation *= decay;
    ${shadow ? 'shadow += shift;' : ''}
    delta -= step;
  }
  return vec4f(scatter, distance);
}
`)
}

export const resolveVolume = /* wgsl */ `
${interval}
fn volumeAt(surface: vec3f, uv: vec2f, p: vec3f) -> vec3f {
  if (u.shafts <= 0.0 || u.fogDensity <= 0.0) { return surface; }
  let distance = min(u.fogRange, length(p));
  let inv = 1.0 / vec2f(textureDimensions(fogImage));
  var fog = vec3f(0);
  var norm = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let d = vec2f(f32(x), f32(y));
      let tap = textureSampleLevel(fogImage, fogImageSampler, uv + d * inv, 0);
      let w = exp(-abs(tap.a - distance) * 1.7 - .57 * dot(d, d));
      fog += tap.rgb * w;
      norm += w;
    }
  }
  if (norm > .00001) { fog /= norm; }
  else { fog = textureSampleLevel(fogImage, fogImageSampler, uv, 0).rgb; }
  let ray = normalize(basis(u.toWorld) * p);
  let path = fogInterval(u.toWorld[3].xyz, ray, distance).y;
  return surface * exp(-path * .018 * u.shafts * u.fogDensity) + fog * u.shafts;
}
`
