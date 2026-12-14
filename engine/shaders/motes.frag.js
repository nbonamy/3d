export default /* glsl */ `
in vec3 tint;
out vec4 color;
void main(){
    vec2 r=gl_PointCoord-.5;
    float a=exp(-21.*dot(r,r));
    color=vec4(tint*a,1.);
}
`
