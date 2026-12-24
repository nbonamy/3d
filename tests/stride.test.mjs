import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createAnimator } from '../engine/index.js'
import { clipsFor, motions } from '../motion/stride.js'

const glb = await readFile(new URL('../motion/athlete.glb', import.meta.url))
const { scene: runner } = await new GLTFLoader().parseAsync(
  glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length),
  '',
)
const clips = clipsFor(runner)
const meshes = []
runner.traverse((node) => {
  if (node.isSkinnedMesh) meshes.push(node)
})
const sole = meshes.find((mesh) => mesh.material.name === 'Sole')
const { position } = sole.geometry.attributes

test('the athlete shares a skeleton across garments and each motion closes on its first pose', () => {
  assert.ok(meshes.length > 1)
  assert.ok(meshes.every((mesh) => mesh.skeleton === sole.skeleton))
  assert.deepEqual(
    clips.map((c) => c.name),
    motions.map((m) => m.name),
  )
  for (const clip of clips) {
    assert.ok(clip.validate())
    for (const track of clip.tracks) {
      assert.ok(Math.abs(track.times.at(-1) - clip.duration) < 1e-6, track.name)
      const n = track.getValueSize()
      const a = track.values.slice(0, n),
        b = track.values.slice(-n)
      const sign = n === 4 && a.reduce((sum, v, i) => sum + v * b[i], 0) < 0 ? -1 : 1
      assert.ok(
        a.every((v, i) => Math.abs(v - sign * b[i]) < 1e-5),
        clip.name + ' ' + track.name,
      )
    }
  }
})

for (const motion of motions) {
  test(motion.name + ' plants and rolls both shoes without sliding or tunnelling', () => {
    const player = createAnimator(runner, clips)
    player.play(motion.name)
    const feet = [1, -1].map((side) => ({
      indices: Array.from({ length: position.count }, (_, i) => i).filter((i) => position.getX(i) * side > 0),
      slip: 0,
      lift: 0,
      contact: 0,
    }))
    const frames = Math.ceil(480 * motion.period)
    const delta = motion.period / frames
    const point = new Vector3()
    // Independently deform every vertex of the outsole with Three's CPU skinning.
    const vertex = (i) => sole.applyBoneTransform(i, point.fromBufferAttribute(position, i))
    for (let frame = 0; frame < frames; frame++) {
      const t = frame * delta
      player.seek(t)
      for (const [side, foot] of feet.entries()) {
        const phase = (frame / frames + side * 0.5) % 1
        const planted = motion.speed ? phase <= motion.stance : t <= 0.78 || t >= 1.38
        let min = Infinity,
          lowest
        for (const i of foot.indices) {
          const y = vertex(i).y
          if (y < min) {
            min = y
            lowest = i
          }
        }
        assert.ok(min >= -0.001, 'sole below ground at ' + t)
        foot.lift = Math.max(foot.lift, min)
        if (planted) {
          assert.ok(min < 0.001, 'lost contact at ' + t)
          foot.contact++
          // Follow the previous contact vertex for one more sample. The foot
          // can roll to a new point without dragging the old one along the track.
          if (foot.previous) {
            const p = vertex(foot.previous.i)
            foot.slip += Math.hypot(p.x - foot.previous.x, p.z - foot.previous.z + delta * motion.speed)
          }
          const p = vertex(lowest)
          foot.previous = { i: lowest, x: p.x, z: p.z }
        } else foot.previous = null
      }
      if (!motion.speed && t > 0.78 && t < 1.38) {
        const hip = runner.getObjectByName('pelvis').position
        assert.ok(Math.abs(hip.y - (1.064 + 4.905 * (t - 0.78) * (1.38 - t))) < 0.001)
        const left = runner.getObjectByName('hand_l').matrixWorld.elements
        const right = runner.getObjectByName('hand_r').matrixWorld.elements
        assert.ok(left[12] - right[12] > 0.18, 'wrists overlap')
      }
    }
    for (const foot of feet) {
      assert.ok(foot.contact > 0)
      assert.ok(foot.slip < 0.01, 'total slip in metres ' + foot.slip)
      assert.ok(foot.lift > (motion.speed ? 0.02 : 0.6))
    }
    player.dispose()
  })
}

test('all motion changes keep the blended mesh above the track, including interrupted fades', async () => {
  const { createPlayback } = await import('../motion/playback.js')
  const playback = createPlayback(runner)
  const p = new Vector3()
  function check(pair) {
    let bottom = Infinity
    for (let i = 0; i < position.count; i++) {
      sole.getVertexPosition(i, p).applyMatrix4(sole.matrixWorld)
      bottom = Math.min(bottom, p.y)
    }
    assert.ok(bottom >= -0.001, pair + ' sank by ' + -bottom)
  }
  for (const [from, a] of motions.entries()) {
    for (const [to, b] of motions.entries()) {
      if (from === to) continue
      for (const phase of [0.05, 0.25, 0.5, 0.75]) {
        playback.select(from, 0)
        playback.seek(phase * a.period)
        playback.select(to, 0.24)
        for (let i = 0; i < 16; i++) {
          playback.update(1 / 60)
          check(a.name + ' to ' + b.name)
        }
      }
    }
  }
  for (const index of [1, 2, 0, 3, 1, 3, 2]) {
    playback.select(index, 0.24)
    playback.update(0.065)
    check('interrupted fade')
  }
  playback.select(3, 0)
  playback.seek(1.03)
  playback.select(1, 0.24)
  playback.update(0.05)
  const wrist = runner.getObjectByName('hand_l')
  const before = wrist.getWorldPosition(new Vector3())
  playback.select(3, 0.24)
  assert.ok(wrist.getWorldPosition(p).distanceTo(before) < 0.001, 'return to an in-flight jump')
  playback.dispose()
})
