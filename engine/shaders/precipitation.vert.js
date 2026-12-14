export default /* glsl */ `
uniform float sizeScale;
uniform vec2 dustRange;
out vec3 tint;
out float rain;
out float lean;
void main(){
    rain=conditions.y;
    float snow=conditions.z;
    if(rain+snow<.5){
        tint=vec3(0.);
        lean=0.;
        gl_Position=vec4(2.,2.,2.,1.);
        gl_PointSize=1.;
        return;
    }
    vec3 p=position;
    float seed=hash(p.xz);
    float speed=mix(.44+.49*seed,5.33+2.4*seed,rain);
    float progress=mod(p.y-dustRange.x-weatherTime*speed,dustRange.y);
    p.y=dustRange.x+progress;
    p.x+=snow*.138*sin(2.6*p.z+weatherTime*1.47+p.y)-progress*mix(.34,.12,rain);
    p.z+=snow*.084*sin(p.x*3.7+weatherTime);
    if(snow>.5&&seed>.74)p.y=dustRange.x+mod(p.y*1.31,dustRange.y);
    vec4 eye=viewMatrix*vec4(p,1.);
    float z=max(.1,-eye.z);
    float overview=isOverview()?1.:0.;
    float fade=smoothstep(.29,1.,z)*smoothstep(0.,.32,progress);
    fade*=particleVisibility(p);
    float diameter=mix(10.2+12.7*seed,43.+32.*seed,rain);
    float size=sizeScale*diameter/z;
    size=mix(size,mix(2.5,6.,rain)*sizeScale,overview);
    gl_PointSize=clamp(size,1.25,mix(10.,31.,rain));
    vec3 lit=mix(vec3(.16,.21,.289),vec3(1.13,1.19,1.23),dayLight);
    tint=lit*fade*mix(1.28,.305,rain)*(.68+.69*seed);
    lean=.095*viewMatrix[0][0];
    gl_Position=projectionMatrix*eye;
}
`
