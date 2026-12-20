import * as T from 'three'

// Billboard quads avoid the platform point-size limit and let long streaks
// cross the viewport edge without losing the entire particle at its centre.
export function createSprites({ capacity, color = [1, 1, 1] }, map, opaqueDepth, temporal = false) {
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw RangeError('Invalid sprite capacity')
  const geometry = new T.InstancedBufferGeometry()
  const quad = new T.PlaneGeometry()
  geometry.setIndex(quad.index)
  geometry.setAttribute('position', quad.attributes.position)
  geometry.setAttribute('uv', quad.attributes.uv)
  const centers = new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  const colors = new T.InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
  const appearance = new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  geometry.setAttribute('particleColor', colors.setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('centerSize', centers.setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('appearance', appearance.setUsage(T.DynamicDrawUsage))
  geometry.instanceCount = 0
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: !opaqueDepth,
    defines: { SPRITE_MAP: !!map, SHARP_SPRITES: !!opaqueDepth, REMOVE_JITTER: !!opaqueDepth && temporal },
    uniforms: { spriteMap: { value: map }, opaqueDepth: { value: opaqueDepth } },
    vertexShader: `
      attribute vec4 centerSize,appearance;
      attribute vec3 particleColor;
      varying vec3 tint;
      varying vec4 particle;
      void main(){
        vec4 p=modelViewMatrix*vec4(centerSize.xyz,1.);
        float c=cos(appearance.z),s=sin(appearance.z);
        p.xy+=mat2(c,s,-s,c)*(position.xy*vec2(appearance.y,1.)*centerSize.w);
        gl_Position=projectionMatrix*p;
        #ifdef REMOVE_JITTER
        gl_Position.xy+=projectionMatrix[2].xy*gl_Position.w;
        #endif
        tint=particleColor;
        particle=vec4(uv,appearance.x,appearance.w);
      }`,
    fragmentShader: `
      varying vec3 tint;
      uniform sampler2D spriteMap;
      uniform sampler2D opaqueDepth;
      varying vec4 particle;
      void main(){
        #ifdef SHARP_SPRITES
        if(gl_FragCoord.z>texelFetch(opaqueDepth,ivec2(gl_FragCoord.xy),0).r)discard;
        #endif
        vec2 p=particle.xy*2.-1.;
        float falloff=max(0.,1.-dot(p,p));
        float a=falloff*falloff;
        #ifdef SPRITE_MAP
        if(particle.w>.5)a=texture2D(spriteMap,particle.xy).a;
        #endif
        gl_FragColor=vec4(tint,particle.z*a);
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  return {
    mesh,
    setSprites(items) {
      if (items.length > capacity) throw RangeError('Sprite capacity exceeded')
      for (let i = 0; i < items.length; i++) {
        const { x, y, z, size, opacity, aspect = 1, rotation = 0, textured = true } = items[i]
        const rgb = items[i].color ?? color
        colors.setXYZ(i, rgb[0], rgb[1], rgb[2])
        centers.setXYZW(i, x, y, z, size)
        appearance.setXYZW(i, opacity, aspect, rotation, textured ? 1 : 0)
      }
      geometry.instanceCount = items.length
      for (const attr of [centers, appearance, colors]) {
        attr.clearUpdateRanges()
        if (!items.length) continue
        attr.addUpdateRange(0, items.length * attr.itemSize)
        attr.needsUpdate = true
      }
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
