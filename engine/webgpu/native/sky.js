import { cloudLight } from './atmosphere.js'
import { bindings, noise } from './bindings.js'
import { sectors, slots, tileWidth, tileHeight } from '../horizon.js'

// The world owns its skyline. The engine supplies the same day/night field,
// moving cirrus and celestial detail for the main camera and the probe.
const vertex = /* wgsl */ `
struct Direction {
  @builtin(position) clip: vec4f,
  @location(0) ray: vec3f,
}

@vertex fn main(@location(0) position: vec3f) -> Direction {
  let m = u.viewMatrix;
  let axis = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
  let p = u.projectionMatrix * vec4f(axis * position, 1);
  return Direction(vec4f(p.x, -p.y, p.w, p.w), position);
}
`

const night = /* wgsl */ `
fn turbulence(uv: vec2f) -> f32 {
  var p = uv;
  var f = 0.0;
  var a = .52;
  for (var i = 0; i < 6; i++) {
    f += a * noise(p);
    p = mat2x2f(1.68, 1.19, -1.19, 1.68) * p + 13.68;
    a *= .49;
  }
  return f;
}

fn starLayer(p: vec2f, seed: f32, footprint: f32) -> vec3f {
  let id = floor(p);
  let h = hash(id + seed);
  let magnitude = pow(h, 26.0);
  let d = fract(p) - .16 - .68 * vec2f(hash(id + 2.41), hash(id + 12.68));
  let width = .00091 + .0032 * magnitude;
  let blur = width + .15 * footprint * footprint;
  let r = dot(d, d) / blur;
  let tint = mix(vec3f(.55, .771, 1.2), vec3f(1.24, .87, .62), pow(hash(id + 7.0), 2.0));
  let flicker = .95 + .05 * sin(91.0 * h + u.time * 1.42);
  return tint * (exp(-r) + .061 * exp(-.097 * r)) * magnitude * (width / blur) * flicker;
}

fn starlight(d: vec3f, footprint: f32) -> vec3f {
  let c = cos(u.starAngle);
  let s = sin(u.starAngle);
  let uv = mat2x2f(c, s, -s, c) * d.xz / (1.0 + max(0.0, d.y));
  let p = mat2x2f(.86, -.51, .51, .86) * uv;
  let lat = dot(vec3f(.71, .97, .297), vec3f(uv.x * (1.0 + d.y), d.y, uv.y * (1.0 + d.y))) - .08;
  let dust = turbulence(p * 24.0);
  let lane = lat + .18 * (dust - .5);
  let band = exp(-43.0 * lane * lane);
  var stars = starLayer(uv * 72.0, 3.1, footprint * 72.0) + .54 * starLayer(uv * 155.0, 41.2, footprint * 155.0);
  var nebulae = vec3f(0);
  if (band > .005) {
    let clumps = smoothstep(.17, .86, .56 * dust + .44 * turbulence(p * 62.0 + dust));
    let gas = mix(vec3f(.039, .074, .157), vec3f(.166, .132, .124), clumps * clumps);
    let split = 1.0 - .89 * exp(-924.0 * lane * lane) * smoothstep(.26, .67, dust);
    nebulae = gas * band * clumps * clumps * split;
    stars += band * .42 * starLayer(uv * 309.0, 158.0, footprint * 309.0);
  }
  return (stars * (.53 + 1.47 * band) + nebulae) * smoothstep(.013, .23, d.y) * u.skyStyle.y;
}

fn crater(p: vec2f) -> f32 {
  let cell = floor(p);
  let local = fract(p) - .31 - .38 * vec2f(hash(cell), hash(cell + 9.2));
  let r = .072 + pow(hash(cell + 55.0), 3.0) * .22;
  let dist = length(local) / r;
  return (.14 - .28 * smoothstep(.8, 1.0, dist)) * exp(-21.0 * (dist - .92) * (dist - .92)) *
         (local.x - .38 * local.y) / r - .09 * (1.0 - smoothstep(.73, .98, dist));
}

fn moonLight(d: vec3f, footprint: f32) -> vec3f {
  let radius = u.skyStyle.x;
  let dist = length(d - u.lunar);
  let r = dist / radius;
  let halo = vec3f(.064, .145, .34) * (exp(-dist * 10.0) + 1.51 * exp(-abs(dist - radius) * 61.0));
  if (r > 1.0 + footprint / radius) { return halo; }
  let right = normalize(cross(u.lunar, vec3f(0, 1, 0)));
  let up = cross(right, u.lunar);
  let uv = vec2f(dot(d, right), dot(d, up)) / radius;
  let n = vec3f(uv, sqrt(max(0.0, 1.0 - dot(uv, uv))));
  let p = uv + n.z * vec2f(.186, .105);
  let seas = turbulence(p * 2.21 + 17.0);
  let highlands = smoothstep(.395, .63, seas + .174 * (turbulence(p * 18.0) - .5));
  var rock = .248 + .46 * highlands + .21 * turbulence(p * 51.0);
  rock += crater(p * 4.45) + .52 * crater(p * 11.5) + .35 * crater(p * 26.0);
  let nl = dot(n, normalize(vec3f(-.563, .22, .763)));
  let surface = mix(vec3f(.063, .113, .195), vec3f(1.26, 1.475, 1.78) * rock,
    smoothstep(-.09, .23, nl) * (.78 + .22 * max(nl, 0.0)));
  return mix(surface, halo, smoothstep(radius - .6 * footprint, radius + .6 * footprint, dist));
}
`

