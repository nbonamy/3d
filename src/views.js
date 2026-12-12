import { CatmullRomCurve3, Vector3, MathUtils } from 'three'

export const presets = [
  [5.3, 1.32, 12.8, -0.6, 1.32, 43],
  [0, 1.63, 10.86, 0, 2.23, 43],
  [-4.1, 1.85, 10, 0.6, 2.19, 43],
  [-1.92, 3.52, 4.53, 0.02, 3.06, 41],
]

const path = [
  presets[0],
  [3, 1.52, 11.82, 0, 1.95, 41],
  presets[1],
  presets[2],
  [-5.89, 2.52, 6.25, 0, 2.32, 44],
  presets[3],
  [0.73, 2.84, 4.64, 0, 3.07, 39],
  [3.84, 1.89, 6.73, -0.31, 2.64, 44],
  [6.25, 2.91, 9.86, -0.43, 1.83, 45],
]
const eyes = new CatmullRomCurve3(
  path.map((k) => new Vector3(...k)),
  true,
)
const lenses = new CatmullRomCurve3(
  path.map((k) => new Vector3(...k.slice(3))),
  true,
  'catmullrom',
  0.42,
)
export function tour(seconds) {
  const t = (seconds / 54) % 1
  return [...eyes.getPoint(t).toArray(), ...lenses.getPoint(t).toArray()]
}
export function move(pose, deltaYaw = 0, deltaHeight = 0, zoom = 1) {
  let [x, y, z, tx, ty, fov] = pose
  const angle = MathUtils.clamp(Math.atan2(x, z) + deltaYaw, -1.38, 1.38)
  const distance = MathUtils.clamp(
    Math.hypot(x, z) * zoom,
    3.57,
    Math.min(13.95, 6.95 / Math.abs(Math.sin(angle))),
  )
  const rise = (d) => 1.7 * (1 - MathUtils.smoothstep(d, 4, 13.8))
  const height = MathUtils.clamp(ty + rise(distance) - rise(Math.hypot(x, z)), 1.28, 3.12)
  return [
    Math.sin(angle) * distance,
    MathUtils.clamp(y + deltaHeight, 0.99, 6.58),
    Math.cos(angle) * distance,
    tx * Math.exp(-Math.abs(deltaYaw) * 3),
    height,
    fov,
  ]
}
export function setView(camera, pose) {
  const [x, y, z, tx, ty, fov] = pose
  camera.position.set(x, y, z)
  // Retain a minimum horizontal field on narrow screens.
  const aspect = camera.aspect
  const scale = Math.max(1, 0.79 / aspect)
  camera.fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(fov / 2)) * scale))
  camera.lookAt(tx * Math.min(1, aspect), ty, 0)
  camera.updateProjectionMatrix()
}
