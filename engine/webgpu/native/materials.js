import { scalar as f } from '../../render/regions.js'

export const surface = /* wgsl */ `
struct Surface {
  n: vec3f,
  diffuse: vec3f,
  f0: vec3f,
  rough: f32,
  film: f32,
  environment: f32,
  emission: vec3f,
}

fn relief(p: vec3f, n: vec3f, height: f32) -> vec3f {
  let a = dpdx(p);
  let b = dpdy(p);
  let x = cross(b, n);
  let y = cross(n, a);
  let determinant = dot(a, x);
  let grad = (x * dpdx(height) + y * dpdy(height)) * sign(determinant);
  return normalize(n - grad / max(abs(determinant), 1e-9));
}
`

export function aggregate(mapped) {
  return /* wgsl */ `
fn pavement(v: Vertex, normal: vec3f, paint: bool, drainage: f32) -> Surface {
  let p = v.p.xz;
  let footprint = length(fwidth(p));
  let chip = (noise(p * 97.0) - .5) * (1.0 - smoothstep(.012, .07, footprint));
  let grit = noise(p * 27.0) - .5;
  ${mapped ? `let uv = p / u.asphaltParams.x;
  let layer = mat2x2f(.31, .17, -.17, .31) * uv;
  let texel = textureSample(asphaltMap, asphaltMapSampler, uv).rgb +
              .47 * (textureSample(asphaltMap, asphaltMapSampler, layer).rgb - .5);`
    : 'let texel = vec3f(.5 + grit, .5 + chip, .5 + chip * .6);'}
  let pits = texel.r - .5;
  let patches = noise(p * .39) * .55 + noise(p * 1.6) * .28 + noise(p * 6.7) * .17;
  let fill = patches - .22 * pits - .24 * (texel.g - .5) + .12 * grit;
  let water = (1.0 - drainage) * u.asphaltParams.z * smoothstep(.35, .65, fill);
  let grain = clamp(2.0 * texel.b + .48 * pits + .42 * chip + .29 * grit, .18, 1.9);
  var diffuse = v.tint * grain * mix(.90, .38, water);
  var rough = clamp(.27 + .32 * texel.g - .33 * water, .075, .68);
  if (paint) {
    let exposed = smoothstep(.16, .42, -pits + .18 * grit + .18 * chip);
    diffuse = mix(v.tint * (.64 + .24 * grain), vec3f(.048) * grain, exposed);
    rough = min(.76, rough + .095);
  }
  let height = (pits * .0038 + chip * .0012 + grit * .0018) * mix(1.0, .12, water);
  let n = relief(v.p, normal, u.asphaltParams.y * (height + .0008 * noise(p * 4.0)));
  let film = u.asphaltParams.z * select(1.0, .42, paint);
  return Surface(n, diffuse, vec3f(.038 + .029 * water), rough, film, 0.0, vec3f(0));
}
`
}

export const detail = /* wgsl */ `
fn microSurface(v: Vertex, s: Surface, strength: vec2f) -> Surface {
  let footprint = length(fwidth(v.rest));
  let grain = floor(v.rest * 440.0);
  let fleck = hash(grain.xy + grain.z * vec2f(17, 53));
  let metal = strength.x * (1.0 - smoothstep(.001, .006, footprint)) * smoothstep(.62, 1.0, fleck);
  let p = v.rest * 56.0;
  let cell = floor(p);
  let key = cell.xy + cell.z * vec2f(31, 71);
  let offset = fract(p) - .5 + .25 * (vec3f(hash(key), hash(key + 12.0), hash(key + 45.0)) - .5);
  let radius = .14 + .23 * hash(key + 29.0);
  let cap = max(0.0, radius * radius - dot(offset, offset));
  let amount = strength.y * (1.0 - smoothstep(.003, .014, footprint));
  let coverage = smoothstep(0.0, .025, cap) * amount;
  var result = s;
  result.n = relief(v.p, s.n, amount * cap * .026);
  result.rough = mix(mix(s.rough, .09, metal), .065, coverage);
  result.f0 = mix(mix(s.f0, vec3f(.78), metal), vec3f(.055), coverage);
  return result;
}
`

