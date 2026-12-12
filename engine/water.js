import * as T from 'three'
import { Impacts, pickWater, poolMask } from './ripples.js'
import rippleFrag from './shaders/ripples.frag?raw'

// The ping-pong buffers advance at 90 Hz, independent of browser refresh or camera samples.
export function createWaves(water, camera, mesh, renderer, post, draw) {
  const { data, width, height } = poolMask(water)
  const u = (value) => ({ value })
  const impacts = new Impacts(water)
  const mask = new T.DataTexture(data, width, height, T.RedFormat)
  mask.needsUpdate = true
  function field() {
    const t = new T.WebGLRenderTarget(width, height, {
      type: T.HalfFloatType,
      format: T.RGFormat,
      depthBuffer: false,
    })
    renderer.initRenderTarget(t)
    return t
  }
  let read = field(),
    write = field(),
    previousTime,
    accumulator = 0
  const pulses = Array.from({ length: 8 }, () => new T.Vector4())
  const simulate = post(rippleFrag, {
    field: u(null),
    mask: u(mask),
    bounds: u(water.bounds),
    impacts: u(pulses),
    count: u(0),
  })
  function updatePool(time) {
    const delta = time - (previousTime ?? time)
    previousTime = time
    accumulator += Math.max(0, Math.min(delta, 0.1)) * 90
    while (accumulator >= 1 - 1e-8) {
      simulate.uniforms.count.value = impacts.advance(pulses)
      simulate.uniforms.field.value = read.texture
      draw(write, simulate)
      const prior = read
      read = write
      write = prior
      accumulator--
    }
    return read.texture
  }
  function splash(x, y) {
    const hit = pickWater(camera, mesh, water.waterAt, x, y)
    if (hit) impacts.add(hit.x, hit.z)
    return !!hit
  }
  function dispose() {
    mask.dispose()
    read.dispose()
    write.dispose()
    simulate.dispose()
  }
  return { updatePool, splash, impacts, dispose }
}
