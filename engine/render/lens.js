import * as T from 'three'
import { noise } from '../shaders/common.glsl.js'
import { grading } from '../shaders/finish.frag.js'

// Draw just the occupied rectangles, sampling the same resolved HDR frame as
// the final grade. No full-size displacement buffer or per-pixel list traversal.
export function createLensDrops({ capacity }, uniforms) {
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw RangeError('Invalid lens capacity')
  const geometry = new T.InstancedBufferGeometry()
  const quad = new T.PlaneGeometry()
  geometry.setIndex(quad.index)
  geometry.setAttribute('position', quad.attributes.position)
  const bounds = new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  const opacity = new T.InstancedBufferAttribute(new Float32Array(capacity), 1)
  geometry.setAttribute('bounds', bounds.setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('strength', opacity.setUsage(T.DynamicDrawUsage))
  geometry.instanceCount = 0
  const viewport = { value: new T.Vector2() }
  const screenRatio = { value: 1 }
  const material = new T.ShaderMaterial({
    glslVersion: T.GLSL3,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: { ...uniforms, viewport, screenRatio },
    vertexShader: `
      in vec4 bounds;
      in float strength;
      uniform float screenRatio;
      out vec2 local;
      flat out vec4 drop;
      void main(){
        local=position.xy*2.;
        vec2 radius=.5*bounds.z*vec2(bounds.w*screenRatio,1.);
        gl_Position=vec4(2.*(bounds.xy+local*radius)-1.,0.,1.);
        drop=vec4(bounds.z,bounds.w,strength,screenRatio);
      }`,
    fragmentShader: `
      ${noise}
      ${grading}
      uniform vec2 viewport;
      in vec2 local;
      flat in vec4 drop;
      out vec4 color;
      void main(){
        float r2=dot(local,local);
        float edge=max(.065,fwidth(r2));
        if(r2>=1.)discard;
        vec2 st=gl_FragCoord.xy/viewport;
        // A spherical cap bends rays across the bead centre. An elongated
        // bead has less curvature along its long axis.
        vec2 slope=local/vec2(drop.y,1.);
        float z=sqrt(1.-r2);
        vec3 normal=normalize(vec3(slope,z));
        vec3 ray=refract(vec3(0.,0.,-1.),normal,1./1.333);
        vec2 offset=ray.xy*vec2(drop.w,1.)*min(.32,drop.x*5.);
        vec2 uv=clamp(st+offset,0.,1.);
        vec3 hdr=textureLod(base,uv,0.).rgb*.5;
        hdr+=.25*(textureLod(base,uv+.026*offset,0.).rgb+textureLod(base,uv-.026*offset,0.).rgb);
        float rim=pow(1.-normal.z,3.);
        vec3 sky=textureLod(base,clamp(st+vec2(0.,.35),0.,1.),0.).rgb;
        float glint=pow(max(0.,dot(normal,normalize(vec3(-.46,.65,.6)))),75.);
        hdr=mix(hdr,sky,.62*rim)+(.08+sky)*glint*1.7;
        color=vec4(grade(hdr,uv),drop.z*(1.-smoothstep(1.-edge,1.,r2)));
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = mesh.visible = false
  return {
    mesh,
    resize(w, h) {
      viewport.value.set(w, h)
      screenRatio.value = h / w
    },
    setLensDrops(items) {
      if (items.length > capacity) throw RangeError('Lens capacity exceeded')
      for (let i = 0; i < items.length; i++) {
        const { x, y, size, aspect = 1, opacity: alpha = 1 } = items[i]
        bounds.setXYZW(i, x, y, size, aspect)
        opacity.setX(i, alpha)
      }
      geometry.instanceCount = items.length
      if (items.length) bounds.needsUpdate = opacity.needsUpdate = true
    },
    dispose() {
      material.dispose()
      geometry.dispose()
    },
  }
}
