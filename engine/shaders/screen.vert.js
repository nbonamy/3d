export default /* glsl */ `
out vec2 st;
void main(){
    st=uv;
    gl_Position=vec4(position.xy,0.,1.);
}
`
