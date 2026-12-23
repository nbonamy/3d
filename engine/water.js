import * as T from 'three'
import { Impacts, pickWater, poolMask } from './ripples.js'
import rippleFrag from './shaders/ripples.frag.js'

// A simulation mask can intentionally bridge narrow seams. Let a world
// specify the actual visible footprint independently, one whole quad at a time.
export function poolGeometry({ extent: [width, depth], center: [x, z], keepCell }) {
  const g = new T.PlaneGeometry(width, depth, width * 8, depth * 8)
    .rotateX(-Math.PI / 2).translate(x, 0, z)
  if (keepCell) {
    const { position } = g.attributes
    const index = g.index.array
    let size = 0
    for (let i = 0; i < index.length; i += 6) {
      const first = index[i], last = index[i + 4]
      if (!keepCell(position.getX(first), position.getZ(first), position.getX(last), position.getZ(last))) continue
      index.copyWithin(size, i, i + 6)
      size += 6
    }
    g.setIndex(new T.BufferAttribute(index.slice(0, size), 1))
  }
  g.computeBoundingBox()
  g.boundingBox.expandByVector(new T.Vector3(0, 0.5, 0))
  g.boundingSphere = g.boundingBox.getBoundingSphere(new T.Sphere())
  return g
}

// Wet stone just outside the pool can also sample the reflected view.
// Test the union of both receiver regions before dropping the mirror pass.
export function poolVisibility(pool, geometry) {
  const projection = new T.Matrix4(), frustum = new T.Frustum(), bounds = new T.Box3()
  return (camera) => {
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    if (frustum.intersectsBox(pool.boundingBox)) return true
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    bounds.copy(geometry.boundingBox)
    bounds.max.y = Math.min(0.25, bounds.max.y)
    return !bounds.isEmpty() && frustum.intersectsBox(bounds)
  }
}

// The ping-pong buffers advance at 90 Hz, independent of browser refresh or camera samples.
export function createWaves(water, camera, mesh, renderer, post, draw, rigid) {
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
    version = 0,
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
      version++
    }
    return read.texture
  }
  function splash(x, y) {
    const obstacle = rigid ? new T.Mesh(rigid.pickGeometry(), mesh.material) : mesh
    const hit = pickWater(camera, obstacle, water.waterAt, x, y)
    if (hit) impacts.add(hit.x, hit.z)
    return !!hit
  }
  function dispose() {
    mask.dispose()
    read.dispose()
    write.dispose()
    simulate.dispose()
  }
  return { updatePool, splash, impacts, dispose, get version() { return version } }
}
