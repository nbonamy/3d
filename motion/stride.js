import {
  AnimationClip,
  Euler,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
} from 'three'
import { solveTwoBoneIK } from '../engine/index.js'

const { PI, cos, sin, sqrt } = Math
const tau = PI * 2
const rad = PI / 180
const vector = (...xyz) => new Vector3(...xyz)
const rotation = (x, y = 0, z = 0) =>
  new Quaternion().setFromEuler(new Euler(x * rad, y * rad, z * rad, 'YXZ'))

// A stride runs from one left strike to the next. Distances are in metres.
// The foot rolls around its sole during contact. Swing keys specify phase,
// forward reach, ankle height and pitch from toe-off back to the next strike.
export const motions = [
  {
    name: 'Walk',
    period: 1.06,
    speed: 1.47,
    stance: 0.603,
    strike: 0.377,
    pitch: [-20, 0, 0, 3, 54],
    lean: 3,
    yaw: 10,
    swing: 23,
    elbow: 22,
    recovery: [
      [0.67, -0.417, 0.22, 61],
      [0.75, -0.21, 0.188, 39],
      [0.835, 0.095, 0.136, 5],
      [0.912, 0.342, 0.139, -14],
      [0.97, 0.405, 0.134, -21],
    ],
  },
  {
    name: 'Run',
    period: 0.69,
    speed: 4.65,
    stance: 0.268,
    strike: 0.286,
    pitch: [-5, 0, 3, 25, 68],
    lean: 9,
    yaw: 9,
    swing: 44,
    elbow: 83,
    recovery: [
      [0.34, -0.551, 0.359, 89],
      [0.42, -0.518, 0.504, 101],
      [0.49, -0.388, 0.5, 98],
      [0.59, -0.134, 0.407, 69],
      [0.69, 0.148, 0.31, 31],
      [0.79, 0.362, 0.246, 6],
      [0.884, 0.417, 0.212, -9],
      [0.956, 0.358, 0.155, -7],
    ],
  },
  {
    name: 'Sprint',
    period: 0.51,
    speed: 8.86,
    stance: 0.19,
    strike: 0.244,
    pitch: [9, 2, 8, 32, 71],
    lean: 14,
    yaw: 13,
    swing: 61,
    elbow: 86,
    recovery: [
      [0.276, -0.619, 0.427, 92],
      [0.345, -0.537, 0.614, 106],
      [0.44, -0.26, 0.715, 108],
      [0.55, -0.021, 0.635, 74],
      [0.65, 0.221, 0.563, 37],
      [0.736, 0.4, 0.498, 14],
      [0.822, 0.563, 0.383, 1],
      [0.914, 0.524, 0.247, -1],
    ],
  },
  { name: 'Jump', period: 2.2, speed: 0 },
]

// Hermite interpolation with tangents measured in the key's own time domain.
function curve(keys, t, k = 1) {
  let i = 1
  while (i < keys.length - 1 && keys[i][0] < t) i++
  const a = keys[i - 1],
    b = keys[i]
  const before = keys[i - 2] ?? a,
    after = keys[i + 1] ?? b
  const d = b[0] - a[0],
    u = (t - a[0]) / d
  const m = (b[k] - before[k]) / (b[0] - before[0])
  const n = (after[k] - a[k]) / (after[0] - a[0])
  return a[k] + (b[k] - a[k]) * u * u * (3 - 2 * u) + d * u * (1 - u) * (m * (1 - u) - n * u)
}

