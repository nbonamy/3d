import { BufferAttribute, BufferGeometry, DataTexture, FloatType, Matrix4, RGBAFormat } from 'three'

// A rotation or reflection preserves the lengths of the original normals.
// Scales, shears and projective matrices keep the general arithmetic.
function orthogonal(m) {
  const dot = (i, j) => m[i] * m[j] + m[i + 1] * m[j + 1] + m[i + 2] * m[j + 2]
  return (
    Math.abs(dot(0, 0) - 1) +
      Math.abs(dot(4, 4) - 1) +
      Math.abs(dot(8, 8) - 1) +
      Math.abs(dot(0, 4)) +
      Math.abs(dot(0, 8)) +
      Math.abs(dot(4, 8)) <
    1e-12
  )
}

export function transformVertices(start, base, normals, position, normal) {
  let lengths
  return (transform) => {
    const m = transform.elements,
      p = position.array,
      n = normal.array
    const affine = m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1
    const rigid = affine && orthogonal(m)
    if (rigid && !lengths) {
      lengths = new Float64Array(normals.length / 3)
      for (let i = 0, k = 0; i < normals.length; i += 3, k++) {
        const a = normals[i],
          b = normals[i + 1],
          c = normals[i + 2]
        lengths[k] = 1 / (Math.sqrt(a * a + b * b + c * c) || 1)
      }
    }
    if (rigid) {
      // No perspective divide or per-vertex square root for a rigid pose.
      for (let i = 0, j = 3 * start, k = 0; i < base.length; i += 3, j += 3, k++) {
        const x = base[i],
          y = base[i + 1],
          z = base[i + 2]
        p[j] = m[0] * x + m[4] * y + m[8] * z + m[12]
        p[j + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
        p[j + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
        const u = normals[i],
          v = normals[i + 1],
          r = normals[i + 2],
          scale = lengths[k]
        n[j] = (m[0] * u + m[4] * v + m[8] * r) * scale
        n[j + 1] = (m[1] * u + m[5] * v + m[9] * r) * scale
        n[j + 2] = (m[2] * u + m[6] * v + m[10] * r) * scale
      }
    } else {
      // Same order as Vector3.applyMatrix4 and transformDirection, written
      // directly to the shared buffers without a Vector3 round trip.
      for (let i = 0, j = 3 * start; i < base.length; i += 3, j += 3) {
        const x = base[i],
          y = base[i + 1],
          z = base[i + 2]
        const w = 1 / (m[3] * x + m[7] * y + m[11] * z + m[15])
        p[j] = (m[0] * x + m[4] * y + m[8] * z + m[12]) * w
        p[j + 1] = (m[1] * x + m[5] * y + m[9] * z + m[13]) * w
        p[j + 2] = (m[2] * x + m[6] * y + m[10] * z + m[14]) * w
        const u = normals[i],
          v = normals[i + 1],
          r = normals[i + 2]
        const nx = m[0] * u + m[4] * v + m[8] * r
        const ny = m[1] * u + m[5] * v + m[9] * r
        const nz = m[2] * u + m[6] * v + m[10] * r
        const scale = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1)
        n[j] = nx * scale
        n[j + 1] = ny * scale
        n[j + 2] = nz * scale
      }
    }
    position.addUpdateRange(start * 3, base.length)
    normal.addUpdateRange(start * 3, base.length)
    position.needsUpdate = normal.needsUpdate = true
  }
}

// Pack four adjacent texels per part. Negative lightmap Y is already
// reserved for moving geometry, so the palette needs no extra attribute.
export function rigidPalette(geometry, ranges) {
  const columns = Math.min(256, ranges.length)
  const rows = Math.ceil(ranges.length / columns)
  if (rows > 2048) throw RangeError('Too many GPU transforms')
  const values = new Float32Array(columns * rows * 16)
  const matrices = new DataTexture(values, columns * 4, rows, RGBAFormat, FloatType)
  const poses = ranges.map((_, i) => {
    const pose = new Matrix4()
    pose.toArray(values, i * 16)
    return pose
  })
  matrices.needsUpdate = true
  geometry.computeBoundingSphere()
  geometry.addEventListener('dispose', () => matrices.dispose())
  // Raycasting is occasional. Only materialize world positions on request,
  // leaving the attributes and update ranges of the live model untouched.
  function pickGeometry() {
    const g = new BufferGeometry()
    const position = geometry.attributes.position.clone()
    g.setAttribute('position', position)
    g.setIndex(geometry.index)
    g.drawRange = geometry.drawRange
    for (let i = 0; i < ranges.length; i++) {
      const { start, count } = ranges[i]
      const part = position.array.subarray(start * 3, (start + count) * 3)
      new BufferAttribute(part, 3).applyMatrix4(poses[i])
    }
    return g
  }
  return {
    matrices,
    pickGeometry,
    get version() {
      return matrices.version
    },
    set(i, pose) {
      poses[i].copy(pose).toArray(values, i * 16)
      matrices.needsUpdate = true
    },
  }
}
