export default /* glsl */ `
uniform sampler2D zBuffer;
uniform mat4 toWorld,inverseProjection;
in vec2 st;
out vec4 color;
// Inverse perspective, including asymmetric frusta and temporal jitter.
float viewDepth(float z){
    return 1./(inverseProjection[2].w*(2.*z-1.)+inverseProjection[3].w);
}
vec3 viewPosition(vec2 xy,float distanceZ){
    vec2 scale=vec2(inverseProjection[0].x,inverseProjection[1].y);
    return vec3((xy*2.-1.)*scale+inverseProjection[3].xy,-1.)*distanceZ;
}
vec3 positionAt(vec2 xy){
    return viewPosition(xy,viewDepth(textureLod(zBuffer,xy,0.).r));
}
`
