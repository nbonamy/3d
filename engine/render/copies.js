import * as T from 'three'
import { materialDefines } from './surfaces.js'
import { sections } from './sections.js'
import screen from '../shaders/screen.vert.js'
import skinning from '../shaders/skinning.glsl.js'
import { createModelBuilder } from '../model.js'

// Resolve only the nearest surface of the entire group, then blend once.
// This layer never enters lighting, shadow, reflection or history passes.
export function createCopies(model, world) {
  const group = new T.Scene()
  group.visible = false
  const parts = new Map()
  const skins = new Map()
  const size = new T.Vector2()
  const layer = new T.WebGLRenderTarget(1, 1, { depthTexture: new T.DepthTexture(1, 1) })
  const surface = new T.ShaderMaterial({
    glslVersion: T.GLSL3,
    side: T.DoubleSide,
    defines: materialDefines(world.rendering?.materials?.types),
    uniforms: {
      tint: { value: new T.Vector3() },
      cutoutMap: { value: world.cutoutMap },
      jitter: { value: new T.Vector2() },
    },
    vertexShader: `
      in vec4 pigment;
      uniform vec2 jitter;
      out vec3 base,N,eye;
      out vec2 coord;
      flat out float code;
      ${skinning}
      void main(){
        coord=uv;
        code=pigment.w;
        base=pigment.rgb;
        vec3 pos=position,n=normal;
        #ifdef BONE_PALETTE
        skin(gl_VertexID,pos,n);
        #endif
        N=normalMatrix*n;
        vec4 p=modelViewMatrix*vec4(pos,1.);
        eye=-p.xyz;
        gl_Position=projectionMatrix*p;
        gl_Position.xy+=jitter*gl_Position.w;
      }`,
    fragmentShader: `
      ${sections(world.rendering?.sections).shared}
      uniform sampler2D cutoutMap;
      in vec3 base,N,eye;
      in vec2 coord;
      flat in float code;
      uniform vec3 tint;
      out vec4 color;
      void main(){
        vec3 albedo=base;
        #ifdef HAS_CUTOUT
        if(materialOf(code)==MAT_CUTOUT){
          vec4 texel=texture(cutoutMap,coord);
          if(texel.a<.45)discard;
          albedo*=texel.rgb;
        }
        #endif
        vec3 n=normalize(N);
        float light=.48+.52*abs(dot(n,normalize(vec3(.35,.65,.7))));
        float rim=pow(max(0.,1.-abs(dot(n,normalize(eye)))),2.);
        color=vec4(albedo*light*.84+tint*(.16+.94*rim),1.);
      }`,
  })
  const blend = new T.ShaderMaterial({
    glslVersion: T.GLSL3,
    transparent: true,
    depthWrite: false,
    uniforms: {
      image: { value: layer.texture },
      depth: { value: layer.depthTexture },
      sceneDepth: { value: null },
      hdr: { value: false },
      opacity: { value: 0 },
    },
    vertexShader: screen,
    fragmentShader: `
      in vec2 st;
      uniform sampler2D image, depth, sceneDepth;
      uniform bool hdr;
      uniform float opacity;
      out vec4 color;
      void main(){
        ivec2 pixel=ivec2(gl_FragCoord.xy);
        float z=texelFetch(depth,pixel,0).r;
        if(z>=1. || (hdr && z>texture(sceneDepth,st).r)) discard;
        // Basic mode still has opaque depth on the canvas.
        gl_FragDepth=z;
        color=linearToOutputTexel(vec4(texelFetch(image,pixel,0).rgb,opacity));
      }`,
  })
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), blend)
  quad.frustumCulled = false
  // Replay meshes have their own skeleton and never enter the opaque batch.
  // Keep the influence buffers across frames, updating only the pose palette.
  function skinPart(mesh, material) {
    const key = mesh.uuid + ':' + (material?.join(',') ?? '')
    if (skins.has(key)) return skins.get(key)
    const builder = createModelBuilder(1, { sectionStride: world.rendering?.sections?.stride })
    builder.skinned(mesh, material)
    const { geometry, skinning } = builder.finish()
    const shader = new T.ShaderMaterial({
      glslVersion: T.GLSL3,
      side: T.DoubleSide,
      defines: { ...surface.defines, BONE_PALETTE: 1 },
      uniforms: { ...surface.uniforms, ...skinning.uniforms },
      vertexShader: surface.vertexShader,
      fragmentShader: surface.fragmentShader,
    })
    const part = {
      geometry,
      shader,
      skinning,
      dispose() {
        geometry.dispose()
        shader.dispose()
      },
    }
    skins.set(key, part)
    return part
  }
  function place(index, geometry, shader, matrix) {
    let mesh = group.children[index]
    if (!mesh) {
      mesh = new T.Mesh(geometry, shader)
      mesh.matrixAutoUpdate = false
      group.add(mesh)
    }
    mesh.visible = true
    mesh.geometry = geometry
    mesh.material = shader
    if (matrix) mesh.matrix.copy(matrix)
    else mesh.matrix.identity()
    mesh.matrixWorldNeedsUpdate = true
  }
  function set(items, { opacity = 0.5, color = [0, 0, 0] } = {}) {
    if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw RangeError('Invalid copy opacity')
    if (color.length !== 3 || !color.every((v) => Number.isFinite(v) && v >= 0))
      throw RangeError('Invalid copy color')
    const poses = []
    for (const { item, mesh, matrix, material } of items) {
      if ((!mesh || matrix != null) && !matrix?.isMatrix4) throw TypeError('Expected an absolute Matrix4')
      if (mesh) poses.push(skinPart(mesh, material))
      else if (!parts.has(item)) parts.set(item, model.copyParts(item))
    }
    surface.uniforms.tint.value.fromArray(color)
    blend.uniforms.opacity.value = opacity
    let used = 0,
      pose = 0
    for (const part of skins.values()) part.active = false
    for (const { item, matrix, mesh } of items) {
      if (mesh) {
        const part = poses[pose++]
        place(used++, part.geometry, part.shader, matrix)
        part.active = true
      } else for (const geometry of parts.get(item)) place(used++, geometry, surface, matrix)
    }
    for (const [key, part] of skins) {
      if (part.active) continue
      part.dispose()
      skins.delete(key)
    }
    while (group.children.length > used) group.remove(group.children.at(-1))
    group.visible = used > 0 && opacity > 0
  }
  function render(renderer, camera, depth, jitter) {
    if (!group.visible) return
    for (const part of skins.values()) part.skinning.update()
    surface.uniforms.jitter.value.set(jitter?.x ?? 0, jitter?.y ?? 0)
    renderer.getDrawingBufferSize(size)
    layer.setSize(size.x, size.y)
    const auto = renderer.autoClear
    try {
      renderer.setRenderTarget(layer)
      renderer.autoClear = true
      renderer.render(group, camera)
      renderer.setRenderTarget(null)
      renderer.autoClear = false
      blend.uniforms.sceneDepth.value = depth ?? null
      blend.uniforms.hdr.value = !!depth
      renderer.render(quad, camera)
    } finally {
      renderer.autoClear = auto
      renderer.setRenderTarget(null)
    }
  }
  function dispose() {
    for (const part of skins.values()) part.dispose()
    for (const geometries of parts.values()) for (const geometry of geometries) geometry.dispose()
    layer.dispose()
    surface.dispose()
    quad.geometry.dispose()
    blend.dispose()
  }
  return { set, render, dispose }
}
