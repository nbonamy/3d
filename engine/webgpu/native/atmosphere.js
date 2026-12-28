import { bindings } from './bindings.js'

export const cloudLight = /* wgsl */ `
fn cells(p: vec3f) -> vec4f {
  return textureSampleLevel(weatherVolume, weatherVolumeSampler, p, 0);
}

struct CloudLight {
  direct: vec3f,
  ambient: vec3f,
}
fn cloudLight(overcast: f32, night: f32) -> CloudLight {
  let h = u.solar.y;
  let day = smoothstep(-.11, .18, h);
  let dawn = smoothstep(-.124, -.006, h) * (1.0 - smoothstep(0.0, .31, h));
  let rim = mix(vec3f(1.0, .245, .061), vec3f(1.0, .956, .884), smoothstep(-.13, .41, h));
  let direct = (rim * (1.6 * day + .85 * dawn) + vec3f(.055, .096, .196) * night) * (1.0 - overcast * .85);
  let ambient = mix(vec3f(.012, .022, .051), vec3f(.19, .31, .5), day) + vec3f(.127, .02, .015) * dawn;
  let sky = mix(ambient, mix(vec3f(.012, .021, .043), vec3f(.58, .647, .746), day), overcast);
  return CloudLight(direct, sky * (1.0 - .68 * u.skyWeather.y + .55 * u.skyWeather.z));
}
`

// Sky-view maps are reused until the sun or weather changes. Distances
// here are kilometres, with a spherical planet and a 100 km atmosphere.
const hemisphere = /* wgsl */ `
const pi = 3.14159265359;
fn skyRay(st: vec2f) -> vec3f {
  let azimuth = (st.x - .5) * (2.0 * pi);
  let h = st.y * (.5 * pi);
  return vec3f(sin(azimuth) * cos(h), sin(h), -cos(azimuth) * cos(h));
}
fn daylight() -> f32 { return smoothstep(-.11, .18, u.solar.y); }
fn nightfall() -> f32 { return 1.0 - smoothstep(-.19, -.035, u.solar.y); }
`

const air = /* wgsl */ `
const ground = 6360.0;
const top = 6460.0;
const rayleigh = vec3f(.005802, .013558, .03310);
const ozone = vec3f(.00065, .001881, .000085);

fn exitDistance(p: vec3f, d: vec3f) -> f32 {
  let b = dot(p, d);
  return sqrt(max(0.0, b * b + top * top - dot(p, p))) - b;
}
fn density(h: f32) -> vec3f {
  return vec3f(exp(-h / 8.0), exp(-h / 1.22), max(0.0, 1.0 - abs(h - 25.0) / 15.0));
}
fn extinction(mass: vec3f, haze: f32) -> vec3f {
  return mass.x * rayleigh + mass.y * (.00444 * haze) + mass.z * ozone;
}
fn transmission(p: vec3f, haze: f32) -> vec3f {
  let h = length(p) - ground;
  let horizon = dot(p, u.solar) / ground + sqrt(max(0.0, 2.0 * h / ground));
  if (horizon <= -.005) { return vec3f(0); }
  let dist = exitDistance(p, u.solar);
  var mass = vec3f(0);
  var last = 0.0;
  for (var j = 1; j <= 10; j++) {
    let fraction = f32(j) * .1;
    let end = dist * (fraction * fraction);
    let altitude = length(p + u.solar * ((last + end) * .5)) - ground;
    mass += density(max(0.0, altitude)) * (end - last);
    last = end;
  }
  return exp(-extinction(mass, haze)) * smoothstep(-.005, .005, horizon);
}
fn sunlightAlong(d: vec3f) -> vec3f {
  let eye = vec3f(0, ground + .02, 0);
  let dist = exitDistance(eye, d);
  let mu = dot(d, u.solar);
  let molecular = (3.0 / (16.0 * pi)) * (1.0 + mu * mu);
  let g = .79;
  let aerosol = (1.0 - g * g) / (4.0 * pi * pow(max(.01, 1.0 + g * g - 2.0 * g * mu), 1.5));
  let haze = 1.0 + 1.4 * u.skyWeather.x;
  var viewTrans = vec3f(1);
  var radiance = vec3f(0);
  var last = 0.0;
  for (var i = 1; i <= 26; i++) {
    let fraction = f32(i) / 26.0;
    let end = dist * (fraction * fraction);
    let ds = end - last;
    let p = eye + d * ((end + last) * .5);
    let rho = density(length(p) - ground);
    let tau = extinction(rho, haze) * ds;
    let src = rayleigh * (molecular * rho.x) + .003996 * haze * aerosol * rho.y;
    radiance += viewTrans * transmission(p, haze) * src * ds * exp(-.5 * tau);
    viewTrans *= exp(-tau);
    last = end;
  }
  return radiance * vec3f(22.2, 21.2, 20.9) + (1.0 - viewTrans) * vec3f(.14, .2, .275) * daylight();
}

@fragment fn main(@location(0) st: vec2f) -> @location(0) vec4f {
  let d = skyRay(st);
  var day = vec3f(0);
  if (nightfall() < 1.0) { day = sunlightAlong(d); }
  let low = exp(-6.8 * d.y);
  let dark = vec3f(.0035, .006, .0185) + vec3f(.055, .094, .19) * low;
  let dusk = smoothstep(-.235, -.06, u.solar.y) * (1.0 - smoothstep(.022, .185, u.solar.y));
  let toward = saturate(.5 + .5 * dot(d, u.solar));
  let twilight = vec3f(.014, .032, .105) + low * mix(vec3f(.19, .054, .096), vec3f(1.27, .216, .035), toward * toward);
  let sky = day * mix(vec3f(1), vec3f(.75, .83, .95), daylight()) + dark * (1.0 - daylight()) + dusk * twilight;
  let dim = smoothstep(.28, .98, u.skyWeather.x);
  let haze = mix(vec3f(.026, .05, .099), vec3f(.79, .94, 1.14), daylight());
  return vec4f(mix(sky, haze * (1.0 - .39 * d.y), dim * .77), 1);
}
`

