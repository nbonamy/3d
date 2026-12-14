// Smooth Monte Carlo grain only within a single chart. Weights operate in
// the path tracer's square-root encoding to protect contact shadows.
export function denoise(atlas, serialized, samples) {
  const header = new Float32Array(serialized.buffer, serialized.byteOffset, serialized.length / 4)
  const size = header[0],
    count = header[1]
  const result = Buffer.from(atlas)
  const scratch = Buffer.allocUnsafe(atlas.length)
  const steps = samples < 16 ? [2, 4, 8] : samples < 64 ? [2, 4] : samples < 384 ? [2] : [1]
  const sigma = samples >= 384 ? 1.4 : 2.35
  const range = samples >= 384 ? 15 : 24
  const radius = Math.ceil(2 * sigma)
  const kernel = Array.from({ length: radius + 1 }, (_, i) => Math.exp(-0.5 * (i / sigma) ** 2))
  const guide = Float32Array.from({ length: 1024 }, (_, i) => Math.exp(-0.5 * (i / (range * 4)) ** 2))
  for (let c = 0; c < count; c++) {
    const [x0, y0, w, h] = header.subarray(27 + c * 16, 31 + c * 16)
    if (x0 < 1 || y0 < 1 || x0 + w >= size || y0 + h >= size || w < 2 || h < 2)
      throw Error('Invalid lightmap chart')
    const endX = x0 + w - 1,
      endY = y0 + h - 1
    for (let y = y0; y <= endY; y++)
      for (let x = x0; x <= endX; x++) {
        const off = (y * size + x) * 4
        const value = atlas[off] + atlas[off + 1] * 2 + atlas[off + 2]
        let r = 0,
          g = 0,
          b = 0,
          a = 0,
          total = 0
        for (let j = Math.max(y0, y - radius); j <= Math.min(endY, y + radius); j++) {
          const fy = kernel[Math.abs(j - y)],
            row = j * size
          for (let i = Math.max(x0, x - radius); i <= Math.min(endX, x + radius); i++) {
            const o = (row + i) * 4
            const weight =
              fy *
              kernel[Math.abs(i - x)] *
              guide[Math.abs(atlas[o] + atlas[o + 1] * 2 + atlas[o + 2] - value)]
            total += weight
            r += weight * atlas[o]
            g += weight * atlas[o + 1]
            b += weight * atlas[o + 2]
            a += weight * atlas[o + 3]
          }
        }
        result[off] = Math.round(r / total)
        result[off + 1] = Math.round(g / total)
        result[off + 2] = Math.round(b / total)
        result[off + 3] = Math.round(a / total)
      }
    // Low-path previews can leave broad, cloud-like patches after the
    // first filter. A few spaced, edge-aware passes remove them without
    // mixing neighboring charts, direct shadows or surface detail.
    if (w >= 8 && h >= 8)
      for (const step of steps) {
        spread(result, scratch, x0, y0, w, h, size, step, 1, guide)
        spread(scratch, result, x0, y0, w, h, size, step, size, guide)
      }
    // Duplicate edges into the one-texel bilinear guard band.
    for (let y = y0 - 1; y <= endY + 1; y++)
      for (let x = x0 - 1; x <= endX + 1; x++) {
        if (x >= x0 && x <= endX && y >= y0 && y <= endY) continue
        const dst = (y * size + x) * 4
        const src = (Math.min(endY, Math.max(y0, y)) * size + Math.min(endX, Math.max(x0, x))) * 4
        result.writeUInt32LE(result.readUInt32LE(src), dst)
      }
  }
  return result
}

// Separable à trous filter. Guide the weights with luminance, average RGB
// in linear light, and keep alpha as the linear fraction of open sky.
function spread(src, out, x0, y0, w, h, size, step, stride, guide) {
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const dst = ((y0 + j) * size + x0 + i) * 4
      const center = src[dst] + 2 * src[dst + 1] + src[dst + 2]
      let r = 0,
        g = 0,
        b = 0,
        a = 0,
        total = 0
      for (let k = -2; k <= 2; k++) {
        const delta = k * step
        const pos = (stride === 1 ? i : j) + delta
        if (pos < 0 || pos >= (stride === 1 ? w : h)) continue
        const tap = dst + delta * stride * 4
        const d = Math.abs(src[tap] + 2 * src[tap + 1] + src[tap + 2] - center)
        const weight = (k === 0 ? 6 : Math.abs(k) === 1 ? 4 : 1) * guide[d]
        r += src[tap] ** 2 * weight
        g += src[tap + 1] ** 2 * weight
        b += src[tap + 2] ** 2 * weight
        a += src[tap + 3] * weight
        total += weight
      }
      out[dst] = Math.round(Math.sqrt(r / total))
      out[dst + 1] = Math.round(Math.sqrt(g / total))
      out[dst + 2] = Math.round(Math.sqrt(b / total))
      out[dst + 3] = Math.round(a / total)
    }
}

// Blend adjacent vertical charts in linear light, despite different texel
// densities. The seam is specified in world units along a wall on X or Z.
export function joinCharts(atlas, size, charts, { axis = 'x', plane, normal = 1, span, y: split, band = 3 }) {
  if (!['x', 'z'].includes(axis) || !Number.isInteger(band) || band < 1) throw Error('Invalid seam')
  const along = axis === 'x' ? 'z' : 'x'
  const wall = charts.filter(
    ({ n, p, u, v, h }) =>
      n[axis] * normal > 0.999 &&
      Math.abs(p[axis] - plane) < 0.001 &&
      v.y < 0 &&
      h > band &&
      Math.min(p[along], p[along] + u[along]) <= span[0] + 0.001 &&
      Math.max(p[along], p[along] + u[along]) >= span[1] - 0.001,
  )
  const above = wall.find((c) => Math.abs(c.p.y + c.v.y - split) < 0.001)
  const below = wall.find((c) => Math.abs(c.p.y - split) < 0.001)
  if (!above || !below) return
  const offset = (x, y) => (y * size + x) * 4
  const top = above.y + above.h - 1,
    bottom = below.y
  function blend(a, y, step, b, other) {
    const dy = -a.v.y / (a.h - 1),
      otherDy = -b.v.y / (b.h - 1)
    for (let i = 0; i < a.w; i++) {
      const z = a.p[along] + (i * a.u[along]) / (a.w - 1)
      const u = ((z - b.p[along]) * (b.w - 1)) / b.u[along]
      if (u < 0 || u > b.w - 1) continue
      const k = Math.min(b.w - 2, Math.floor(u)),
        t = u - k
      const own = offset(a.x + i, y + step * band),
        adjacent = offset(b.x + k, other - step * band)
      // Include the one-texel guard band, which duplicates the edge.
      for (let j = -1; j < band; j++) {
        const mix = ((band - Math.max(0, j)) * dy) / (band * (dy + otherDy))
        const dst = offset(a.x + i, y + step * j)
        for (let c = 0; c < 4; c++) {
          const p = atlas[own + c],
            q = atlas[adjacent + c],
            r = atlas[adjacent + 4 + c]
          atlas[dst + c] = Math.round(
            c === 3
              ? (1 - mix) * p + mix * ((1 - t) * q + t * r)
              : Math.sqrt((1 - mix) * p * p + mix * ((1 - t) * q * q + t * r * r)),
          )
        }
        if (i === 0 || i === a.w - 1) atlas.writeUInt32LE(atlas.readUInt32LE(dst), dst + (i === 0 ? -4 : 4))
      }
    }
  }
  blend(above, top, -1, below, bottom)
  blend(below, bottom, 1, above, top)
}
