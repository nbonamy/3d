import { scalar, inside } from '../../render/regions.js'

// Nine fixed taps, with the same spiral and subpixel offsets as the HDR map.
function shadowTaps() {
  let x = .326, y = .11
  return Array.from({ length: 9 }, (_, i) => {
    const scale = Math.sqrt(i + 1)
    const offset = `vec2f(${(x * scale).toFixed(9)}, ${(y * scale).toFixed(9)})`
    ;[x, y] = [-.7374 * x - .67549 * y, .67549 * x - .7374 * y]
    return `  sum += textureSampleCompareLevel(shadowAtlas, shadowAtlasSampler, uv.xy + ${offset} * radius, uv.z);`
  }).join('\n')
}

// A negative atlas coordinate samples the probe volume for moving geometry.
// The volume pass needs the same decode, but never samples the atlas.
export const decodeGI = /* wgsl */ `
fn decodeGI(v: vec4f) -> vec3f {
  return v.a * u.skyTint + u.bounce * 4.0 * v.rgb * v.rgb;
}
`

function indirect({ uniform, texture }, baked) {
  if (!baked) {
    uniform('skyVisibility', 'float')
    return 'fn indirectLight(p: vec3f, uv: vec2f) -> vec3f { return u.skyTint * u.skyVisibility; }'
  }
  uniform('bounce', 'float')
  uniform('gridLo', 'vec3')
  uniform('gridHi', 'vec3')
  texture('grid', 'sampler3D')
  texture('lightmap')
  return /* wgsl */ `
${decodeGI}
fn indirectLight(p: vec3f, uv: vec2f) -> vec3f {
  if (uv.x < 0.0) {
    let size = vec3f(textureDimensions(grid));
    let cell = ((p - u.gridLo) / (u.gridHi - u.gridLo) * (size - 1.0) + .5) / size;
    return decodeGI(textureSampleLevel(grid, gridSampler, cell, 0.0));
  }
  return decodeGI(textureSampleLevel(lightmap, lightmapSampler, uv, 0.0));
}
`
}

export function skyLight({ uniform, texture }, { SUN_MASK: mask, NO_SHADOWS: unshadowed, LIGHTMAP: baked }) {
  if (mask) {
    uniform('sunMaskBounds', 'vec4')
    uniform('sunMaskStrength', 'float')
    texture('sunMaskMap')
  }
  if (!unshadowed) {
    uniform('lightMatrix', 'mat4')
    uniform('shadowFade', 'float')
    texture('shadowAtlas', 'sampler2DShadow')
  }
  uniform('hemisphere', 'float')
  for (const name of ['sun', 'sunlight', 'skyTint']) uniform(name, 'vec3')
  return /* wgsl */ `
${indirect({ uniform, texture }, baked)}
fn sky(v: Vertex, normal: vec3f) -> vec3f {
  let ambient = indirectLight(v.p + normal * .29, ${baked ? 'v.atlas' : 'vec2f(-1)'});
  return ambient * mix(1.0, .5 + .5 * normal.y, u.hemisphere);
}

fn sunVisibility(p: vec3f, normal: vec3f) -> f32 {
  ${mask ? `let field = (p.xz - u.sunMaskBounds.xy) * u.sunMaskBounds.zw;
  let coverage = textureSample(sunMaskMap, sunMaskMapSampler, field).r;
  let lit = select(mix(1.0, coverage, u.sunMaskStrength), 1.0, any(abs(field - .5) > vec2f(.5)));` : ''}
  ${unshadowed ? `return ${mask ? 'lit' : '1.0'};` : `let clip = u.lightMatrix * vec4f(p + .014 * normal, 1);
  let uv = clip.xyz * .5 + vec3f(.5, .5, .5 - .00018);
  let edge = abs(uv * 2.0 - 1.0);
  let fade = smoothstep(.83, 1.0, max(max(edge.x, edge.y), edge.z)) * u.shadowFade;
  if (fade == 1.0) { return ${mask ? 'lit' : '1.0'}; }
  let radius = 2.9 / vec2f(textureDimensions(shadowAtlas));
  var sum = 0.0;
${shadowTaps()}
  return ${mask ? 'lit * ' : ''}mix(sum / 9.0, 1.0, fade);`}
}

`
}

