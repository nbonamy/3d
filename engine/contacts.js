import { DataTexture, LinearFilter, RedFormat, Vector4 } from 'three'

// Integrate a cosine lobe over the projected silhouette of each rectangle.
// Heights control penumbra width. Bounds and heights are in world units.
function coverage(center, extent, h, size, scale) {
  const projected = (d) => d / Math.hypot(h, d)
  const begin = Math.max(0, Math.floor((center - extent / 2 - 3 * h) * scale))
  const end = Math.min(size, Math.ceil((center + extent / 2 + 3 * h) * scale))
  if (end <= begin) return
  const values = new Float32Array(end - begin)
  for (let i = begin; i < end; i++) {
    const x = (i + 0.5) / scale - center
    values[i - begin] = 0.5 * (projected(x + extent / 2) - projected(x - extent / 2))
  }
  return { begin, values }
}
export function createContactMap({ bounds, density = 64, fixed = [], moving = () => [] }) {
  const [left, near, right, far] = bounds
  const w = right - left,
    d = far - near
  if (!(w > 0 && d > 0 && density > 0 && [w, d, density].every(Number.isFinite)))
    throw RangeError('Invalid contact map bounds or density')
  const width = Math.max(1, Math.round(w * density)),
    height = Math.max(1, Math.round(d * density))
  const data = new Uint8Array(width * height).fill(255)
  const texture = new DataTexture(data, width, height, RedFormat)
  texture.minFilter = texture.magFilter = LinearFilter
  const uv = new Vector4(1 / w, 1 / d, -left / w, -near / d)
  function shade({ x, z, w: span, d: depth, height: h, opacity = 1 }) {
    if (!(
      h > 0 &&
      span > 0 &&
      depth > 0 &&
      opacity >= 0 &&
      opacity <= 1 &&
      [x, z, span, depth, h].every(Number.isFinite)
    ))
      throw RangeError('Invalid contact footprint')
    const u = coverage(x - left, span, h, width, width / w),
      v = coverage(z - near, depth, h, height, height / d)
    if (!u || !v) return
    for (let j = 0; j < v.values.length; j++) {
      let index = (v.begin + j) * width + u.begin
      const dim = opacity * v.values[j]
      for (const a of u.values) {
        data[index] = Math.round(data[index] * (1 - dim * a))
        index++
      }
    }
  }
  fixed.forEach(shade)
  const base = data.slice()
  function update() {
    data.set(base)
    moving().forEach(shade)
    texture.needsUpdate = true
  }
  update()
  return { texture, uv, update, dispose: () => texture.dispose() }
}
