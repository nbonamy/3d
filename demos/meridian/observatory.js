import * as T from 'three'
import { createBuilder } from '../../engine/geometry.js'

const v = (x, y, z) => new T.Vector3(x, y, z)
export const atlasSize = 1024
export const pivot = v(0, 2.31, 0)
export const desk = v(-2.76, 1.4, 1.24)
export const lamps = [
  v(3.66, 1.21, -1.57),
  v(-5.68, 2.36, 0),
  v(5.68, 2.36, 0),
  v(-2.78, 2.53, 4.99),
  v(2.78, 2.53, 4.99),
]

const tau = Math.PI * 2
const stone = [0.28, 0.286, 0.315, 0],
  slate = [0.058, 0.065, 0.072, 1]
const brass = [0.61, 0.326, 0.093, 3],
  rim = [0.93, 0.625, 0.235, 3],
  iron = [0.092, 0.11, 0.123, 2]
const walnut = [0.285, 0.104, 0.039, 7],
  dark = [0.103, 0.04, 0.015, 7]
const enamel = [0.013, 0.052, 0.062, 9],
  glow = [1.59, 0.615, 0.14, 5]
export const axis = v(0.82, 0.505, -0.27).normalize()
const up = v(0, 1, 0)
const at = (r, a, y) => v(Math.sin(a) * r, y, Math.cos(a) * r)
const point = (t) => pivot.clone().addScaledVector(axis, t)
const face = new T.Quaternion().setFromUnitVectors(up, axis)

export function observatory() {
  const b = createBuilder(atlasSize, 4471)
  const { box, drum, wire, ball, add, random } = b
  const segment = (a, r, y, w, h, d, mat, density = 0) => {
    const p = at(r, a, y)
    box(p.x, p.y, p.z, w, h, d, mat, density, a)
  }
  function tube(t, r, length, mat, top = r, offset = v(0, 0, 0), n = 64) {
    const p = point(t).add(offset)
    add(new T.CylinderGeometry(top, r, length, n).applyQuaternion(face).translate(...p.toArray()), mat)
  }
  function ring(radius, thickness, y, mat, x = 0, z = 0) {
    add(new T.TorusGeometry(radius, thickness, 6, 128).rotateX(Math.PI / 2).translate(x, y, z), mat)
  }
  const bays = 32,
    arc = tau / bays
  // A drum on a cliff edge. The northern half of the dome opens out to the sky.
  drum(6.84, -0.224, 0.25, slate, 6.84, 0, 0, 64)
  for (let i = -24; i <= 24; i++) {
    const z = i * 0.272,
      span = Math.sqrt(6.73 ** 2 - z * z)
    let x = -span
    while (x < span - 0.01) {
      const w = Math.min(span - x, 2.15 + random() * 2.4)
      const tint = 0.74 + random() * 0.42
      box(
        x + w / 2,
        -0.048,
        z,
        w - 0.005,
        0.096,
        0.266,
        [walnut[0] * tint, walnut[1] * tint, walnut[2] * tint, 7],
        11,
      )
      x += w
    }
  }
  for (let i = -16; i < 16; i++) {
    const a = i * arc,
      angle = a + arc / 2
    const open = i < -8 || i >= 8
    const w = 2 * 6.64 * Math.tan(arc / 2) + 0.022
    segment(angle, 6.64, 0.32, w, 0.72, 0.38, slate, 7)
    segment(angle, 6.59, 0.69, w, 0.09, 0.46, stone, 6)
    if (open) continue
    segment(angle, 6.64, 2.16, w, 3.16, 0.35, stone, 7)
    segment(a, 6.27, 1.82, 0.225, 3.72, 0.34, dark, 5)
    segment(angle, 6.37, 3.17, w, 0.32, 0.53, dark, 6)
    for (let j = 0; j < 5; j++) {
      segment(angle, 6.23, 0.36 + j * 0.485, 1.26, 0.044, 0.46, walnut, 4)
    }
    segment(angle, 6.44, 1.42, 1.24, 2.48, 0.078, dark, 4)
    segment(a, 6.04, 1.47, 0.112, 2.87, 0.135, walnut, 4)
  }
  for (const sign of [-1, 1]) {
    box(sign * 6.19, 1.91, 0, 0.66, 3.88, 0.68, stone, 7)
    box(sign * 6.18, 3.32, 0, 0.9, 0.27, 0.86, dark, 6)
  }
  // Thin inner shell, cut open along a great circle.
  const vault = new T.SphereGeometry(6.56, 48, 17, 0, Math.PI, 0, Math.PI / 2)
  vault.scale(1, 0.78, 1).translate(0, 3.5, 0)
  add(vault, slate)
  drum(2.22, 0.034, 0.098, dark)
  drum(1.99, 0.112, 0.067, walnut)
  drum(1.32, 0.187, 0.103, slate)
  drum(0.78, 0.32, 0.19, iron, 0.71)
  drum(0.53, 0.5, 0.26, enamel, 0.36)
  drum(0.345, 1.0, 0.87, enamel, 0.24)
  drum(0.42, 1.54, 0.19, iron, 0.44)
  drum(0.26, 1.72, 0.19, brass, 0.26)
  // The large tube and desk participate in indirect lighting.
  tube(0.14, 0.279, 4.03, brass, 0.332)
  box(-3.04, 0.905, 1.52, 2.09, 0.115, 1.01, walnut, 12, -0.31)
  box(3.27, 0.78, -1.48, 1.26, 0.074, 0.87, dark, 11, 0.38)
  // Fixed sill and two feet beneath the meridian arch.
  for (const s of [-1, 1]) {
    box(s * 5.78, 0.81, -2.42, 0.58, 1.65, 0.66, slate, 6)
    box(s * 5.78, 1.54, -2.42, 0.67, 0.14, 0.75, walnut, 5)
  }
  b.endStatic()
  housing(b, segment)
  instrument(b, tube, ring)
  furnishings(b)
  compass(b, ring)
  return b.finish()
}