const field = /* wgsl */ `
${cloudLight}
fn cirrus(d: vec3f) -> f32 {
  let p = d.xz / (.12 + max(0.0, d.y)) + vec2f(.0042, .0016) * u.time;
  let q = vec3f(.056 * p.x, .22 * p.y, u.skyStyle.z + .34);
  let s = cells(q + cells(q.yzx * .42).rgb * .17);
  let f = dot(s, vec4f(.49, .25, .17, .09)) + .17 * (cells(5.8 * q + .15 * s.rgb).r - .5);
  return smoothstep(.48, .76, f) * smoothstep(.015, .25, d.y);
}

fn footprintOf(d: vec3f) -> f32 {
  return clamp(max(length(dpdx(d)), length(dpdy(d))), .0001, .018);
}
fn skyRadiance(d: vec3f, footprint: f32) -> vec3f {
  var azimuth = 0.0;
  if (dot(d.xz, d.xz) > 1e-7) { azimuth = atan2(d.x, -d.z); }
  let uv = vec2f(.5 + azimuth / 6.2831853, asin(saturate(d.y)) * (2.0 / 3.14159265));
  let field = textureSampleLevel(skyMap, skyMapSampler, uv, 0);
  let night = 1.0 - smoothstep(-.19, -.035, u.solar.y);
  var color = field.rgb;
  var alpha = field.a;
  if (alpha > .005 && d.y > .015) {
    let overcast = smoothstep(.25, .97, u.skyWeather.x);
    let wisps = cirrus(d) * (.27 - .10 * overcast);
    let light = cloudLight(overcast, night);
    color = mix(color, light.ambient + light.direct * .85, wisps * alpha);
    alpha *= 1.0 - .64 * wisps;
  }
  var light = vec3f(0);
  if (night > 0.0) {
    let away = smoothstep(u.skyStyle.x, u.skyStyle.x * 4.0, length(d - u.lunar));
    light += (starlight(d, footprint) * away + moonLight(d, footprint)) * night;
  }
  if (u.solar.y > -.015) {
    let r = length(d - u.solar);
    let tint = mix(vec3f(1.0, .195, .036), vec3f(1.0, .898, .69), smoothstep(0.0, .37, u.solar.y));
    let disc = 1.0 - smoothstep(.008 - footprint * .55, .008 + footprint * .55, r);
    light += tint * (26.0 * disc + 2.6 * exp(-44.0 * r) + .32 * exp(-8.0 * r)) * smoothstep(-.011, .048, u.solar.y);
  }
  return color + alpha * light;
}
`

const tileVertex = /* wgsl */ `
struct Sector {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) id: u32,
}
@vertex fn main(@builtin(vertex_index) i: u32, @builtin(instance_index) id: u32) -> Sector {
  let uv = vec2f(f32(i & 1u), f32(i >> 1u));
  return Sector(vec4f(4.0 * uv - 1.0, 0, 1), id);
}
`