const stock = bevel => /* wgsl */ `
fn substrate(v: Vertex, kind: u32, n: vec3f, uv: vec2f, axis: vec3f) -> Surface {
  let grain = textureSample(stoneMap, stoneMapSampler, uv * .49).g - .765;
  let stain = textureSample(stoneMap, stoneMapSampler, uv * .135 + vec2f(.2, .35)).g - .765;
  ${bevel ? `let dist = min(v.uv, vec2f(1) - v.uv) * v.dimensions;
  let bevel = select(0.0, max(0.0, .025 + grain * .024 - min(dist.x, dist.y)), v.dimensions.x > 0.0);` : 'const bevel = 0.0;'}
  var s = Surface(n, v.tint, vec3f(.038), .71, 0.0, 0.0, vec3f(0));
  if (kind == 7u) {
    let board = select(uv.yx, uv, axis.y > .65);
    let ring = board.y * 29.0 + noise(board * vec2f(.67, 4.2)) * 1.5 + .23 * noise(board * vec2f(1.1, 15));
    let line = pow(.5 + .5 * sin(6.283 * ring), 4.0);
    let pore = noise(board * vec2f(9, 315));
    let figure = noise(board * vec2f(1.35, 21)) - .5;
    s.diffuse *= .91 + .38 * figure + .32 * pore - .25 * line + .55 * grain;
    s.rough = clamp(.39 + .12 * figure + .07 * line + .21 * grain, .2, .67);
    s.n = relief(v.p, n, figure * .00073 - line * .000061 + grain * .00052 - bevel * .25);
    s.environment = .61;
  } else if (kind == 9u) {
    let wear = noise(uv * 52.0);
    s.diffuse *= .92 + grain * .21 + wear * .135;
    s.f0 = vec3f(.058, .06, .061);
    s.rough = .212 + wear * .047 + .18 * grain;
    s.n = relief(v.p, n, grain * .000083 + stain * .00024);
    s.environment = .89;
  } else if (kind == 0u || kind == 1u) {
    let patina = noise(uv * 3.1) + noise(uv * 18.0) * .18 + stain;
    s.diffuse *= clamp(1.0 + grain * 1.58 + stain * .89, .17, 1.56);
    s.diffuse *= mix(.85, 1.1, patina);
    s.rough = clamp(.73 - .23 * f32(kind) + grain, .14, .93);
    s.n = relief(v.p, n, grain * .00175 + stain * .003 - bevel * .62);
  } else if (kind == 2u || kind == 3u) {
    let patina = noise(uv * 3.1) + noise(uv * 18.0) * .18 + stain;
    let brass = textureSample(bronzeMap, bronzeMapSampler, uv * 1.18).rgb;
    let corrosion = 1.0 - smoothstep(-.03, .189, brass.r - brass.g);
    let oxide = saturate((1.0 - smoothstep(.12, .52, patina)) * .56 + corrosion) * select(.94, .09, kind == 3u);
    s.diffuse = vec3f(.032, .14, .117) * oxide;
    s.f0 = mix(v.tint * clamp(.56 + brass.r, .68, 1.26), vec3f(.05, .093, .081), oxide);
    s.rough = clamp(select(.34, .227, kind == 3u) + oxide * .38 + grain * .21 + .24 * (.49 - brass.g), .17, .87);
    s.n = relief(v.p, n, grain * .00026 + brass.g * .00044);
    s.environment = 1.0;
  } else {
    s.diffuse *= .96 + .4 * grain + .18 * stain;
    s.rough = .79;
    s.n = relief(v.p, n, grain * .00034);
  }
  return s;
}
`

const triplanar = /* wgsl */ `
fn projectionWeights(n: vec3f) -> vec3f {
  let w = (n * n) * (n * n);
  return w / max(dot(w, vec3f(1)), 1e-8);
}
fn triplanarNoise(p: vec3f, w: vec3f) -> f32 {
  return dot(w, vec3f(noise(p.zy), noise(p.xz), noise(p.xy))) - .5;
}
fn triplanar(image: texture_2d<f32>, smp: sampler, p: vec3f, n: vec3f) -> vec4f {
  let weight = projectionWeights(n);
  return textureSample(image, smp, p.zy) * weight.x +
         textureSample(image, smp, p.xz) * weight.y +
         textureSample(image, smp, p.xy) * weight.z;
}
`

const weave = /* wgsl */ `
fn weave(uv: vec2f) -> f32 {
  let root = uv * 410.0;
  let bands = cos(root.x) * cos(root.y);
  let width = fwidth(root);
  return mix(.94 + .051 * bands + .115 * noise(root * .49), 1.0, smoothstep(.45, 3.0, max(width.x, width.y)));
}
`

