import { BufferGeometry, DoubleSide, GLSL3, Mesh, ShaderMaterial } from 'three'

// The opaque mesh skips glass triangles. Share its live vertex buffers so
// moving a pane needs no duplicate transform or upload.
export function createGlass(geometry, pipeline, uniforms, options) {
  const id = options.materials.types.tintedGlass
  const stride = options.sections?.stride
  const { pigment } = geometry.attributes
  const indices = []
  const index = geometry.getIndex()
  const at = (i) => (index ? index.getX(i) : i)
  for (let i = 0; i < (index?.count ?? pigment.count); i += 3) {
    const code = pigment.getW(at(i))
    if ((stride ? code % stride : code) === id) indices.push(at(i), at(i + 1), at(i + 2))
  }
  const panes = new BufferGeometry()
  for (const [name, attr] of Object.entries(geometry.attributes)) panes.setAttribute(name, attr)
  panes.setIndex(indices)
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: pipeline.vertex,
    defines: { ...pipeline.defines, GLASS_PASS: 1, ...(options.environmentReflections === false && { NO_ENVIRONMENT_REFLECTIONS: 1 }) },
    uniforms: { ...uniforms, opacity: { value: options.glassOpacity ?? 0.45 } },
    fragmentShader: `
      in vec3 P,N;
      in vec3 mat;
      uniform samplerCube radiance;
      uniform float opacity;
      out vec4 color;
      void main(){
        vec3 n=normalize(N);
        vec3 view=normalize(cameraPosition-P);
        float edge=pow(1.-abs(dot(view,n)),4.);
#ifdef NO_ENVIRONMENT_REFLECTIONS
        color=vec4(mat.rgb,mix(opacity,.72,edge));
#else
        vec3 env=textureLod(radiance,reflect(-view,n),.65).rgb;
        float reflection=.11+.82*edge;
        float alpha=mix(opacity,1.,reflection);
        color=vec4((mat.rgb*opacity*(1.-reflection)+env*reflection)/alpha,alpha);
#endif
      }`,
  })
  const mesh = new Mesh(panes, material)
  mesh.frustumCulled = false
  mesh.renderOrder = -1
  return mesh
}
