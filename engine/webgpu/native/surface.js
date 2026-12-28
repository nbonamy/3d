import { noise } from './bindings.js'
import { lights, skyLight } from './light.js'
import { surface, material } from './materials.js'

const emission = /* wgsl */ `
fn plasma(p: vec3f) -> f32 {
  let a = normalize(abs(p) + .001);
  return dot(a * a, vec3f(noise(p.yz), noise(p.zx), noise(p.xy)));
}

fn flame(p: vec3f, n: vec3f, view: vec3f) -> vec3f {
  let q = (p - u.core) * 7.1;
  let t = u.time * .073;
  let flow = vec3f(plasma(q + t), plasma(q.yxz - t), plasma(q.xzy + t));
  let uv = q + flow * 1.65;
  let fire = .49 * plasma(uv - t) + .25 * plasma(uv * 3.1 + t) +
             .16 * plasma(uv * 7.7) + .10 * plasma(uv * 19.7 - t);
  let edge = pow(1.0 - max(0.0, dot(n, view)), 2.0);
  return mix(vec3f(1.32, .118, .009), vec3f(9.4, 3.62, .69), smoothstep(.27, .699, fire)) + edge * vec3f(15, 7, 2.5);
}

fn foliage(v: Vertex, n: vec3f, view: vec3f) -> vec3f {
  let vein = 1.0 - smoothstep(0.0, .058, abs(v.uv.y - .5));
  let variation = .76 + .35 * noise(v.uv * 15.0) + .3 * vein;
  let light = sunVisibility(v.p, u.sun) * (.23 + .67 * abs(dot(n, u.sun)));
  let delta = u.core - v.p;
  let fill = indirectLight(v.p + vec3f(0, .2, 0), vec2f(-1)) + u.sunlight * light + u.bulb / (.5 + dot(delta, delta));
  return v.tint * variation * fill + .042 * u.sunlight * light * pow(max(0.0, dot(n, normalize(u.sun + view))), 14.0);
}
`

const shadeCutout = /* wgsl */ `
    let texel = textureSample(cutoutMap, cutoutMapSampler, v.uv);
    if (texel.a < .45) { discard; }
    let sunlight = sunVisibility(v.p, n) * (.24 + .62 * abs(dot(n, u.sun)));
    return vec4f(v.tint * texel.rgb * (sky(v, n) + u.sunlight * sunlight), 1);
`

export function coverage(mat, plan) {
  return /* wgsl */ `
${skyLight(plan, mat.defines)}
@fragment fn main(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let n = normalize(v.n) * select(-1.0, 1.0, front);
  ${shadeCutout}
}
`
}

export function forward(mat, plan) {
  const { types = {}, surfaces = [], leds = [], custom } = mat.profile
  const { SECONDARY_CLIP: clip, SOLID_BATCH: solid, BLEND_PASS: blend, SCATTER_HIGHLIGHTS: scatter } = mat.defines
  const { uniform } = plan
  for (const [name, type] of Object.entries(custom?.bindings ?? {})) {
    if (type === 'sampler2D') plan.texture(name)
    else if (typeof type === 'object') uniform(name, type.type, type.count)
    else uniform(name, type)
  }
  uniform('pass', 'int')
  uniform('time', 'float')
  if (clip && !solid) {
    uniform('environmentCenter', 'vec3')
    uniform('environmentExclusion', 'float')
  }
  if (types.led != null) uniform('ledIntensity', 'float')
  if (leds.length) uniform('ledIntensities', 'float', leds.length)
  const stock = id => !Object.values(types).includes(id) && !surfaces.some(s => s.id === id)
  return /* wgsl */ `
${noise}
${surface}
${lights(mat, plan)}
${material(mat, plan)}
${emission}
${custom ? `var<private> fragCoord: vec4f;
var<private> atlasUV: vec2f;
${custom.wgsl}
${custom.wgslFinish ?? ''}
${custom.wgslShadow ?? ''}` : ''}

@fragment fn main(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  ${clip && !solid ? `if (u.mode == 2 && distance(v.p, u.environmentCenter) < u.environmentExclusion) { discard; }` : ''}
  let axis = normalize(v.n);
  let n = select(-axis, axis, front);
  let alpha = select(1.0, 2.0, v.atlas.y < -1.5);
  ${custom ? `fragCoord = v.clip;
  atlasUV = v.atlas;
  let shaded = shadeSurface(v.kind, v.p, n, normalize(u.cameraPosition - v.p), v.tint, v.uv);
  if (shaded.a > 0.0) { return vec4f(shaded.rgb, alpha); }` : ''}
  ${types.cutout != null && !solid && !blend ? `if (v.kind == ${types.cutout}u) { ${shadeCutout} }` : ''}
  ${types.led != null ? `if (v.kind == ${types.led}u) { return vec4f(v.tint * u.ledIntensity, alpha); }` : ''}
  ${leds.map((id, i) => `if (v.kind == ${id}u) { return vec4f(v.tint * u.ledIntensities[${i}].x, alpha); }`).join('\n  ')}
  let view = normalize(u.cameraPosition - v.p);
  ${stock(4) ? 'if (v.kind == 4u) { return vec4f(flame(v.p, n, view), 1); }' : ''}
  ${stock(5) ? 'if (v.kind == 5u) { return vec4f(v.tint * (3.5 + .84 * sin(v.p.y * 12.0)), 1); }' : ''}
  ${stock(6) ? 'if (v.kind == 6u) { return vec4f(foliage(v, n, view), 1); }' : ''}
  let s = ${custom?.wgslFinish ? 'finishSurface(v, n, material(v, n))' : 'material(v, n)'};
  let visibility = contact(v.p, axis);
  let gi = sky(v, s.n);
  var c = s.diffuse * gi * visibility;
  if (dot(u.sunlight, u.sunlight) > 0.0 && dot(s.n, u.sun) > 0.0) {
    c += u.sunlight * sunVisibility(${custom?.wgslShadow ? 'shadowPoint(v, axis)' : 'v.p'}, axis) * brdf(s, view, u.sun, s.rough);
  }
  c += fixtureLight(s, v.p, view) * mix(1.0, visibility, u.contactStrength);
  ${mat.defines.NO_ENVIRONMENT_REFLECTIONS ? 'if (s.environment == 1.0) { c += gi * s.f0 * .25; }' : `if (u.mode != 2 && (s.environment > 0.0 || s.film > .01)) {
    let ray = reflect(-view, s.n);
    var level = s.rough * 6.5;
    var weight = 1.0;
    if (s.film > 0.0) {
      level = s.rough * s.rough * 13.0;
      weight = mix(.32, 1.65, 1.0 - smoothstep(.08, .47, s.rough));
    }
    ${types.steel != null ? `if (v.kind == ${types.steel}u) { level = log2(152.0 * s.rough * s.rough); }` : ''}
    let probe = textureSampleLevel(radiance, radianceSampler, ray, level).rgb * weight;
    let f = fresnel(s.f0, max(dot(s.n, view), 0.0));
    c += probe * f * (1.0 - s.rough * .63) * max(s.environment, s.film * .6);
  }`}
  c += s.emission;
  ${blend ? 'return vec4f(c, coverage);' : `if (s.film > 0.0) {
    let weight = ${scatter ? 'mix(.11, .83, 1.0 - smoothstep(.065, .5, s.rough))' : 'mix(.78, .28, smoothstep(.085, .37, s.rough))'};
    let film = weight * s.film * visibility;
    return vec4f(c * visibility, -film);
  }
  return vec4f(c, alpha);`}
}
`
}
