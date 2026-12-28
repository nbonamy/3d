import { haze } from './haze.js'
import { bindings, noise } from './bindings.js'

const depth = /* wgsl */ `
fn viewDepth(z: f32) -> f32 {
  let m = u.inverseProjection;
  return 1.0 / (m[2].w * (2.0 * z - 1.0) + m[3].w);
}
fn viewPoint(uv: vec2f, z: f32) -> vec3f {
  let m = u.inverseProjection;
  return vec3f((uv * 2.0 - 1.0) * vec2f(m[0].x, m[1].y) + m[3].xy, -1.0) * z;
}
`

export function temporal(mat) {
  const { uniform, texture, fullscreen } = bindings()
  uniform('reprojection', 'mat4')
  uniform('inverseProjection', 'mat4')
  uniform('weight', 'float')
  uniform('still', 'int')
  texture('currentImage', 'sampler2D', false)
  texture('zBuffer', 'depth')
  texture('history')
  return fullscreen(mat, /* wgsl */ `
${depth}
fn peak(c: vec3f) -> f32 { return max(c.r, max(c.g, c.b)); }
fn compress(c: vec3f) -> vec3f { return c / (1.0 + peak(c)); }

@fragment fn main(@builtin(position) coord: vec4f, @location(0) st: vec2f) -> @location(0) vec4f {
  let at = vec2i(coord.xy);
  let current = textureLoad(currentImage, at, 0).rgb;
  let z = viewDepth(textureLoad(zBuffer, at, 0));
  if (u.weight == 0.0) { return vec4f(current, z); }
  if (u.still != 0) {
    return vec4f(mix(current, textureLoad(history, at, 0).rgb, u.weight), z);
  }
  let last = u.reprojection * vec4f(viewPoint(st, z), 1.0);
  let prev = last.xy / last.w * .5 + .5;
  if (last.w <= 0.0 || any(prev < vec2f(0)) || any(prev > vec2f(1))) { return vec4f(current, z); }
  let old = textureSampleLevel(history, historySampler, prev, 0);
  let center = compress(current);
  var lo = center;
  var hi = center;
  // Only the reprojected history needs filtering. The entire current
  // neighbourhood is aligned to the integer sample grid.
  let limit = vec2i(textureDimensions(currentImage)) - 1;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) { continue; }
      let pixel = clamp(at + vec2i(x, y), vec2i(0), limit);
      let c = compress(textureLoad(currentImage, pixel, 0).rgb);
      lo = min(lo, c);
      hi = max(hi, c);
    }
  }
  let prior = clamp(compress(old.rgb), lo, hi);
  let ratio = u.weight * mix(1.0, .33, smoothstep(.06, .5, abs(old.a - last.w)));
  let c = mix(center, prior, ratio);
  return vec4f(c / (1.0 - peak(c)), z);
}
`)
}

export function bloom(mat) {
  const { uniform, texture, fullscreen } = bindings()
  uniform('direction', 'vec2')
  texture('source')
  return fullscreen(mat, /* wgsl */ `
fn tap(st: vec2f, offset: f32) -> vec3f {
  let c = textureSampleLevel(source, sourceSampler, st + u.direction * offset, 0).rgb;
  ${mat.defines.PREFILTER
    ? 'return min(c, vec3f(24)) * smoothstep(.53, 2.15, max(c.r, max(c.g, c.b)));'
    : 'return c;'}
}

@fragment fn main(@location(0) st: vec2f) -> @location(0) vec4f {
  var sum = tap(st, 0.0) * .227027;
  sum += (tap(st, 1.384615) + tap(st, -1.384615)) * .316216;
  sum += (tap(st, 3.230769) + tap(st, -3.230769)) * .070270;
  return vec4f(sum, 1);
}
`)
}

