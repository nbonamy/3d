import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const up = new T.Vector3(0, 1, 0)
export function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

export function pack(charts, atlasSize) {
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

export function createBuilder(atlasSize, seed) {
  const parts = [],
    charts = [],
    random = rng(seed)
  let vertex = 0,
    traceCount,
    spin = [0, 1, 0, 0]
  function add(g, mat, density = 0) {
    const { position, normal } = g.attributes,
      count = position.count
    const lm = new T.BufferAttribute(new Float32Array(count * 2).fill(-1), 2)
    const pigment = new T.BufferAttribute(new Float32Array(count * 4), 4)
    if (spin[3]) {
      const rotation = new T.BufferAttribute(new Float32Array(count * 4), 4)
      for (let i = 0; i < count; i++) rotation.setXYZW(i, ...spin)
      g.setAttribute('spin', rotation)
    }
    if (mat) {
      const tint = mat[3] < 2 ? 0.85 + random() * 0.29 : 1
      for (let i = 0; i < count; i++) pigment.setXYZW(i, mat[0] * tint, mat[1] * tint, mat[2] * tint, mat[3])
    }
    if (density) {
      if (traceCount !== undefined || count !== 24)
        throw Error('Atlas charts require a static box with six independent faces')
      const edge = new T.BufferAttribute(new Float32Array(count * 2), 2)
      g.setAttribute('edge', edge)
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
    vertex += count
    parts.push(g)
  }
  function box(x, y, z, w, h, d, m, density = 7, angle = 0) {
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

  // All subsequent geometry uses irradiance probes instead of static lightmaps.
  function endStatic() {
    traceCount = parts.reduce((n, g) => n + g.index.count, 0)
  }
  function finish() {
    pack(charts, atlasSize)
    // mergeGeometries needs matching layouts. Avoid allocating and uploading
    // 24 bytes per vertex in worlds without spinning parts or chart bevels.
    for (const [key, width] of [['spin', 4], ['edge', 2]]) {
      if (!parts.some((g) => g.hasAttribute(key))) continue
      for (const g of parts)
        if (!g.hasAttribute(key))
          g.setAttribute(key, new T.BufferAttribute(new Float32Array(g.attributes.position.count * width), width))
    }
    const geometry = mergeGeometries(parts)
    const { lm } = geometry.attributes
    for (const { x, y, w, h, offset } of charts)
      for (let j = 0; j < 4; j++)
        lm.setXY(
          offset + j,
          (x + 0.5 + (j % 2) * (w - 1)) / atlasSize,
          (y + 0.5 + (j >> 1) * (h - 1)) / atlasSize,
        )
    return { geometry, charts, traceCount: traceCount ?? geometry.index.count }
  }
  return {
    add,
    box,
    drum,
    wire,
    ball,
    random,
    endStatic,
    finish,
    spin: (axisAndSpeed) => {
      spin = axisAndSpeed
    },
  }
}
