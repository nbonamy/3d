import { Vector3 } from 'three'
import { createAnimator } from '../engine/index.js'
import { clipsFor, motions } from './stride.js'

export function createPlayback(runner) {
  const clips = clipsFor(runner)
  const animator = createAnimator(runner, clips)
  const actions = clips.map((clip) => animator.mixer.existingAction(clip))
  let sole
  runner.traverse((node) => {
    if (node.material?.name === 'Sole') sole = node
  })
  const p = new Vector3()
  let motion,
    duration,
    time = 0,
    jump = 0,
    distance = 0

  function place(dt) {
    let count = 0,
      speed = 0
    jump = 0
    for (const [i, action] of actions.entries()) {
      if (!action.isScheduled()) continue
      count++
      const weight = action.getEffectiveWeight()
      speed += motions[i].speed * weight * action.getEffectiveTimeScale()
      if (!motions[i].speed) jump = weight
    }
    // Wrap on an exact repeat of the track. The athlete and camera move together.
    distance += speed * dt
    runner.position.set(0, 0, (((distance % 64) + 96) % 64) - 32)
    runner.updateMatrixWorld()
    if (count < 2) return
    // Quaternion blending can extend the leg beyond either source pose.
    // Constrain the root only during the blend, leaving flight untouched.
    let lowest = 0
    for (let i = 0; i < sole.geometry.attributes.position.count; i++)
      lowest = Math.min(lowest, sole.getVertexPosition(i, p).y)
    if (lowest < 0) {
      runner.position.y = -lowest
      runner.updateMatrixWorld()
    }
  }

  function select(index, fade) {
    const next = motions[index]
    if (next === motion) return
    const sync = Boolean(motion?.speed && next.speed)
    const resume = fade > 0 && actions[index].isScheduled()
    motion = next
    duration = motion.period * Math.round(4.2 / motion.period)
    animator.play(motion.name, {
      fade,
      sync,
      time: sync || resume ? undefined : motion.speed ? 0.33 * motion.period : 0,
    })
    time = animator.current.time
    place(0)
  }
  function seek(t, delta = t - time) {
    distance += delta * motion.speed
    time = t < 0 || t > duration ? (t + duration) % duration : t
    animator.seek(time % motion.period)
    place(0)
  }
  function update(dt) {
    time = (time + dt) % duration
    animator.update(dt)
    place(dt)
  }
  return {
    select,
    seek,
    update,
    get time() {
      return time
    },
    get duration() {
      return duration
    },
    get jump() {
      return jump
    },
    dispose: () => animator.dispose(),
  }
}
