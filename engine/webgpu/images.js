import { FloatType, UnsignedByteType, RedFormat, NearestFilter, RepeatWrapping, SRGBColorSpace } from 'three'

// Snapshot decoded images before their first queue upload. WebKit can
// otherwise copy a later HTML image into the first texture of a batch.
// The texture library owns these maps for the lifetime of this view.
// Keep the original HTML images intact. They may also back a live WebGL
// scene or be needed again if this device is lost.
function snapshots() {
  const sources = new Map()
  let disposed = false
  async function prepareImages(maps) {
    for (const map of maps) {
      if (disposed) return
      if (map.isDataTexture || !map.image || sources.has(map)) continue
      const bitmap = await createImageBitmap(map.image, { premultiplyAlpha: 'none' })
      if (disposed) bitmap.close()
      else sources.set(map, bitmap)
    }
  }
  function dispose() {
    disposed = true
    for (const bitmap of sources.values()) bitmap.close()
    sources.clear()
  }
  return { sources, prepareImages, dispose }
}

// Generate mip levels in linear light. This also handles the six faces of
// the reflection probe, once the last face is complete.
const mipShader = /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;
@vertex fn vertex(@builtin(vertex_index) n: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32(n & 1u), f32(n >> 1u));
  return vec4f(4.0 * p - 1.0, 0.0, 1.0);
}
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let size = max(textureDimensions(source) / 2u, vec2u(1));
  return textureSampleLevel(source, linear, p.xy / vec2f(size), 0.0);
}
`

export function images(device) {
  const { sources, prepareImages, dispose } = snapshots()
  const cubeTargets = new WeakMap(), targets = new WeakMap(), images = new WeakMap(), samplers = new Map(), mipPipelines = new Map()
  const { COPY_DST, TEXTURE_BINDING, RENDER_ATTACHMENT } = GPUTextureUsage
  const linear = device.createSampler({ minFilter: 'linear', magFilter: 'linear' })
  const shader = device.createShaderModule({ code: mipShader })
  function mipmaps(encoder, texture) {
    if (texture.mipLevelCount === 1) return
    const { format } = texture
    if (!mipPipelines.has(format)) {
      mipPipelines.set(format, device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: shader, entryPoint: 'vertex' },
        fragment: { module: shader, entryPoint: 'fragment', targets: [{ format }] },
      }))
    }
    const pipeline = mipPipelines.get(format)
    for (let layer = 0; layer < texture.depthOrArrayLayers; layer++) {
      const view = level => texture.createView({
        dimension: '2d', baseMipLevel: level, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1,
      })
      let previous = view(0)
      for (let level = 1; level < texture.mipLevelCount; level++) {
        const next = view(level)
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: next, loadOp: 'clear', storeOp: 'store' }],
        })
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: previous }, { binding: 1, resource: linear }],
        }))
        pass.draw(3)
        pass.end()
        previous = next
      }
    }
  }
  const mipCount = (w, h) => Math.floor(Math.log2(Math.max(w, h))) + 1
  function target(rt) {
    let entry = targets.get(rt)
    const { width, height, texture } = rt
    if (entry && entry.width === width && entry.height === height) return entry
    entry?.color?.destroy()
    entry?.depth?.destroy()
    const cube = texture.isCubeTexture
    if (cube) cubeTargets.set(texture, rt)
    const size = [width, height, cube ? 6 : 1]
    const color = rt.depthTexture?.compareFunction != null ? null : device.createTexture({
      size, format: texture.type === UnsignedByteType ? 'rgba8unorm' : 'rgba16float', usage: TEXTURE_BINDING | RENDER_ATTACHMENT,
      mipLevelCount: texture.generateMipmaps ? mipCount(width, height) : 1,
    })
    const depth = rt.depthBuffer ? device.createTexture({
      size: [width, height], format: 'depth24plus', usage: TEXTURE_BINDING | RENDER_ATTACHMENT,
    }) : null
    const views = color && Array.from({ length: size[2] }, (_, i) => color.createView({
      dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1, mipLevelCount: 1,
    }))
    entry = {
      width, height, views, color, depth,
      colorView: color?.createView({ dimension: cube ? 'cube' : '2d' }),
      depthView: depth && depth.createView(),
    }
    targets.set(rt, entry)
    return entry
  }

  function sampler(map) {
    const key = [map.wrapS, map.wrapT, map.wrapR, map.magFilter, map.anisotropy, map.compareFunction].join('/')
    if (!samplers.has(key)) {
      const wrap = value => value === RepeatWrapping ? 'repeat' : 'clamp-to-edge'
      const filter = map.magFilter === NearestFilter ? 'nearest' : 'linear'
      samplers.set(key, device.createSampler({
        addressModeU: wrap(map.wrapS), addressModeV: wrap(map.wrapT), addressModeW: wrap(map.wrapR),
        magFilter: filter, minFilter: filter, mipmapFilter: filter,
        maxAnisotropy: filter === 'linear' ? map.anisotropy : 1,
        ...(map.compareFunction != null && { compare: 'less-equal' }),
      }))
    }
    return samplers.get(key)
  }

  const dummy = new Map()
  function placeholder(type) {
    if (!dummy.has(type)) {
      const cube = type === 'samplerCube'
      const black = device.createTexture({
        size: [1, 1, cube ? 6 : 1], format: 'rgba8unorm', usage: TEXTURE_BINDING,
      })
      dummy.set(type, black.createView({ dimension: cube ? 'cube' : '2d' }))
    }
    return dummy.get(type)
  }
  function view(source, type, encoder) {
    if (!source) return placeholder(type)
    const owner = source.renderTarget ?? cubeTargets.get(source)
    if (owner) {
      const rt = target(owner)
      return source.isDepthTexture ? rt.depthView : rt.colorView
    }
    let entry = images.get(source)
    if (entry?.version === source.version) return entry.view
    const { width, height, data, depth = 1 } = source.image
    const float = source.type === FloatType
    // External images are copied as RGBA even when only their red channel
    // is sampled. A data texture supplies its actual, possibly single-channel rows.
    const red = data && source.format === RedFormat && !float
    const size = [width, height, depth]
    if (!entry) {
      const texture = device.createTexture({
        size, dimension: source.isData3DTexture ? '3d' : '2d',
        mipLevelCount: source.generateMipmaps ? mipCount(width, height) : 1,
        format: red ? 'r8unorm' : float ? 'rgba32float' : source.colorSpace === SRGBColorSpace ? 'rgba8unorm-srgb' : 'rgba8unorm',
        usage: TEXTURE_BINDING | COPY_DST | (data && !source.generateMipmaps ? 0 : RENDER_ATTACHMENT),
      })
      entry = { texture, view: texture.createView() }
      images.set(source, entry)
    }
    const { texture } = entry
    if (data) {
      device.queue.writeTexture({ texture }, data, { bytesPerRow: width * (red ? 1 : float ? 16 : 4), rowsPerImage: height }, size)
    } else {
      device.queue.copyExternalImageToTexture({ source: sources.get(source) ?? source.image, flipY: source.flipY }, { texture }, size)
    }
    mipmaps(encoder, texture)
    entry.version = source.version
    return entry.view
  }
  return { prepareImages, dispose, target, view, sampler: map => map ? sampler(map) : linear, mipmaps }
}
