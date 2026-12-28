// Half a turn of the 64 azimuth sectors can be resident. Each holds two
// samples of a slow procedural sky. A sector and its antipode share a slot.
// In a sharp turn, clock jump or weather change the shader evaluates any
// missing direction directly until its replacement has finished.
export const sectors = 64, slots = sectors / 2
export const tileWidth = 96, tileHeight = 480

export function horizonSchedule() {
  const stamps = new Float32Array(slots * 4)
  const reset = () => stamps.fill(-1)
  reset()
  function update(seconds, facing, draw, projectionScaleX = 0) {
    const time = Math.fround(seconds)
    // Cover the horizontal field of view, the split sector at its ends
    // and two sectors of look-ahead on either side. Directions outside
    // this estimate (e.g. on a banked camera) use the analytic sky.
    const span = Math.ceil(sectors / Math.PI * Math.atan2(1, projectionScaleX)) + 5
    // Closest to the center of the camera first. At most one sector is
    // updated per frame, even when the entire sky has been invalidated.
    for (let i = 0; i < Math.min(span, slots); i++) {
      const offset = (i & 1) ? -(i + 1) / 2 : i / 2
      const tile = (facing + offset + sectors) % sectors
      const j = (tile % slots) * 4
      const start = stamps[j + 1], end = stamps[j + 2]
      if (stamps[j] === tile && time >= start && time <= end) continue
      if (stamps[j] === tile && time > end && time < end + 1) {
        const previous = stamps[j + 3]
        draw(tile, previous, end + 1)
        stamps[j + 1] = end
        stamps[j + 2] = end + 1
        stamps[j + 3] = previous ^ 1
      } else {
        const layer = j / 2
        draw(tile, layer, time)
        draw(tile, layer + 1, time + 1)
        stamps[j] = tile
        stamps[j + 1] = time
        stamps[j + 2] = time + 1
        stamps[j + 3] = layer
      }
      return true
    }
    return false
  }
  return { stamps, update, reset }
}

export function createHorizon(device, pipeline, tile) {
  const schedule = horizonSchedule()
  const texture = device.createTexture({
    label: 'Horizon sectors',
    size: [tileWidth + 2, tileHeight + 2, slots * 2],
    format: 'rgba16float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  })
  const views = Array.from({ length: slots * 2 }, (_, layer) => texture.createView({
    dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1,
  }))
  const data = device.createBuffer({
    size: schedule.stamps.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  })
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(1),
    entries: [
      { binding: 0, resource: texture.createView({ dimension: '2d-array' }) },
      { binding: 1, resource: { buffer: data } },
    ],
  })
  const variant = { program: tile, offsets: new Map() }
  let field, angle, style
  function update(encoder, material, camera, bind) {
    const u = material.uniforms
    if (field !== u.skyMap.value || angle !== u.starAngle.value || !style.equals(u.skyStyle.value)) {
      schedule.reset()
      field = u.skyMap.value
      angle = u.starAngle.value
      style = u.skyStyle.value.clone()
    }
    const m = camera.matrixWorld.elements
    const facing = Math.floor((.5 + Math.atan2(-m[8], m[10]) / (Math.PI * 2)) * sectors) % sectors
    const changed = schedule.update(u.time.value, facing, (id, layer, time) => {
      const entry = bind(material, camera, variant, time)
      const pass = encoder.beginRenderPass({
        label: 'Horizon update',
        colorAttachments: [{ view: views[layer], loadOp: 'clear', storeOp: 'store' }],
      })
      pass.setPipeline(tile.pipeline)
      pass.setBindGroup(0, entry.group)
      pass.draw(3, 1, 0, id)
      pass.end()
    }, camera.projectionMatrix.elements[0])
    if (changed) device.queue.writeBuffer(data, 0, schedule.stamps)
  }
  return { group, update, invalidate: schedule.reset }
}