function housing({ add, ball, wire, drum, box }, segment) {
  function arch(offset, a, z) {
    return v((5.74 + offset) * Math.sin(a), 0.96 + (4.73 + offset) * Math.cos(a), z)
  }
  function rail(points, r, m) {
    add(new T.TubeGeometry(new T.CatmullRomCurve3(points), 96, r, 8, false), m)
  }
  // A riveted double truss with an open lattice and a brass inner track.
  for (const z of [-2.22, -2.62]) {
    for (const [off, r, m] of [
      [0, 0.064, iron],
      [0.35, 0.073, iron],
      [-0.062, 0.019, rim],
      [0.285, 0.02, brass],
    ]) {
      rail(
        Array.from({ length: 49 }, (_, i) => arch(off, ((i - 24) * Math.PI) / 48, z)),
        r,
        m,
      )
    }
    for (let i = -27; i < 27; i++) {
      const a = (i * Math.PI) / 54,
        k = ((i + 1) * Math.PI) / 54
      const inner = arch(0, a, z),
        outer = arch(0.35, a, z)
      wire(inner, outer, 0.023, iron, 6)
      wire(inner, arch(0.35, k, z), 0.022, brass, 6)
      if (z === -2.22) {
        wire(inner, arch(0, a, z - 0.4), 0.02, iron, 6)
        ball(inner.clone().add(v(0, 0, 0.055)), 0.035, rim, 8)
        if (i % 3 === 0) {
          wire(outer, arch(0.35, a, z - 0.4), 0.035, iron, 6)
          ball(outer.clone().add(v(0, 0, 0.066)), 0.044, brass, 8)
        }
      }
    }
  }
  // Slender steel rafters run from the library to the circular crown.
  for (let i = -8; i <= 8; i++) {
    const a = (i * Math.PI) / 16
    rail(
      Array.from({ length: 20 }, (_, j) => {
        const t = (j * Math.PI) / 38
        return at(6.48 * Math.cos(t), a, 3.48 + 5.03 * Math.sin(t))
      }),
      0.063,
      iron,
    )
    if (i % 2 === 0) {
      for (const y of [2.79, 3.05, 3.4]) segment(a, 6.19, y, 0.38, 0.052, 0.42, brass)
      segment(a, 6.16, 2.89, 0.23, 0.42, 0.34, walnut)
    }
  }
  for (const a of [-1.32, -0.82, -0.38, 0, 0.38, 0.82, 1.32]) {
    const outer = arch(0.35, a, -2.62)
    const shoulder = at(6.43, a + Math.sign(a) * 0.12, 3.52)
    const top = at(4.0, a, 7.49)
    rail(
      [
        outer,
        outer
          .clone()
          .lerp(top, 0.54)
          .add(v(0, 0.33, 0)),
        top,
        shoulder,
      ],
      0.054,
      iron,
    )
  }
  for (const s of [-1, 1]) {
    for (const h of [1.02, 1.16, 1.42]) box(s * 5.78, h, -2.42, 0.61, 0.026, 0.695, brass, 0)
    for (const h of [1.77, 1.87, 3.04, 3.5]) box(s * 6.19, h, 0, 0.71, 0.042, 0.75, brass, 0)
  }
  for (let i = 16; i <= 48; i++) {
    const a = (i * tau) / 64
    const p = at(6.46, a, 0.73)
    const tall = i % 4 === 0
    drum(tall ? 0.043 : 0.019, 0.95, 0.49, iron, tall ? 0.043 : 0.019, p.x, p.z, 8)
    if (tall) {
      drum(0.084, 0.78, 0.1, brass, 0.052, p.x, p.z, 10)
      ball(at(6.46, a, 1.225), 0.067, brass, 10)
    }
    if (i < 48)
      for (const y of [0.922, 1.17])
        wire(at(6.46, a, y), at(6.46, a + tau / 64, y), y > 1 ? 0.038 : 0.013, y > 1 ? brass : iron)
  }
}

