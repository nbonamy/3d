import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCloudNoise } from '../engine/clouds.js'

// A discontinuity at any tile face would draw a grid thousands of metres wide.
test('the procedural cloud volume wraps smoothly on every axis at all three scales', () => {
  const dim = 64
  const field = createCloudNoise(dim)
  assert.ok(field instanceof Uint8Array)
  assert.equal(field.length, dim ** 3 * 4)
  assert.deepEqual(field, createCloudNoise(dim))
  const strides = [4, 4 * dim, 4 * dim * dim]
  for (const stride of strides) {
    for (let k = 0; k < 4; k++) {
      let edge = 0,
        interior = 0,
        total = 0,
        variance = 0
      for (let i = k; i < field.length; i += 4) {
        const a = field[i]
        total += a
        variance += a * a
        if (Math.floor(i / stride) % dim === 0) edge += Math.abs(a - field[i + (dim - 1) * stride])
        else interior += Math.abs(a - field[i - stride])
      }
      const mean = total / dim ** 3
      assert.ok(mean > 30 && mean < 225 && variance / dim ** 3 - mean ** 2 > 300)
      assert.ok(edge * (dim - 1) < 1.5 * interior, 'seam on axis ' + stride + ', channel ' + k)
    }
  }
})
