import { DataArrayTexture, Data3DTexture, LinearFilter } from 'three'

// Locate the neighboring samples without extrapolating past the baked range.
export function blendKeys(keys, value) {
  if (
    !keys.length ||
    !Number.isFinite(value) ||
    keys.some((k, i) => !Number.isFinite(k) || (i && k <= keys[i - 1]))
  )
    throw RangeError('Light keys must be finite and strictly increasing')
  if (keys.length === 1) return [0, 0, 0]
  const x = Math.min(keys.at(-1), Math.max(keys[0], value))
  const b = Math.max(
      1,
      keys.findIndex((k) => k >= x),
    ),
    a = b - 1
  return [a, b, (x - keys[a]) / (keys[b] - keys[a])]
}

export function lightLayers(
  {
    atlasSize: s,
    probes: {
      dims: [x, y, z],
    },
  },
  { seasons = [], colors = [] },
  data,
  limit = Infinity,
) {
  if (seasons.length) blendKeys(seasons, 0)
  const count = seasons.length + Math.ceil(colors.length / 4)
  const texels = s * s * 4,
    voxels = x * y * z * 4
  if (!count || data.byteLength !== count * (texels + voxels)) throw Error('Incomplete lighting layers')
  // Prefer a single contiguous copy per volume. On GPUs with a small
  // 3D texture limit, tile banks across the remaining axes as needed.
  const fit = [x, y, z].map((n) => Math.floor(limit / n))
  if (fit.some((n) => n < 1) || fit[0] * fit[1] * fit[2] < count)
    throw RangeError('Lighting layers exceed the 3D texture limit')
  const nz = Math.min(count, fit[2])
  const ny = Math.min(Math.ceil(count / nz), fit[1])
  const nx = Math.ceil(count / (ny * nz))
  const width = nx * x,
    height = ny * y,
    depth = nz * z
  const pixels = new Uint8Array(texels * count)
  const volume = new Uint8Array(width * height * depth * 4)
  for (let i = 0; i < count; i++) {
    const start = i * (texels + voxels)
    pixels.set(new Uint8Array(data, start, texels), i * texels)
    const block = new Uint8Array(data, start + texels, voxels)
    if (nx * ny === 1) {
      volume.set(block, i * voxels)
      continue
    }
    const ox = (i % nx) * x,
      oy = (Math.floor(i / nx) % ny) * y,
      oz = Math.floor(i / (nx * ny)) * z
    for (let slice = 0; slice < z; slice++)
      for (let row = 0; row < y; row++) {
        const offset = (slice * y + row) * x * 4
        const dst = (((oz + slice) * height + oy + row) * width + ox) * 4
        volume.set(block.subarray(offset, offset + x * 4), dst)
      }
  }
  const atlas = new DataArrayTexture(pixels, s, s, count),
    grid = new Data3DTexture(volume, width, height, depth)
  for (const map of [atlas, grid]) {
    map.minFilter = map.magFilter = LinearFilter
    map.needsUpdate = true
  }
  return {
    atlas,
    grid,
    dispose() {
      atlas.dispose()
      grid.dispose()
    },
  }
}