// Both the main presentation and the refracted lens regions apply the
// same tone curve, grain, unblurred particles and three bloom scales.
const grade = /* wgsl */ `
${noise}
fn film(hdr: vec3f) -> vec3f {
  let x = max(hdr - .006, vec3f(0));
  let mapped = x * (2.25 * x + .08) / (x * (2.18 * x + .71) + .184);
  return pow(saturate(mapped), vec3f(1.0 / 2.2));
}
fn grade(surface: vec3f, st: vec2f, pixel: vec2f) -> vec3f {
  var hdr = surface + (.088 * textureSampleLevel(halo, haloSampler, st, 0).rgb +
                       .126 * textureSampleLevel(wide, wideSampler, st, 0).rgb +
                       .146 * textureSampleLevel(glow, glowSampler, st, 0).rgb);
  if (u.hasSpriteLayer != 0) {
    let layer = textureSampleLevel(spriteLayer, spriteLayerSampler, st, 0);
    hdr = hdr * (1.0 - layer.a) + layer.rgb;
  }
  let r = st * 2.0 - 1.0;
  let vignette = 1.0 - .205 * dot(r, r);
  var c = film(hdr * u.exposure * vignette);
  let shadows = 1.0 - smoothstep(.06, .51, dot(c, vec3f(.299, .587, .114)));
  c *= mix(vec3f(1), vec3f(.84, 1.03, 1.09), shadows);
  c = mix(c, vec3f(dot(c, vec3f(.24, .69, .07))), .058);
  let tail = 1.0 - c;
  c += vec3f(.007, .024, .032) * tail * tail * tail;
  return c + (hash(pixel) - .5) * .013;
}
`

const camera = /* wgsl */ `
${depth}
fn sampleBase(st: vec2f, size: vec2f) -> vec4f {
  var v = textureSampleLevel(base, baseSampler, st, 0);
  if (u.rawDepth != 0) {
    let at = clamp(vec2i(st * size), vec2i(0), vec2i(size) - 1);
    v.w = viewDepth(textureLoad(zBuffer, at, 0));
  }
  return v;
}

fn lens(st: vec2f, size: vec2f) -> vec3f {
  let center = sampleBase(st, size);
  if (u.shutter > 0.0 && textureSampleLevel(sceneImage, baseSampler, st, 0).a < 1.5) {
    let ray = u.inverseProjection * vec4f(st * 2.0 - 1.0, 1, 1);
    let p = ray.xyz * (center.w / -ray.z);
    let last = u.reprojection * vec4f(p, 1);
    var motion = (st - (.5 + .5 * last.xy / max(.01, last.w))) * u.shutter;
    motion *= min(1.0, .032 / max(.0001, length(motion)));
    if (last.w > 0.0 && length(motion * size) > 1.0) {
      var sum = center.rgb;
      var total = 1.0;
      for (var i = 1; i <= 8; i++) {
        let t = f32(i) / 9.0 - .5;
        let tap = sampleBase(st + t * motion, size);
        let edge = abs(tap.w - center.w) / max(.1, center.w);
        let w = (1.0 - abs(t)) * (1.0 - smoothstep(.04, .18, edge));
        sum += tap.rgb * w;
        total += w;
      }
      return sum / total;
    }
  }
  let aperture = u.apertureScale * (1.0 - smoothstep(5.0, 8.5, u.focus));
  let radius = min(.007, .027 * abs(1.0 / max(.1, center.w) - 1.0 / u.focus)) * aperture;
  if (radius * size.y < .55) { return center.rgb; }
  var offset = vec2f(.208, .118);
  var c = center.rgb;
  var count = 1.0;
  for (var i = 0; i < 16; i++) {
    let delta = radius * offset * sqrt(f32(i) + 1.0) * vec2f(size.y / size.x, 1);
    let tap = sampleBase(st + delta, size);
    let w = smoothstep(-1.0, -.1, tap.w - center.w);
    c += tap.rgb * w;
    count += w;
    offset = mat2x2f(-.7374, .67549, -.67549, -.7374) * offset;
  }
  return c / count;
}

@fragment fn main(@builtin(position) coord: vec4f, @location(0) st: vec2f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(base));
  // Grain belongs to the output, while depth belongs to the scaled scene.
  let pixel = vec2f(coord.x, u.viewport.y - coord.y);
  var surface = lens(st, size);
  if (u.directHaze != 0) {
    let z = textureLoad(zBuffer, vec2i(st * size), 0);
    if (z < 1.0) { surface = distanceHaze(surface, viewPoint(st, viewDepth(z))); }
  }
  return vec4f(grade(surface, st, pixel), 1);
}
`