export function lights({ profile, defines }, { uniform, texture }) {
  const { groundShadow: ground, groundShadows: additional = [], planes = [], fixtures, primary } = profile
  const { LAMP_COUNT: count, SPOTLIGHTS: spots } = defines
  const sky = skyLight({ uniform, texture }, defines)
  if (planes.length) {
    uniform('contactUV', 'vec4')
    texture('contacts')
  }
  if (ground) uniform('groundTransform', 'mat4')
  if (additional.length) uniform('groundTransforms', 'mat4', additional.length)
  const shadow = ({ size, opacity = .8 }, pose) =>
    `visibility = min(visibility, footprint(p, ${pose}, vec2f(${scalar(size[0])}, ${scalar(size[1])}), ${scalar(opacity)}));`
  uniform('contactStrength', 'float')
  for (const name of ['bulb', 'core']) uniform(name, 'vec3')
  if (count) {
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
  return /* wgsl */ `
${sky}
fn footprint(p: vec3f, pose: mat4x4f, size: vec2f, opacity: f32) -> f32 {
  let q = transpose(basis(pose)) * (p - pose[3].xyz);
  if (abs(q.y) >= .26) { return 1.0; }
  let d = abs(q.xz) * 2.0 / size;
  let weight = 1.0 - smoothstep(.48, 1.22, length(max(d - .4, vec2f(0))) + .4);
  return 1.0 - opacity * weight * (1.0 - smoothstep(.04, .26, abs(q.y)));
}

fn contact(p: vec3f, normal: vec3f) -> f32 {
  if (normal.y < .65) { return 1.0; }
  var visibility = 1.0;
  ${planes.map(({ bounds, height, tolerance = .025 }) => `if (${inside('p', bounds)} && abs(p.y - (${scalar(height)})) < ${scalar(tolerance)}) {
    visibility = textureSampleLevel(contacts, contactsSampler, p.xz * u.contactUV.xy + u.contactUV.zw, 0.0).r;
  }`).join('\n  ')}
  ${ground ? shadow(ground, 'u.groundTransform') : ''}
  ${additional.map((s, i) => shadow(s, `u.groundTransforms[${i}]`)).join('\n  ')}
  return visibility;
}

fn fresnel(f0: vec3f, cosine: f32) -> vec3f {
  let a = saturate(1.0 - cosine);
  let a2 = a * a;
  return f0 + (1.0 - f0) * (a2 * a2 * a);
}

fn brdf(s: Surface, v: vec3f, l: vec3f, rough: f32) -> vec3f {
  let h = normalize(v + l);
  let nl = max(0.0, dot(s.n, l));
  let nv = max(.001, dot(s.n, v));
  let nh = max(0.0, dot(s.n, h));
  let a = rough * rough;
  let a2 = a * a;
  let q = nh * nh * (a2 - 1.0) + 1.0;
  let d = a2 / max(1e-7, q * q);
  let vis = .5 / max(.0001, nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2));
  let f = fresnel(s.f0, max(0.0, dot(v, h)));
  return (s.diffuse * (1.0 - f) + d * vis * f) * nl;
}

fn fixtureLight(s: Surface, p: vec3f, view: vec3f) -> vec3f {
  var color = vec3f(0);
  let delta = u.core - p;
  let d2 = dot(delta, delta);
  if (dot(u.bulb, u.bulb) > 0.0 && dot(s.n, delta) > 0.0 && d2 > 1e-10) {
    color = u.bulb / (${scalar(primary.bias ?? .36)} + d2) * brdf(s, view,
      delta * inverseSqrt(d2), max(s.rough, ${scalar(primary.roughness ?? .52)}));
  }
  ${count ? `if (dot(u.lampColor, u.lampColor) == 0.0) { return color; }
  for (var i = 0; i < ${count}; i++) {
    let d = u.lamps[i] - p;
    let r2 = dot(d, d);
    ${spots ? `let spot = u.fixtureSpot[i];
    let reach = select(u.lampRange, spot.zw, spot.w > 0.0);` : 'let reach = u.lampRange;'}
    if (r2 >= reach.y || r2 < 1e-10 || dot(s.n, d) <= 0.0) { continue; }
    let tint = u.fixtureColor[i];
    if (dot(tint.rgb, tint.rgb) == 0.0 || u.fixtureGroup[i].y >= 0.0) { continue; }
    let dir = d * inverseSqrt(r2);
    var cone = mix(1.0, smoothstep(-.04, .65, d.y * inverseSqrt(.001 + r2)), tint.w);
    ${spots ? `if (spot.y >= 0.0) {
      let alignment = dot(-dir, u.fixtureDirection[i]);
      if (alignment <= spot.x) { continue; }
      cone = smoothstep(spot.x, spot.y, alignment);
    }` : ''}
    if (cone <= 0.0) { continue; }
    let power = (1.0 - smoothstep(reach.x, reach.y, r2)) / (r2 + ${scalar(fixtures.bias ?? .08)});
    color += u.lampColor * tint.rgb * power * cone * brdf(s, view, dir, max(s.rough, ${scalar(fixtures.roughness ?? .48)}));
  }` : ''}
  return color;
}
`
}
