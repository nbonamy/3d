import { rng } from './geometry.js'

// All four channels tile in 3D. Trilinear filtering interpolates a continuous
// density field at arbitrary positions along the view and shadow rays.
export function createCloudNoise(size = 64) {
  const random = rng(31112)
  const voxels = new Uint8Array(4 * size ** 3)
  const wrap = size - 1
  const stride = size ** 2

  // Splat one jittered feature per cell. Only voxels within one cell of a
  // feature can contribute, including neighbours across a texture boundary.
  for (let channel = 1; channel <= 3; channel++) {
    const cells = 2 << channel
    const radius = size / cells
    const r2 = radius ** 2
    for (let k = 0; k < cells; k++)
      for (let j = 0; j < cells; j++)
        for (let i = 0; i < cells; i++) {
          const a = (i + random()) * radius,
            b = (j + random()) * radius,
            c = (k + random()) * radius
          for (let z = Math.ceil(c - radius); z < c + radius; z++)
            for (let y = Math.ceil(b - radius); y < b + radius; y++) {
              const yz = (y - b) ** 2 + (z - c) ** 2
              if (yz >= r2) continue
              const row = (z & wrap) * stride + (y & wrap) * size
              for (let x = Math.ceil(a - radius); x < a + radius; x++) {
                const d2 = (x - a) ** 2 + yz
                if (d2 >= r2) continue
                const t = (row + (x & wrap)) * 4 + channel
                voxels[t] = Math.max(voxels[t], Math.round(255 * (1 - Math.sqrt(d2 / r2))))
              }
            }
        }
  }

  // Broad, smooth weather variation in red. The other channels carve
  // increasingly fine cells from the edge of each cloud.
  const field = new Float32Array(stride * size)
  const smooth = (t) => t * t * (3 - 2 * t)
  const mix = (a, b, t) => a + (b - a) * t
  for (let n = 4; n <= 16; n *= 2) {
    const values = Float32Array.from({ length: n ** 3 }, random)
    const cell = size / n
    let i = 0
    for (let z = 0; z < size; z++) {
      const zi = Math.floor(z / cell),
        dz = smooth(z / cell - zi)
      const z0 = zi * n * n,
        z1 = ((zi + 1) % n) * n * n
      for (let y = 0; y < size; y++) {
        const yi = Math.floor(y / cell),
          dy = smooth(y / cell - yi)
        const y0 = yi * n,
          y1 = ((yi + 1) % n) * n
        for (let x = 0; x < size; x++) {
          const a = Math.floor(x / cell),
            b = (a + 1) % n,
            dx = smooth(x / cell - a)
          const low = mix(
            mix(values[z0 + y0 + a], values[z0 + y0 + b], dx),
            mix(values[z0 + y1 + a], values[z0 + y1 + b], dx),
            dy,
          )
          const high = mix(
            mix(values[z1 + y0 + a], values[z1 + y0 + b], dx),
            mix(values[z1 + y1 + a], values[z1 + y1 + b], dx),
            dy,
          )
          field[i++] += mix(low, high, dz) * (4 / n)
        }
      }
    }
  }
  for (let i = 0; i < field.length; i++) voxels[i * 4] = Math.round(field[i] * (255 / 1.75))
  return voxels
}
