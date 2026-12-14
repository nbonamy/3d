export default /* glsl */ `
uniform sampler2D zBuffer;
uniform mat4 toWorld,inverseProjection;
in vec2 st;
out vec4 color;
vec3 positionAt(vec2 xy){
    vec4 p=inverseProjection*vec4(xy*2.-1.,texture(zBuffer,xy).r*2.-1.,1.);
    return p.xyz/p.w;
}
`
