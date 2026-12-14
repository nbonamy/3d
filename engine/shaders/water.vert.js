export default /* glsl */ `
out vec3 P;
void main(){
    P=position;
    P.y+=surface(P.xz);
    gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}
`
