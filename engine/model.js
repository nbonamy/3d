import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { createBuilder, rng } from './geometry.js'

const half = Math.PI / 2
// The top bits identify removable wall/ceiling sections in the cutaway pass.
export function createModelBuilder(atlasSize, { seed = 1, detailSeed = seed, sectionStride = 32 } = {}) {
  if (!Number.isSafeInteger(sectionStride) || sectionStride < 1) throw RangeError('Invalid section stride')
  const builder = createBuilder(atlasSize, seed),
    random = rng(detailSeed),
    extras = []
  const { add } = builder
  const ranges = []
  let vertices = 0
  let xf = new T.Matrix4(),
    part = 0,
    decor = false
  function group(x, y, z, yaw, fn) {
    const prev = xf
    xf = prev.clone().multiply(new T.Matrix4().makeRotationY(yaw).setPosition(x, y, z))
    try {
      fn()
    } finally {
      xf = prev
    }
  }
  function section(code, fn) {
    const prev = part
    if (!Number.isSafeInteger(code) || code < 0) throw RangeError('Invalid section')
    part = code
    try {
      fn()
    } finally {
      part = prev
    }
  }
  // Store small fittings after the lightmap occluders. They use the probe grid.
  function detail(fn) {
    if (decor) {
      fn()
      return
    }
    const saved = xf,
      layer = part
    extras.push(() => {
      xf = saved
      part = layer
      fn()
    })
  }
  // Keep movable parts contiguous in the engine's shared vertex buffer.
  function movable(item, build) {
    detail(() => {
      const start = vertices
      build()
      ranges.push({ item, start, count: vertices - start })
    })
  }
  function emit(g, material, density = 0) {
    vertices += g.attributes.position.count
    if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i))
    if (!g.attributes.uv)
      g.setAttribute('uv', new T.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2))
    if (!g.attributes.normal) g.computeVertexNormals()
    if (material[3] >= sectionStride || material[3] < 0) throw RangeError('Material outside section stride')
    const pigment = part
      ? [material[0], material[1], material[2], material[3] + sectionStride * part]
      : material
    add(g.applyMatrix4(xf), pigment, decor ? 0 : density)
  }
  function place(g, x, y, z, mat, rotation, density = 0) {
    if (rotation) g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...rotation, 'YXZ')))
    emit(g.translate(x, y, z), mat, density)
  }
  function box(x, y, z, w, h, d, mat, density = 0, rot = null) {
    place(new T.BoxGeometry(w, h, d), x, y, z, mat, rot, density)
  }
  function slab(x1, x2, y1, y2, z1, z2, mat, density = 0) {
    box((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2, x2 - x1, y2 - y1, z2 - z1, mat, density)
  }
  function round(x, y, z, w, h, d, r, mat, rot = null, s = 2) {
    place(new RoundedBoxGeometry(w, h, d, s, r), x, y, z, mat, rot)
  }
  function oval(x, y, z, rx, ry, rz, mat, rot = null, n = 16) {
    place(new T.SphereGeometry(1, n, Math.max(5, n / 2)).scale(rx, ry, rz), x, y, z, mat, rot)
  }
  function cyl(x, y, z, r, h, mat, rt = r, rot = null, s = 24) {
    place(new T.CylinderGeometry(rt, r, h, s), x, y, z, mat, rot)
  }
  function ring(x, y, z, r, t, mat, rot = [half, 0, 0], s = 36) {
    place(new T.TorusGeometry(r, t, 7, s), x, y, z, mat, rot)
  }
  function rod(a, b, r, mat, rb = r, s = 10) {
    const p = new T.Vector3(...a),
      q = new T.Vector3(...b)
    const g = new T.CylinderGeometry(rb, r, p.distanceTo(q), s)
    g.applyQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), q.clone().sub(p).normalize()),
    )
    emit(g.translate(...p.lerp(q, 0.5).toArray()), mat)
  }
  function tube(points, r, mat, closed = false, segments = 24) {
    const curve = new T.CatmullRomCurve3(
      points.map((p) => new T.Vector3(...p)),
      closed,
    )
    emit(new T.TubeGeometry(curve, segments, r, 7, closed), mat)
  }
  function contour(x, y, z, path, mat, segments = 32) {
    place(
      new T.LatheGeometry(
        path.map((p) => new T.Vector2(...p)),
        segments,
      ),
      x,
      y,
      z,
      mat,
    )
  }
  // Parametric cloth, leaves and tapered panels.
  function patch(nu, nv, point, mat) {
    const points = [],
      uv = [],
      idx = []
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const u = i / nu,
          v = j / nv,
          a = i + (nu + 1) * j,
          b = a + nu + 1
        points.push(...point(u, v))
        uv.push(u, v)
        if (i < nu && j < nv) idx.push(a, a + 1, b, b, a + 1, b + 1)
      }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(points, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    g.setIndex(idx)
    emit(g, mat)
  }
  function prism(points, base, height, mat) {
    const shape = new T.Shape(points.map(([x, z]) => new T.Vector2(x, -z)))
    const g = new T.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false })
    emit(g.rotateX(-half).translate(0, base, 0), mat)
  }
  function finish() {
    builder.endStatic()
    decor = true
    for (const fn of extras) fn()
    const built = builder.finish()
    const pos = built.geometry.attributes.position
    const updates = new Map()
    for (const { item, start, count } of ranges) {
      const { x, y = 0, z } = item
      const base = pos.array.slice(start * 3, (start + count) * 3)
      if (!updates.has(item)) updates.set(item, [])
      updates.get(item).push(() => {
        for (let i = 0; i < count; i++) {
          pos.setX(start + i, base[3 * i] + (item.x - x))
          pos.setY(start + i, base[3 * i + 1] + ((item.y ?? 0) - y))
          pos.setZ(start + i, base[3 * i + 2] + (item.z - z))
        }
        pos.addUpdateRange(3 * start, 3 * count)
        pos.needsUpdate = true
      })
    }
    return {
      ...built,
      updatePosition(item) {
        const changes = updates.get(item)
        if (!changes) throw Error('Unknown movable object')
        for (const update of changes) update()
        built.geometry.boundingBox = null
        built.geometry.boundingSphere = null
      },
    }
  }
  return {
    group,
    section,
    movable,
    detail,
    emit,
    box,
    slab,
    round,
    oval,
    cyl,
    ring,
    rod,
    tube,
    contour,
    patch,
    prism,
    finish,
    random,
  }
}
