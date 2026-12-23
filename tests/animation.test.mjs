import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createRig, createAnimator, createModelBuilder, solveTwoBoneIK } from '../engine/index.js'

const v = (...xyz) => new T.Vector3(...xyz)
const close = (x, y, eps = 1e-5) => assert.ok(Math.abs(x - y) < eps, `${x} ≠ ${y}`)
const point = (bone) => bone.getWorldPosition(v())
const chain = () =>
  createRig([
    { name: 'hip' },
    { name: 'knee', parent: 'hip', position: [0, -1, 0] },
    { name: 'foot', parent: 'knee', position: [0, -1, 0] },
  ])

test('rig binds weighted vertices in rest space and allows manual poses, reset and attachments', () => {
  const rig = chain()
  const g = new T.PlaneGeometry(1, 1).translate(0, -1, 0)
  const mesh = rig.bind(g, (x, y) => (y < -1 ? { hip: 1, knee: 3 } : 'hip'))
  const marker = new T.Object3D()
  rig.bone('foot').add(marker)
  assert.equal(mesh.skeleton, rig.skeleton)
  close(mesh.geometry.attributes.skinWeight.getY(2), 0.75)
  const base = v().fromBufferAttribute(g.attributes.position, 2)
  close(mesh.getVertexPosition(2, v()).distanceTo(base), 0)
  rig.bone('knee').rotation.z = Math.PI / 2
  rig.root.position.x = 2
  rig.root.updateMatrixWorld(true)
  close(point(marker).distanceTo(v(3, -1, 0)), 0)
  close(mesh.getVertexPosition(2, v()).distanceTo(v(2.25, -1.5, 0)), 0)
  rig.reset()
  close(point(marker).distanceTo(v(2, -2, 0)), 0)
  assert.equal(g.hasAttribute('skinWeight'), false)
})

test('rig names, hierarchy, transforms and weights reject authoring mistakes early', () => {
  assert.throws(() => createRig([]), /joint|bone/i)
  assert.throws(() => createRig([{ name: 'a' }, { name: 'a' }]), /duplicate/i)
  assert.throws(() => createRig([{ name: 'a', parent: 'a' }]), /parent/i)
  assert.throws(() => createRig([{ name: 'a', position: [0, 0, NaN] }]), /position/i)
  const rig = chain()
  const g = new T.PlaneGeometry()
  assert.throws(() => rig.bone('missing'), /missing/)
  for (const bad of ['paw', {}, { knee: NaN }, { hip: -1 }, { foot: 0 }])
    assert.throws(() => rig.bind(g, () => bad), /bone|weight/i)
})

test('skeletal poses are isolated from the static bake, movable ranges and source geometry', () => {
  const rig = chain()
  const skin = rig.bind(new T.BoxGeometry(1, 1, 1), 'hip')
  const b = createModelBuilder(64)
  const item = {}
  b.box(0, 0, 0, 1, 1, 1, [1, 0, 0, 8], 2)
  b.section(2, () => b.skinned(skin, [1, 1, 0, 8]))
  b.movable(item, () => b.box(0, 0, 0, 1, 1, 1, [1, 0, 0, 8]))
  const model = b.finish()
  const { position, lm, pigment } = model.geometry.attributes
  assert.equal(model.traceCount, 36)
  assert.equal(position.count, 72)
  assert.equal(lm.getY(48), -2)
  assert.equal(pigment.getW(48), 72)
  assert.equal(skin.geometry.hasAttribute('pigment'), false)
  const version = position.version
  const p = model.skinning
  const start = p.version
  rig.root.position.x = 20
  p.update()
  assert.ok(p.version > start)
  const changed = p.version
  p.update()
  assert.equal(p.version, changed)
  assert.equal(position.version, version)
  assert.ok(model.geometry.boundingSphere.containsPoint(v(20.5, 0, 0)))
  model.updateTransform(item, new T.Matrix4().makeTranslation(3, 0, 0))
  assert.equal(position.getX(24), position.getX(0) + 3)
  assert.equal(position.getX(48), position.getX(0))
  model.geometry.dispose()
})

