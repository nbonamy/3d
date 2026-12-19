import test from 'node:test'
import assert from 'node:assert/strict'
import { assetURL } from '../engine/assets.js'
import { createContactMap } from '../engine/contacts.js'
import { lightLayers, blendKeys } from '../engine/layers.js'
import { createModelBuilder, createSunPath, daylight, createEngine, lightWeights } from '../engine/index.js'
import { sceneOptions, ambientSample } from '../engine/world.js'
import { programs } from '../engine/render/programs.js'
import { Vector3 } from 'three'
import { materialDefines } from '../engine/render/surfaces.js'
import { inside } from '../engine/render/regions.js'
import { sections } from '../engine/render/sections.js'
import { channel } from '../bake/layers.mjs'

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
