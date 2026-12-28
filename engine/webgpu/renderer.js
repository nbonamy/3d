import { Color } from 'three'
import { passState } from './scene.js'
import { drawList, programKey, writeUniforms } from './programs.js'
import { images } from './images.js'
import { makePartition } from './partition.js'
import { createHorizon } from './horizon.js'
import { drawCells } from './cells.js'
import { lastCornerFirst, updateTriangles } from './indices.js'

const blending = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
}
function descriptor(device, shader, format) {
  const { vs, fs, attributes, screen, state } = shader
  const buffers = attributes.map((name, shaderLocation) => {
    const { size, step } = state.inputs[name]
    return {
      arrayStride: size * 4, stepMode: step,
      attributes: [{ shaderLocation, offset: 0, format: size === 1 ? 'float32' : 'float32x' + size }],
    }
  })
  return {
    label: shader.native,
    layout: 'auto',
    vertex: { module: device.createShaderModule({ code: vs, label: shader.native }), entryPoint: 'main', buffers },
    primitive: { frontFace: screen ? 'ccw' : 'cw', cullMode: state.cull },
    fragment: {
      module: device.createShaderModule({ code: fs, label: shader.native }), entryPoint: 'main',
      targets: state.color ? [{
        format: screen ? format : shader.native === 'copy' ? 'rgba8unorm' : 'rgba16float', blend: state.blend ? blending : undefined,
        // Keep the reflection and motion tags of the nearest opaque surface.
        writeMask: shader.native === 'blend' ? 0x7 : 0xf,
      }] : [],
    },
    depthStencil: state.depth ? {
      format: 'depth24plus', depthWriteEnabled: state.write,
      depthCompare: shader.native === 'panel' ? 'equal' : state.test ? 'less-equal' : 'always',
    } : undefined,
  }
}

function linked(shader, pipeline, layers, tile) {
  return { ...shader, layers, tile, pipeline, layout: pipeline.getBindGroupLayout(0) }
}

async function pipeline(device, shader, format) {
  const [result, layers, tile] = await Promise.all([
    device.createRenderPipelineAsync(descriptor(device, shader, format)),
    shader.layers && Promise.all(shader.layers.map(layer => pipeline(device, layer, format))),
    shader.tile && pipeline(device, shader.tile, format),
  ])
  return linked(shader, result, layers, tile)
}

// Without a pack, build each encountered material once from its live
// layout. This also handles a particle layer first enabled mid-scene.
function livePipeline(device, shader, format) {
  return linked(shader, device.createRenderPipeline(descriptor(device, shader, format)),
    shader.layers?.map(layer => livePipeline(device, layer, format)),
    shader.tile && livePipeline(device, shader.tile, format))
}

function geometryBuffers(device, partition, lastVertex) {
  const cache = new WeakMap()
  return function upload(attribute, index = false) {
    const { version, updateRanges } = attribute
    let { array } = attribute
    let entry = cache.get(attribute)
    // WebGL accepts tightly packed byte attributes with a two-byte stride.
    // Expand once on upload, keeping the application buffers untouched.
    if (!index && !(array instanceof Float32Array) && entry?.version !== version) {
      if (attribute.normalized || !(array instanceof Int8Array || array instanceof Uint8Array))
        throw Error('Unsupported attribute type')
      array = new Float32Array(array)
    }
    if (!entry) {
      if (!(index ? array instanceof Uint32Array || array instanceof Uint16Array : array instanceof Float32Array))
        throw Error('Unsupported attribute type')
      const buffer = device.createBuffer({
        size: Math.ceil(array.byteLength / 4) * 4,
        usage: GPUBufferUsage.COPY_DST | (index ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX) |
          (partition && (index || attribute.itemSize === 4) ? GPUBufferUsage.STORAGE : 0),
        mappedAtCreation: true,
      })
      const mapped = new array.constructor(buffer.getMappedRange())
      if (index && lastVertex) lastCornerFirst(array, mapped)
      else mapped.set(array)
      buffer.unmap()
      entry = { buffer, version }
      cache.set(attribute, entry)
    } else if (entry.version !== version) {
      if (index && lastVertex) {
        updateTriangles(device.queue, entry, array, updateRanges)
      } else if (updateRanges.length && array.BYTES_PER_ELEMENT === 4) {
        for (const { start, count } of updateRanges)
          device.queue.writeBuffer(entry.buffer, start * 4, array, start, count)
      } else {
        const padded = array.byteLength % 4 ? new array.constructor(array.length + 1) : array
        if (padded !== array) padded.set(array)
        device.queue.writeBuffer(entry.buffer, 0, padded)
      }
      entry.version = version
    }
    if (updateRanges.length) attribute.clearUpdateRanges()
    return entry.buffer
  }
}

