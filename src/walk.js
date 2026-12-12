import { MathUtils, Vector3 } from 'three'
import { lanterns } from './hall.js'

// Horizontal footprints, expanded by the player's radius. The pool is shallow
// enough to wade through. The gallery stairs rise toward the back of the hall.
const obstacles = [{ x: 0, z: 0, r: 2.92 }, ...lanterns.map(({ x, z }) => ({ x, z, r: 0.49 }))]
function floor(x, z) {
  return MathUtils.smoothstep(Math.abs(x), 3.68, 4.18) * MathUtils.clamp((-z - 3.37) * 0.415, 0, 1.24)
}
function slide(p, dx, dz) {
  const steps = Math.ceil(Math.hypot(dx, dz) / 0.08)
  for (let i = 0; i < steps; i++) {
    p.x = MathUtils.clamp(p.x + dx / steps, -7.24, 7.24)
    p.z = MathUtils.clamp(p.z + dz / steps, -5.66, 14.61)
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
  constructor(camera) {
    this.camera = camera
    const dir = camera.getWorldDirection(new Vector3())
    this.yaw = Math.atan2(dir.x, -dir.z)
    this.pitch = Math.asin(dir.y)
    const { x, y, z } = camera.position
    this.eye = y - floor(x, z)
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
    slide(p, forward * sin + right * cos, -forward * cos + right * sin)
    p.y = this.eye + floor(p.x, p.z)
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
