import { CatmullRomCurve3, Vector3, MathUtils } from 'three'

// Each keyframe holds the eye in world space, then target X, target Y and vertical field of view.
export function createViews({ presets, path, duration, orbit, minimumAspect = 0.79 }) {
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
  function tour(seconds) {
    const t = (seconds / duration) % 1
    return [...eyes.getPoint(t).toArray(), ...lenses.getPoint(t).toArray()]
  }

  function move(pose, deltaYaw = 0, deltaHeight = 0, zoom = 1) {
    const [x, y, z, tx, ty, fov] = pose
    const { yaw, near, far, halfWidth, height, target, lift } = orbit
    let angle = Math.atan2(x, z) + deltaYaw
    if (yaw) angle = MathUtils.clamp(angle, -yaw, yaw)
    const maxDistance = halfWidth ? Math.min(far, halfWidth / Math.abs(Math.sin(angle))) : far
    const distance = MathUtils.clamp(Math.hypot(x, z) * zoom, near, maxDistance)
    const rise = (d) => (lift ? lift[0] * (1 - MathUtils.smoothstep(d, lift[1], lift[2])) : 0)
    return [
      Math.sin(angle) * distance,
      MathUtils.clamp(y + deltaHeight, ...height),
      Math.cos(angle) * distance,
      tx * Math.exp(-Math.abs(deltaYaw) * 3),
      MathUtils.clamp(ty + rise(distance) - rise(Math.hypot(x, z)), ...target),
      fov,
    ]
  }
  // A circular room needs the short arc around the subject, including across +/- pi.
  function approach(from, to, factor) {
    const next = from.map((c, i) => c + (to[i] - c) * factor)
    if (orbit.circular) {
      const angle = Math.atan2(from[0], from[2])
      const delta = Math.atan2(to[0], to[2]) - angle
      const yaw = angle + Math.atan2(Math.sin(delta), Math.cos(delta)) * factor
      const radius = MathUtils.lerp(Math.hypot(from[0], from[2]), Math.hypot(to[0], to[2]), factor)
      next[0] = Math.sin(yaw) * radius
      next[2] = Math.cos(yaw) * radius
    }
    return next
  }

  return {
    presets,
    tour,
    move,
    approach,
    duration,
    setView: (camera, pose) => setView(camera, pose, minimumAspect),
  }
}

export function setView(camera, pose, minimumAspect = 0.79) {
  const [x, y, z, tx, ty, fov] = pose
  camera.position.set(x, y, z)
  // Retain a minimum horizontal field on narrow screens.
  const aspect = camera.aspect
  const scale = Math.max(1, minimumAspect / aspect)
  camera.fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(fov / 2)) * scale))
  camera.lookAt(tx * Math.min(1, aspect), ty, 0)
  camera.updateProjectionMatrix()
}