test('two-bone IK respects the pole and the parent frame and clamps unreachable targets', () => {
  const rig = chain()
  rig.root.position.set(1, 2, 0)
  rig.root.rotation.y = Math.PI / 2
  rig.root.scale.setScalar(1.5)
  const [hip, knee, foot] = rig.skeleton.bones
  const target = v(1, 0, 0)
  solveTwoBoneIK(hip, knee, foot, target, v(1, 0, 4))
  close(point(foot).distanceTo(target), 0)
  close(point(knee).z, Math.sqrt(1.25))
  solveTwoBoneIK(hip, knee, foot, target, v(1, 0, -4))
  close(point(knee).z, -Math.sqrt(1.25))
  solveTwoBoneIK(hip, knee, foot, v(1, -8, 0), v(1, 1, 0))
  close(point(foot).distanceTo(v(1, -1, 0)), 0)
  solveTwoBoneIK(hip, knee, foot, point(hip), point(hip))
  close(point(foot).distanceTo(point(hip)), 0)
  assert.throws(() => solveTwoBoneIK(hip, foot, knee, target, target), /chain/i)
})

test('a clock drives clips in seconds with pause, seeking, speed and a held final frame', () => {
  const { root, bone } = chain()
  const clip = new T.AnimationClip('Step', 1, [new T.NumberKeyframeTrack('hip.position[x]', [0, 1], [0, 1])])
  const player = createAnimator(root, [clip])
  const x = () => bone('hip').position.x
  player.play('Step', { speed: 2 })
  player.update(0.625)
  close(x(), 0.25)
  player.paused = true
  player.update(1)
  close(x(), 0.25)
  player.seek(0.75)
  close(x(), 0.75)
  player.paused = false
  player.play('Step', { loop: false })
  player.update(2)
  close(x(), 1)
  player.seek(0.4)
  player.update(0.2)
  close(x(), 0.6)
  assert.throws(() => player.play('Missing'), /Missing/)
  assert.throws(() => player.update(NaN), /time|delta/i)
  player.stop()
  close(x(), 0)
  player.dispose()
})

test('seeking restores a fresh pose before procedural adjustments, even on held keys', () => {
  const { root, skeleton } = chain()
  const [hip, knee, foot] = skeleton.bones
  const clip = new T.AnimationClip('Reach', 1, [
    new T.VectorKeyframeTrack('hip.position', [0, 1], [0, 1, 0, 0, 0, 0]),
    new T.QuaternionKeyframeTrack('knee.quaternion', [0], [0, 0, 0, 1]),
    new T.NumberKeyframeTrack('foot.position[x]', [0], [0.2]),
  ])
  const player = createAnimator(root, [clip])
  const action = player.play('Reach', { speed: 2, loop: false })
  player.paused = true
  foot.position.z = 0.4
  hip.rotation.y = 0.7
  for (const t of [0.25, 0.25, 0.25, 0.5, 1, 1, 0.25]) {
    player.seek(t)
    close(hip.position.y, 1 - t)
    close(knee.quaternion.w, 1)
    close(foot.position.x, 0.2)
    close(v().setFromMatrixPosition(foot.matrixWorld).y, -1 - t)
    close(foot.position.z, 0.4)
    close(hip.rotation.y, 0.7)
    hip.position.y -= 0.1
    knee.rotateZ(0.3)
    foot.position.x -= 0.2
  }
  assert.equal(player.current, action)
  player.paused = false
  player.update(0.125)
  close(hip.position.y, 0.5)
  player.stop()
  close(hip.position.y, 0)
  close(foot.position.x, 0)
  close(foot.position.z, 0.4)
  player.dispose()
})

