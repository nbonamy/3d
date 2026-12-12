export const sky = /* glsl */ `
vec3 atmosphere(vec3 dir){
    // Distant hazy ridges break up the strips of sky beyond the galleries.
    float elevation=dir.y;
    float angle=atan(dir.x,-dir.z);
    float width=max(fwidth(elevation)*1.5,.0015);
    vec3 sky=skyRadiance(dir);
    for(int i=0;i<3;i++){
        vec2 p=vec2(angle*6.,float(i)*8.11);
        float height=.235-.083*float(i)+.16*noise(p)+.051*noise(4.*p)+.018*noise(17.*p)+.01*noise(63.*p);
        vec3 ridge=mix(vec3(.49,.81,1.04),vec3(.066,.18,.228),.39*float(i));
        sky=mix(ridge,sky,smoothstep(height-width,height+width,elevation));
    }
    return sky;
}
`
