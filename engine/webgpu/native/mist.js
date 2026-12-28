import { bindings, noise } from './bindings.js'

// Outdoor single scattering. Integrate the moving shadow map along the
// view ray. Local lights use a separate quadrature over the portion of the
// ray inside their range, so small cones do not flicker between sun taps.
const fixtures = ({ count, spots }) => /* wgsl */ `
fn localLight(ray: vec3f, distance: f32) -> vec3f {
  var sum = vec3f(0);
  for (var i = 0; i < ${count}; i++) {
    let tint = u.fixtureColor[i];
    if (dot(tint.rgb, tint.rgb) == 0.0 || u.fixtureGroup[i].y >= 0.0) { continue; }
    let to = u.lamps[i] - u.eye;
    let along = dot(to, ray);
    let offset = to - ray * along;
    ${spots ? `let spot = u.fixtureSpot[i];
    let reach = select(u.lampRange, spot.zw, spot.w > 0.0);` : 'let reach = u.lampRange;'}
    let chord = reach.y - dot(offset, offset);
    if (chord <= 0.0) { continue; }
    let halfLength = sqrt(chord);
    var a = max(0.0, along - halfLength);
    var b = min(distance, along + halfLength);
    if (b <= a) { continue; }
    ${spots ? `let axis = u.fixtureDirection[i];
    if (spot.y >= 0.0) {
      // Intersect the positive nappe of the outer cone. Sampling the
      // whole range sphere can miss a nearby narrow beam completely.
      let origin = dot(to, axis);
      let slope = dot(ray, axis);
      if (max(a * slope, b * slope) <= origin) { continue; }
      if (slope > .0001) { a = max(a, origin / slope); }
      if (slope < -.0001) { b = min(b, origin / slope); }
      let outer = spot.x * spot.x;
      let qa = slope * slope - outer;
      let qb = along * outer - origin * slope;
      let qc = origin * origin - outer * dot(to, to);
      let disc = qb * qb - qa * qc;
      if (abs(qa) < .00001) {
        if (qb > .00001) { a = max(a, -.5 * qc / qb); }
        if (qb < -.00001) { b = min(b, -.5 * qc / qb); }
      } else if (disc > 0.0) {
        let r = sqrt(disc);
        if (qa < 0.0 || slope > 0.0) { a = max(a, (-qb + r) / qa); }
        if (qa < 0.0 || slope < 0.0) { b = min(b, (-qb - r) / qa); }
      } else if (qa < 0.0) { continue; }
      if (b <= a) { continue; }
    }` : ''}
    let step = (b - a) * .25;
    var integral = 0.0;
    for (var j = 0; j < 4; j++) {
      let d = a + (f32(j) + .5) * step;
      let v = ray * d - to;
      let r2 = max(.001, dot(v, v));
      let emission = v * inverseSqrt(r2);
      var cone = mix(1.0, smoothstep(-.04, .65, -emission.y), tint.a);
      ${spots ? `if (spot.y >= 0.0) { cone = smoothstep(spot.x, spot.y, dot(emission, axis)); }` : ''}
      let phase = .21 + .79 * pow(max(0.0, -dot(ray, emission)), 4.0);
      integral += cone * phase * (1.0 - smoothstep(reach.x, reach.y, r2)) / (r2 + 1.5);
    }
    // Sample the existing tileable cloud field in world space. Only the
    // medium moves with the wind, even when the light or camera turns.
    let mid = (a + b) * .5;
    let wind = vec3f(.57, .025, .24) * u.time;
    let p = (u.eye + ray * mid - wind) * .019;
    let eddy = textureSampleLevel(weatherVolume, weatherVolumeSampler, p, 0);
    let density = clamp(1.0 + dot(eddy.rgb - .5, vec3f(1.5, .61, .26)), .2, 1.8);
    sum += tint.rgb * (step * integral * density * exp(-mid * u.fogDensity));
  }
  return sum * u.lampColor;
}
`

