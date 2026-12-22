import {
  Box3,
  BufferGeometry,
  DataTexture,
  DetachedBindMode,
  Float32BufferAttribute,
  FloatType,
  Matrix4,
  RGBAFormat,
  Sphere,
  Vector3,
} from 'three'

// Copy only the engine's attributes. glTF may supply interleaved or normalized
// data, and the same source mesh can be reused by another model.
function floats(attribute, size, count) {
  const dst = new Float32BufferAttribute(count * size, size)
  if (attribute) {
    if (attribute.count !== count || attribute.itemSize < size) throw RangeError('Invalid skin attribute')
    for (let i = 0; i < count; i++)
      for (let j = 0; j < size; j++) dst.setComponent(i, j, attribute.getComponent(i, j))
  }
  return dst
}

function restMesh({ mesh, material: color, part, sectionStride }) {
  const { position, normal, uv, color: tint } = mesh.geometry.attributes
  const n = position.count
  const g = new BufferGeometry()
  g.setAttribute('position', floats(position, 3, n))
  g.setAttribute('uv', floats(uv, 2, n))
  if (mesh.geometry.index) g.setIndex(mesh.geometry.index.clone())
  else g.setIndex(Array.from({ length: n }, (_, i) => i))
  if (normal) g.setAttribute('normal', floats(normal, 3, n))
  else g.computeVertexNormals()
  const pigment = floats(color ? null : mesh.geometry.attributes.pigment, 4, n)
  if (color && tint && (tint.itemSize < 3 || tint.count !== n)) throw RangeError('Invalid skin color')
  for (let i = 0; i < n; i++) {
    if (!color) {
      const code = pigment.getW(i)
      if (!Number.isSafeInteger(code) || code < 0) throw RangeError('Invalid skin pigment')
      if (part) pigment.setW(i, (code % sectionStride) + part * sectionStride)
      continue
    }
    pigment.setXYZW(i, color[0], color[1], color[2], color[3])
    if (tint) for (let j = 0; j < 3; j++) pigment.setComponent(i, j, tint.getComponent(i, j) * color[j])
  }
  g.setAttribute('pigment', pigment)
  return g.applyMatrix4(mesh.bindMatrix)
}

// Pack only the skinned suffix of the batch. Static vertices get no extra
// attributes. Rows contain complete records (two texels per vertex or four
// per matrix), even when a large mesh spans many rows.
function table(count, texels) {
  const width = Math.min(2048, count * texels)
  const height = Math.ceil((count * texels) / width)
  return new DataTexture(new Float32Array(width * height * 4), width, height, RGBAFormat, FloatType)
}

export function appendSkins(builder, skins, start) {
  const palettes = []
  const roots = new Set()
  let joints = 0,
    count = 0
  for (const skin of skins) {
    const { mesh, frame } = skin
    const { skeleton, bindMode } = mesh
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes
    if (
      !position?.count ||
      [skinIndex, skinWeight].some((a) => a?.itemSize !== 4 || a.count !== position.count)
    )
      throw RangeError('Expected four skin indices and weights per vertex')
    const detached = bindMode === DetachedBindMode ? mesh : null
    let palette = palettes.find(
      (p) => p.skeleton === skeleton && p.frame.equals(frame) && p.detached === detached,
    )
    if (!palette) {
      palette = { frame, skeleton, detached, offset: joints }
      palettes.push(palette)
      joints += skeleton.bones.length
      const members = new Set(skeleton.bones)
      for (const bone of members) if (!members.has(bone.parent)) roots.add(bone)
    }
    skin.offset = palette.offset
    skin.rest = restMesh(skin)
    builder.add(skin.rest, null)
    count += position.count
  }

  const influences = table(count, 2)
  const matrices = table(joints, 4)
  const data = influences.image.data
  const boxes = Array.from({ length: joints }, () => new Box3())
  const p = new Vector3()
  let cursor = 0
  for (const { mesh, rest, offset } of skins) {
    const { skinIndex, skinWeight } = mesh.geometry.attributes
    const { position, lm } = rest.attributes
    for (let i = 0; i < position.count; i++, cursor += 8) {
      lm.setY(i, -2) // Dynamic probe lighting and camera-blur exclusion.
      p.fromBufferAttribute(position, i)
      if (!Number.isFinite(p.lengthSq())) throw RangeError('Invalid skin position')
      let total = 0
      for (let k = 0; k < 4; k++) {
        const joint = skinIndex.getComponent(i, k)
        const weight = skinWeight.getComponent(i, k)
        if (!Number.isInteger(joint) || joint < 0 || joint >= mesh.skeleton.bones.length)
          throw RangeError('Skin index outside skeleton')
        if (!Number.isFinite(weight) || weight < 0) throw RangeError('Invalid skin weight')
        data[cursor + k] = offset + joint
        data[cursor + 4 + k] = weight
        if (weight) boxes[offset + joint].expandByPoint(p)
        total += weight
      }
      if (!Number.isFinite(total) || !total) throw RangeError('Expected a positive skin weight')
      for (let k = 4; k < 8; k++) data[cursor + k] /= total
    }
  }
  influences.needsUpdate = true
  return (geometry) => {
    const matrix = new Matrix4(),
      placement = new Matrix4(),
      inverse = new Matrix4()
    const bounds = new Box3(),
      box = new Box3(),
      sphere = new Sphere()
    const values = matrices.image.data
    function update() {
      for (const root of roots) root.updateWorldMatrix(true, true)
      let changed = !matrices.version
      bounds.makeEmpty()
      for (const { frame, skeleton, detached, offset } of palettes) {
        placement.copy(frame)
        // Attached meshes follow their bones in world space. A detached
        // skeleton also carries the mesh's independent object transform.
        if (detached) {
          detached.updateWorldMatrix(true, false)
          placement.multiply(detached.matrixWorld).multiply(inverse.copy(detached.bindMatrix).invert())
        }
        for (let i = 0; i < skeleton.bones.length; i++) {
          const index = offset + i
          matrix.multiplyMatrices(placement, skeleton.bones[i].matrixWorld).multiply(skeleton.boneInverses[i])
          for (let k = 0; k < 16; k++) {
            const v = Math.fround(matrix.elements[k])
            if (values[index * 16 + k] !== v) changed = true
            values[index * 16 + k] = v
          }
          // Normalized, nonnegative blends stay inside the union's bounding box.
          bounds.union(box.copy(boxes[index]).applyMatrix4(matrix))
        }
      }
      // Copies and character-only models have no other vertices to include.
      // Mixed models also track movables, which can be updated independently.
      if (start === 0) {
        geometry.boundingSphere = bounds.getBoundingSphere(sphere)
        geometry.boundingBox?.copy(bounds)
      } else {
        if (!geometry.boundingSphere) geometry.computeBoundingSphere()
        geometry.boundingSphere.union(bounds.getBoundingSphere(sphere))
        geometry.boundingBox?.union(bounds)
      }
      if (changed) matrices.needsUpdate = true
    }
    geometry.addEventListener('dispose', () => {
      influences.dispose()
      matrices.dispose()
    })
    update()
    return {
      update,
      get version() {
        return matrices.version
      },
      uniforms: {
        skinStart: { value: start },
        skinInfluences: { value: influences },
        skinMatrices: { value: matrices },
      },
    }
  }
}
