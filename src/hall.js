import { garden } from './garden.js'
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export const atlasSize = 1024
export const sun = new T.Vector3(-1.08, 1, 0.195).normalize()
export const sunlight = [11.2, 7.58, 4.18]
export const core = new T.Vector3(0, 3.12, 0)
export const probes = { lo: [-10, 0, -11], hi: [10, 10, 15], dims: [31, 16, 40] }
export const tau = Math.PI * 2
const vector = (x, y, z) => new T.Vector3(x, y, z)
const up = vector(0, 1, 0)
export const lanterns = [-1, 1].flatMap((s) =>
  [
    [4.9, -3.55, 1.34],
    [6.3, 2.4, 0.86],
    [1.45, 7.89, 0.38],
    [1.45, 12.6, 0.38],
  ].map(([x, z, h]) => vector(x * s, h + 0.196, z)),
)
export function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

export function pack(charts) {
  let x = 0,
    y = 0,
    row = 0
  for (const c of charts.sort((a, b) => b.h - a.h || b.w - a.w)) {
    if (x + c.w + 2 > atlasSize) {
      x = 0
      y += row
      row = 0
    }
    if (y + c.h + 2 > atlasSize || c.w + 2 > atlasSize) throw new Error('Atlas overflow')
    c.x = x + 1
    c.y = y + 1
    x += c.w + 2
    row = Math.max(row, c.h + 2)
  }
}

// RGB is linear diffuse albedo or conductor F0. The fourth value selects a shader.
const lime = [0.455, 0.445, 0.38, 0],
  ash = [0.22, 0.227, 0.2, 0],
  basalt = [0.071, 0.086, 0.081, 1]
const bronze = [0.54, 0.255, 0.074, 2],
  gold = [0.97, 0.61, 0.21, 3],
  black = [0.095, 0.083, 0.064, 2]
const sunstone = [1, 0.42, 0.085, 4],
  ember = [1, 0.28, 0.046, 5]
