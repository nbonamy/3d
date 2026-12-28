import * as T from 'three'

// Keep the feed off the main material's texture unit budget. The surface
// shares the original vertex buffers and deformations, even for moving parts.
function receiver(mesh, id, stride) {
  const { geometry, material } = mesh
  const { index, attributes } = geometry
  const indices = []
  const count = index?.count ?? attributes.position.count
  for (let i = 0; i < count; i += 3) {
    const vertex = index ? index.getX(i) : i
    const code = attributes.pigment.getW(vertex)
    if ((stride ? Math.round(code) % stride : code) !== id) continue
    if (index) indices.push(vertex, index.getX(i + 1), index.getX(i + 2))
    else indices.push(i, i + 1, i + 2)
  }
  if (!indices.length) return
  const subset = new T.BufferGeometry()
  subset.attributes = attributes
  subset.setIndex(indices)
  const panel = new T.Mesh(subset, new T.ShaderMaterial({
    glslVersion: material.glslVersion,
    vertexShader: material.vertexShader,
    defines: { ...material.defines },
    uniforms: { ...material.uniforms, cameraImage: { value: null } },
    fragmentShader: `
      uniform sampler2D cameraImage;
      in vec2 coord,atlasUV;
      out vec4 color;
      void main(){
        color=vec4(texture(cameraImage,coord).rgb,atlasUV.y< -1.5 ? 2. : 1.);
      }`,
    side: T.DoubleSide,
    // Only replace fragments that survived the main pass, including its
    // draw range, section clipping and occlusion by nearer objects.
    depthFunc: T.EqualDepth,
    depthWrite: false,
  }))
  panel.frustumCulled = false
  panel.renderOrder = 1
  panel.visible = false
  return panel
}

export function createCameraFeed(options, scene, mesh, format) {
  const { material, resolution: [width, height] = [448, 112], fps = 20 } = options.cameraFeed
  const { uniforms } = mesh.material
  const interval = 1 / fps
  // Collect the fixed receivers before any per-view index compaction. The
  // camera image itself stays unallocated until a feed is actually shown.
  const panel = receiver(mesh, material, options.sections?.stride)
  if (panel) scene.add(panel)
  let camera, target, previous, next, refresh = false
  function setCameraFeed(source) {
    if (source != null && !source.isPerspectiveCamera) throw TypeError('Expected a perspective camera or null')
    if (!source) next = undefined
    camera = source
  }
  function render(time, renderer) {
    if (!camera || !panel) return
    if (!target) {
      target = new T.WebGLRenderTarget(width, height, format)
      panel.material.uniforms.cameraImage.value = target.texture
    }
    // Capture only the opaque scene and sky. The panel is hidden during
    // every secondary view, so a feed can never sample its own target.
    if (time < previous) next = undefined
    const due = next == null || time + 1e-6 >= next
    if (due || refresh) {
      const saved = renderer.getRenderTarget()
      const pass = uniforms.pass.value
      const clip = uniforms.clipRange.value
      const { x, y } = clip
      try {
        uniforms.pass.value = 3
        clip.set(camera.near, camera.far)
        renderer.setRenderTarget(target)
        renderer.render(scene, camera)
      } finally {
        renderer.setRenderTarget(saved)
        clip.set(x, y)
        uniforms.pass.value = pass
      }
      // Replacing a lost image between captures must keep the original cadence.
      refresh = false
      if (due) {
        if (next == null || time >= next + interval) next = time
        next += interval
      }
    }
    previous = time
    // Three sorts even uncullable meshes by their bounding sphere. The
    // receiver shares all world vertices, so reuse the mesh's bounds.
    panel.geometry.boundingSphere = mesh.geometry.boundingSphere
    panel.visible = true
    return panel
  }
  function dispose() {
    panel?.removeFromParent()
    panel?.geometry.dispose()
    panel?.material.dispose()
    target?.dispose()
  }
  function invalidate() {
    refresh = true
    if (panel) panel.visible = false
  }
  return { panel, setCameraFeed, render, dispose, invalidate }
}
