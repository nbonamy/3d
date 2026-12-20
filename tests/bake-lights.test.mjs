import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { Vector3 } from 'three'
import { createBuilder } from '../engine/index.js'
import { serialize } from '../bake/geometry.mjs'
import { bakeLayers } from '../bake/layers.mjs'

const world = {
  atlasSize: 64,
  probes: { lo: [-0.5, 0.3, -0.5], hi: [0.5, 0.6, 0.5], dims: [2, 2, 2] },
  lighting: {
    sun: new Vector3(0, 1, 0),
    sunlight: [0, 0, 0],
    skyTint: [0, 0, 0],
    core: new Vector3(),
    bulb: [0, 0, 0],
  },
  build() {
    const b = createBuilder(64)
    // All illumination comes from paths bouncing off the white ceiling.
    b.box(0, 0, 0, 1, 0.1, 1, [1, 1, 1, 8], 4)
    b.box(0, 2, 0, 8, 0.1, 8, [1, 1, 1, 8], 0)
    return b.finish()
  },
}

test('baked fixtures preserve existing scene signatures and validate light data', () => {
  const withLights = (bakeLights) => serialize({ ...world, lighting: { ...world.lighting, bakeLights } })
  const red = { position: [-1, 1, 0], color: [3, 0, 0] }
  assert.deepEqual(withLights([]), serialize(world))
  assert.notDeepEqual(withLights([red]), serialize(world))
  for (const lights of [
    1,
    [null],
    [{ ...red, color: [1, 2] }],
    [{ ...red, position: [1, 2, NaN] }],
    [{ ...red, color: [1, -1, 1] }],
  ])
    assert.throws(() => withLights(lights), /bakeLights/)
})

test('one RGB pass gathers two visible fixtures and blocks the light above the ceiling', (t) => {
  const root = mkdtempSync(join(tmpdir(), '3d-bake-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bakeLights = [
    { position: [-1, 1, 0], color: [2, 0, 0] },
    { position: [1, 1, 0], color: [0, 0, 2] },
    { position: [0, 3, 0], color: [0, 30, 0] },
  ]
  const { buffers } = bakeLayers(world, [{ ...world.lighting, bakeLights }], {
    root,
    samples: 64,
    threads: 2,
  })
  for (const data of [gunzipSync(buffers.irradiance), buffers.probes]) {
    const peak = [0, 0, 0]
    for (let i = 0; i < data.length; i += 4)
      for (let j = 0; j < 3; j++) peak[j] = Math.max(peak[j], data[i + j])
    assert.ok(peak[0] > 25 && peak[2] > 25 && peak[1] === 0, String(peak))
  }
})
