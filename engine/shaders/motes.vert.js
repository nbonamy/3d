export default /* glsl */ `
uniform float sizeScale,dustIntensity;
uniform vec2 dustRange;
out vec3 tint;
void main(){
    float phase=position.x*24.+position.y*81.;
    vec3 p=position+vec3(.14*sin(phase+time*.27),.18*sin(phase+time*.31),.21*cos(phase+time*.22));
    p.y=dustRange.x+mod(p.y-dustRange.x-time*.041,dustRange.y);
    vec4 eye=viewMatrix*vec4(p,1.);
    float light=texture(shadowAtlas,shadowUV(p));
    float fade=smoothstep(.45,2.1,-eye.z)*(1.-smoothstep(10.,21.,-eye.z));
    float glow=1./(.29+dot(p-core,p-core));
    tint=dustIntensity*fade*(.16+.84*pow(.5+.5*sin(phase*3.+time*.8),2.))*(light*sunlight*.31+bulb*.71*glow);
    gl_Position=projectionMatrix*eye;
    gl_PointSize=clamp(sizeScale*(1.4+19./max(.11,-eye.z)),1.,12.);
}
`