// Project the actual outsole onto the sagittal plane. Both shoes share a
// profile. Blend the toe section using exactly the weights in the GLB.
function soleProfile(shoe, j) {
  const { position, skinWeight, skinIndex } = shoe.geometry.attributes
  const ankle = j.foot_l.getWorldPosition(vector())
  const pivot = j.ball_l.position
  const toe = shoe.skeleton.bones.indexOf(j.ball_l)
  const points = []
  for (let i = 0; i < position.count; i++) {
    if (position.getX(i) < 0 || position.getY(i) > 0.025) continue
    let weight = 0
    for (let k = 0; k < 4; k++)
      if (skinIndex.getComponent(i, k) === toe) weight += skinWeight.getComponent(i, k)
    const z = position.getZ(i) - ankle.z,
      y = position.getY(i) - ankle.y
    points.push({ z, y, dz: (z - pivot.z) * weight, dy: (y - pivot.y) * weight })
  }
  return (pitch, flex) => {
    const a = pitch * rad,
      f = flex * rad
    let height = 0
    for (const p of points) {
      const z = p.z + p.dz * (cos(f) - 1) - p.dy * sin(f)
      const y = p.y + p.dy * (cos(f) - 1) + p.dz * sin(f)
      height = Math.max(height, z * sin(a) - y * cos(a))
    }
    return height
  }
}

// Roll about the heel on approach, then the ball of the foot on push-off.
function soleRoll(degrees) {
  const a = degrees * rad
  return a < 0 ? 0.101 * sin(a) - 0.048 * (1 - cos(a)) : 0.078 * sin(a) + 0.133 * (1 - cos(a)) + 0.004 * a
}

function footPath(motion, support) {
  const { pitch, period, speed, strike, stance } = motion
  const angles = pitch.map((a, i) => [(i * stance) / 4, a])
  const pitchAt = (t) => curve(angles, t)
  function planted(t) {
    const a = pitchAt(t)
    const toe = Math.max(0, a * 0.83)
    const travel = soleRoll(a) - soleRoll(pitch[0])
    return [t, strike - t * period * speed + travel, support(a, toe), a, toe]
  }
  const last = motion.recovery.map(([t, z, y, a]) => [t, z, y, a, 0])
  const swing = [
    planted(stance - 0.02),
    planted(stance),
    ...last,
    [1, ...planted(0).slice(1)],
    [1.02, ...planted(0.02).slice(1)],
  ]
  return (t) => {
    if (t <= stance) return planted(t)
    const a = curve(swing, t, 3)
    const toe = Math.max(0, curve(swing, t, 4))
    return [t, curve(swing, t), Math.max(support(a, toe), curve(swing, t, 2)), a, toe]
  }
}

// Orientations are authored in the moving body frame. Convert to local
// quaternion keys once, keeping the source mesh's oblique bind axes intact.
function alignment(delta) {
  const { x, y, z } = delta
  return new Quaternion().setFromEuler(
    new Euler(Math.atan2(z, Math.hypot(x, y)), 0, -Math.atan2(x, -y), 'XYZ'),
  )
}
function orient(bone, q) {
  bone.quaternion.copy(bone.parent.getWorldQuaternion(new Quaternion()).invert()).multiply(q)
}

function arms(j, side, pose, chest) {
  const suffix = side > 0 ? '_l' : '_r'
  const upper = j['upperarm' + suffix],
    lower = j['lowerarm' + suffix],
    hand = j['hand' + suffix]
  const { angle, elbow, spread, curl, cross } = pose
  const lift = Math.max(0, -angle / 60)
  j['clavicle' + suffix].quaternion.copy(rotation(0, side * angle * 0.11, side * lift * 9))
  const frame = rotation(0, chest * 0.52 - side * cross, side * spread * cos(angle * rad))
  orient(upper, frame.clone().multiply(rotation(angle)).multiply(alignment(lower.position)))
  const forearm = frame.multiply(rotation(angle - elbow))
  const rest = alignment(hand.position)
  orient(lower, forearm.clone().multiply(rest))
  orient(hand, forearm.multiply(rotation(-1, -side * 8, -side * 3)).multiply(rest))
  // Express finger bends in the palm plane. The unposed rig has its fingers
  // spread. Close the gaps and loosely curl, with the thumb resting on top.
  function bend(key, x, z) {
    j[key + suffix].quaternion
      .copy(rest)
      .invert()
      .multiply(rotation(x, 0, side * z))
      .multiply(rest)
  }
  bend('thumb_01', 31, 2)
  bend('thumb_02', 26, 12)
  bend('thumb_03', 9, 0)
  const fingers = ['index', 'middle', 'ring', 'pinky']
  for (let i = 0; i < 4; i++) {
    const name = fingers[i]
    const axis = j[name + '_03' + suffix].position
    const base = rotation(0, 0, -side * (14 + curl * 1.22 + i * 3))
    const middle = rotation(0, 0, -side * (26 + curl * 2.7 + i * 2))
    const tip = rotation(0, 0, -side * (38 + curl * 3.35 + i))
    const proximal = alignment(j[name + '_02' + suffix].position)
    const distal = alignment(axis)
    const a = base.multiply(proximal)
    const b = middle.multiply(distal)
    j[name + '_01' + suffix].quaternion.copy(rest).invert().multiply(a)
    j[name + '_02' + suffix].quaternion.copy(a.invert()).multiply(b)
    j[name + '_03' + suffix].quaternion.copy(b.invert()).multiply(tip).multiply(distal)
  }
}

