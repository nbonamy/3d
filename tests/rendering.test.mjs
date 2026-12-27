import test from 'node:test'
import assert from 'node:assert/strict'
import { assetURL } from '../engine/assets.js'
import { createContactMap } from '../engine/contacts.js'
import { lightLayers, blendKeys } from '../engine/layers.js'
import { createModelBuilder, createSunPath, daylight, createEngine, lightWeights } from '../engine/index.js'
import { sceneOptions, ambientSample } from '../engine/world.js'
import { programs } from '../engine/render/programs.js'
import { Matrix4, Vector3 } from 'three'
import { materialDefines } from '../engine/render/surfaces.js'
import { inside } from '../engine/render/regions.js'
import { sections } from '../engine/render/sections.js'
import { channel } from '../bake/layers.mjs'

test('a camera feed needs an opaque local material and a positive size and refresh rate', () => {
  const plan = (cameraFeed) => sceneOptions({
    build() {},
    rendering: {
      cameraFeed, sections: { stride: 32 }, materials: { types: { cutout: 7, tintedGlass: 12 } },
    },
  })
  plan({ material: 11 })
  for (const material of [-1, 0.1, 7, 12, 32, undefined])
    assert.throws(() => plan({ material }), /camera feed/i)
  for (const resolution of [[0, 20], [128], [120, 0.8], '64'])
    assert.throws(() => plan({ material: 11, resolution }), /camera feed/i)
  for (const fps of [0, -1, Infinity, NaN])
    assert.throws(() => plan({ material: 11, fps }), /camera feed/i)
})

test('each viewer chooses its own mount point without redirecting external or embedded assets', () => {
  for (const [base, path, url] of [
    [undefined, '/scene.bin', './scene.bin'],
    ['../', '/scene.bin', '../scene.bin'],
    ['/assets/v2', 'stone.webp?v=4', '/assets/v2/stone.webp?v=4'],
    ['https://example.org/tiles/', './a.jpg', 'https://example.org/tiles/a.jpg'],
    ['./', 'https://example.com/model', 'https://example.com/model'],
    ['./', '//example.com/model', '//example.com/model'],
    ['../', 'data:image/png;base64,ABCD', 'data:image/png;base64,ABCD'],
    ['../', 'blob:local', 'blob:local'],
  ])
    assert.equal(assetURL(path, base), url)
  assert.throws(() => assetURL(''), /asset/i)
})

test('a contact field clips out-of-bounds objects and restores the fixed layer after motion', () => {
  let x = -3
  const map = createContactMap({
    bounds: [-4, -2, -2, 2],
    density: 24,
    fixed: [{ x: -3, z: 1, w: 1, d: 1, height: 0.12, opacity: 0.7 }],
    moving: () => [{ x, z: -1, w: 0.6, d: 0.8, height: 0.07, opacity: 0.85 }],
  })
  const { data, width, height } = map.texture.image
  assert.deepEqual([width, height], [48, 96])
  const sample = (i, j) => data[j * width + i]
  const base = sample(24, 72)
  assert.ok(base < 130 && sample(24, 24) < 110)
  x = 100
  map.update()
  assert.equal(sample(24, 24), 255)
  assert.equal(sample(24, 72), base)
  assert.throws(() => createContactMap({ bounds: [0, 0, 0, 1] }), /bounds/i)
  map.dispose()
})
test('arbitrary light keys clamp, interpolate and reject invalid ranges', () => {
  assert.deepEqual(blendKeys([2], 7), [0, 0, 0])
  assert.deepEqual(blendKeys([-2, 0, 4, 9], 1), [1, 2, 0.25])
  assert.deepEqual(blendKeys([0, 1], -5), [0, 1, 0])
  assert.deepEqual(blendKeys([0, 1], 3), [0, 1, 1])
  for (const keys of [[], [2, 2], [3, 1], [NaN]]) assert.throws(() => blendKeys(keys, 1), /keys/i)
})
test('response banks retain atlas and volume order including a partial last circuit bank', () => {
  const scene = { atlasSize: 2, probes: { dims: [1, 1, 2] } }
  const spec = { seasons: [-1, 1], colors: Array.from({ length: 5 }, () => [1, 1, 1]) }
  const data = Uint8Array.from({ length: 4 * 24 }, (_, i) => i)
  const maps = lightLayers(scene, spec, data.buffer)
  assert.deepEqual([...maps.atlas.image.data.slice(16, 20)], [24, 25, 26, 27])
  assert.deepEqual([...maps.grid.image.data.slice(-8)], [88, 89, 90, 91, 92, 93, 94, 95])
  assert.equal(maps.atlas.image.depth, 4)
  assert.equal(maps.grid.image.depth, 8)
  assert.throws(() => lightLayers(scene, spec, data.buffer.slice(1)), /light.*layer/i)
  maps.dispose()
})

