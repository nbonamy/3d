export default /* glsl */ `
uniform sampler2D base,halo,wide,glow;
uniform float exposure,focus,apertureScale;
in vec2 st;
out vec4 color;
vec3 film(vec3 x){
    x=max(x-.006,0.);
    vec3 mapped=x*(2.25*x+.08)/(x*(2.18*x+.71)+.184);
    return pow(clamp(mapped,0.,1.),vec3(1./2.2));
}
// A shallow lens only at close range. Reject foreground taps on the far side
// of the focus plane to keep the bronze silhouettes intact.
vec3 lens(){
    vec4 center=texture(base,st);
    float aperture=apertureScale*(1.-smoothstep(5.,8.5,focus));
    float radius=min(.007,.027*abs(1./max(.1,center.w)-1./focus))*aperture;
    vec2 size=vec2(textureSize(base,0));
    if(radius*size.y<.55)return center.rgb;
    vec2 off=vec2(.208,.118);
    vec3 c=center.rgb;
    float count=1.;
    for(int i=0;i<16;i++){
        vec2 delta=radius*off*sqrt(float(i)+1.)*vec2(size.y/size.x,1.);
        vec4 tap=texture(base,st+delta);
        float w=smoothstep(-1.,-.1,tap.w-center.w);
        c+=tap.rgb*w;
        count+=w;
        off=mat2(-.7374,.67549,-.67549,-.7374)*off;
    }
    return c/count;
}
void main(){
    vec3 hdr=lens();
    hdr+=.088*texture(halo,st).rgb+.126*texture(wide,st).rgb+.146*texture(glow,st).rgb;
    vec2 r=st*2.-1.;
    float vignette=1.-.205*dot(r,r);
    vec3 c=film(hdr*exposure*vignette);
    float shadows=1.-smoothstep(.06,.51,dot(c,vec3(.299,.587,.114)));
    c*=mix(vec3(1.),vec3(.84,1.03,1.09),shadows);
    c=mix(c,vec3(dot(c,vec3(.24,.69,.07))),.058);
    c+=vec3(.007,.024,.032)*pow(1.-c,vec3(3.));
    c+=(hash(gl_FragCoord.xy)-.5)*.013;
    color=vec4(c,1.);
}
`