function pose(j, shape, limbs) {
  const { x, y, z, lean, yaw, roll, chest } = shape
  j.pelvis.position.set(x, y, z)
  j.pelvis.quaternion.copy(rotation(lean * 0.45, yaw, roll))
  j.spine_01.quaternion.copy(rotation(lean * 0.24, (chest - yaw) * 0.38, -roll * 0.4))
  j.spine_02.quaternion.copy(rotation(lean * 0.2, (chest - yaw) * 0.34, -roll * 0.36))
  j.spine_03.quaternion.copy(rotation(lean * 0.11, (chest - yaw) * 0.28, -roll * 0.46))
  j.neck_01.quaternion.copy(rotation(-lean * 0.33, -chest * 0.36))
  orient(j.head, rotation(lean * 0.2, chest * 0.08, -roll * 0.08))
  for (const side of [-1, 1]) {
    const suffix = side > 0 ? '_l' : '_r'
    const thigh = j['thigh' + suffix],
      calf = j['calf' + suffix],
      ankle = j['foot' + suffix]
    const limb = limbs(side)
    const { footX, footY, footZ, pitch, flex } = limb
    thigh.quaternion.identity()
    calf.quaternion.identity()
    solveTwoBoneIK(
      thigh,
      calf,
      ankle,
      vector(side * (footX + soleRoll(pitch) * sin(2 * rad)), footY, footZ),
      vector(side * 0.18, 0.52, 1.5),
    )
    orient(ankle, rotation(pitch, side * 2))
    j['ball' + suffix].quaternion.copy(rotation(-flex))
    arms(j, side, limb, chest)
  }
}

function stride(motion, support) {
  const foot = footPath(motion, support)
  const walk = motion.name === 'Walk'
  return (j, t) => {
    const rhythm = tau * t
    const sway = sin(rhythm + (walk ? -0.15 : 0.65))
    const turn = cos(rhythm + (walk ? 0.32 : 1.03))
    const pitch = walk ? cos(2 * rhythm - 0.45) : cos(2 * rhythm - tau * motion.stance)
    const chest = turn * (walk ? 6 : 12)
    const shape = {
      x: (walk ? 0.036 : 0.018) * sway,
      y: walk ? 0.958 - 0.035 * pitch : 0.943 - 0.046 * pitch,
      z: 0,
      lean: motion.lean + pitch * 1.4,
      yaw: -turn * motion.yaw,
      roll: (walk ? 3 : 4) * sway,
      chest,
    }
    pose(j, shape, (side) => {
      const f = (t + (side < 0 ? 0.5 : 0)) % 1
      const [, footZ, footY, pitch, flex] = foot(f)
      const wave = cos(tau * (f - (walk ? 0.46 : 0.308)))
      return {
        footX:
          (walk ? 0.083 : 0.05) +
          0.043 * sin((PI * Math.max(0, f - motion.stance)) / (1 - motion.stance)) ** 2,
        footY,
        footZ,
        pitch,
        flex,
        angle: (walk ? 3 : 17) - motion.swing * wave,
        elbow: motion.elbow + (walk ? 14 : 16) * wave,
        spread: walk ? 6 : 9,
        cross: walk ? 6 : 13 + 3 * wave,
        curl: walk ? 7 : 38 + 3 * wave,
      }
    })
  }
}