test('interrupted crossfades are continuous and do not leave residual weights', () => {
  const { root, bone } = chain()
  const clips = [1, 3, 6].map(
    (x) => new T.AnimationClip('pose' + x, 1, [new T.NumberKeyframeTrack('hip.position[x]', [0, 1], [x, x])]),
  )
  const player = createAnimator(root, clips)
  const x = () => bone('hip').position.x
  player.play('pose1')
  player.play('pose3', { fade: 1 })
  player.update(0.5)
  close(x(), 2)
  player.play('pose6', { fade: 1 })
  close(x(), 2)
  player.update(0.5)
  close(x(), 4)
  player.update(1)
  close(x(), 6)
  player.play('pose1', { fade: 1 })
  player.update(0.5)
  player.play('pose6', { fade: 1 })
  close(x(), 3.5)
  player.update(1)
  close(x(), 6)
  player.dispose()
})

test('fading back to a moving clip preserves its live pose unless given a start time', () => {
  const { root, bone } = chain()
  const clips = [1, 2].map(
    (x) => new T.AnimationClip('clip' + x, 1, [new T.NumberKeyframeTrack('hip.position[x]', [0, 1], [0, x])]),
  )
  const player = createAnimator(root, clips)
  player.play('clip1', { time: 0.5 })
  player.play('clip2', { fade: 0.5 })
  player.update(0.1)
  const before = bone('hip').position.x
  const first = player.play('clip1', { fade: 0.5 })
  close(bone('hip').position.x, before)
  close(first.time, 0.6)
  const second = player.play('clip2', { fade: 0.5, time: 0.25 })
  close(second.time, 0.25)
  player.dispose()
})

test('multi-material skins keep builder pigment and allow replacement or section placement', () => {
  const shape = createModelBuilder(16)
  shape.box(-0.5, 0, 0, 1, 1, 1, [1, 0, 0, 8])
  shape.box(0.5, 0, 0, 1, 1, 1, [0, 1, 0, 10])
  const rig = chain()
  const mesh = rig.bind(shape.finish().geometry, 'hip')
  const b = createModelBuilder(16)
  b.skinned(mesh)
  b.section(3, () => b.skinned(mesh))
  b.skinned(mesh, [0, 0, 1, 11])
  const model = b.finish()
  const p = model.geometry.attributes.pigment
  assert.deepEqual([...p.array.slice(0, 4)], [1, 0, 0, 8])
  assert.deepEqual([...p.array.slice(96, 100)], [0, 1, 0, 10])
  assert.equal(p.getW(48), 104)
  assert.equal(p.getW(72), 106)
  assert.deepEqual([...p.array.slice(-4)], [0, 0, 1, 11])
  assert.equal(mesh.geometry.attributes.pigment.getW(0), 8)
  const plain = rig.bind(new T.BoxGeometry(), 'hip')
  assert.throws(() => b.skinned(plain), /pigment|material/i)
  assert.throws(() => b.skinned(plain, [1, 0, 0]), /material/i)
  model.geometry.dispose()
})