export function mist(mat) {
  const { count, spots } = mat.mist
  const { uniform, texture, fullscreen } = bindings()
  for (const name of ['inverseProjection', 'toWorld', 'lightMatrix']) uniform(name, 'mat4')
  for (const name of ['sun', 'sunlight', 'haze', 'eye']) uniform(name, 'vec3')
  for (const name of ['frame', 'fogDensity', 'fogRange']) uniform(name, 'float')
  uniform('steps', 'int')
  texture('zBuffer', 'depth')
  texture('shadowAtlas', 'sampler2DShadow')
  if (count) {
    uniform('time', 'float')
    texture('weatherVolume', 'sampler3D')
    uniform('lampColor', 'vec3')
    uniform('lampRange', 'vec2')
    uniform('lamps', 'vec3', count)
    uniform('fixtureColor', 'vec4', count)
    uniform('fixtureGroup', 'vec3', count)
    if (spots) {
      uniform('fixtureSpot', 'vec4', count)
      uniform('fixtureDirection', 'vec3', count)
    }
  }
  return fullscreen(mat, /* wgsl */ `
${noise}
${count ? fixtures(mat.mist) : ''}
@fragment fn main(@builtin(position) coord: vec4f, @location(0) st: vec2f) -> @location(0) vec4f {
  let z = textureLoad(zBuffer, vec2i(st * vec2f(textureDimensions(zBuffer))), 0);
  let clip = u.inverseProjection * vec4f(st * 2.0 - 1.0, 2.0 * z - 1.0, 1);
  let world = basis(u.toWorld) * clip.xyz;
  let ray = normalize(world);
  let distance = min(u.fogRange, length(world) / max(.000001, clip.w));
  let spacing = distance / f32(u.steps);
  let start = fract(hash(coord.xy) + u.frame * .61803398875) * spacing;
  let origin = u.eye + ray * start;
  var uvw = (u.lightMatrix * vec4f(origin, 1)).xyz * .5 + .5;
  let delta = basis(u.lightMatrix) * ray * (.5 * spacing);
  let decay = exp(-spacing * u.fogDensity);
  var visibility = 0.0;
  var weight = 1.0 - decay;
  for (var i = 0; i < u.steps; i++) {
    let edge = abs(uvw * 2.0 - 1.0);
    let outside = smoothstep(.83, 1.0, max(edge.x, max(edge.y, edge.z)));
    let sun = textureSampleCompareLevel(shadowAtlas, shadowAtlasSampler, uvw.xy, uvw.z);
    visibility += mix(sun, 1.0, outside) * weight;
    weight *= decay;
    uvw += delta;
  }
  let phase = .16 + .12 / pow(max(.1, 1.3 - 1.12 * dot(ray, u.sun)), 1.5);
  let air = u.haze * (1.0 - exp(-distance * u.fogDensity));
  var scatter = air + u.sunlight * (visibility * phase);
  ${count ? 'scatter += localLight(ray, distance) * (.68 * u.fogDensity);' : ''}
  return vec4f(scatter, distance);
}
`)
}

export const resolveMist = /* wgsl */ `
fn inAir(surface: vec3f, uv: vec2f, rayLength: f32) -> vec3f {
  if (u.shafts <= 0.0 || u.fogDensity <= 0.0) { return surface; }
  let distance = min(u.fogRange, rayLength);
  let size = vec2i(textureDimensions(fogImage));
  let p = uv * vec2f(size) - .5;
  let f = fract(p);
  var sum = vec3f(0);
  var total = 0.0;
  for (var i = 0; i < 4; i++) {
    let offset = vec2i(i & 1, i >> 1);
    let at = clamp(vec2i(floor(p)) + offset, vec2i(0), size - 1);
    let tap = textureLoad(fogImage, at, 0);
    let w = mix(1.0 - f, f, vec2f(offset));
    let coverage = w.x * w.y * (1.0 - smoothstep(.0, .35 + .075 * distance, abs(tap.a - distance)));
    sum += tap.rgb * coverage;
    total += coverage;
  }
  if (total < .0001) { return surface; }
  let trans = exp(-distance * u.fogDensity);
  return mix(surface, surface * trans + sum / total, u.shafts);
}
`