test('probe banks tile in three axes to fit small texture limits without mixing layers', () => {
  const world = { atlasSize: 1, probes: { dims: [1, 1, 2] } }
  const source = Uint8Array.from({ length: 4 * 12 }, (_, i) => i)
  const spec = { seasons: [0, 1, 2, 3] }
  const layers = lightLayers(world, spec, source.buffer, 2)
  const { width, height, depth, data } = layers.grid.image
  assert.deepEqual([width, height, depth], [2, 2, 2])
  for (let i = 0; i < 4; i++)
    for (let z = 0; z < 2; z++) {
      assert.equal(data[4 * (z * 4 + i)], i * 12 + 4 + 4 * z)
    }
  layers.dispose()
  assert.throws(() => lightLayers(world, spec, source.buffer, 1), /texture/i)
})

test('public entry point works in Node without a DOM or shader loader', () => {
  assert.equal(typeof createEngine, 'function')
  const raw = { build() {}, lighting: { sun: new Vector3(1, 1, 0) } }
  const a = sceneOptions(raw),
    b = sceneOptions(raw)
  a.lighting.sun.set(0, 0, 0)
  assert.ok(Math.abs(b.lighting.sun.length() - 1) < 1e-8)
  assert.equal(raw.lighting.sun.y, 1)
  assert.deepEqual([...new Uint8Array(ambientSample(0.5))], [0, 0, 0, 128])
  assert.throws(() => sceneOptions({ build() {}, assets: { irradiance: 'one' } }), /probes/)
  assert.throws(() => sceneOptions({ build() {}, rendering: { camera: { far: 1, near: 2 } } }), /frustum/)
  assert.throws(() => sceneOptions({ build() {}, rendering: { responses: {} } }), /bake/)
})

