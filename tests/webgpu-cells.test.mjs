import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, BufferAttribute, BufferGeometry, DynamicDrawUsage, OrthographicCamera, Vector3 } from 'three'
import { drawCells } from '../engine/webgpu/cells.js'

function setup() {
  const box = x => new Box3(new Vector3(x - .5, 0, -3), new Vector3(x + .5, .5, -2))
  const geometry = new BufferGeometry()
  const pigments = new Float32Array(14 * 4)
  for (const [i, k] of [[0, 7], [1, 3], [3, 35], [5, 7], [6, 39], [7, 3]]) pigments[4 * i + 3] = k
  geometry.setAttribute('pigment', new BufferAttribute(pigments, 4))
  const input = new Uint32Array([0,2,3, 1,3,4, 2,0,1, 3,1,2, 4,0,1, 5,0,1, 6,0,1, 7,3,2, 8,3,2])
  geometry.setIndex(new BufferAttribute(input, 1).setUsage(DynamicDrawUsage))
  const cells = [
    { indices: input.slice(0, 9), bounds: box(0) },
    { indices: input.slice(9, 18), bounds: box(6) },
  ]
  const camera = new OrthographicCamera(-1, 1, 1, -1, .1, 5)
  const rules = { stride: 32, alpha: 3, glass: 7 }
  const batch = drawCells(geometry, cells, 18, rules)
  const ids = pass => {
    camera.updateMatrixWorld()
    const result = []
    batch.draw(camera, pass, (start, length) => {
      for (let i = start; i < start + length; i += 3) result.push(batch.index.array[i])
    })
    return result
  }
  return { geometry, cells, camera, ids, batch, rules }
}

test('camera and light cull independently, retaining the moving suffix and glass order', () => {
  const { geometry, camera, ids, batch } = setup()
  const original = geometry.index.array.slice()
  assert.deepEqual(ids('solid'), [2,8])
  assert.deepEqual(ids('glass'), [0,6])
  assert.deepEqual(ids('cutout'), [1,7])
  camera.position.x = 6
  assert.deepEqual(ids('shadow'), [4,8,3,7])
  assert.deepEqual(ids('solid'), [4,8])
  assert.deepEqual(ids('glass'), [5,6])
  camera.position.x = 3
  assert.deepEqual(ids('shadow'), [8,7])
  assert.deepEqual(ids('glass'), [6])
  assert.deepEqual(geometry.index.array, original)
  assert.ok(batch.valid(geometry))
  geometry.attributes.pigment.needsUpdate = true
  assert.ok(!batch.valid(geometry))
})

test('incomplete coverage, invalid indices and changing index layouts cannot leave stale geometry', () => {
  const { geometry, cells, rules, batch } = setup()
  assert.throws(() => drawCells(geometry, cells, 15, rules), /cover/i)
  cells[0].indices[1] = 100
  assert.throws(() => drawCells(geometry, cells, 18, rules), /index/i)
  geometry.index.needsUpdate = true
  assert.ok(!batch.valid(geometry))
})

test('blended groups keep source order and stay out of opaque, glass and shadow draws', () => {
  const { geometry, cells, rules, camera } = setup()
  const batch = drawCells(geometry, cells, 18, { ...rules, blended: [0, 5] })
  camera.updateMatrixWorld()
  const ids = pass => {
    const result = []
    batch.draw(camera, pass, (start, length) => {
      for (let i = start; i < start + length; i += 3) result.push(batch.index.array[i])
    })
    return result
  }
  assert.deepEqual(ids('blend'), [2,8])
  assert.deepEqual(ids('shadow'), [1,7])
  assert.deepEqual(ids('solid'), [])
  assert.deepEqual(ids('glass'), [0,6])
})
