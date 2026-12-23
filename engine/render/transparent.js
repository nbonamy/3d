import { CustomBlending, DoubleSide, GLSL3, Mesh, OneFactor, ShaderMaterial, ZeroFactor } from 'three'

export function transparentMesh(geometry, shader) {
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    ...shader,
  })
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.renderOrder = -1
  return mesh
}

export function createBlend({ geometry, material }, world) {
  const { blended } = world.surfaces
  if (!blended.size) return
  return transparentMesh(geometry, {
    vertexShader: material.vertexShader,
    fragmentShader: material.fragmentShader,
    uniforms: material.uniforms,
    defines: { ...material.defines, BLEND_PASS: 1 },
    // The HDR target reserves alpha for reflection and motion tags belonging
    // to the nearest opaque depth sample. Only blend the color channels.
    blending: CustomBlending,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  })
}