test('HDR shadow and environment switches preserve finishes and direct lighting', () => {
  const raw={build(){},rendering:{shadow:false,environmentReflections:false,reflections:false,occlusion:{strength:0},materials:{types:{clearcoat:27,tintedGlass:30}}}}
  const reduced=programs(sceneOptions(raw),[])
  assert.match(reduced.common, /#define NO_SHADOWS/)
  assert.match(reduced.common, /#define NO_ENVIRONMENT_REFLECTIONS/)
  assert.equal(reduced.defines.HAS_TINTED_GLASS,1)
  assert.equal(reduced.defines.MAT_CLEARCOAT,'27.')
  assert.equal(reduced.uniforms.aoStrength.value,0)
  assert.match(reduced.fragment,/fixtureLight/)
  const full=programs(sceneOptions({build(){}}),[])
  assert.doesNotMatch(full.common,/#define NO_SHADOWS|#define NO_ENVIRONMENT_REFLECTIONS/)
  // The existing screen-space-only switch must not disable the probe.
  const ssrOnly=programs(sceneOptions({build(){},rendering:{reflections:false}}),[])
  assert.doesNotMatch(ssrOnly.common,/#define NO_ENVIRONMENT_REFLECTIONS/)
})

test('batched models pack section codes and translate every segment of a movable item', () => {
  const kit = createModelBuilder(64, { sectionStride: 16, seed: 1 })
  const item = { x: 0, y: 0, z: 0 }
  kit.group(4, 0, 0, 0, () =>
    kit.section(3, () => {
      kit.box(0, 0, 0, 1, 1, 1, [0.2, 0.2, 0.2, 3], 2)
      for (const x of [-2, 2]) kit.movable(item, () => kit.box(x, 1, 0, 1, 1, 1, [0.1, 0.1, 0.1, 7]))
    }),
  )
  const built = kit.finish()
  assert.equal(built.traceCount, 36)
  const { position, pigment, lm } = built.geometry.attributes
  assert.equal(pigment.getW(24), 55)
  assert.equal(lm.getX(48), -1)
  const before = position.array.slice()
  built.geometry.computeBoundingSphere()
  Object.assign(item, { x: 2, y: 1, z: -4 })
  built.updatePosition(item)
  assert.equal(built.geometry.boundingSphere, null)
  built.geometry.computeBoundingSphere()
  const bounds = built.geometry.boundingSphere
  built.updatePosition(item)
  assert.equal(built.geometry.boundingSphere, bounds)
  for (let i = 0; i < position.count; i++)
    assert.deepEqual(
      [
        position.getX(i) - before[i * 3],
        position.getY(i) - before[i * 3 + 1],
        position.getZ(i) - before[i * 3 + 2],
      ],
      i < 24 ? [0, 0, 0] : [2, 1, -4],
    )
  assert.throws(() => built.updatePosition({}), /unknown/i)
  built.geometry.dispose()
})

test('invalid surface IDs, regions and fixture bindings fail before GPU compilation', () => {
  assert.throws(() => sceneOptions({ build() {}, rendering: { hemisphere: 1.1 } }), /hemisphere/i)
  assert.throws(() => materialDefines({ tile: 1, gloss: 1 }), /material/)
  assert.throws(() => materialDefines({ unsupported: 9 }), /material/)
  assert.throws(() => inside('p', { q: [0, 1] }), /spatial/)
  assert.throws(() => inside('p', { x: [1, 0] }), /bounds/)
  assert.throws(() => inside('p', { z: [0, Infinity] }), /finite/)
  assert.throws(() => sections({ stride: 0 }), /stride/)
  const w = sceneOptions({
    build() {},
    rendering: { lighting: { circuits: 1, fixtures: { lights: [{ circuit: 9 }] } } },
  })
  assert.throws(() => programs(w, []), /fixture count/i)
  assert.throws(() => programs(w, [[1, 2, 3]]), /index/)
})

test('independent LED and shadow slots belong to each loaded world', () => {
  const load = (materials, groundShadows) =>
    sceneOptions({ build() {}, rendering: { materials, groundShadows } }).surfaces.uniforms
  const shadows = [{ size: [1, 2] }, { size: [3, 4], opacity: 0.6 }]
  const a = load({ leds: [23, 24] }, shadows)
  const b = load({ leds: [23, 24] }, shadows)
  a.groundTransforms.value[0].makeTranslation(3, 0, 0)
  a.ledIntensities.value[0] = 9
  assert.ok(a.groundTransforms.value[1].equals(new Matrix4()))
  assert.ok(b.groundTransforms.value[0].equals(new Matrix4()))
  assert.deepEqual([...b.ledIntensities.value], [1, 1])
  assert.equal(load({}).ledIntensities, undefined)
  assert.equal(load({}).groundTransforms, undefined)
  for (const leds of [[23, 23], [28], [-1], [1.5], 5])
    assert.throws(() => load({ types: { led: 28 }, leds }), /LED/)
  assert.throws(() => load({ leds: [24], surfaces: [{ id: 24 }] }), /duplicate/)
  for (const shadow of [{ size: [0, 4] }, { size: [1] }, { size: [1, 2], opacity: 2 }])
    assert.throws(() => load({}, [shadow]), /shadow/)
})

test('mesh cutouts stay in main, outside helpers writing the fragment output on D3D11', () => {
  const world = sceneOptions({
    build() {},
    rendering: { materials: { types: { mesh: 4, luminaire: 5 } } },
  })
  const { fragment } = programs(world, [])
  const [helpers, main] = fragment.split('void main()')
  assert.doesNotMatch(helpers, /\bdiscard\s*;/)
  assert.match(main, /MAT_MESH[^;]*discard;/)
})

test('local daylight works for fractional time zones, rotation and a DST transition', () => {
  const east = createSunPath({ latitude: 27.71, longitude: 85.32, timeZone: 'Asia/Kathmandu', bearing: 90 })
  assert.equal(east.solarDay('2026-02-14').offset, 345)
  assert.ok(Math.abs(east.localSun(-Math.PI / 2, 0).z + 1) < 1e-8)
  const site = createSunPath({ latitude: 48.86, longitude: 2.35, timeZone: 'Europe/Paris' })
  assert.equal(site.solarDay('2026-03-28').offset, 60)
  assert.equal(site.solarDay('2026-03-29').offset, 120)
  const solar = site.sunlightAt('2026-07-20', 750)
  const orig = solar.direction.clone()
  const rain = daylight({ minutes: 750, solar, weather: 'rain' })
  assert.deepEqual(solar.direction, orig)
  assert.ok(rain.animated && rain.weather[1] === 1)
  assert.deepEqual(lightWeights([0, 0.5, 1], 0.25), [0.5, 0.5, 0])
  assert.throws(() => createSunPath({ latitude: 91, longitude: 1 }), /coordinates/)
})

test('lighting channel packing uses linear luminance and preserves the other three channels', () => {
  const out = Buffer.from([4, 5, 6, 7])
  channel(Buffer.from([255, 0, 0, 10]), out, 1)
  assert.deepEqual([...out], [4, Math.round(255 * Math.sqrt(0.2126)), 6, 7])
  assert.throws(() => channel(out, out, 1.5), /channel/)
})

test('rigid motion updates only the selected vertices and normals from the original pose', () => {
  const b = createModelBuilder(64)
  const part = {}
  b.box(0, -1, 0, 10, 1, 10, [1, 1, 1, 8])
  for (const x of [-1, 1]) b.movable(part, () => b.box(x, 0, 0, 1, 1, 1, [1, 0, 0, 8]))
  const model = b.finish()
  const g = model.geometry
  const { position, normal } = g.attributes
  const before = position.clone(),
    normals = normal.clone()
  g.computeBoundingSphere()
  g.computeBoundingSphere = () => assert.fail('rescanned static geometry')
  const m = new Matrix4().makeRotationZ(Math.PI / 2).setPosition(120, 2, 0)
  model.updateTransform(part, m)
  model.updateTransform(part, m)
  for (let i = 0; i < position.count; i++) {
    const p = new Vector3().fromBufferAttribute(before, i)
    const n = new Vector3().fromBufferAttribute(normals, i)
    if (i >= 24) {
      p.applyMatrix4(m)
      n.transformDirection(m)
    }
    assert.ok(p.distanceTo(new Vector3().fromBufferAttribute(position, i)) < 1e-5)
    assert.ok(n.distanceTo(new Vector3().fromBufferAttribute(normal, i)) < 1e-5)
    assert.ok(g.boundingSphere.containsPoint(p))
  }
  for (const attr of [position, normal]) assert.ok(attr.updateRanges.every((r) => r.start >= 72))
  assert.throws(() => model.updateTransform({}, m), /unknown/i)
})

test('movable buffers match Three.js float for float across repeated transforms', () => {
  const b = createModelBuilder(32)
  const item = {}
  b.movable(item, () => b.oval(0.7, -0.3, 0.1, 0.2, 1.4, 0.8, [1, 0, 0, 8]))
  const model = b.finish()
  const { position, normal } = model.geometry.attributes
  const points = position.clone(), directions = normal.clone()
  const projective = new Matrix4().makeRotationY(1.7).setPosition(5, -12, Math.PI)
  projective.elements[3] = 0.15
  projective.elements[7] = -0.07
  for (const matrix of [projective, new Matrix4().makeScale(0, 0, 0), new Matrix4()]) {
    model.updateTransform(item, matrix)
    const p = points.clone(), n = directions.clone()
    p.applyMatrix4(matrix)
    n.transformDirection(matrix)
    assert.deepEqual(position.array, p.array)
    assert.deepEqual(normal.array, n.array)
  }
})

test('repeating a pose skips uploads without hiding direct geometry edits', () => {
  const b = createModelBuilder(32)
  const item = {}, other = {}
  for (const id of [item, other]) b.box(0, 0, 0, 1, 1, 1, [1, 1, 1, 8])
  for (const id of [item, other]) b.movable(id, () => b.box(0, 0, 0, 1, 1, 1, [1, 1, 1, 8]))
  const model = b.finish()
  const { position, normal, spin, edge } = model.geometry.attributes
  assert.equal(spin, undefined)
  assert.equal(edge, undefined)
  const pose = new Matrix4().makeTranslation(3, 0, 0)
  model.updateTransform(item, pose)
  model.updateTransform(other, pose)
  const versions = () => [position.version, normal.version, model.movableRanges(item)[0].version]
  const recorded = versions()
  model.updateTransform(item, pose.clone())
  assert.deepEqual(versions(), recorded)
  const original = position.getX(48)
  position.setX(48, 42)
  position.needsUpdate = true
  model.updateTransform(item, pose)
  assert.equal(position.getX(48), original)
  pose.setPosition(5, 0, 0)
  model.updateTransform(item, pose)
  assert.equal(position.getX(48), original + 2)
})

test('GPU rigid poses preserve local buffers, copy coordinates, bounds and CPU picking', () => {
  const b = createModelBuilder(32, { gpuTransforms: true })
  const item = { x: 0, z: 0 }
  for (const x of [-1, 1]) b.movable(item, () => b.box(x, 0, 0, 1, 1, 1, [1, 0, 0, 8]))
  const model = b.finish()
  const { position, normal } = model.geometry.attributes
  const local = position.clone()
  const matrix = new Matrix4().makeRotationZ(0.7).setPosition(200, 1, 0)
  model.updateTransform(item, matrix)
  const version = model.rigid.version
  model.updateTransform(item, matrix)
  assert.equal(model.rigid.version, version)
  assert.equal(position.version + normal.version, 0)
  assert.deepEqual(position.array, local.array)
  const expected = local.clone().applyMatrix4(matrix)
  assert.deepEqual(model.rigid.pickGeometry().attributes.position.array, expected.array)
  for (let i = 0; i < position.count; i++)
    assert.ok(model.geometry.boundingSphere.containsPoint(new Vector3().fromBufferAttribute(expected, i)))
  assert.deepEqual(model.copyParts(item)[0].attributes.position.array, local.array.slice(0, 72))
  item.x = 1
  model.updatePosition(item)
  assert.equal(model.rigid.pickGeometry().attributes.position.getX(0), local.getX(0) + 1)
  assert.ok(model.rigid.version > version)
})

test('shader generators omit unbound presets and preserve finishes that need the substrate', () => {
  const load = (materials, options = {}) =>
    programs(sceneOptions({ build() {}, rendering: { materials, ...options } }), [])
  const bare = load({ types: { paint: 11 }, surfaces: [{ id: 12 }] })
  assert.doesNotMatch(bare.fragment, /float brushing=|float quartz=|float filament=|vec3 muslin=|float grout=/)
  assert.match(bare.fragment, /kind==MAT_PAINT/)
  assert.match(bare.fragment, /independentFinish\(float kind\)\{return \(kind==11\.\|\|kind==12\.\)/)
  const full = load({ types: { steel: 11, quartz: 12, rug: 13, snow: 14, ice: 15 } })
  assert.match(full.fragment, /float brushing=/)
  assert.match(full.fragment, /float quartz=/)
  assert.match(full.fragment, /independentFinish\(float kind\)\{return \(kind==11\.\|\|kind==15\.\)/)
  assert.equal(load({ types: { led: 22 } }).defines.HAS_CUTOUT, false)
})

test('road and motion settings reject invalid units before allocating render targets', () => {
  for (const rendering of [
    { renderScale: 0 },
    { renderScale: Infinity },
    { occlusion: { scale: 0.1 } },
    { reflections: { scale: 2 } },
    { volumetrics: { steps: 0 } },
    { shadow: { secondarySamples: 4 } },
    { asphalt: { tileSize: 0 } },
    { asphalt: { wetness: 2 } },
    { asphalt: { relief: -1 } },
    { motionBlur: NaN },
    { motionBlur: -1 },
  ])
    assert.throws(() => sceneOptions({ build() {}, rendering }), RangeError)
  assert.equal(materialDefines({ roadPaint: 29 }).MAT_ROADPAINT, '29.')
})

test('spotlight direction, cone limits and distance fade are independent per lamp', () => {
  function prepare(spot) {
    const lights = [{ cone: 1 }, { spot }]
    return programs(sceneOptions({ build() {}, rendering: { lighting: { fixtures: { lights } } } }), [[], []])
  }
  const { uniforms } = prepare({ direction: [0, 0, -4], inner: 0, outer: 60, range: [8, 24] })
  assert.deepEqual(uniforms.fixtureDirection.value[1].toArray(), [0, 0, -1])
  const limits = uniforms.fixtureSpot.value[1]
  assert.ok(Math.abs(limits.x - 0.5) < 1e-6)
  assert.deepEqual([limits.y, limits.z, limits.w], [1, 64, 576])
  assert.equal(uniforms.fixtureColor.value[0].w, 1)
  for (const spot of [
    { direction: [0, 0, 0] },
    { direction: [1, NaN, 0] },
    { inner: 15, outer: 15 },
    { inner: -1 },
    { outer: 100 },
    { range: [5, 2] },
    { range: [1, Infinity] },
  ])
    assert.throws(() => prepare(spot), /spot/i)
})

test('reflection trace limits and ripple scale require finite physical values', () => {
  const withSettings = (reflections) => sceneOptions({ build() {}, rendering: { reflections } })
  for (const settings of [{ distance: 0 }, { distance: Infinity }, { ripple: -1 }, { ripple: NaN }])
    assert.throws(() => withSettings(settings), /reflection/i)
  for (const settings of [false, true, { distance: 45, ripple: 0 }]) withSettings(settings)
})

test('sun visibility and height haze are optional and have independent world-space bounds', () => {
  const mask = { origin: [-60, 12], size: [400, 800] }
  const load = (sunMask, height) => sceneOptions({ build() {}, rendering: { sunMask, haze: { height } } })
  assert.throws(() => load({}), /sun mask/i)
  for (const bad of [{ origin: [2] }, { origin: [NaN, 0] }, { size: [2, 0] },
    { size: [-1, 4] }, { size: [2, 3, 4] }, { strength: -1 }, { strength: 1.01 }]) {
    assert.throws(() => load({ ...mask, ...bad }), /sun mask/i)
  }
  for (const height of [{}, { base: Infinity, falloff: 5 }, { base: 0, falloff: 0 }, { base: 0, falloff: -1 }])
    assert.throws(() => load(null, height), /haze height/i)
  for (const world of [load(), load({ ...mask, strength: 0 })]) {
    const p = programs(world, [])
    assert.ok(!world.surfaces.maps.some(({ key }) => key === 'sunMask'))
    assert.ok(!p.uniforms.sunMaskBounds && !p.uniforms.hazeHeight)
  }
  const world = load(mask, { base: -12, falloff: 25 })
  const { uniforms } = programs(world, [])
  assert.ok(world.surfaces.maps.some(({ key }) => key === 'sunMask'))
  assert.deepEqual(uniforms.sunMaskBounds.value.toArray(), [-60, 12, 1 / 400, 1 / 800])
  assert.equal(uniforms.sunMaskStrength.value, 1)
  assert.deepEqual(uniforms.hazeHeight.value.toArray(), [-12, 1 / 25])
  assert.equal(programs(load({ ...mask, strength: 0.4 }), []).uniforms.sunMaskStrength.value, 0.4)
})

test('cliff relief and forward haze have independent settings', () => {
  for (const rendering of [
    { cliff: { tileSize: 0 } },
    { cliff: { relief: -1 } },
    { haze: { sunGlow: Infinity } },
    { haze: { sunGlow: -0.5 } },
  ])
    assert.throws(() => sceneOptions({ build() {}, rendering }), RangeError)
  const world = sceneOptions({ build() {}, rendering: { materials: { types: { cliff: 31 } } } })
  const { uniforms, defines } = programs(world, [])
  assert.equal(defines.MAT_CLIFF, '31.')
  assert.equal(defines.CLIFF_MAP, undefined)
  assert.deepEqual(uniforms.cliffParams.value.toArray().slice(0, 2), [8, 1])
})

test('surface bindings use local IDs, share texture slots, and skip unused presets', () => {
  const materials = {
    surfaces: [
      { id: 4, texture: 'linen-swatch', projection: 'triplanar', relief: 0.002 },
      { id: 7, texture: 'linen-swatch', projection: 'uv', roughness: 0.2 },
    ],
  }
  const world = sceneOptions({ build() {}, rendering: { materials } })
  const { fragment, uniforms } = programs(world, [])
  assert.doesNotMatch(fragment, /linen-swatch|cliffSurface|frozenSurface|roadSurface/)
  assert.match(fragment, /triplanar\(/)
  assert.equal(world.surfaces.maps.length, 1)
  assert.equal(world.surfaces.reflections, false)
  assert.equal(uniforms.iceParams, undefined)
  const plain = programs(sceneOptions({ build() {}, rendering: { materials: { types: { paint: 2 } } } }), [])
  assert.doesNotMatch(plain.fragment, /triplanar\(|cliffSurface|frozenSurface|roadSurface/)
})

test('custom surfaces reject duplicate bindings, unsafe projections and invalid physical values', () => {
  const load = (...surfaces) =>
    sceneOptions({ build() {}, rendering: { materials: { types: { gloss: 6 }, surfaces } } })
  for (const settings of [
    { id: 6 },
    { id: -1 },
    { id: 0.5 },
    { projection: 'bad' },
    { tileSize: 0 },
    { relief: -1 },
    { roughness: NaN },
    { roughness: 1.1 },
    { reflection: -1 },
    { emission: -1 },
    { emission: Infinity },
    { texture: 'fabric', alphaMode: 'invalid' },
    { alphaMode: 'blend' },
    { texture: 2 },
  ])
    assert.throws(() => load({ id: 9, ...settings }), /surface/i)
  assert.throws(() => load({ id: 5 }, { id: 5 }), /surface/i)
})

test('surface shaders keep live uniforms and reject invalid bindings before compilation', () => {
  const plan = (shader) => sceneOptions({ build() {}, rendering: { materials: { shader } } })
  const fragment = 'bool shadeSurface(float id,vec3 p,vec3 n,vec3 v,vec3 a,vec2 uv,out vec3 c){return false;}'
  const uPower = { value: 1 }
  const custom = programs(plan({ fragment, uniforms: { uPower } }), [])
  assert.equal(custom.uniforms.uPower, uPower)
  assert.ok(custom.fragment.includes(fragment))
  assert.ok(!custom.depth.includes(fragment))
  assert.ok(!programs(plan(undefined), []).fragment.includes(fragment))
  assert.throws(() => plan({ fragment: ' ' }), /fragment/)
  for (const uniforms of [{ time: uPower }, { 'u-bad': uPower }, { uPower: 1 }, { uPower: {} }, []])
    assert.throws(() => plan({ fragment, uniforms }), /uniform/)
})

test('surface layers bind linear UV masks and only allocate object detail for active layers', () => {
  const plan = (layers) => sceneOptions({ build() {}, rendering: { materials: { layers } } }).surfaces
  const masked = plan([{ id: 14, mask: 'patina' }])
  assert.equal(masked.maps[0].srgb, false)
  assert.equal(masked.maps[0].key, 'patina')
  assert.ok(!masked.defines.OBJECT_DETAIL)
  assert.ok(plan([{ id: 7, beads: 0.35, flakes: 1 }]).defines.OBJECT_DETAIL)
  for (const layer of [{ id: 1, mask: 4 }, { id: 4, beads: 2 }, { id: 4, flakes: -1 }, { id: NaN }])
    assert.throws(() => plan([layer]), /layer/i)
  assert.throws(() => plan([{ id: 1 }, { id: 1 }]), /layer/i)
})