// Preload, push through the toes, ballistic flight, catch and recover.
// Key columns: time, pelvis height, fore-aft offset, torso pitch, arm, elbow, shoe pitch.
const jumpKeys = [
  [0, 0.971, -0.015, 3, 0, 12, 0],
  [0.22, 0.979, 0, 2, -30, 17, 0],
  [0.51, 0.616, -0.186, 47, 73, 14, 0],
  [0.58, 0.603, -0.193, 46, 61, 19, 0],
  [0.714, 0.852, -0.065, 27, -49, 42, 4],
  [0.78, 1.064, 0.094, 6, -126, 23, 53],
  [1.08, 1.501, 0.02, 10, -151, 13, 30],
  [1.38, 1.064, 0.094, 7, -93, 24, 53],
  [1.45, 0.837, -0.047, 23, -73, 28, 4],
  [1.59, 0.653, -0.142, 41, 5, 14, 0],
  [1.79, 0.801, -0.082, 24, 27, 24, 0],
  [2.05, 0.97, -0.016, 4, 3, 14, 0],
  [2.2, 0.971, -0.015, 3, 0, 12, 0],
]
function jump(j, phase, support) {
  const time = phase * motions[3].period
  const value = (k) => curve(jumpKeys, time, k)
  const air = Math.max(0, 4.905 * (time - 0.78) * (1.38 - time))
  const pitch = Math.max(0, value(6))
  const flex = Math.max(0, 0.9 * pitch - air * 72)
  pose(
    j,
    {
      x: 0,
      y: air ? 1.064 + air : value(1),
      z: value(2),
      lean: value(3),
      yaw: 0,
      roll: 0,
      chest: 0,
    },
    () => ({
      footX: 0.151,
      footY: support(pitch, flex) + air * (1.01 + 1.11 * air),
      footZ: soleRoll(pitch) + air * 0.12,
      pitch,
      flex,
      angle: value(4),
      elbow: value(5),
      spread: 10,
      cross: 2,
      curl: 10 - 28 * air,
    }),
  )
}

// Bake the procedural performance to standard, reusable animation tracks.
// No per-frame IK or key allocation is needed in the viewer.
export function clipsFor(root) {
  const joints = {}
  let shoe
  root.traverse((node) => {
    if (node.isBone) joints[node.name] = node
    if (node.material?.name === 'Sole') shoe = node
  })
  const support = soleProfile(shoe, joints)
  const rest = Object.values(joints).map((bone) => [bone, bone.position.clone(), bone.quaternion.clone()])
  const clips = motions.map((m) => {
    const frame = m.speed ? stride(m, support) : jump
    const times = [],
      positions = []
    const rotations = Object.keys(joints).filter((name) => name !== 'Root')
    const samples = Math.ceil((m.period * 240) / 2) * 2
    const keys = new Set(Array.from({ length: samples + 1 }, (_, i) => i / samples))
    if (m.speed) {
      keys.add(m.stance)
      keys.add((m.stance + 0.5) % 1)
    } else {
      keys.add(0.78 / m.period)
      keys.add(1.38 / m.period)
    }
    const values = rotations.map(() => [])
    for (const phase of [...keys].sort((a, b) => a - b)) {
      const i = times.length
      times.push(phase * m.period)
      frame(joints, phase, support)
      joints.pelvis.position.toArray(positions, i * 3)
      rotations.forEach((name, k) => joints[name].quaternion.toArray(values[k], i * 4))
    }
    return new AnimationClip(m.name, m.period, [
      new VectorKeyframeTrack('pelvis.position', times, positions),
      ...rotations.map((name, i) => new QuaternionKeyframeTrack(name + '.quaternion', times, values[i])),
    ])
  })
  for (const [bone, p, q] of rest) {
    bone.position.copy(p)
    bone.quaternion.copy(q)
  }
  root.updateMatrixWorld(true)
  return clips
}
