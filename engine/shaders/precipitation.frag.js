export default /* glsl */ `
in vec3 tint;
in float rain;
in float lean;
out vec4 color;
void main(){
    vec2 p=gl_PointCoord-.5;
    float flake=exp(-13.*dot(p,p));
    float line=(p.x-p.y*lean)*15.;
    float streak=exp(-line*line-6.*p.y*p.y);
    color=vec4(tint*mix(flake,streak,rain),1.);
}
`