function instrument({ drum, ball, add, wire, spin }, tube, ring) {
  const side = axis.clone().cross(up).normalize()
  const high = side.clone().cross(axis).normalize()

  const crossSection = (a, r) =>
    side
      .clone()
      .multiplyScalar(r * Math.cos(a))
      .addScaledVector(high, r * Math.sin(a))
  const darkGlass = [0.014, 0.06, 0.125, 3]
  // Fluted cast pedestal with brass registration marks around the azimuth bearing.
  for (const [r, y, h, m] of [
    [0.755, 0.297, 0.05, brass],
    [0.706, 0.422, 0.033, rim],
    [0.53, 0.553, 0.045, brass],
    [0.365, 0.635, 0.043, iron],
    [0.354, 0.676, 0.024, rim],
    [0.283, 1.377, 0.026, rim],
    [0.345, 1.429, 0.044, brass],
    [0.464, 1.487, 0.025, rim],
    [0.445, 1.57, 0.066, brass],
    [0.448, 1.638, 0.026, rim],
    [0.41, 1.701, 0.075, enamel],
  ])
    drum(r, y, h, m)
  for (let i = 0; i < 24; i++) {
    const a = (i * tau) / 24
    wire(at(0.345, a, 0.68), at(0.25, a, 1.35), 0.018, i % 3 === 0 ? brass : iron, 7)
    ball(at(0.634, a, 0.42), 0.032, brass, 8)
  }
  for (let i = 0; i < 128; i++) {
    const a = (i * tau) / 128
    wire(at(0.446, a, 1.54), at(0.446, a, i % 8 === 0 ? 1.603 : 1.569), 0.0045, iron, 5)
  }
  const turn = new T.Quaternion().setFromUnitVectors(up, side)
  const across = (d, r, h, m, n = 48) => {
    const p = pivot.clone().addScaledVector(side, d)
    add(new T.CylinderGeometry(r, r, h, n).applyQuaternion(turn).translate(...p.toArray()), m)
  }
  const dialPoint = (r, a, d) =>
    pivot
      .clone()
      .addScaledVector(side, d)
      .addScaledVector(axis, Math.cos(a) * r)
      .addScaledVector(high, Math.sin(a) * r)
  across(0, 0.151, 1.26, brass)
  for (const s of [-1, 1]) {
    const center = pivot.clone().addScaledVector(side, s * 0.485)
    const foot = v(0, 1.675, 0).addScaledVector(side, s * 0.311)
    wire(foot, center, 0.125, enamel, 24)
    wire(foot.clone().addScaledVector(axis, 0.114), center.clone().addScaledVector(axis, 0.16), 0.036, brass)
    wire(
      foot.clone().addScaledVector(axis, -0.114),
      center.clone().addScaledVector(axis, -0.16),
      0.036,
      brass,
    )
    across(s * 0.48, 0.326, 0.14, iron)
    across(s * 0.551, 0.321, 0.017, rim)
    across(s * 0.572, 0.296, 0.037, enamel)
    across(s * 0.597, 0.26, 0.021, brass)
    across(s * 0.61, 0.208, 0.019, iron)
    across(s * 0.627, 0.103, 0.031, rim)
    across(s * 0.65, 0.076, 0.09, brass, 12)
    across(s * 0.7, 0.04, 0.012, iron, 8)
    for (let i = 0; i < 96; i++) {
      const a = (i * tau) / 96
      wire(
        dialPoint(0.256, a, s * 0.609),
        dialPoint(i % 8 === 0 ? 0.214 : 0.237, a, s * 0.609),
        0.0032,
        iron,
        5,
      )
      if (i % 12 === 0) ball(dialPoint(0.287, a, s * 0.566), 0.013, rim, 8)
    }
    // The hour hand turns about the trunnion, independent of the sky.
    spin([...side.toArray(), -0.084])
    wire(dialPoint(0.086, Math.PI, s * 0.651), dialPoint(0.256, 0, s * 0.651), 0.011, rim, 7)
    ball(dialPoint(0.103, Math.PI, s * 0.651), 0.023, brass, 8)
    spin([0, 1, 0, 0])
  }

  // Rolled brass seams, lacquered sections and flange bolts on the optical tube.
  for (const [a, b, r0, r1, m] of [
    [-1.84, -1.21, 0.288, 0.298, enamel],
    [-1.2, -0.48, 0.298, 0.31, brass],
    [-0.48, 0.46, 0.314, 0.319, enamel],
    [0.47, 1.45, 0.324, 0.343, brass],
    [1.46, 1.88, 0.344, 0.351, enamel],
    [1.89, 2.04, 0.351, 0.404, brass],
    [2.04, 2.36, 0.406, 0.406, enamel],
  ])
    tube((a + b) / 2, r0, b - a, m, r1)
  for (const [t, r, w] of [
    [-1.87, 0.301, 0.091],
    [-1.21, 0.321, 0.065],
    [-0.88, 0.321, 0.034],
    [-0.48, 0.345, 0.14],
    [0.46, 0.353, 0.151],
    [1.11, 0.352, 0.035],
    [1.45, 0.364, 0.092],
    [1.89, 0.373, 0.078],
    [2.07, 0.419, 0.044],
    [2.355, 0.426, 0.091],
  ]) {
    tube(t, r, w, brass)
    for (const s of [-1, 1]) tube(t + s * w * 0.44, r + 0.006, 0.011, rim)
    if (w < 0.058) continue
    for (let k = 0; k < 14; k++) {
      const p = point(t).add(crossSection((tau * k) / 14, r + 0.002))
      ball(p, 0.015, k % 2 === 0 ? rim : iron, 8)
    }
  }
  tube(2.406, 0.386, 0.012, iron)
  tube(2.414, 0.353, 0.01, darkGlass)
  tube(2.422, 0.266, 0.008, [0.018, 0.109, 0.157, 3])
  // A draw tube, stacked focusing rings and two milled adjustment wheels.
  tube(-2.005, 0.128, 0.27, iron, 0.284)
  tube(-2.175, 0.114, 0.2, brass)
  tube(-2.308, 0.083, 0.18, iron)
  tube(-2.432, 0.11, 0.09, enamel)
  for (let i = 0; i < 8; i++) tube(-2.166 - 0.035 * i, i < 4 ? 0.127 : 0.096, 0.013, rim)
  tube(-2.482, 0.113, 0.017, brass)
  tube(-2.495, 0.074, 0.015, darkGlass)
  for (const s of [-1, 1]) {
    const p = point(-2.092).addScaledVector(high, -0.13)
    const wheel = p.clone().addScaledVector(side, 0.215 * s)
    wire(p, wheel, 0.019, brass)
    add(
      new T.CylinderGeometry(0.07, 0.07, 0.032, 24).applyQuaternion(turn).translate(...wheel.toArray()),
      rim,
    )
  }
  const offset = high.clone().multiplyScalar(0.485).addScaledVector(side, 0.063)
  tube(-0.975, 0.059, 1.24, enamel, 0.068, offset, 24)
  tube(-0.391, 0.078, 0.159, brass, 0.093, offset, 24)
  tube(-1.646, 0.037, 0.156, iron, 0.043, offset, 24)
  for (const t of [-1.553, -1.315, -0.673, -0.337]) {
    tube(t, 0.079, 0.035, rim, 0.079, offset, 24)
    if (t === -1.315 || t === -0.673)
      wire(point(t).addScaledVector(high, 0.25), point(t).add(offset), 0.027, brass)
  }
  ring(0.48, 0.012, 0.472, rim)
}