// Named fabric and snow finishes start with the matte base (8).
const rug = /* wgsl */ `
    var s = substrate(v, 8u, n, uv, axis);
    let p = uv * vec2f(40, 18);
    let r = p.y + abs(fract(p.x) - .5) * 1.1;
    let spread = clamp(fwidth(r), .003, .2);
    let stitch = 1.0 - smoothstep(.225 - spread, .225 + spread, abs(fract(r + .5) - .5));
    s.diffuse *= mix(.52, 1.39, stitch * (.94 + .06 * sin(55.0 * r))) * weave(uv);
    s.rough = .89;
    return s;`

const damask = /* wgsl */ `
    var s = substrate(v, 8u, n, uv, axis);
    let row = uv * vec2f(5.4, 4.17);
    let q = abs(fract(row + vec2f(fract(floor(row.y) * .5), 0)) - .5);
    let radius = length(q);
    let petals = .108 + .031 * cos(6.0 * atan2(q.y, q.x + .000001));
    let motif = step(abs(radius - .192 - petals), .028) + .91 * step(radius, petals)
              + .77 * step(length(q - vec2f(.204, .15)), .047);
    s.diffuse *= weave(uv) * (.95 + .17 * motif);
    return s;`

function frost(key, mapped) {
  const ice = key === 'ice'
  const sample = ice ? 'triplanar(iceMap, iceMapSampler, v.p / params.x, n)'
    : 'textureSample(snowMap, snowMapSampler, v.p.xz / params.x)'
  return /* wgsl */ `
    let params = u.${key}Params;
    let tint = ${mapped ? sample + '.rgb' : 'vec3f(1)'};
    ${ice ? `let w = projectionWeights(n);
    let grain = triplanarNoise(v.p * 65.0, w);
    let drift = triplanarNoise(v.p * vec3f(.8, 2.4, 2.4), w);`
    : `let grain = noise(v.p.xz * 65.0) - .5;
    let drift = noise(v.p.xz * vec2f(.8, 2.4)) - .5;`}
    let height = dot(tint, vec3f(.2126, .7152, .0722));
    let detail = 1.0 - smoothstep(.012, .065, length(fwidth(${ice ? 'v.p' : 'v.p.xz'})));
    let diffuse = v.tint * tint * (1.0 + drift * .09 + grain * .08 * detail);
    let normal = relief(v.p, ${ice ? 'n' : 'substrate(v, 8u, n, uv, axis).n'},
      params.y * ((height + drift * .75) * ${ice ? '.0018' : '.008'} + grain * detail * .00052));
    ${ice ? 'return Surface(normal, diffuse, vec3f(.052), .16 + .13 * (1.0 - height), 0.0, .89, vec3f(0));'
    : `let rough = .63 + .12 * drift - .32 * smoothstep(.3, .48, grain) * detail;
    return Surface(normal, diffuse, vec3f(.037), rough, 0.0, 0.0, vec3f(0));`}`
}