export function createHall() {
  const parts = [],
    charts = [],
    random = rng(1881)
  let vertex = 0,
    traceCount = 0,
    spin = [0, 1, 0, 0]
  function add(g, mat, density = 0) {
    const { position, normal } = g.attributes,
      count = position.count
    const lm = new T.BufferAttribute(new Float32Array(count * 2).fill(-1), 2)
    const pigment = new T.BufferAttribute(new Float32Array(count * 4), 4)
    const edge = new T.BufferAttribute(new Float32Array(count * 2), 2)
    const rotation = new T.BufferAttribute(new Float32Array(count * 4), 4)
    for (let i = 0; i < count; i++) rotation.setXYZW(i, ...spin)
    g.setAttribute('spin', rotation)
    if (mat) {
      const tint = mat[3] < 2 ? 0.85 + random() * 0.29 : 1
      for (let i = 0; i < count; i++) pigment.setXYZW(i, mat[0] * tint, mat[1] * tint, mat[2] * tint, mat[3])
    }
    if (density) {
      const read = (i) => new T.Vector3().fromBufferAttribute(position, i)
      for (let i = 0; i < 24; i += 4) {
        const p = read(i),
          u = read(i + 1).sub(p),
          v = read(i + 2).sub(p)
        const n = new T.Vector3().fromBufferAttribute(normal, i)
        const w = Math.max(2, Math.ceil(u.length() * density) + 1)
        const h = Math.max(2, Math.ceil(v.length() * density) + 1)
        charts.push({ p, u, v, n, w, h, offset: vertex + i })
        for (let j = 0; j < 4; j++) edge.setXY(i + j, u.length(), v.length())
      }
    }
    g.setAttribute('lm', lm)
    if (mat) g.setAttribute('pigment', pigment)
    g.setAttribute('edge', edge)
    vertex += count
    parts.push(g)
  }
  function box(x, y, z, w, h, d, m = lime, density = 7, angle = 0) {
    add(new T.BoxGeometry(w, h, d).rotateY(angle).translate(x, y, z), m, density)
  }
  function drum(r, y, h, m, top = r, x = 0, z = 0, segments = 96) {
    add(new T.CylinderGeometry(top, r, h, segments).translate(x, y, z), m)
  }
  function wire(a, b, r, m, sides = 10) {
    const g = new T.CylinderGeometry(r, r, a.distanceTo(b), sides, 1, true)
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize()))
    add(g.translate(...a.clone().lerp(b, 0.5).toArray()), m)
  }
  const ball = (p, r, m, n = 24) => add(new T.SphereGeometry(r, n, n / 2).translate(...p.toArray()), m)

  // A north gallery, interrupted by a monumental screen. Gaps go all the way to the sky.
  box(0, -0.4, 1, 24, 0.6, 30, basalt, 4)
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const z = -8 + i * 3.1
      box(side * 8.45, 4.8, z, 1.1, 10, 1.28, lime)
      box(side * 8.45, 0.27, z, 1.34, 0.66, 1.53, ash)
      box(side * 8.45, 0.68, z, 1.23, 0.16, 1.42, basalt)
      box(side * 8.45, 8.6, z, 1.35, 0.84, 1.46, ash)
      box(side * 7.86, 4.45, z, 0.1, 7.4, 0.28, basalt, 4)
    }
    box(side * 8.5, 1.96, 2.8, 0.8, 4.12, 24, ash, 4)
    box(side * 8.48, 7.68, 2.8, 0.94, 1.65, 24, lime, 4)
    box(side * 11.8, 2.75, 1, 1, 5.7, 30, ash, 3)
    box(side * 8.02, 4.12, 2.7, 0.99, 0.22, 24, basalt, 4)
    box(side * 8.02, 3.96, 2.7, 0.89, 0.066, 24, bronze, 0)
    for (let i = 0; i < 7; i++) {
      const z = -6.45 + i * 3.1
      for (const s of [-1, 1]) box(side * 8.36, 5.5, z + 0.57 * s, 0.34, 2.92, 0.095, bronze, 0)
      box(side * 8.59, 2, z, 0.25, 4.1, 1.48, basalt, 4)
      box(side * 7.95, 2.05, z, 0.38, 3.82, 1.48, ash, 5)
    }
    for (let j = 0; j < 6; j++) {
      box(side * (3.8 + j * 0.83), 4.7, -7.6, 0.52, 10, 1.84, lime)
      box(side * (3.8 + j * 0.83), 0.4, -6.72, 0.65, 1.05, 0.42, basalt)
    }
    box(side * 6, 2.25, -11.8, 7, 4.8, 0.7, ash, 3)
    for (let i = 0; i < 7; i++) {
      box(side * 6.2, 0.04 + i * 0.117, -3.8 - i * 0.415, 4.55, 0.32 + i * 0.11, 0.409, ash)
    }
  }
  for (let j = -1; j <= 1; j++) {
    for (let k = 0; k < 4; k++) box(j * 2, 1.15 + k * 2.52, -6.57, 1.985, 2.506, 1.08, basalt)
  }
  for (let s of [-1, 1]) {
    box(s * 3.055, 4.8, -6.18, 0.077, 10, 0.38, bronze, 0)
    box(s * 3.18, 4.8, -6.6, 0.13, 10, 1.05, ash)
  }
  box(0, 5, 15.4, 20, 11, 0.84, ash, 3)
  box(0.31, 9.52, 2.5, 6.21, 0.78, 26, ash, 4)
  box(8.75, 9.52, 2.5, 2.1, 0.78, 26, ash, 4)
  for (let i = 0; i < 7; i++) box(5.54, 9.55, -9.55 + i * 4.37, 4.29, 0.64, 0.46, lime, 4)
  box(-8.91, 9.52, 2.5, 1.55, 0.78, 26, ash, 4)
  for (let i = 0; i < 12; i++) {
    const z = -9.6 + i * 2.19
    box(-5.5, 9.4, z, 5.4, 0.73, 0.49, lime)
    box(0.2, 8.97, z, 18.8, 0.37, 0.26, ash, 4)
  }
  box(-5.5, 9.5, -5.75, 5.4, 0.74, 10.4, ash, 4)
  box(-5.5, 9.5, 4.89, 5.4, 0.74, 3.98, ash, 4)
  box(-5.5, 9.5, 12.04, 5.4, 0.74, 7.36, ash, 4)
  box(-4.9, 9.5, 7.61, 4.22, 0.74, 1.55, ash, 4)
  box(-3.65, 9.5, 1.17, 1.76, 0.74, 3.49, ash, 4)
  box(-6.25, 9.4, 1.17, 0.21, 0.42, 3.49, bronze, 3)
  // Stepping stones and a low stepped turntable rising out of the water.
  for (let i = 0; i < 10; i++) {
    const z = 3.2 + i * 1.18
    box(0, -0.06, z, 2.32, 0.31, 1.14, basalt, 11)
    box(0, 0.118 + random() * 0.009, z, 2.24, 0.09, 1.1, ash, 13)
  }
  drum(2.67, 0.012, 0.3, basalt)
  drum(2.52, 0.184, 0.052, bronze)
  drum(2.47, 0.255, 0.115, ash)
  drum(2.09, 0.328, 0.068, basalt)
  drum(1.49, 0.397, 0.08, bronze, 1.46)
  drum(1.35, 0.55, 0.28, basalt, 1.04)
  drum(1.1, 0.72, 0.07, gold)
  drum(0.98, 0.79, 0.09, black, 0.83)
  drum(0.24, 0.986, 0.35, bronze, 0.15)
  // Traced geometry ends here. Filigree and emissive objects use the volume probes.
  traceCount = parts.reduce((n, g) => n + g.index.count, 0)

  // Seal the recessed joints against the open sky behind the screen.
  box(0, 4.82, -7.24, 6.27, 10, 0.19, basalt, 0)
  function ring(r, t, m, q = new T.Quaternion(), p = core, sides = 10) {
    add(new T.TorusGeometry(r, t, sides, 160).applyQuaternion(q).translate(...p.toArray()), m)
  }
  const tilt = (x, y, z) => new T.Quaternion().setFromEuler(new T.Euler(x, y, z, 'ZYX'))
  const flat = tilt(Math.PI / 2, 0, 0)
  for (const r of [1.66, 1.72, 2.34, 2.57])
    ring(r, 0.012, gold, flat, vector(0, r > 2.5 ? 0.164 : r > 2 ? 0.315 : 0.363, 0), 6)
  // Sectioned bands with a dark web, beaded edges, inset graduations and pivots.
  function band(r, w, d, q, marks, m) {
    const at = (a, radius, z = 0) =>
      vector(radius * Math.cos(a), radius * Math.sin(a), z)
        .applyQuaternion(q)
        .add(core)
    const profile = [
      [r - w, -d],
      [r + w, -d],
      [r + w, d],
      [r - w, d],
      [r - w, -d],
    ]
    const g = new T.LatheGeometry(
      profile.map(([x, y]) => new T.Vector2(x, y)),
      160,
    )
    g.computeVertexNormals()
    add(
      g
        .rotateX(Math.PI / 2)
        .applyQuaternion(q)
        .translate(...core.toArray()),
      m,
    )
    for (const s of [-1, 1]) {
      for (const side of [-1, 1]) ring(r + s * w, 0.012, gold, q, at(0, 0, side * d), 6)
    }
    // Raised brass strokes spell the hours inside a separate ring of graduations.
    if (marks === 180) {
      const letters = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI']
      const glyphs = {
        I: [
          [0, -1, 0, 1],
          [-0.36, 1, 0.36, 1],
          [-0.36, -1, 0.36, -1],
        ],
        V: [
          [-0.82, 1, 0, -1],
          [0, -1, 0.82, 1],
        ],
        X: [
          [-0.72, -1, 0.72, 1],
          [0.72, -1, -0.72, 1],
        ],
      }
      letters.forEach((text, hour) => {
        const a = tau * (0.25 - hour / 12)
        const point = (x, y) => at(a - x / r, r - 0.025 + y * 0.036, d + 0.004)
        const widths = [...text].map((c) => (c === 'I' ? 0.037 : 0.061))
        let x = -widths.reduce((a, b) => a + b, 0) / 2
        for (let j = 0; j < text.length; j++) {
          const center = x + widths[j] * 0.5
          for (const [x1, y1, x2, y2] of glyphs[text[j]]) {
            wire(point(center + x1 * 0.028, y1), point(center + x2 * 0.028, y2), 0.0051, gold, 6)
          }
          x += widths[j]
        }
      })
    }
    for (let i = 0; i < marks; i++) {
      const a = (i * tau) / marks
      const size =
        marks === 180
          ? i % 15 === 0
            ? 0.75
            : i % 5 === 0
              ? 0.59
              : 0.35
          : i % 6 === 0
            ? 1.8
            : i % 3 === 0
              ? 1.16
              : 0.62
      const end = at(a, r + w, d + 0.003)
      wire(end, at(a, r + w - size * w, d + 0.003), i % 6 === 0 ? 0.009 : 0.005, gold, 5)
      if (marks !== 180 && i % 12 === 0) ball(at(a, r, d + 0.008), 0.033, gold, 10)
    }
  }
  band(2.08, 0.088, 0.078, tilt(0, -0.15, 0), 180, bronze)
  spin = [0, 1, 0, 0.082]
  band(1.815, 0.077, 0.059, tilt(0.2, 1.16, -0.5), 96, bronze)
  spin = [1, 0, 0, -0.057]
  band(1.535, 0.06, 0.055, tilt(1.26, 0.18, 0.42), 96, black)
  spin = [0, 0, 1, 0.064]
  band(1.31, 0.046, 0.04, tilt(-0.76, -0.22, -0.6), 60, bronze)
  spin = [0, 1, 0, 0]
  ring(1.055, 0.014, gold, tilt(0.14, 0.08, 0))
  ring(1.019, 0.008, gold, tilt(0.14, 0.08, 0))
  for (let s of [-1, 1]) {
    const p = core.clone().addScaledVector(up, s * 2.08)
    ball(p, 0.15, bronze)
    for (let j = 0; j < 3; j++) drum(0.13 - j * 0.027, p.y + s * (0.14 + j * 0.054), 0.049, gold)
    if (s > 0) {
      wire(p, vector(0, 9.6, 0), 0.031, bronze)
      for (let i = 0; i < 5; i++) drum(0.065, p.y + 0.36 + i * 0.126, 0.054, gold)
    }
  }
  for (const [a, r, size, rot] of [
    [0.75, 1.16, 0.081, 0],
    [3.43, 0.836, 0.161, 1],
    [5.5, 1.94, 0.051, 2],
    [2.22, 1.68, 0.065, 3],
  ]) {
    const q = tilt(0.29 + rot * 0.17, 0.11 + rot * 0.22, -0.34)
    const p = vector(Math.cos(a) * r, Math.sin(a) * r, 0)
      .applyQuaternion(q)
      .add(core)
    ring(r, 0.009, gold, q)
    spin = [...vector(0, 0, 1).applyQuaternion(q).toArray(), 0.235 / r]
    ball(p, size, black)
    ring(size, 0.008, gold, tilt(0.97, 0, -0.28), p, 6)
    spin = [0, 1, 0, 0]
  }
  ball(core, 0.605, sunstone, 64)
  // Low warm lamps and fins set a human scale against the tall masonry.
  for (const { x: X, y, z } of lanterns) {
    const h = y - 0.196
    box(X, h / 2 - 0.1, z, 0.306, h + 0.2, 0.306, basalt, 0)
    box(X, h - 0.066, z, 0.332, 0.064, 0.332, bronze, 0)
    box(X, 0.068, z, 0.38, 0.136, 0.38, black, 0)
    for (let j = 0; j < 3; j++) {
      drum(0.112, h + 0.084 + 0.11 * j, 0.011, bronze, 0.112, X, z, 24)
    }
    box(X, h, z, 0.376, 0.06, 0.376, gold, 0)
    drum(0.093, h + 0.196, 0.325, ember, 0.093, X, z, 16)
    drum(0.174, h + 0.38, 0.049, bronze, 0.136, X, z, 16)
    drum(0.136, h + 0.42, 0.042, black, 0.054, X, z, 16)
    ball(vector(X, h + 0.463, z), 0.036, gold, 10)
    for (let k = 0; k < 4; k++) {
      const a = (k * tau) / 4 + 0.785
      drum(0.012, h + 0.19, 0.36, black, 0.012, X + 0.132 * Math.sin(a), z + 0.132 * Math.cos(a), 6)
    }
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 24; i++) box(s * (3.56 + i * 0.195), 1.41, -6.29, 0.082, 1.26, 0.09, bronze, 0)
    for (let i = 0; i < 10; i++) box(s * 1.005, 0.168, 3.2 + i * 1.18, 0.017, 0.009, 1.086, bronze, 0)
  }
  // A cast brass dial, the fine hour marks are cut into the dark drum.
  for (let i = 0; i < 120; i++) {
    const a = (tau * i) / 120,
      major = i % 5 === 0
    const radial = (r) => vector(r * Math.sin(a), 0.367, r * Math.cos(a))
    wire(radial(1.74), radial(major ? 2.04 : 1.86), major ? 0.013 : 0.006, bronze, 5)
    const x = Math.sin(a),
      z = Math.cos(a)
    box(1.2 * x, 0.548, 1.2 * z, major ? 0.053 : 0.024, 0.235, 0.088, bronze, 0, a)
    if (major) {
      ball(radial(1.57), 0.038, gold, 10)
      box(2.59 * x, 0.1, 2.59 * z, 0.067, 0.15, 0.175, bronze, 0, a)
    }
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const z = -8 + i * 3.1
      for (let j = -2; j <= 2; j++) {
        box(s * 7.815, 4.41, z + 0.18 * j, 0.155, 7.39, 0.123, ash, 0)
      }
      for (const y of [0.82, 0.97, 7.95, 8.11]) {
        box(s * 8.4, y, z, 1.51, 0.061, 1.5, bronze, 0)
      }
    }
    for (let i = 0; i < 7; i++) {
      const z = -3.61 - i * 0.415
      box(s * 5.92, 0.202 + i * 0.172, z, 3.89, 0.013, 0.018, bronze, 0)
    }
  }
  for (let i = 0; i < 10; i++) {
    const z = 3.2 + i * 1.18
    box(0, 0.174, z, 0.022, 0.013, 1.1, bronze, 0)
    for (const r of [0.105, 0.156]) ring(r, 0.009, bronze, flat, vector(0, 0.175, z), 5)
    drum(0.049, 0.179, 0.018, gold, 0.037, 0, z, 12)
  }
  add(garden(rng(91471)), null)
  pack(charts)
  const geometry = mergeGeometries(parts)
  const { lm } = geometry.attributes
  for (const { x, y, w, h, offset } of charts)
    for (let j = 0; j < 4; j++)
      lm.setXY(
        offset + j,
        (x + 0.5 + (j % 2) * (w - 1)) / atlasSize,
        (y + 0.5 + (j >> 1) * (h - 1)) / atlasSize,
      )
  return { geometry, charts, traceCount }
}
