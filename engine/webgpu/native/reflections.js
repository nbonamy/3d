import { haze } from './haze.js'
import { resolveVolume } from './volume.js'
import { resolveMist } from './mist.js'
import { bindings, noise } from './bindings.js'

// A single triangle covers the offscreen target in its native row order.
// Position.xy is the center of the pixel in both the depth and HDR textures.
const triangle = /* wgsl */ `
@vertex fn main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32(i & 1u), f32(i >> 1u));
  return vec4f(4.0 * p.x - 1.0, 1.0 - 4.0 * p.y, 0.5, 1.0);
}
`

// Issue four independent depth reads before testing them, so the GPU can
// overlap their latency. The first crossing still wins, in ray order. Keep
// refinement and highlight filtering out of the divergent search loop.
const taps = [0, 1, 2, 3]
const march = /* wgsl */ `
  var t = .055;
  var prev = 0.0;
  var found = false;
  for (var i = 0; i < 48 && t < u.reflectionDistance; i += 4) {
    let a0 = t;
${taps.map(i => `    let a${i + 1} = min(a${i} * 1.14 + .055, u.reflectionDistance);
    let q${i} = origin + step * a${i + 1};
    let uv${i} = q${i}.xy / q${i}.z * .5 + .5;
    let at${i} = clamp(vec2i(uv${i} * size), vec2i(0), vec2i(size) - 1);
    let d${i} = q${i}.z - linearDepth(at${i});`).join('\n')}
${taps.map(i => `    if (q${i}.z <= u.clipRange.x || any(uv${i} < vec2f(0)) || any(uv${i} >= vec2f(1))) { break; }
    if (d${i} > .015 && textureLoad(sceneImage, at${i}, 0).a >= 0.0) {
      t = a${i + 1};
      prev = a${i};
      found = d${i} <= t - prev + .38;
      break;
    }`).join('\n')}
    t = a4;
  }
  if (!found) { return image.rgb; }`

