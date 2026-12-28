import { BufferAttribute, Frustum, Matrix4 } from 'three'

// Optional alternative to streaming a camera + shadow union into the
// index buffer. Cells own the static prefix, the moving tail always draws.
// All bounds and vertex references are world-space and stable.
export function drawCells(geometry, cells, firstMoving, { stride, alpha, glass, blended = [], lastVertex }) {
  const { index, attributes: { pigment } } = geometry
  if (!index || !pigment || !Number.isSafeInteger(firstMoving) || firstMoving < 0 ||
      firstMoving > index.count || index.count % 3 || firstMoving % 3)
    throw Error('Expected a triangle index with a fixed suffix')
  const parts = cells.map(({ bounds, indices }) => {
    if (!bounds?.isBox3 || bounds.isEmpty() || !indices || indices.length % 3)
      throw Error('Expected cell bounds and triangle indices')
    return { bounds, indices }
  })
  if (parts.reduce((n, part) => n + part.indices.length, 0) !== firstMoving)
    throw Error('Cells must cover the entire static prefix')
  parts.push({ indices: index.array.subarray(firstMoving), visible: true })
  const indexVersion = index.version, pigmentVersion = pigment.version
  const indices = new Uint32Array(index.count)
  const kinds = new Uint8Array(index.count / 3)
  let t = 0
  for (const { indices } of parts) {
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = i; j < i + 3; j++) {
        const v = indices[j]
        if (!Number.isInteger(v) || v < 0 || v >= pigment.count) throw RangeError('Invalid cell index')
      }
      const code = Math.floor(pigment.getW(indices[lastVertex ? i + 2 : i]) + .5)
      const kind = stride ? code % stride : code
      kinds[t++] = kind === alpha ? 1 : kind === glass ? 2 : blended.includes(kind) ? 3 : 0
    }
  }
  let head = 0
  const streams = [[], [], [], []]
  for (let k = 0; k < streams.length; k++) {
    t = 0
    for (const part of parts) {
      const first = head
      const input = part.indices
      for (let i = 0; i < input.length; i += 3) {
        if (kinds[t++] !== k) continue
        indices[head++] = input[i]
        indices[head++] = input[i + 1]
        indices[head++] = input[i + 2]
      }
      if (head > first) streams[k].push({ part, first, end: head })
    }
  }
  // Release cell index views after packing. Keep only the supplied bounds.
  for (const part of parts) part.indices = null
  const [solid, cutout, transparent, blend] = streams
  const ranges = { scene: solid, solid, cutout, glass: transparent, blend, shadow: solid.concat(cutout) }
  const planes = new Frustum(), clip = new Matrix4(), previous = new Matrix4()
  let initialized = false
  function draw(camera, pass, submit) {
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    if (!initialized || !previous.equals(clip)) {
      planes.setFromProjectionMatrix(clip)
      for (const plane of planes.planes) plane.constant += .002
      for (const part of parts) if (part.bounds) part.visible = planes.intersectsBox(part.bounds)
      previous.copy(clip)
      initialized = true
    }
    let start = 0, end = 0
    for (const range of ranges[pass]) {
      if (!range.part.visible) continue
      if (range.first !== end) {
        if (end > start) submit(start, end - start)
        start = range.first
      }
      end = range.end
    }
    if (end > start) submit(start, end - start)
  }
  function valid(current) {
    return current === geometry && current.index === index && index.version === indexVersion &&
      current.attributes.pigment === pigment && pigment.version === pigmentVersion
  }
  return { index: new BufferAttribute(indices, 1), draw, valid }
}
