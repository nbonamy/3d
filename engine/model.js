import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { createBuilder, rng } from './geometry.js'
import { rigidPalette, transformVertices } from './rigid.js'
import { appendSkins } from './skinning.js'

const half = Math.PI / 2
// The top bits identify removable wall/ceiling sections in the cutaway pass.
export function createModelBuilder(atlasSize, { seed = 1, detailSeed = seed, sectionStride = 32, gpuTransforms = false } = {}) {
  if (!Number.isSafeInteger(sectionStride) || sectionStride < 1) throw RangeError('Invalid section stride')
  const builder = createBuilder(atlasSize, seed),
    random = rng(detailSeed),
    extras = []
  const { add } = builder
  const ranges = []
  const skins = []
  let vertices = 0,
    indices = 0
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
      const start = vertices,
        first = indices
      build()
      ranges.push({ item, start, count: vertices - start, first, length: indices - first })
    })
  }
  function pigment(material) {
    if (material[3] >= sectionStride || material[3] < 0) throw RangeError('Material outside section stride')
    return part
      ? [material[0], material[1], material[2], material[3] + sectionStride * part]
      : material
  }
  function skinned(mesh, material) {
    if (!mesh?.isSkinnedMesh || !mesh.skeleton?.bones?.length) throw TypeError('Expected a bound SkinnedMesh')
    if (material == null) {
      if (mesh.geometry.attributes.pigment?.itemSize !== 4)
        throw TypeError('Supply a skin material or geometry with vec4 pigment')
    } else if (material.length !== 4 || !material.every(Number.isFinite) || !Number.isSafeInteger(material[3])) {
      throw TypeError('Expected a skin material [r, g, b, id]')
    }
    skins.push({ mesh, frame: xf, material: material && pigment(material), part, sectionStride })
  }
  function emit(g, material, density = 0) {
    vertices += g.attributes.position.count
    if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i))
    indices += g.index.count
    if (!g.attributes.uv)
      g.setAttribute('uv', new T.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2))
    if (!g.attributes.normal) g.computeVertexNormals()
    add(g.applyMatrix4(xf), pigment(material), decor ? 0 : density)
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
    const bind = skins.length ? appendSkins(builder, skins, vertices) : null
    const built = builder.finish()
    const { geometry } = built
    if (bind) built.skinning = bind(geometry)
    const { position, normal } = geometry.attributes
    const updates = new Map()
    const rigid = gpuTransforms && ranges.length ? rigidPalette(geometry, ranges) : null
    let writes = 0
    const translation = new T.Matrix4(),
      bounds = new T.Box3(),
      sphere = new T.Sphere()
    for (const [slot, { item, start, count, first, length }] of ranges.entries()) {
      const { x, y = 0, z } = item
      // Negative lightmap X selects probes. Tag the unused Y for camera blur.
      for (let i = start; i < start + count; i++) geometry.attributes.lm.setY(i, rigid ? -3 - slot : -2)
      const base = position.array.slice(start * 3, (start + count) * 3)
      const normals = normal.array.slice(start * 3, (start + count) * 3)
      const local = new T.Box3().setFromArray(base)
      const range = { first, length, version: 0 }
      if (!updates.has(item)) updates.set(item, [])
      const apply = !rigid && transformVertices(start, base, normals, position, normal)
      const previous = new T.Matrix4()
      let positionVersion, normalVersion
      function update(matrix) {
        const transform = matrix ?? translation.makeTranslation(item.x - x, (item.y ?? 0) - y, item.z - z)
        // Discount our own writes across all spans. Any externally marked
        // change to the shared buffers requires restoring the original pose.
        if (range.version && previous.equals(transform) &&
          (rigid || (positionVersion === position.version - writes && normalVersion === normal.version - writes))) return
        previous.copy(transform)
        if (rigid) rigid.set(slot, transform)
        else {
          positionVersion = position.version - writes
          normalVersion = normal.version - writes
          apply(transform)
          writes++
        }
        range.version++
        // Keep conservative culling bounds without scanning the static world on each frame.
        bounds.copy(local).applyMatrix4(transform)
        geometry.boundingBox?.union(bounds)
        geometry.boundingSphere?.union(bounds.getBoundingSphere(sphere))
      }
      // Build only requested copies, using the original local vertices even
      // when the live mesh has already moved. Rebase just this range's indices.
      function copy() {
        const part = new T.BufferGeometry()
        const index = geometry.index.array.slice(first, first + length)
        for (let i = 0; i < index.length; i++) index[i] -= start
        part.setIndex(new T.BufferAttribute(index, 1))
        part.setAttribute('position', new T.BufferAttribute(base, 3))
        part.setAttribute('normal', new T.BufferAttribute(normals, 3))
        for (const name of ['pigment', 'uv']) {
          const { array, itemSize } = geometry.attributes[name]
          part.setAttribute(
            name,
            new T.BufferAttribute(array.subarray(start * itemSize, (start + count) * itemSize), itemSize),
          )
        }
        return part
      }
      updates.get(item).push({ update, copy, range })
    }
    function parts(item) {
      if (!updates.has(item)) throw Error('Unknown movable object')
      return updates.get(item)
    }
    function updateTransform(item, matrix) {
      for (const part of parts(item)) part.update(matrix)
    }
    return {
      ...built,
      rigid,
      updateTransform,
      movableRanges: (item) => parts(item).map((part) => part.range),
      copyParts: (item) => parts(item).map((part) => part.copy()),
      updatePosition(item) {
        const before = writes
        updateTransform(item)
        if (writes === before) return
        geometry.boundingBox = null
        geometry.boundingSphere = null
      },
    }
  }
  return {
    group,
    section,
    movable,
    skinned,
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
