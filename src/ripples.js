import { Plane, Raycaster, Vector3, Vector4 } from 'three'
import { lanterns } from './hall.js'

// Pool coordinates in metres. Keep the causeway solid across its narrow seams.
export function waterAt(x, z) {
  const ax = Math.abs(x)
  if (ax > 7.76 || z < -6 || z > 14.95 || x * x + z * z < 2.67 ** 2) return false
  if (ax < 1.16 && z > 2.62 && z < 14.4) return false
  if (ax > 3.92 && z < -3.59) return false
  return !lanterns.some((p) => Math.abs(p.x - x) < 0.19 && Math.abs(p.z - z) < 0.19)
}
const level = new Plane(new Vector3(0, 1, 0), 0)
export function pickWater(camera, hall, x, y) {
  const ray = new Raycaster()
  ray.setFromCamera({ x, y }, camera)
  const hit = ray.ray.intersectPlane(level, new Vector3())
  if (!hit || !waterAt(hit.x, hit.z)) return null
  ray.far = camera.position.distanceTo(hit) - 0.003
  return ray.intersectObject(hall, false).length ? null : hit
}

export class Footsteps {
  constructor(position) {
    this.x = position.x
    this.z = position.z
    this.next = 0.13
    this.side = 0.12
  }
  travel({ x, z }, drop) {
    const dx = x - this.x,
      dz = z - this.z,
      d = Math.hypot(dx, dz)
    if (!d) return
    while (this.next <= d) {
      const px = this.x + (dx * this.next + dz * this.side) / d
      const pz = this.z + (dz * this.next - dx * this.side) / d
      if (waterAt(px, pz)) drop(px, pz)
      this.side *= -1
      this.next += 0.78
    }
    this.next -= d
    this.x = x
    this.z = z
  }
}

// One grid cell spans 1/32 m. The two buffers alternate at a fixed rate so the
// propagation speed is independent of display refresh and temporal AA samples.
export const cells = 32,
  width = 16 * cells,
  height = 22 * cells
export const bounds = new Vector4(-8, -7, 16, 22)
export function poolMask() {
  const data = new Uint8Array(width * height)
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++)
      data[j * width + i] = waterAt(bounds.x + (i + 0.5) / cells, bounds.y + (j + 0.5) / cells) ? 255 : 0
  return data
}

const drips = [
  [3.42, 7.4],
  [-3.76, 3.65],
  [4.63, 1.92],
  [-4.27, 9.1],
  [2.68, 6.1],
  [-6.24, -1.2],
]
export class Impacts {
  tick = 0
  nextDrip = 32
  source = 0
  active = []
  ambient = true
  add(x, z, strength = 1) {
    if (!waterAt(x, z)) return
    if (this.active.length >= 8) this.active.shift()
    this.active.push({ x, z, strength, start: this.tick })
  }
  advance(pulses) {
    if (this.ambient && this.tick >= this.nextDrip) {
      const [x, z] = drips[this.source++ % drips.length]
      this.add(x, z, 0.77)
      this.nextDrip = this.tick + 215 + ((this.source * 73) % 129)
    }
    let n = 0
    for (const impact of this.active) {
      const age = this.tick - impact.start
      // A brief depression and two progressively smaller rebounds.
      if (age !== 0 && age !== 13 && age !== 25) continue
      const amplitude = (age === 0 ? -0.061 : age === 13 ? 0.037 : -0.021) * impact.strength
      pulses[n++].set(impact.x, impact.z, amplitude, 0.117)
    }
    this.tick++
    while (this.active.length && this.tick - this.active[0].start > 25) this.active.shift()
    return n
  }
}
