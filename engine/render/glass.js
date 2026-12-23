import { transparentMesh } from './transparent.js'

export function createGlass(geometry, pipeline, uniforms, options) {
  return transparentMesh(geometry, {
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
}
