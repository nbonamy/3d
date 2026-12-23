import * as T from 'three'

// Render the closest visible pane with an off-axis frustum. Its near
// plane clips geometry behind the mirror, even at glancing angles.
export function createMirrors(
  { panes, resolution = [512, 512], far = 50, tint = 1 },
  renderer,
  camera,
  mesh,
  uniforms,
  rgb = { type: T.HalfFloatType },
) {
  const { Vector3: V } = T
  const mirrors = panes.map(({ center, normal, size: [w, h], visibleFrom }, index) => {
    const point = new V(...center),
      axis = new V(...normal).normalize(),
      right = new V(-axis.z, 0, axis.x)
    if (!(w > 0 && h > 0) || axis.y !== 0 || right.lengthSq() < 0.99)
      throw RangeError('Expected a vertical mirror with a horizontal normal')
    const radius = new V(Math.abs(right.x) * w + 0.01, h, Math.abs(right.z) * w + 0.01)
    const bounds = new T.Box3().setFromCenterAndSize(point, radius)
    const region = visibleFrom && new T.Box3(new V(...visibleFrom[0]), new V(...visibleFrom[1]))
    return { point, axis, right, w, h, bounds, region, index }
  })
  const target = new T.WebGLRenderTarget(...resolution, rgb)
  const eye = new T.PerspectiveCamera(),
    scene = new T.Scene(),
    frustum = new T.Frustum(),
    projection = new T.Matrix4()
  const delta = new V(),
    forward = new V()
  const { glslVersion, vertexShader, fragmentShader, defines, side } = mesh.material
  const material = new T.ShaderMaterial({
    glslVersion,
    vertexShader,
    fragmentShader,
    defines,
    side,
    uniforms: { ...uniforms, pass: { value: 3 }, planarImage: { value: null }, activeMirror: { value: 0 } },
  })
  scene.add(new T.Mesh(mesh.geometry, material))
  scene.background = new T.Color()
  function render() {
    uniforms.activeMirror.value = 0
    const p = camera.position
    frustum.setFromProjectionMatrix(
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    let chosen,
      distance = Infinity
    for (const m of mirrors) {
      if (m.region && !m.region.containsPoint(p)) continue
      const offset = delta.subVectors(p, m.point)
      const depth = offset.dot(m.axis)
      if (
        depth <= 0.025 ||
        depth + 0.002 >= far ||
        offset.lengthSq() >= distance ||
        !frustum.intersectsBox(m.bounds)
      )
        continue
      chosen = m
      distance = offset.lengthSq()
    }
    if (!chosen) return
    const { point, axis, right, w, h, index } = chosen
    delta.subVectors(p, point)
    const x = -delta.dot(right),
      y = -delta.y,
      depth = delta.dot(axis)
    eye.position.copy(p).addScaledVector(axis, -2 * depth)
    eye.lookAt(forward.copy(eye.position).add(axis))
    eye.projectionMatrix.makePerspective(x - w / 2, x + w / 2, y + h / 2, y - h / 2, depth + 0.002, far)
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert()
    const sky = uniforms.skyTint.value
    scene.background.setRGB(sky.x, sky.y, sky.z).multiplyScalar(tint)
    const previous = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(target)
      renderer.render(scene, eye)
    } finally {
      renderer.setRenderTarget(previous)
    }
    uniforms.activeMirror.value = index + 1
    uniforms.planarImage.value = target.texture
  }
  return {
    render,
    dispose() {
      target.dispose()
      material.dispose()
    },
  }
}
