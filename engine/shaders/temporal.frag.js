export default /* glsl */ `
// History is reprojected using world-space depth. Clip color excursions at
// disocclusions and moving silhouettes in a highlight-compressed space.
uniform sampler2D currentImage,history;
uniform mat4 reprojection;
uniform float weight;
uniform bool still;
vec3 compress(vec3 c){return c/(1.+max(c.r,max(c.g,c.b)));}
void main(){
    vec3 c=texture(currentImage,st).rgb;
    float z=viewDepth(texture(zBuffer,st).r);
    if(still||weight==0.){
        color=vec4(mix(c,texture(history,st).rgb,weight),z);
        return;
    }
    vec4 last=reprojection*vec4(viewPosition(st,z),1.);
    vec2 prev=last.xy/last.w*.5+.5;
    float ratio=weight;
    if(any(lessThan(prev,vec2(0)))||any(greaterThan(prev,vec2(1)))||last.w<=0.)ratio=0.;
    vec4 old=texture(history,prev);
    vec3 center=compress(c),lo=center,hi=center;
    vec2 texel=1./vec2(textureSize(currentImage,0));
    for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
        if(i==0 && j==0)continue;
        vec3 tap=compress(texture(currentImage,st+vec2(i,j)*texel).rgb);
        lo=min(lo,tap);hi=max(hi,tap);
    }
    vec3 prior=clamp(compress(old.rgb),lo,hi);
    ratio*=mix(1.,.33,smoothstep(.06,.5,abs(old.a-last.w)));
    c=mix(center,prior,ratio);
    c=c/(1.-max(c.x,max(c.y,c.z)));
    color=vec4(c,z);
}
`