test('native attached and detached bind matrices agree with Three, including group placement', () => {
  for (const detached of [false, true]) {
    const source = new T.SkinnedMesh(new T.PlaneGeometry(1, 1))
    const { geometry } = source
    geometry.setAttribute(
      'skinIndex',
      new T.Uint16BufferAttribute([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0], 4),
    )
    const weights = new T.InterleavedBuffer(
      new Uint8Array([0, 85, 170, 0, 0, 0, 85, 170, 0, 0, 0, 85, 170, 0, 0, 0, 85, 170, 0, 0]),
      5,
    )
    geometry.setAttribute('skinWeight', new T.InterleavedBufferAttribute(weights, 4, 1, true))
    geometry.setAttribute('color', new T.Uint8BufferAttribute(new Uint8Array(16).fill(170), 4, true))
    const base = new T.Bone(),
      hinge = new T.Bone()
    base.position.set(1, 2, 0)
    hinge.position.set(0, 0.5, 0)
    hinge.rotation.x = 0.25
    base.add(hinge)
    source.position.set(1, -0.4, 2)
    source.rotation.y = 0.27
    if (!detached) source.add(base)
    else source.bindMode = T.DetachedBindMode
    source.updateMatrixWorld(true)
    base.updateMatrixWorld(true)
    const skeleton = new T.Skeleton([base, hinge])
    source.bind(skeleton)
    const model = createModelBuilder(16)
    model.group(2, 1, -1, 0.3, () => model.skinned(source, [0.75, 0.4, 0.5, 8]))
    const result = model.finish()
    source.position.z += 0.3
    source.rotation.y += 0.31
    hinge.rotation.z = -1.1
    base.scale.set(1, 1.3, 1)
    result.skinning.update()
    const { skinMatrices, skinInfluences } = result.skinning.uniforms
    const values = skinMatrices.value.image.data
    const mix = skinInfluences.value.image.data
    const { position, pigment } = result.geometry.attributes
    close(pigment.getX(0), 0.5)
    source.updateMatrixWorld(true)
    for (let i = 0; i < 4; i++) {
      const expected = source
        .localToWorld(source.getVertexPosition(i, v()))
        .applyAxisAngle(v(0, 1, 0), 0.3)
        .add(v(2, 1, -1))
      const actual = v()
      for (let j = 0; j < 4; j++) {
        const joint = mix[8 * i + j]
        const m = new T.Matrix4().fromArray(values, 16 * joint)
        actual.addScaledVector(v().fromBufferAttribute(position, i).applyMatrix4(m), mix[8 * i + j + 4])
      }
      close(actual.distanceTo(expected), 0)
      assert.ok(result.geometry.boundingSphere.containsPoint(expected))
    }
    const disposed = []
    for (const texture of [skinInfluences.value, skinMatrices.value])
      texture.addEventListener('dispose', () => disposed.push(texture))
    result.geometry.dispose()
    assert.equal(disposed.length, 2)
  }
})

test('rig validation rejects malformed influences before GPU upload', () => {
  const rig = chain()
  for (const [bad, pattern] of [
    [(g) => g.deleteAttribute('skinIndex'), /indices/],
    [(g) => g.attributes.skinIndex.setX(0, 42), /outside/],
    [(g) => g.attributes.skinWeight.setX(0, -0.5), /weight/],
    [(g) => g.attributes.skinWeight.setX(0, 0), /weight/],
    [(g) => g.attributes.position.setY(0, NaN), /position/],
  ]) {
    const mesh = rig.bind(new T.PlaneGeometry(), 'hip')
    bad(mesh.geometry)
    const builder = createModelBuilder(16)
    builder.skinned(mesh, [1, 1, 1, 8])
    assert.throws(() => builder.finish(), pattern)
  }
})

test('large palettes and independently moving ancestor bones cross texture rows', () => {
  const rig = createRig(Array.from({ length: 514 }, (_, i) => ({ name: 'joint' + i })))
  const ancestor = new T.Bone()
  ancestor.add(rig.bone('joint513'))
  const mesh = rig.bind(new T.PlaneGeometry(), 'joint513')
  const b = createModelBuilder(1)
  b.skinned(mesh, [1, 1, 1, 8])
  const result = b.finish()
  const texture = result.skinning.uniforms.skinMatrices.value
  assert.ok(texture.image.height > 1)
  ancestor.position.z = 2
  rig.bone('joint513').position.y = 7
  result.skinning.update()
  const matrix = new T.Matrix4().fromArray(texture.image.data, 513 * 16)
  close(
    v()
      .setFromMatrixPosition(matrix)
      .distanceTo(v(0, 7, 2)),
    0,
  )
  result.geometry.dispose()
})

test('synchronized clips keep their phases aligned during a change of cadence', () => {
  const { root } = chain()
  const clips = [1, 2, 0.5].map(
    (duration) =>
      new T.AnimationClip(String(duration), duration, [
        new T.NumberKeyframeTrack('hip.position[x]', [0, duration], [0, 1]),
      ]),
  )
  const player = createAnimator(root, clips)
  const first = player.play('1', { time: 0.25 })
  const second = player.play('2', { fade: 1, sync: true })
  close(second.time, 0.5)
  player.update(0.2)
  close(first.time, 0.35)
  close(second.time, 0.7)
  const third = player.play('0.5', { fade: 0.25, sync: true, speed: 0.5 })
  player.update(0.1)
  for (const action of [first, second, third]) close(action.time / action.getClip().duration, 0.45)
  player.dispose()
})
