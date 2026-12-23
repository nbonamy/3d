import * as T from 'three'
import screen from '../shaders/screen.vert.js'
import { trackVersions } from './versions.js'

// Share the buffers and draw range. Each layer owns its GPU bindings, so a
// restored context never inherits a disposal listener on caller geometry.
function layerMesh(source, material) {
  const geometry = new T.BufferGeometry()
  geometry.attributes = source.attributes
  geometry.setIndex(source.index)
  geometry.drawRange = source.drawRange
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  return mesh
}

export function staticCache(renderer, scene, camera, model, mesh, sky, options) {
  const { dynamic = [], patches = [], capture = { value: false } } = options
  const { geometry, material } = mesh
  if (!Array.isArray(dynamic) || !Array.isArray(patches) || typeof capture?.value !== 'boolean')
    throw TypeError('Expected staticCache dynamic and patches arrays and a boolean capture uniform')
  if (dynamic.length && !model.movableRanges) throw TypeError('Dynamic ranges require createModelBuilder')
  for (const patch of patches) {
    const attrs = patch?.attributes
    if (attrs?.position?.itemSize !== 3 || attrs.normal?.itemSize !== 3 || attrs.pigment?.itemSize !== 4)
      throw TypeError('Receiver patches require position, normal and vec4 pigment')
  }
  const ranges = [...new Set(dynamic)].flatMap((key) => model.movableRanges(key))
  ranges.sort((a, b) => a.first - b.first)
  const fixed = layerMesh(geometry, [material])
  const moving = layerMesh(geometry, [material])
  let start = 0
  for (const { first, length } of ranges) {
    if (first < start) throw Error('Overlapping dynamic ranges')
    if (first > start) fixed.geometry.addGroup(start, first - start)
    moving.geometry.addGroup(first, length)
    start = first + length
  }
  const count = geometry.index?.count ?? geometry.attributes.position.count
  if (start < count) fixed.geometry.addGroup(start, count - start)
  const backdrop = new T.Scene()
  backdrop.background = scene.background.clone().convertLinearToSRGB()
  backdrop.add(fixed)
  if (sky) backdrop.add(sky.clone())
  const target = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1),
    samples: Math.min(renderer.capabilities.samples, renderer.capabilities.maxSamples),
  })
  const depth = { value: target.depthTexture },
    image = { value: target.texture }
  const copy = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      glslVersion: T.GLSL3,
      uniforms: { image, depth, linearTarget: { value: false } },
      vertexShader: screen,
      fragmentShader: `
        uniform sampler2D image,depth;
        uniform bool linearTarget;
        out vec4 color;
        void main(){
          ivec2 pixel=ivec2(gl_FragCoord.xy);
          color=vec4(texelFetch(image,pixel,0).rgb,1.);
          if(linearTarget) color=sRGBTransferEOTF(color);
          gl_FragDepth=texelFetch(depth,pixel,0).r;
        }`,
    }),
  )
  copy.frustumCulled = false
  copy.renderOrder = -2
  const live = new T.Group()
  live.visible = false
  live.add(copy, moving)
  scene.add(live)
  let patchMaterial
  if (patches.length) {
    patchMaterial = new T.ShaderMaterial({
      glslVersion: T.GLSL3,
      side: T.DoubleSide,
      uniforms: { ...material.uniforms, receiverDepth: depth, receiverColor: image },
      defines: { ...material.defines, RECEIVER_PATCH: 1 },
      vertexShader: material.vertexShader,
      fragmentShader: material.fragmentShader,
      depthWrite: false,
      depthTest: false,
    })
    patchMaterial.defaultAttributeValues.spin = [0, 0, 0, 0]
    for (const patch of patches) {
      const surface = layerMesh(patch, patchMaterial)
      surface.renderOrder = -1
      live.add(surface)
    }
  }
  const view = new T.Matrix4(),
    projection = new T.Matrix4(),
    size = new T.Vector2()
  const maps = Object.values(material.uniforms).filter((binding) => binding.value?.isTexture)
  const changed = trackVersions()
  let valid = false,
    firstIndex,
    indexCount,
    attributeCount
  function update() {
    if (!live.visible) return
    const previous = renderer.getRenderTarget()
    if (previous) size.set(previous.width, previous.height)
    else renderer.getDrawingBufferSize(size)
    camera.updateWorldMatrix(true, false)
    const { drawRange, attributes, index } = geometry
    // Each moved span increments either the two vertex buffers or the palette.
    // Updates to the live spans alone leave the captured model unchanged.
    let moved = 0,
      count = 0
    for (const range of ranges) moved += range.version
    for (const name in attributes) {
      const attr = attributes[name]
      const liveWrites = !model.rigid && (name === 'position' || name === 'normal') ? moved : 0
      if (changed(name, attr, attr.version - liveWrites)) valid = false
      count++
    }
    if (changed(geometry, index)) valid = false
    if (changed(mesh, material)) valid = false
    for (const binding of maps) {
      const map = binding.value
      const liveWrites = map && map === model.rigid?.matrices ? moved : 0
      if (changed(binding, map, map && map.version - liveWrites)) valid = false
    }
    if (
      valid &&
      attributeCount === count &&
      target.width === size.x &&
      target.height === size.y &&
      firstIndex === drawRange.start &&
      indexCount === drawRange.count &&
      view.equals(camera.matrixWorldInverse) &&
      projection.equals(camera.projectionMatrix)
    )
      return

    valid = false
    // The cache already contains display values. Only the scaled sRGB
    // framebuffer needs linear input. Direct canvas copies stay inexpensive.
    copy.material.uniforms.linearTarget.value = !!previous
    target.setSize(size.x, size.y)
    fixed.geometry.setIndex(index)
    moving.geometry.setIndex(index)
    material.uniforms.capturingStatic.value = true
    capture.value = true
    try {
      renderer.setRenderTarget(target)
      renderer.render(backdrop, camera)
    } finally {
      material.uniforms.capturingStatic.value = false
      capture.value = false
      renderer.setRenderTarget(previous)
    }
    view.copy(camera.matrixWorldInverse)
    projection.copy(camera.projectionMatrix)
    attributeCount = count
    firstIndex = drawRange.start
    indexCount = drawRange.count
    valid = true
  }
  function enable(enabled) {
    if (enabled === live.visible) return
    valid = false
    live.visible = enabled
    mesh.visible = !enabled
    if (sky) sky.visible = !enabled
  }
  function reset() {
    valid = false
  }
  function dispose() {
    target.dispose()
    fixed.geometry.dispose()
    for (const part of live.children) part.geometry.dispose()
    copy.material.dispose()
    patchMaterial?.dispose()
  }
  return { update, enable, reset, dispose }
}