function compass({ wire, ball, box, drum, add }, ring) {
  for (const [r, y, t] of [
    [1.24, 0.241, 0.009],
    [1.332, 0.193, 0.016],
    [1.96, 0.148, 0.013],
    [1.87, 0.148, 0.006],
    [2.217, 0.082, 0.014],
    [2.32, 0.005, 0.013],
    [2.38, 0.005, 0.006],
    [2.91, 0.005, 0.009],
    [3.02, 0.005, 0.019],
    [5.92, 0.005, 0.012],
  ])
    ring(r, t, y, brass)
  for (let i = 0; i < 144; i++) {
    const a = (tau * i) / 144
    wire(at(i % 6 === 0 ? 1.68 : 1.77, a, 0.147), at(1.85, a, 0.147), i % 6 === 0 ? 0.012 : 0.006, brass, 5)
    if (i % 12 === 0) {
      ball(at(2.1, a, 0.082), 0.027, rim, 8)
      box(2.245 * Math.sin(a), 0.036, 2.245 * Math.cos(a), 0.042, 0.071, 0.092, brass, 0, a)
    }
  }
  // Alternating dark and gold halves give the compass wind rose a chased bevel.
  for (let j = 0; j < 16; j++) {
    const a = (tau * j) / 16
    const length = j % 4 === 0 ? 1.54 : j % 2 === 0 ? 1.07 : 0.68
    for (const s of [-1, 1]) {
      const shape = new T.Shape()
      shape.moveTo(0, 2.4)
      shape.lineTo(0.126 * s, 2.68)
      shape.lineTo(0, 2.4 + length)
      shape.closePath()
      add(
        new T.ShapeGeometry(shape)
          .rotateX(Math.PI / 2)
          .rotateY(a)
          .translate(0, 0.007, 0),
        s === 1 ? brass : iron,
      )
    }
  }
  drum(0.835, 0.251, 0.033, brass)
}

