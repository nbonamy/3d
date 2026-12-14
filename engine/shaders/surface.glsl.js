export default /* glsl */ `
uniform sampler2D rippleMap;
uniform vec4 poolBounds;
float surface(vec2 p){
    return textureLod(rippleMap,(p-poolBounds.xy)/poolBounds.zw,0.).r;
}
`
