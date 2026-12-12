import { MathUtils, Vector4 } from 'three'
import { lanterns } from './hall.js'

// Horizontal footprints, expanded by the player's radius. The pool is shallow
// enough to wade through. The gallery stairs rise toward the back of the hall.
const obstacles = [{ x: 0, z: 0, r: 2.92 }, ...lanterns.map(({ x, z }) => ({ x, z, r: 0.49 }))]
function floor(x, z) {
  return MathUtils.smoothstep(Math.abs(x), 3.68, 4.18) * MathUtils.clamp((-z - 3.37) * 0.415, 0, 1.24)
}
export const navigation = { obstacles, floor, bounds: [-7.24, 7.24, -5.66, 14.61] }

// Pool coordinates in metres. Keep the causeway solid across its narrow seams.
export function waterAt(x, z) {
  const ax = Math.abs(x)
  if (ax > 7.76 || z < -6 || z > 14.95 || x * x + z * z < 2.67 ** 2) return false
  if (ax < 1.16 && z > 2.62 && z < 14.4) return false
  if (ax > 3.92 && z < -3.59) return false
  return !lanterns.some((p) => Math.abs(p.x - x) < 0.19 && Math.abs(p.z - z) < 0.19)
}
const drips = [
  [3.42, 7.4],
  [-3.76, 3.65],
  [4.63, 1.92],
  [-4.27, 9.1],
  [2.68, 6.1],
  [-6.24, -1.2],
]

export const water = {
  waterAt,
  drips,
  cells: 32,
  bounds: new Vector4(-8, -7, 16, 22),
  extent: [20, 28],
  center: [0, 1.5],
}