// Bind each image once and only generate branches for requested finishes.
// The world has already validated IDs, layer strengths and tile parameters.
export function material({ profile, defines }, { uniform, texture }) {
  const { types = {}, layers = [], surfaces = [] } = profile
  const road = types.roadPaint != null || types.wetAsphalt != null
  const maps = new Map(), masks = new Map()
  function mapBinding(key, slots, prefix) {
    if (!slots.has(key)) {
      const name = prefix + slots.size
      // surfaceMaps gives every image in a family the same repeat and
      // filtering state. Distinct images can share a single sampler slot.
      texture(name, 'sampler2D', slots.size === 0)
      slots.set(key, name)
    }
    return `${slots.get(key)}, ${prefix}0Sampler`
  }
  texture('stoneMap')
  texture('bronzeMap')
  if (road) {
    uniform('asphaltParams', 'vec3')
    if (defines.ASPHALT_MAP) texture('asphaltMap')
  }
  const cases = []
  function add(id, body) {
    if (id != null) cases.push(`  if (v.kind == ${id}u) { ${body} }`)
  }
  add(types.wetAsphalt, 'return pavement(v, n, false, drainage);')
  add(types.roadPaint, 'return pavement(v, n, true, drainage);')
  add(types.rug, rug)
  add(types.damask, damask)
  for (const key of ['snow', 'ice']) {
    if (types[key] == null) continue
    uniform(key + 'Params', 'vec3')
    const mapped = defines[key.toUpperCase() + '_MAP']
    if (mapped) texture(key + 'Map')
    add(types[key], frost(key, mapped))
  }
  if (types.cliff != null) {
    uniform('cliffParams', 'vec3')
    if (defines.CLIFF_MAP) texture('cliffMap')
    add(types.cliff, /* wgsl */ `
    let p = v.p / u.cliffParams.x;
    ${defines.CLIFF_MAP ? 'let tint = triplanar(cliffMap, cliffMapSampler, p, n).rgb;' : `
    let w = projectionWeights(n);
    let tint = vec3f(1.0 + .42 * triplanarNoise(p * 6.0, w) + .17 * triplanarNoise(p * 37.0, w));`}
    let height = dot(tint, vec3f(.2126, .7152, .0722));
    let normal = relief(v.p, n, height * .065 * u.cliffParams.y);
    return Surface(normal, v.tint * tint, vec3f(.04), clamp(.94 - .2 * height, .72, .94), 0.0, 0.0, vec3f(0));`)
  }
  for (const { id, texture: key, projection, alphaMode, tileSize = 1, relief = 0, roughness = .65, reflection = 0, emission = 0 } of surfaces) {
    const binding = key && mapBinding(key, maps, 'surfaceMap')
    const uv = projection === 'xz' ? 'v.p.xz' : 'v.uv'
    const sample = !binding ? 'vec4f(1)' : projection === 'triplanar'
      ? `triplanar(${binding}, v.p / ${f(tileSize)}, n)`
      : `textureSample(${binding}, ${uv} / ${f(tileSize)})`
    const normal = relief ? `relief(v.p, n, ${f(relief)} * dot(texel.rgb, vec3f(.2126, .7152, .0722)))` : 'n'
    add(id, `
      let texel = ${sample};${defines.BLEND_PASS && alphaMode === 'blend' ? '\n      coverage = texel.a;' : ''}
      let diffuse = v.tint * texel.rgb;
      return Surface(${normal}, diffuse, vec3f(.04), ${f(roughness)}, ${f(reflection)}, 0.0,
        ${emission ? `diffuse * texel.a * ${f(emission)}` : 'vec3f(0)'});`)
  }
  add(types.metallicPaint, 'return Surface(n, v.tint * .72, vec3f(.055) + v.tint * .30, .21, 0.0, .89, vec3f(0));')
  add(types.clearcoat, `
      let grain = textureSample(stoneMap, stoneMapSampler, uv * .49).g - .765;
      return Surface(relief(v.p, n, grain * .00034), v.tint, vec3f(.075) + v.tint * .08, .145, 0.0, .89, vec3f(0));`)
  add(types.steel, `
      let polished = step(.6, v.tint.r);
      let lines = uv.y * 1240.0;
      let brush = (noise(vec2f(uv.x * 31.0, lines)) - .5) * (1.0 - smoothstep(.5, 3.0, fwidth(lines)));
      return Surface(n, v.tint * mix(.195, .064, polished), v.tint * (1.0 + .17 * brush),
        mix(.339, .191, polished) + .048 * brush, 0.0, 1.0, vec3f(0));`)
  const wear = [], micro = []
  for (const { id, mask, flakes = 0, beads = 0 } of layers) {
    if (mask) {
      const binding = mapBinding(mask, masks, 'layerMask')
      wear.push(`  if (v.kind == ${id}u) { wear = textureSample(${binding}, v.uv).rgb; }`)
    }
    if (flakes || beads)
      micro.push(`  if (v.kind == ${id}u) { s = microSurface(v, s, vec2f(${f(flakes)}, ${f(beads)})); }`)
  }
  return /* wgsl */ `
${defines.BLEND_PASS ? 'var<private> coverage: f32;' : ''}
${stock(defines.HAS_BEVEL)}
${types.rug != null || types.damask != null ? weave : ''}
${types.cliff != null || types.ice != null || surfaces.some(s => s.projection === 'triplanar') ? triplanar : ''}
${road ? aggregate(defines.ASPHALT_MAP) : ''}
${defines.OBJECT_DETAIL ? detail : ''}

fn finish(v: Vertex, n: vec3f, drainage: f32) -> Surface {
  let axis = abs(normalize(${defines.BONE_PALETTE ? 'v.localN' : 'v.n'}));
  let pos = ${defines.BONE_PALETTE ? 'v.localP' : 'v.p'};
  let uv = select(select(pos.zy, pos.xy, axis.z > axis.x), pos.xz, axis.y > .65);
${cases.join('\n')}
  return substrate(v, v.kind, n, uv, axis);
}

fn material(v: Vertex, n: vec3f) -> Surface {
  var wear = vec3f(0);
${wear.join('\n')}
  var s = finish(v, n, wear.g);
  s.diffuse *= 1.0 - .65 * wear.r;
  s.film *= (1.0 - .78 * wear.r) * (1.0 - .95 * wear.g);
  s.rough = mix(s.rough, 1.0, wear.b);
${micro.join('\n')}
  return s;
}
`
}
