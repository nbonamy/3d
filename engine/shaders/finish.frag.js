export const grading = /* glsl */ `
uniform sampler2D base,halo,wide,glow;
uniform sampler2D spriteLayer;
uniform bool hasSpriteLayer;
uniform float exposure;
vec3 film(vec3 x){
    x=max(x-.006,0.);
    vec3 mapped=x*(2.25*x+.08)/(x*(2.18*x+.71)+.184);
    return pow(clamp(mapped,0.,1.),vec3(1./2.2));
}
vec3 grade(vec3 hdr,vec2 st){
    hdr+=.088*texture(halo,st).rgb+.126*texture(wide,st).rgb+.146*texture(glow,st).rgb;
    if(hasSpriteLayer){
        vec4 layer=texture(spriteLayer,st);
        hdr=hdr*(1.-layer.a)+layer.rgb;
    }
    vec2 r=st*2.-1.;
    float vignette=1.-.205*dot(r,r);
    vec3 c=film(hdr*exposure*vignette);
    float shadows=1.-smoothstep(.06,.51,dot(c,vec3(.299,.587,.114)));
    c*=mix(vec3(1.),vec3(.84,1.03,1.09),shadows);
    c=mix(c,vec3(dot(c,vec3(.24,.69,.07))),.058);
    c+=vec3(.007,.024,.032)*pow(1.-c,vec3(3.));
    c+=(hash(gl_FragCoord.xy)-.5)*.013;
    return c;
}
`

export default /* glsl */ `
${grading}
uniform sampler2D sceneImage;
uniform float focus,apertureScale;
uniform mat4 reprojection;
uniform float shutter;
uniform bool rawDepth,directHaze;
vec4 sampleBase(vec2 uv){
    vec4 v=textureLod(base,uv,0.);
    if(rawDepth)v.w=viewDepth(textureLod(zBuffer,uv,0.).r);
    return v;
}
// A shallow lens only at close range. Reject foreground taps on the far side
// of the focus plane to keep foreground silhouettes intact.
vec3 lens(){
    vec4 center=sampleBase(st);
    if(shutter>0. && texture(sceneImage,st).a<1.5){
        // Reproject this pixel into the preceding camera. Sample this frame
        // only, rejecting depth edges to preserve silhouettes.
        vec4 ray=inverseProjection*vec4(st*2.-1.,1.,1.);
        vec3 p=ray.xyz*(center.w/-ray.z);
        vec4 last=reprojection*vec4(p,1.);
        vec2 motion=(st-(.5+.5*last.xy/max(.01,last.w)))*shutter;
        motion*=min(1.,.032/max(.0001,length(motion)));
        if(last.w>0. && length(motion*vec2(textureSize(base,0)))>1.){
            vec3 sum=center.rgb;
            float total=1.;
            for(int i=1;i<=8;i++){
                float t=float(i)/9.-.5;
                vec4 tap=sampleBase(st+t*motion);
                float w=(1.-abs(t))*(1.-smoothstep(.04,.18,abs(tap.w-center.w)/max(.1,center.w)));
                sum+=tap.rgb*w;
                total+=w;
            }
            return sum/total;
        }
    }
    float aperture=apertureScale*(1.-smoothstep(5.,8.5,focus));
    float radius=min(.007,.027*abs(1./max(.1,center.w)-1./focus))*aperture;
    vec2 size=vec2(textureSize(base,0));
    if(radius*size.y<.55)return center.rgb;
    vec2 off=vec2(.208,.118);
    vec3 c=center.rgb;
    float count=1.;
    for(int i=0;i<16;i++){
        vec2 delta=radius*off*sqrt(float(i)+1.)*vec2(size.y/size.x,1.);
        vec4 tap=sampleBase(st+delta);
        float w=smoothstep(-1.,-.1,tap.w-center.w);
        c+=tap.rgb*w;
        count+=w;
        off=mat2(-.7374,.67549,-.67549,-.7374)*off;
    }
    return c/count;
}
void main(){
    vec3 surface=lens();
    if(directHaze){
        float z=texture(zBuffer,st).r;
        if(z<1.)surface=distanceHaze(surface,viewPosition(st,viewDepth(z)));
    }
    color=vec4(grade(surface,st),1.);
}
`
