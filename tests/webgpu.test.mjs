import test from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4, Vector3 } from 'three'
import { openPreview } from '../engine/webgpu/preview.js'
import { programKey, drawList, writeUniforms } from '../engine/webgpu/programs.js'
import { statistics, measureDrive, sameDrive } from '../tools/webgpu/measure.mjs'
import { shaderInputs } from '../tools/webgpu/compile.mjs'

test('the shader key includes both stages and active defines, independent of property order', () => {
  const key = (defines, fragmentShader = 'frag') => programKey({ vertexShader: 'v', fragmentShader, defines })
  assert.equal(key({ B: 2, A: 1 }), key({ A: 1, B: 2, OMIT: false }))
  assert.notEqual(key({ A: 1 }), key({ A: 2 }))
  assert.notEqual(key({ A: 1 }), key({ A: 1 }, 'alternate'))
})

test('the WebGPU draw list keeps depth order, excludes hidden subtrees and draws glass last', () => {
  const mesh = (name, renderOrder = 0, transparent = false, children = []) =>
    ({ isMesh: true, material: { transparent }, name, visible: true, renderOrder, children })
  const hidden = { ...mesh('hidden', 0, false, [mesh('child')]), visible: false }
  const main = mesh('opaque', 0, false, [mesh('sky', 1000), mesh('glass', -1, true), hidden])
  assert.deepEqual(drawList(main).map(x => x.name), ['opaque', 'sky', 'glass'])
})

test('shader fields use padded uniform slots and explicit matching varying locations', () => {
  const result = shaderInputs(
    'in vec3 position;out vec2 uv0; flat out float id; uniform mat4 projectionMatrix; void main(){}',
    'flat in float id; in vec2 uv0; uniform vec3 lamps[2];uniform bool visible;out vec4 color; void main(){}',
  )
  const { fields, floats, vert, frag } = result
  assert.match(vert, /location=0\) out vec2 uv0/)
  assert.match(frag, /location=0\) in vec2 uv0/)
  assert.match(frag, /location=1\) flat in float id/)
  const dst = new Float32Array(floats)
  writeUniforms(fields, dst, { lamps: { value: [new Vector3(1, 2, 3), new Vector3(4, 5, 6)] }, visible: { value: true } },
    { projectionMatrix: new Matrix4().makeTranslation(5, 6, 7) })
  assert.deepEqual([...dst.slice(12, 24)], [5, 6, 7, 1, 1, 2, 3, 0, 4, 5, 6, 0])
  assert.equal(new Int32Array(dst.buffer)[24], 1)
})

test('pacing counts the last frame and distinguishes a late refresh from a 50 ms stall', async () => {
  let index = 0, time = 0
  const ticks = [1, 100, 116, 132, 157, 210]
  const drive = {
    canvas: { width: 800, height: 600 }, frame() { index++; time++ },
    sample(states, i) { states[i] = index }, completed() {},
  }
  const run = await measureDrive(drive, {
    frames: 4, warmup: 1, stride: 1,
    next: () => (time = ticks.shift()), now: () => time,
  })
  assert.deepEqual(run.intervals, [16, 16, 25, 53])
  assert.deepEqual(run.callbackGaps, [16, 16, 25, 53])
  assert.deepEqual([...run.states], [2, 3, 4, 5])
  assert.equal(run.times.spikes, 2)
  assert.equal(run.times.stalls, 1)
  assert.equal(run.times.p99, 53)
  assert.equal(run.submission.mean, 1)
  assert.ok(sameDrive(run, run))
  assert.throws(() => sameDrive(run, { ...run, width: 640 }), /sizes/)
  assert.throws(() => sameDrive(run, { ...run, states: [2, 3, 4, 6] }), /sample 3/)
  assert.throws(() => statistics([NaN]), /finite/)
})

test('batch timing includes device completion and divides the last batch by its actual size', async () => {
  let t = 0, draws = 0, completed = 0
  const drive = {
    canvas: { width: 900, height: 600 }, frame() { draws++; t += 2 },
    sample(states, i) { states[i] = draws }, completed() { t += 4; completed++ },
  }
  const run = await measureDrive(drive, {
    warmup: 1, batch: 2, frames: 5, stride: 1, next: () => (t += 10), now: () => t,
  })
  assert.deepEqual(run.intervals, [4, 4, 6])
  assert.equal(run.callbackGaps, undefined)
  assert.deepEqual([...run.states], [2, 3, 4, 5, 6])
  assert.equal(completed, 5)
  assert.equal(run.submission.mean, 2)
})

test('callback lateness is visible even on an evenly spaced animation clock', async () => {
  let now = 0
  const callbacks = [[10, 10], [26, 42], [42, 44]]
  const run = await measureDrive({
    canvas: { width: 800, height: 600 }, frame() { now++ }, sample() {}, completed() {},
  }, {
    frames: 2, stride: 1, warmup: 0, now: () => now,
    next() {
      const [stamp, wall] = callbacks.shift()
      now = wall
      return stamp
    },
  })
  assert.deepEqual(run.intervals, [16, 16])
  assert.deepEqual(run.callbackGaps, [32, 2])
})

test('a viewport change or cancellation invalidates the run', async () => {
  const canvas = { width: 900, height: 600 }
  const options = { warmup: 0, frames: 2, stride: 1, next: () => 0 }
  const drive = { canvas, frame() { canvas.width++ }, sample() {}, completed() {} }
  await assert.rejects(measureDrive(drive, options), /Viewport changed/)
  const signal = AbortSignal.abort(Error('Tab hidden'))
  await assert.rejects(measureDrive(drive, { ...options, signal }), /Tab hidden/)
  await assert.rejects(measureDrive(drive, { ...options, frames: 1 }), /Viewport changed/)
  const controller = new AbortController()
  await assert.rejects(measureDrive({ ...drive, frame() { controller.abort(Error('Interrupted')) } },
    { ...options, frames: 1, signal: controller.signal }), /Interrupted/)
})

test('invalid preview requests fail before loading a scene or allocating a device', async () => {
  const describe = () => assert.fail('Unexpected scene request')
  await assert.rejects(openPreview(describe, { backend: 'invalid' }), /Invalid backend/)
  await assert.rejects(openPreview(describe, { width: 0, height: 600 }), /Invalid viewport/)
})

test('reflection cameras use their actual world position', () => {
  const dst = new Float32Array(4)
  writeUniforms([{ name: 'cameraPosition', type: 'vec3', count: 1, offset: 0 }], dst, {}, {
    position: new Vector3(), matrixWorld: new Matrix4().makeTranslation(3, 5, -12),
  })
  assert.deepEqual([...dst], [3, 5, -12, 0])
})