function furnishings({ box, wire, drum, ball, add, random }) {
  const paper = [0.69, 0.53, 0.31, 8],
    ink = [0.057, 0.026, 0.013, 8]
  const leathers = [
    [0.11, 0.025, 0.015, 8],
    [0.18, 0.041, 0.019, 8],
    [0.026, 0.091, 0.084, 8],
    [0.023, 0.039, 0.067, 8],
    [0.085, 0.034, 0.018, 8],
    [0.28, 0.11, 0.042, 8],
    [0.081, 0.103, 0.055, 8],
    [0.242, 0.186, 0.117, 8],
  ]
  const choose = () => leathers[Math.floor(random() * leathers.length)]
  const book = (x, y, z, w, h, d, a, m) => {
    box(x, y, z, w, h, d, paper, 0, a)
    for (const s of [-1, 1]) box(x, y + (s * h) / 2, z, w + 0.012, 0.009, d + 0.012, m, 0, a)
    box(x - w * 0.5 * Math.cos(a), y, z + w * 0.5 * Math.sin(a), 0.015, h, d, m, 0, a)
  }
  // The bookcases follow the curvature of the closed half of the dome.
  const arc = tau / 32
  for (let i = -8; i < 8; i++) {
    const angle = (i + 0.5) * arc
    const left = at(6.035, angle, 0)
    const tangent = v(Math.cos(angle), 0, -Math.sin(angle))
    for (let j = 0; j < 4; j++) {
      let t = -0.537 + random() * 0.035
      const level = 0.383 + j * 0.485
      while (t < 0.42) {
        const w = 0.052 + 0.079 * random(),
          h = 0.216 + random() * 0.201
        const p = left.clone().addScaledVector(tangent, t + w / 2)
        const depth = 0.248 + random() * 0.074
        const back = at(0.14, angle, 0).add(p)
        box(back.x, level + h * 0.5, back.z, w - 0.005, h, depth, choose(), 0, angle)
        if (random() > 0.22) {
          const spine = back.add(at(-depth * 0.5, angle, 0))
          for (const y of [0.035, h - 0.041])
            box(spine.x, level + y, spine.z, w - 0.012, 0.008, 0.008, brass, 0, angle)
          if (random() > 0.43) box(spine.x, level + h * 0.64, spine.z, w * 0.69, 0.044, 0.007, dark, 0, angle)
        }
        t += w
        if (random() < 0.07) t += 0.1
      }
    }
    for (const y of [0.35, 0.835, 1.32, 1.805, 2.29, 2.49, 2.65, 3.06]) {
      const p = at(5.99, angle, y)
      box(p.x, y, p.z, 1.19, 0.017, 0.022, brass, 0, angle)
    }
    const post = at(6.01, i * arc, 1.51)
    box(post.x, 1.52, post.z, 0.064, 2.31, 0.122, brass, 0, i * arc)
  }
  // Shaped legs, drawer rails and drop pulls.
  function table(x, y, z, w, h, d, a) {
    const local = (dx, dy, dz) =>
      v(dx, 0, dz)
        .applyAxisAngle(up, a)
        .add(v(x, dy, z))
    const slab = (cx, cy, cz, width, height, depth, m) => {
      const p = local(cx, cy, cz)
      box(p.x, p.y, p.z, width, height, depth, m, 0, a)
    }
    slab(0, y - h * 0.5 - 0.097, 0, w - 0.13, 0.199, d - 0.116, dark)
    for (const sx of [-1, 1]) {
      slab(0.235 * w * sx, y - h * 0.5 - 0.088, d / 2 - 0.052, w * 0.44, 0.151, 0.041, walnut)
      ball(local(0.235 * w * sx, y - h * 0.5 - 0.09, d / 2 - 0.008), 0.029, brass, 12)
      for (const sz of [-1, 1]) {
        const p = local(sx * (w * 0.5 - 0.139), 0, sz * (d * 0.5 - 0.107))
        drum(0.046, (y - 0.19) * 0.5, y - 0.19, walnut, 0.059, p.x, p.z, 12)
        for (const yy of [0.059, 0.18, y - 0.34, y - 0.28]) drum(0.072, yy, 0.019, brass, 0.069, p.x, p.z, 12)
      }
    }
    slab(0, y, 0, w + 0.006, 0.017, d + 0.006, brass)
    return local
  }
  const position = table(-3.04, 0.905, 1.52, 2.09, 0.115, 1.01, -0.31)
  table(3.27, 0.78, -1.48, 1.26, 0.074, 0.87, 0.38)
  for (let i = 0; i < 4; i++)
    book(-3.884 + i * 0.015, 1.003 + i * 0.078, 1.456, 0.284, 0.072, 0.373, -0.56 + 0.18 * random(), choose())
  for (let i = 0; i < 3; i++)
    book(3.501, 0.85 + i * 0.066, -1.276, 0.348, 0.061, 0.247, 0.63 + random() * 0.39, choose())

  const chart = position(0.367, 0.971, 0.035)
  const coord = (x, z, y = 0.975) =>
    v(x, y - chart.y, z)
      .applyAxisAngle(up, -0.19)
      .add(chart)
  box(chart.x, 0.969, chart.z, 0.795, 0.009, 0.548, paper, 0, -0.19)
  for (const s of [-1, 1]) {
    const a = coord(s * 0.398, -0.282, 0.993),
      z = coord(s * 0.398, 0.282, 0.993)
    wire(a, z, 0.033, paper, 16)
    for (const p of [a, z]) ball(p, 0.034, brass, 10)
  }
  for (let i = 0; i < 45; i++) {
    const x = (random() - 0.5) * 0.68,
      z = (random() - 0.5) * 0.41
    ball(coord(x, z), 0.004 + random() * 0.004, ink, 6)
    if (i % 3 === 0) wire(coord(x, z), coord(x * 0.85, z * 0.6), 0.0013, ink, 4)
  }
  for (const r of [0.147, 0.159, 0.21]) {
    add(new T.TorusGeometry(r, 0.00145, 4, 48).rotateX(Math.PI / 2).translate(chart.x, 0.976, chart.z), ink)
  }
  const pot = position(-0.095, 1.012, 0.324)
  drum(0.056, 1.009, 0.086, ink, 0.04, pot.x, pot.z, 16)
  drum(0.043, 1.06, 0.025, brass, 0.04, pot.x, pot.z, 16)
  const pen = pot.clone().add(v(0.087, 0.29, -0.126))
  wire(pot, pen, 0.006, brass, 6)
  for (let j = 0; j < 11; j++)
    wire(
      pen.clone().lerp(pot, 0.019 * j),
      pen.clone().add(v(j % 2 ? 0.016 : -0.044, 0.055 - 0.004 * j, -0.031)),
      0.005,
      paper,
      5,
    )

  // An enamel globe with brass meridians, held in a tilted gimbal.
  const globe = v(3.009, 1.276, -1.327)
  drum(0.173, 0.879, 0.093, walnut, 0.141, globe.x, globe.z, 32)
  drum(0.04, 1.015, 0.196, brass, 0.033, globe.x, globe.z, 10)
  ball(globe, 0.247, enamel, 36)
  for (let i = 0; i < 10; i++) {
    add(
      new T.TorusGeometry(0.248, 0.0027, 4, 56)
        .rotateY((i * Math.PI) / 10)
        .rotateZ(-0.325)
        .translate(...globe.toArray()),
      brass,
    )
  }
  for (let i = -2; i <= 2; i++) {
    add(
      new T.TorusGeometry(Math.sqrt(0.248 ** 2 - (0.082 * i) ** 2), 0.003, 4, 48)
        .rotateX(Math.PI / 2)
        .translate(0, 0.082 * i, 0)
        .rotateZ(-0.325)
        .translate(...globe.toArray()),
      rim,
    )
  }
  add(new T.TorusGeometry(0.284, 0.017, 8, 48).rotateY(-0.45).translate(...globe.toArray()), brass)

  // Translucent amber shades framed by thin ribs and a spun cap.
  for (const [i, p] of [desk, ...lamps].entries()) {
    const { x, y, z } = p
    const base = i === 0 ? 0.96 : 0.818
    if (i < 2) {
      drum(0.138, base + 0.021, 0.041, iron, 0.12, x, z, 28)
      drum(0.088, base + 0.073, 0.074, brass, 0.042, x, z, 24)
      drum(0.022, (base + y - 0.047) * 0.5, y - base - 0.14, brass, 0.022, x, z, 12)
    } else {
      const a = Math.atan2(x, z)
      const bracket = at(6.145, a, y - 0.27)
      wire(bracket, p.clone().add(v(0, -0.217, 0)), 0.038, iron)
      wire(bracket.clone().add(v(0, -0.27, 0)), p.clone().add(v(0, -0.217, 0)), 0.021, brass)
      box(bracket.x, bracket.y - 0.06, bracket.z, 0.158, 0.55, 0.143, dark, 0, a)
      drum(0.085, y - 0.173, 0.11, brass, 0.129, x, z, 24)
    }
    drum(0.149, y - 0.12, 0.059, brass, 0.164, x, z, 24)
    drum(0.116, y + 0.025, 0.269, glow, 0.083, x, z, 24)
    drum(0.178, y + 0.178, 0.052, brass, 0.129, x, z, 24)
    drum(0.126, y + 0.24, 0.075, iron, 0.045, x, z, 24)
    ball(v(x, y + 0.293, z), 0.038, rim, 10)
    for (let j = 0; j < 6; j++) {
      const a = (j * tau) / 6
      wire(p.clone().add(at(0.139, a, -0.104)), p.clone().add(at(0.12, a, 0.176)), 0.007, brass, 6)
    }
  }
}