// The engine's skin tables already store tightly packed columns. Reuse
// their version and storage directly, without 2D coordinates or samplers.
function paletteBuffers(device) {
  const cache = new WeakMap()
  return function palette(table) {
    let resource = cache.get(table)
    if (resource?.version === table.version) return resource.binding
    const data = table.image.data
    if (!resource) {
      const buffer = device.createBuffer({
        size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      })
      resource = { binding: { buffer } }
      cache.set(table, resource)
    }
    device.queue.writeBuffer(resource.binding.buffer, 0, data)
    resource.version = table.version
    return resource.binding
  }
}

// One command buffer and a single aligned upload for all camera, lighting,
// material and postprocessing uniforms. A draw can occur at several offsets
// in the frame (the probe, different bloom levels and temporal ping-pong).
export async function createRenderer(device, catalog, format, live, flatMaterial) {
  const renderer = passState(device.limits.maxTextureDimension2D)
  const lastVertex = flatMaterial === 'last'
  const programs = new Map(), materials = new WeakMap()
  await Promise.all(Object.entries(catalog).map(async ([key, shader]) => {
    programs.set(key, await pipeline(device, shader, format))
  }))
  const partition = (live?.cutout || Object.values(catalog).some(shader => shader.partition)) && await makePartition(device)
  let cells
  if (live || Object.values(catalog).some(shader => shader.native === 'scene')) {
    renderer.setDrawCells = (geometry, parts, firstMoving, rules) => {
      cells = parts && drawCells(geometry, parts, firstMoving, { ...rules, lastVertex })
    }
  }
  const textures = images(device), upload = geometryBuffers(device, partition, lastVertex), palette = paletteBuffers(device)
  const floats = new Float32Array(65536)
  const ints = new Int32Array(floats.buffer)
  const uniforms = device.createBuffer({
    size: floats.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  const align = device.limits.minUniformBufferOffsetAlignment / 4
  let encoder, context, cursor, screenView, horizon
  const clear = new Color()
  const presentation = { device, format, alphaMode: 'opaque' }
  function begin(capture = false) {
    // Two synchronous snapshots may otherwise read the same presented
    // image in WebKit. Give a still its own current texture before drawing.
    if (capture && screenView) context.configure(presentation)
    cursor = 0
    encoder = device.createCommandEncoder()
    screenView = null
  }
  function finish() {
    if (cursor) device.queue.writeBuffer(uniforms, 0, floats, 0, cursor)
    device.queue.submit([encoder.finish()])
    encoder = null
  }
  function remember(material, program) {
    const variant = program => ({ program, offsets: new Map() })
    const entry = { base: [variant(program)], layers: program.layers?.map(variant) }
    materials.set(material, entry)
    return entry
  }
  if (live) renderer.compilePasses = async passes => {
    await Promise.all(passes.map(async ([material, geometry, target]) => {
      if (!material) return
      const shader = live.shader({ material, geometry }, target)
      remember(material, await pipeline(device, shader, format))
    }))
  }
  function variants(material, geometry, target) {
    let entry = materials.get(material)
    if (!entry) {
      const program = live
        ? livePipeline(device, live.shader({ material, geometry }, target), format)
        : programs.get(renderer.shaderKey({ material, geometry }, target))
      if (!program) throw Error('No WebGPU variant for ' + programKey(material))
      entry = remember(material, program)
    }
    return entry
  }
  function bind(material, camera, { program, offsets }, sampleTime, modelView) {
    const { fields, floats: length, textures: maps, layout } = program
    const offset = Math.ceil(cursor / align) * align
    cursor = offset + length
    if (cursor > floats.length) throw Error('WebGPU frame uniform budget exceeded')
    let record = offsets.get(offset)
    if (!record) {
      record = {
        values: floats.subarray(offset, cursor), bits: ints.subarray(offset, cursor),
        entries: [], groups: [],
      }
      if (length)
        record.entries.push({ binding: 0, resource: { buffer: uniforms, offset: offset * 4, size: length * 4 } })
      for (const t of maps) {
        record.entries.push({ binding: t.slot })
        if (t.sampler) record.entries.push({ binding: t.slot + 1 })
      }
      offsets.set(offset, record)
    }
    const { entries, groups, values, bits } = record
    writeUniforms(fields, values, material.uniforms, camera, bits, modelView)
    if (sampleTime != null) values[fields.find(field => field.name === 'time').offset] = sampleTime
    let i = length ? 1 : 0
    for (const { name, type, sampler } of maps) {
      const source = material.uniforms[name]?.value
      entries[i++].resource = type === 'storage' ? palette(source) : textures.view(source, type, encoder)
      if (sampler) entries[i++].resource = textures.sampler(source)
    }
    for (const item of groups) {
      let same = true
      for (let j = 0; j < entries.length; j++)
        if (entries[j].resource !== item.resources[j]) { same = false; break }
      if (same) return item
    }
    const item = { group: device.createBindGroup({ layout, entries }), resources: entries.map(e => e.resource), program }
    if (groups.length >= 4) groups.shift()
    groups.push(item)
    return item
  }
  renderer.render = (root, camera) => {
    camera.updateMatrixWorld()
    const target = renderer.getRenderTarget()
    const face = renderer.getActiveCubeFace()
    const rt = target && textures.target(target)
    const draws = []
    let streams
    // Resolve uploads (including initial mipmap draws) before opening the pass.
    for (const draw of drawList(root)) {
      const { geometry, material } = draw
      if (geometry.instanceCount === 0 || !geometry.drawRange.count || !material.visible) continue
      if (lastVertex && geometry.index && geometry.drawRange.start % 3)
        throw Error('Last-corner materials require triangle-aligned draw ranges')
      const { base, layers } = variants(material, geometry, target)
      const { native, partition: rules } = base[0].program
      if (native === 'clouds') horizon?.invalidate()
      const spatial = cells && !target?.texture.isCubeTexture && cells.valid(geometry)
      let packed
      if (rules && !target?.texture.isCubeTexture) {
        packed = spatial ? cells : partition(encoder, geometry, upload, rules)
        if (packed) (streams ??= new Map()).set(geometry, packed)
      } else if (native === 'glass' || native === 'blend') packed = streams?.get(geometry)
      for (const variant of packed && layers ? layers : base) {
        const modelView = native === 'copy' ? draw.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, draw.matrix) : null
        const { group, program } = bind(material, camera, variant, undefined, modelView)
        if (program.tile) {
          horizon ??= createHorizon(device, program.pipeline, program.tile)
          if (material.uniforms.pass.value === 0) horizon.update(encoder, material, camera, bind)
        }
        draws.push({ geometry, group, program, packed, spatial })
      }
    }
    if (!target) screenView ??= context.getCurrentTexture().createView()
    renderer.getClearColor(clear)
    const pass = encoder.beginRenderPass({
      colorAttachments: target && !rt.color ? [] : [{
        view: target ? rt.views[face] : screenView,
        clearValue: [clear.r, clear.g, clear.b, renderer.getClearAlpha()],
        loadOp: renderer.autoClear === false ? 'load' : 'clear', storeOp: 'store',
      }],
      depthStencilAttachment: rt?.depth ? {
        view: rt.depthView, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1,
      } : undefined,
    })
    for (const { geometry, program, group, packed, spatial } of draws) {
      pass.setPipeline(program.pipeline)
      pass.setBindGroup(0, group)
      if (program.tile) pass.setBindGroup(1, horizon.group)
      if (program.vertices) {
        pass.draw(program.vertices)
        continue
      }
      const { index, attributes, instanceCount = 1 } = geometry
      const { start, count } = geometry.drawRange
      if (!count) continue
      for (let i = 0; i < program.attributes.length; i++)
        pass.setVertexBuffer(i, upload(attributes[program.attributes[i]]))
      if (spatial) {
        pass.setIndexBuffer(upload(cells.index, true), 'uint32')
        cells.draw(camera, program.native, (first, length) => pass.drawIndexed(length, 1, first))
      } else if (packed) {
        // Three five-word drawIndexedIndirect commands in stream order.
        const stream = program.native === 'solid' ? 0 : program.native === 'cutout' ? 1 : 2
        pass.setIndexBuffer(packed.packed, 'uint32')
        pass.drawIndexedIndirect(packed.commands, stream * 20)
      } else if (index) {
        pass.setIndexBuffer(upload(index, true), index.array instanceof Uint32Array ? 'uint32' : 'uint16')
        pass.drawIndexed(Math.min(count, index.count - start), instanceCount, start)
      } else pass.draw(Math.min(count, attributes.position.count - start), instanceCount, start)
    }
    pass.end()
    if (face === 5 && rt?.color) textures.mipmaps(encoder, rt.color)
  }
  function attach(canvas) {
    context = canvas.getContext('webgpu')
    if (!context) throw Error('Cannot create a WebGPU canvas')
    context.configure(presentation)
    renderer.getDrawingBufferSize = out => out.set(canvas.width, canvas.height)
    renderer.setSize = (w, h) => {
      if (canvas.width !== w) canvas.width = w
      if (canvas.height !== h) canvas.height = h
    }
  }
  return Object.assign(renderer, {
    begin, finish, attach, prepareImages: textures.prepareImages,
    completed: () => device.queue.onSubmittedWorkDone(),
    dispose() {
      textures.dispose()
      context?.unconfigure()
    },
  })
}