export function reflections(mat) {
  const d = mat.defines
  if (!d.NO_VOLUME && !mat.mist && !mat.volume) throw Error('Unsupported native reflection volume')
  for (const [key, active] of Object.entries(d))
    if (active && !['NO_VOLUME', 'SCREEN_REFLECTIONS', 'SCATTER_HIGHLIGHTS', 'HEIGHT_HAZE'].includes(key))
      throw Error('Unsupported native reflection feature ' + key)
  const { uniform, texture, program } = bindings()
  for (const name of ['inverseProjection', 'sceneProjection', 'toWorld']) uniform(name, 'mat4')
  for (const name of ['sun', 'sunlight', 'haze']) uniform(name, 'vec3')
  for (const name of ['frame', 'aoRotation', 'aoStrength', 'reflectionDistance', 'reflectionRipple',
    'hazeDensity', 'sunGlow']) uniform(name, 'float')
  uniform('clipRange', 'vec2')
  texture('zBuffer', 'depth')
  texture('sceneImage', 'sampler2D', !!d.SCREEN_REFLECTIONS)
  if (mat.mist || mat.volume) {
    if (mat.volume) {
      uniform('gridLo', 'vec3')
      uniform('gridHi', 'vec3')
    }
    for (const name of ['fogRange', 'fogDensity', 'shafts']) uniform(name, 'float')
    texture('fogImage', 'sampler2D', !!mat.volume)
  }
  const fragment = /* wgsl */ `
${noise}
${haze(mat, uniform)}
${mat.mist ? resolveMist : mat.volume ? resolveVolume : ''}
fn viewPosition(uv: vec2f, depth: f32) -> vec3f {
  let m = u.inverseProjection;
  let z = 1.0 / (m[2].w * (2.0 * depth - 1.0) + m[3].w);
  let ray = (uv * 2.0 - 1.0) * vec2f(m[0].x, m[1].y) + m[3].xy;
  return vec3f(ray, -1.0) * z;
}

fn occlusion(pixel: vec2f, uv: vec2f, size: vec2f, p: vec3f, n: vec3f) -> f32 {
  let theta = fract(hash(pixel) + u.frame * u.aoRotation) * 6.283;
  var dir = vec2f(cos(theta), sin(theta));
  let radius = vec2f(size.y / size.x, 1.0) * .38 / max(.5, -p.z);
  var sum = 0.0;
  for (var i = 1; i <= 12; i++) {
    let xy = uv + dir * (f32(i) / 12.0) * radius;
    let sampleAt = clamp(vec2i(xy * size), vec2i(0), vec2i(size) - 1);
    let delta = viewPosition(xy, textureLoad(zBuffer, sampleAt, 0)) - p;
    let r = length(delta);
    sum += max(0.0, (dot(n, delta) - .009) / (r + .0001)) * (1.0 - smoothstep(.05, .54, r));
    dir = mat2x2f(-.7374, .67549, -.67549, -.7374) * dir;
  }
  return clamp(1.0 - sum * .158 * u.aoStrength, .37, 1.0);
}

${d.SCREEN_REFLECTIONS ? `fn linearDepth(pixel: vec2i) -> f32 {
  let d = textureLoad(zBuffer, pixel, 0);
  return u.clipRange.x * u.clipRange.y / (u.clipRange.y - d * (u.clipRange.y - u.clipRange.x));
}

fn scatter(uv: vec2f, atHit: vec3f, slope: vec2f, rough: f32, grain: f32, reach: f32) -> vec3f {
  let blur = slope * (.008 + .06 * rough) * min(1.0, u.reflectionRipple) * min(1.0, reach * 4.0);
  var light = atHit * .4;
  for (var k = 1; k <= 3; k++) {
    let offset = blur * (f32(k) / 3.0);
    light += .1 * (textureSampleLevel(sceneImage, sceneImageSampler, uv + offset, 0).rgb +
                   textureSampleLevel(sceneImage, sceneImageSampler, uv - offset, 0).rgb);
  }
  ${d.SCATTER_HIGHLIGHTS ? `let streak = slope * (.018 + .14 * rough) * min(1.0, reach * 5.0);
  var highlights = vec3f(0);
  for (var k = -4; k <= 4; k++) {
    let t = (f32(k) + grain) * .25;
    let tap = textureSampleLevel(sceneImage, sceneImageSampler, uv + streak * t, 0).rgb;
    highlights += max(tap - .85, vec3f(0)) * (1.0 - abs(t) * .75);
  }
  light += highlights * (.08 + .24 * rough);` : ''}
  return light;
}

fn reflected(p: vec3f, normal: vec3f, image: vec4f, size: vec2f) -> vec3f {
  let world = (u.toWorld * vec4f(p, 1)).xyz;
  let axis = abs(basis(u.toWorld) * normal);
  let plane = select(select(world.xy, world.zy, axis.x > axis.z), world.xz, axis.y >= max(axis.x, axis.z));
  let film = -image.a;
  let rough = 1.0 - smoothstep(.2, .82, film);
  let ripple = vec2f(noise(plane * 23.0), noise(plane * 37.0)) - .5;
  ${d.SCATTER_HIGHLIGHTS ? `let grain = noise(plane * 92.0) - .5;
  let tilt = vec2f(ripple.x * .59, ripple.y + grain * .87) * ((.034 + .21 * rough) * u.reflectionRipple);`
    : `let grain = 0.0;
  let tilt = ripple * ((.018 + .12 * rough) * u.reflectionRipple);`}
  let n = normalize(normal + vec3f(tilt, 0));
  let eye = normalize(p);
  let origin = (u.sceneProjection * vec4f(p, 1)).xyw;
  let step = (u.sceneProjection * vec4f(reflect(eye, n), 0)).xyw;
${march}
  for (var j = 0; j < 5; j++) {
    let mid = (prev + t) * .5;
    let probe = origin + step * mid;
    let xy = probe.xy / probe.z * .5 + .5;
    if (probe.z > linearDepth(vec2i(xy * size))) { t = mid; }
    else { prev = mid; }
  }
  let hit = origin + step * t;
  let xy = hit.xy / hit.z * .5 + .5;
  let sample = textureSampleLevel(sceneImage, sceneImageSampler, xy, 0);
  if (sample.a < 0.0) { return image.rgb; }
  let light = scatter(xy, sample.rgb, n.xy, rough, grain, t / max(1.0, -p.z));
  let edge = min(xy, 1.0 - xy);
  let fade = smoothstep(0.0, .065, min(edge.x, edge.y)) *
             (1.0 - smoothstep(8.0 / 23.0, 1.0, t / u.reflectionDistance));
  let grazing = pow(1.0 - saturate(abs(dot(eye, n))), 5.0);
  return mix(image.rgb, light, mix(film, sqrt(film), grazing) * fade);
}
` : ''}

@fragment fn main(@builtin(position) coord: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(coord.xy);
  let size = vec2f(textureDimensions(zBuffer));
  let uv = coord.xy / size;
  let z = textureLoad(zBuffer, pixel, 0);
  let p = viewPosition(uv, z);
  let n = normalize(cross(dpdx(p), dpdy(p)));
  let image = textureLoad(sceneImage, pixel, 0);
  if (z >= 1.0) { return vec4f(${mat.mist ? 'inAir(image.rgb, uv, u.fogRange)' : mat.volume ? 'volumeAt(image.rgb, uv, p)' : 'image.rgb'}, -p.z); }
  var surface = image.rgb;
  ${d.SCREEN_REFLECTIONS ? `if (image.a < 0.0 && -p.z < max(60.0, 2.0 * u.reflectionDistance)) {
    surface = reflected(p, n, image, size);
  }` : ''}
  if (u.aoStrength > 0.0) { surface *= occlusion(coord.xy, uv, size, p, n); }
  surface = distanceHaze(surface, p);
  ${mat.mist ? 'surface = inAir(surface, uv, length(p));' : mat.volume ? 'surface = volumeAt(surface, uv, p);' : ''}
  return vec4f(surface, -p.z);
}
`
  return { ...program(mat, [], triangle, fragment), vertices: 3 }
}
