import { MathUtils, Vector3 } from 'three'

function slide(p, dx, dz, { bounds, radius, obstacles }) {
  const steps = Math.ceil(Math.hypot(dx, dz) / 0.08)
  for (let i = 0; i < steps; i++) {
    p.x += dx / steps
    p.z += dz / steps
    if (bounds) {
      p.x = MathUtils.clamp(p.x, bounds[0], bounds[1])
      p.z = MathUtils.clamp(p.z, bounds[2], bounds[3])
    }
    if (radius) {
      const distance = Math.hypot(p.x, p.z)
      if (distance > radius) {
        p.x *= radius / distance
        p.z *= radius / distance
      }
    }
    for (const { x, z, r } of obstacles) {
      const a = p.x - x,
        b = p.z - z
      const d = Math.hypot(a, b)
      if (d < r) {
        p.x = x + (d ? a / d : 0) * r
        p.z = z + (d ? b / d : 1) * r
      }
    }
  }
}
export class Walker {
  held = new Set()
  taps = new Set()
  constructor(camera, navigation) {
    this.navigation = navigation
    this.camera = camera
    const dir = camera.getWorldDirection(new Vector3())
    this.yaw = Math.atan2(dir.x, -dir.z)
    this.pitch = Math.asin(dir.y)
    const { x, y, z } = camera.position
    this.eye = y - navigation.floor(x, z)
  }
  press(code) {
    this.held.add(code)
    this.taps.add(code)
  }
  release(code) {
    this.held.delete(code)
  }
  clear() {
    this.held.clear()
    this.taps.clear()
  }
  look(right, up) {
    this.yaw += right
    this.pitch = MathUtils.clamp(this.pitch + up, -1.48, 1.48)
    this.camera.rotation.set(this.pitch, -this.yaw, 0, 'YXZ')
  }
  move(forward, right) {
    const sin = Math.sin(this.yaw),
      cos = Math.cos(this.yaw)
    const p = this.camera.position
    slide(p, forward * sin + right * cos, -forward * cos + right * sin, this.navigation)
    p.y = this.eye + this.navigation.floor(p.x, p.z)
  }
  update(dt) {
    const down = (key) => Number(this.held.has(key) || this.taps.has(key))
    const forward = down('KeyW') - down('KeyS'),
      right = down('KeyD') - down('KeyA')
    const speed = down('ShiftLeft') || down('ShiftRight') ? 5.1 : 2.65
    this.taps.clear()
    if (!forward && !right) return false
    const step = (speed * dt) / Math.hypot(forward, right)
    this.move(forward * step, right * step)
    return true
  }
}
