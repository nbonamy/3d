import { Plane, Raycaster, Vector3 } from 'three'

const level = new Plane(new Vector3(0, 1, 0), 0)
export function pickWater(camera, geometry, waterAt, x, y) {
  const ray = new Raycaster()
  ray.setFromCamera({ x, y }, camera)
  const hit = ray.ray.intersectPlane(level, new Vector3())
  if (!hit || !waterAt(hit.x, hit.z)) return null
  ray.far = camera.position.distanceTo(hit) - 0.003
  return ray.intersectObject(geometry, false).length ? null : hit
}

export class Footsteps {
  constructor(position, waterAt) {
    this.waterAt = waterAt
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
      if (this.waterAt(px, pz)) drop(px, pz)
      this.side *= -1
      this.next += 0.78
    }
    this.next -= d
    this.x = x
    this.z = z
  }
}

export function poolMask({ bounds, cells, waterAt }) {
  const width = bounds.z * cells,
    height = bounds.w * cells
  const data = new Uint8Array(width * height)
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++)
      data[j * width + i] = waterAt(bounds.x + (i + 0.5) / cells, bounds.y + (j + 0.5) / cells) ? 255 : 0
  return { data, width, height }
}

export class Impacts {
  tick = 0
  nextDrip = 32
  source = 0
  active = []
  ambient = true
  constructor({ waterAt, drips }) {
    this.waterAt = waterAt
    this.drips = drips
  }
  add(x, z, strength = 1) {
    if (!this.waterAt(x, z)) return
    if (this.active.length >= 8) this.active.shift()
    this.active.push({ x, z, strength, start: this.tick })
  }
  advance(pulses) {
    if (this.ambient && this.drips.length && this.tick >= this.nextDrip) {
      const [x, z] = this.drips[this.source++ % this.drips.length]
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
