import { AnimationMixer, LoopOnce, LoopRepeat } from 'three'

function seconds(value) {
  if (!Number.isFinite(value) || value < 0) throw RangeError('Expected nonnegative time in seconds')
}

// Drive the native clip tracks from the simulation clock, independently of
// render passes, paused frames or context restoration.
export function createAnimator(root, clips = root.animations) {
  const mixer = new AnimationMixer(root)
  const actions = new Map()
  for (const clip of clips) {
    if (!clip.name || actions.has(clip.name)) throw RangeError('Invalid or duplicate clip: ' + clip.name)
    if (!(clip.duration > 0) || !Number.isFinite(clip.duration))
      throw RangeError('Invalid clip duration: ' + clip.name)
    actions.set(clip.name, mixer.clipAction(clip))
  }
  let current, transition
  function evaluate(dt) {
    if (transition) {
      const t = Math.min(1, (transition.elapsed += dt) / transition.duration)
      for (const [action, weight] of transition.sources) {
        if (t === 1) action.stop()
        else action.setEffectiveWeight(weight * (1 - t))
      }
      current.setEffectiveWeight(transition.start + t * (1 - transition.start))
      if (t === 1) transition = null
    }
    mixer.update(dt)
    root.updateWorldMatrix(true, true)
  }
  function play(name, { fade = 0, speed = 1, loop = true, time, sync = false } = {}) {
    const next = actions.get(name)
    if (!next) throw RangeError('Unknown animation clip: ' + name)
    const duration = next.getClip().duration
    // Reversing a fade must not rewind the pose that is still on screen.
    // Explicit start times and phase synchronization take precedence.
    if (time === undefined) {
      if (sync && current) time = (current.time / current.getClip().duration) * duration
      else if (fade && next !== current && next.isScheduled()) time = next.time
      else time = 0
    }
    seconds(fade)
    seconds(time)
    if (!Number.isFinite(speed) || speed < 0) throw RangeError('Invalid animation speed')
    // Snapshot live weights so even a third action can interrupt a transition.
    const sources = []
    for (const action of actions.values()) {
      if (action === next || !action.isScheduled()) continue
      if (fade && action.getEffectiveWeight() > 0) {
        if (sync) action.setEffectiveTimeScale((speed * action.getClip().duration) / duration)
        sources.push([action, action.getEffectiveWeight()])
      } else action.stop()
    }
    const start = next.isScheduled() ? next.getEffectiveWeight() : 0
    transition = sources.length ? { sources, start, duration: fade, elapsed: 0 } : null
    current = next
      .reset()
      .setEffectiveTimeScale(speed)
      .setEffectiveWeight(transition ? start : 1)
    current.setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1)
    current.clampWhenFinished = !loop
    current.time = Math.min(time, duration)
    current.play()
    evaluate(0)
    return current
  }
  function seek(time) {
    seconds(time)
    if (!current) throw Error('Play a clip before seeking')
    if (transition) {
      for (const [action] of transition.sources) action.stop()
      transition = null
      current.setEffectiveWeight(1)
    }
    // Three skips unchanged keys, which would leave the previous frame's IK
    // in the pose. Rebind the same action to restore just its keyed properties.
    current.stop().play()
    current.time = Math.min(time, current.getClip().duration)
    evaluate(0)
  }
  function stop() {
    mixer.stopAllAction()
    current = transition = null
    root.updateWorldMatrix(true, true)
  }
  return {
    mixer,
    get current() {
      return current
    },
    paused: false,
    play,
    seek,
    stop,
    update(dt) {
      seconds(dt)
      if (!this.paused && current) evaluate(dt)
    },
    dispose() {
      stop()
      mixer.uncacheRoot(root)
    },
  }
}