// One texel guards each side. The two samples of a sector can change
// independently of their neighbours without filtering across unrelated data.
const grid = /* wgsl */ `
const tileSize = vec2f(${tileWidth}, ${tileHeight});
const sectors = ${sectors}.0;
const minY = -.065;
const height = .48;
`
const tileFragment = /* wgsl */ `
${grid}
@fragment fn main(@builtin(position) coord: vec4f, @location(0) @interpolate(flat) id: u32) -> @location(0) vec4f {
  let uv = (coord.xy - 1.0) / tileSize;
  let a = ((f32(id) + uv.x) / sectors - .5) * 6.28318530718;
  let y = minY + uv.y * height;
  let r = sqrt(1.0 - y * y);
  let d = vec3f(sin(a) * r, y, -cos(a) * r);
  return vec4f(atmosphere(d, skyRadiance(d, footprintOf(d))), 1);
}
`
const cache = /* wgsl */ `
${grid}
@group(1) @binding(0) var sectorsMap: texture_2d_array<f32>;
@group(1) @binding(1) var<storage, read> sectorsInfo: array<vec4f, ${slots}>;
fn cached(d: vec3f) -> vec4f {
  if (u.mode != 0 || d.y < minY || d.y > minY + height) { return vec4f(0); }
  let x = fract(.5 + atan2(d.x, -d.z) / 6.28318530718) * sectors;
  let id = floor(x);
  let info = sectorsInfo[u32(id) % ${slots}u];
  if (info.x != id || u.time < info.y || u.time > info.z || info.y >= info.z) { return vec4f(0); }
  let uv = (vec2f(fract(x), (d.y - minY) / height) * tileSize + 1.0) / (tileSize + 2.0);
  let layer = i32(info.w);
  let a = textureSampleLevel(sectorsMap, skyMapSampler, uv, layer, 0);
  let b = textureSampleLevel(sectorsMap, skyMapSampler, uv, layer ^ 1, 0);
  return vec4f(mix(a.rgb, b.rgb, (u.time - info.y) / (info.z - info.y)), 1.0);
}
`

const standardSky = /* wgsl */ `
fn atmosphere(d: vec3f, air: vec3f) -> vec3f {
  let haze = mix(u.skyTint * .22, u.horizon * .41, u.conditions.w);
  let ground = haze * mix(1.0, .37, smoothstep(0.0, .26, -d.y));
  return mix(air, ground, smoothstep(0.0, .018, -d.y));
}
`

export function sky(mat) {
  if (!mat.standardSky && (typeof mat.skyWGSL !== 'string' || !mat.skyWGSL.trim()))
    throw Error('A custom sky requires skyWGSL')
  const { uniform, texture, program } = bindings()
  uniform('projectionMatrix', 'mat4')
  uniform('viewMatrix', 'mat4')
  if (!mat.standardSky) uniform('cameraPosition', 'vec3')
  uniform('time', 'float')
  uniform('solar', 'vec3')
  uniform('lunar', 'vec3')
  uniform('skyWeather', 'vec4')
  uniform('skyStyle', 'vec3')
  uniform('starAngle', 'float')
  if (mat.standardSky) {
    uniform('skyTint', 'vec3')
    uniform('horizon', 'vec3')
    uniform('conditions', 'vec4')
  }
  if (mat.horizonCache) uniform('pass', 'int')
  if (mat.panorama) texture('panorama')
  texture('skyMap')
  texture('weatherVolume', 'sampler3D')
  const fragment = /* wgsl */ `
${noise}
${night}
${field}
${mat.standardSky ? standardSky : mat.skyWGSL}
`
  const result = program(mat, ['position'], vertex, fragment + /* wgsl */ `
${mat.horizonCache ? cache : ''}
@fragment fn main(@location(0) ray: vec3f) -> @location(0) vec4f {
  let d = normalize(ray);
  let footprint = footprintOf(d);
  ${mat.horizonCache ? `let saved = cached(d);
  if (saved.a > 0.0) { return saved; }` : ''}
  return vec4f(atmosphere(d, skyRadiance(d, footprint)), 1.0);
}
`)
  if (mat.horizonCache)
    result.tile = program({ pass: 'horizon', state: { color: true, cull: 'none' } }, [],
      tileVertex, fragment + tileFragment)
  return result
}