const dropVertex = /* wgsl */ `
struct Drop {
  @builtin(position) clip: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) shape: vec4f,
}
@vertex fn main(@location(0) position: vec3f, @location(1) bounds: vec4f, @location(2) strength: f32) -> Drop {
  let local = position.xy * 2.0;
  let radius = .5 * bounds.z * vec2f(bounds.w * u.screenRatio, 1);
  let clip = vec4f(2.0 * (bounds.xy + local * radius) - 1.0, .5, 1);
  return Drop(clip, local, vec4f(bounds.z, bounds.w, strength, u.screenRatio));
}
`

const dropFragment = /* wgsl */ `
@fragment fn main(@builtin(position) coord: vec4f, @location(0) local: vec2f,
                  @location(1) @interpolate(flat) drop: vec4f) -> @location(0) vec4f {
  let r2 = dot(local, local);
  let edge = max(.065, fwidth(r2));
  if (r2 >= 1.0) { discard; }
  let pixel = vec2f(coord.x, u.viewport.y - coord.y);
  let st = pixel / u.viewport;
  let slope = local / vec2f(drop.y, 1);
  let normal = normalize(vec3f(slope, sqrt(1.0 - r2)));
  let ray = refract(vec3f(0, 0, -1), normal, 1.0 / 1.333);
  let offset = ray.xy * vec2f(drop.w, 1) * min(.32, drop.x * 5.0);
  let uv = saturate(st + offset);
  var hdr = textureSampleLevel(base, baseSampler, uv, 0).rgb * .5;
  hdr += .25 * (textureSampleLevel(base, baseSampler, uv + .026 * offset, 0).rgb +
                textureSampleLevel(base, baseSampler, uv - .026 * offset, 0).rgb);
  let rim = pow(1.0 - normal.z, 3.0);
  let sky = textureSampleLevel(base, baseSampler, saturate(st + vec2f(0, .35)), 0).rgb;
  let glint = pow(max(0.0, dot(normal, normalize(vec3f(-.46, .65, .6)))), 75.0);
  hdr = mix(hdr, sky, .62 * rim) + (.08 + sky) * glint * 1.7;
  return vec4f(grade(hdr, uv, pixel), drop.z * (1.0 - smoothstep(1.0 - edge, 1.0, r2)));
}
`

export function finish(mat) {
  const { uniform, texture, program, fullscreen } = bindings()
  for (const name of ['base', 'halo', 'wide', 'glow', 'spriteLayer']) texture(name)
  uniform('hasSpriteLayer', 'int')
  uniform('exposure', 'float')
  uniform('viewport', 'vec2')
  if (mat.pass === 'lens') {
    uniform('screenRatio', 'float')
    return program(mat, ['position', 'bounds', 'strength'], dropVertex, grade + dropFragment)
  }
  uniform('rawDepth', 'int')
  uniform('directHaze', 'int')
  uniform('inverseProjection', 'mat4')
  uniform('reprojection', 'mat4')
  uniform('toWorld', 'mat4')
  for (const name of ['sun', 'sunlight', 'haze']) uniform(name, 'vec3')
  for (const name of ['focus', 'shutter', 'apertureScale', 'hazeDensity', 'sunGlow']) uniform(name, 'float')
  texture('sceneImage', 'sampler2D', false)
  texture('zBuffer', 'depth')
  return fullscreen(mat, grade + haze(mat, uniform) + camera)
}
