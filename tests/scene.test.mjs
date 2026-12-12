import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHall, atlasSize, pack } from '../src/hall.js'
import { Vector3 } from 'three'

test('lightmap charts have intact gutters and never overlap', () => {
  const { charts } = createHall()
  assert.ok(charts.length > 100)
  const used = new Uint8Array(atlasSize ** 2)
  for (const { x, y, w, h, u, v, n } of charts) {
    assert.ok(x >= 1 && y >= 1 && x + w < atlasSize && y + h < atlasSize)
    assert.ok(Math.abs(u.dot(v)) < 0.0001)
    assert.ok(Math.abs(n.dot(v)) < 0.0001 && Math.abs(n.dot(u)) < 0.0001)
    for (let j = y - 1; j <= y + h; j++)
      for (let i = x - 1; i <= x + w; i++) if (used[j * atlasSize + i]++) assert.fail('overlap')
  }
  assert.throws(() => pack([{ w: atlasSize, h: 1 }]))
})
test('the baker sees the same stone corners as the renderer', () => {
  const { charts, geometry } = createHall()
  const { position, lm } = geometry.attributes
  for (const { x, y, w, h, p, u, v, offset } of charts) {
    for (let i = offset; i < offset + 4; i++) {
      const s = (lm.getX(i) * atlasSize - x - 0.5) / (w - 1)
      const t = (lm.getY(i) * atlasSize - y - 0.5) / (h - 1)
      const q = p.clone().addScaledVector(u, s).addScaledVector(v, t)
      assert.ok(q.distanceTo(new Vector3().fromBufferAttribute(position, i)) < 1e-4)
    }
  }
})

import { serialize, digest } from '../bake/geometry.mjs'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { probes } from '../src/hall.js'

test('baked buffers match the geometry and grid used in the browser', () => {
  const manifest = JSON.parse(readFileSync('bake/manifest.json'))
  assert.equal(
    digest(serialize()),
    manifest.geometry,
    'Geometry changed. Run npm run bake to refresh lighting.',
  )
  const lightmap = gunzipSync(readFileSync('public/irradiance.bin'))
  const volume = readFileSync('public/probes.bin')
  assert.equal(lightmap.length, atlasSize ** 2 * 4)
  assert.equal(
    volume.length,
    probes.dims.reduce((x, y) => x * y, 4),
  )
  for (const data of [lightmap, volume]) {
    let indirect = 0,
      sky = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] + data[i + 1] + data[i + 2] > 0) indirect++
      if (data[i + 3] > 0) sky++
    }
    assert.ok(indirect > data.length / 100 && sky > data.length / 100)
  }
})