const clouds = /* wgsl */ `
${cloudLight}
const base = 1.32;
const thickness = 1.74;
const curvature = .0033;

fn altitude(p: vec3f) -> f32 {
  return (p.y + curvature * dot(p.xz, p.xz) - base) / thickness;
}
fn layerDistance(h: f32, y: f32) -> f32 {
  return 2.0 * h / (sqrt(y * y + 4.0 * curvature * h * (1.0 - y * y)) + y);
}
fn cloudDensity(p: vec3f, h: f32, cover: f32, detail: bool) -> f32 {
  if (h <= 0.0 || h >= 1.0) { return 0.0; }
  let q = p * vec3f(.089, .114, .089) + vec3f(.041 * h, .17, u.skyStyle.z);
  let shape = cells(q);
  let body = dot(shape, vec4f(.55, .265, .135, .05));
  var threshold = .568 - .32 * cover + .155 * h * h;
  threshold += .27 * (1.0 - smoothstep(0.0, .155, h)) + .28 * smoothstep(.68, 1.0, h);
  var margin = body - threshold;
  if (margin < -.072) { return 0.0; }
  if (detail) {
    let billow = cells(q.zxy * 4.72 + shape.bga * .106);
    margin += dot(billow - .5, vec4f(.061, .099, .083, .041));
    let edge = cells(q.yzx * 17.19 + billow.rgb * .21);
    margin += dot(edge - .5, vec4f(.059, .059, .044, .03));
  }
  return smoothstep(-.02, .119, margin);
}
fn shadowPath(p: vec3f, light: vec3f, cover: f32) -> f32 {
  var path = 0.0;
  var stepSize = .075;
  var dist = .055;
  for (var i = 0; i < 5; i++) {
    let q = p + light * dist;
    path += stepSize * cloudDensity(q, altitude(q), cover, false);
    stepSize *= 1.86;
    dist += stepSize;
  }
  return path;
}

@fragment fn main(@location(0) st: vec2f) -> @location(0) vec4f {
  let d = skyRay(st);
  let night = nightfall();
  let cover = u.skyWeather.x;
  let overcast = smoothstep(.25, .97, cover);
  let clear = textureSampleLevel(clearAir, clearAirSampler, st, 0).rgb;
  var light = mix(u.solar, u.lunar, smoothstep(.05, .95, night));
  light.y = max(.035, light.y);
  light = normalize(light);
  let mu = max(0.0, dot(d, light));
  let lighting = cloudLight(overcast, night);
  let t0 = layerDistance(base, d.y);
  let t1 = layerDistance(base + thickness, d.y);
  let ds = (t1 - t0) / f32(u.cloudSteps);
  let sunWindow = 1.0 - smoothstep(.939, .9995, mu) * (1.0 - overcast);
  let phase = .74 + .22 * pow(mu, 5.0) + .61 * pow(mu, 37.0);
  var scattered = vec3f(0);
  var trans = 1.0;
  for (var i = 0; i < u.cloudSteps; i++) {
    let p = (t0 + (f32(i) + .5) * ds) * d;
    let h = altitude(p);
    let density = cloudDensity(p, h, cover, true) * sunWindow;
    if (density < .001) { continue; }
    let occlusion = shadowPath(p, light, cover);
    let broad = exp(-1.85 * occlusion);
    let shade = .76 * exp(-7.4 * occlusion) + .24 * broad;
    let a = 1.0 - exp(-8.4 * density * ds);
    var local = lighting.ambient * (.5 + .94 * h + .45 * broad);
    local += lighting.direct * phase * shade * (.68 + .42 * smoothstep(0.0, .29, density));
    scattered += trans * a * local;
    trans *= 1.0 - a;
    if (trans < .003) { break; }
  }
  let haze = exp(-.035 * (t0 - 1.3) * (1.0 - .66 * overcast));
  let sky = clear * (1.0 - haze * (1.0 - trans)) + scattered * haze;
  let fog = u.skyWeather.w * (1.0 - .19 * d.y);
  let fogColor = mix(vec3f(.023, .042, .074), vec3f(.756, .891, 1), daylight());
  return vec4f(mix(sky, fogColor, fog), trans * (1.0 - fog));
}
`

export function atmosphere(mat) {
  const { uniform, texture, fullscreen } = bindings()
  uniform('solar', 'vec3')
  uniform('skyWeather', 'vec4')
  if (mat.pass === 'air') return fullscreen(mat, hemisphere + air)
  uniform('lunar', 'vec3')
  uniform('skyStyle', 'vec3')
  uniform('cloudSteps', 'int')
  texture('weatherVolume', 'sampler3D')
  texture('clearAir')
  return fullscreen(mat, hemisphere + clouds)
}
