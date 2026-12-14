export default /* glsl */ `
// History is reprojected using world-space depth. Clip color excursions at
// disocclusions and moving silhouettes in a highlight-compressed space.
uniform sampler2D currentImage,history;
uniform mat4 previousVP;
uniform float weight;
uniform bool still;
vec3 compress(vec3 c){return c/(1.+max(c.r,max(c.g,c.b)));}
void main(){
    vec3 p=positionAt(st);
    vec3 c=texture(currentImage,st).rgb;
    vec4 last=previousVP*toWorld*vec4(p,1.);
    vec2 prev=last.xy/last.w*.5+.5;
    if(still)prev=st;
    float ratio=weight;
    if(any(lessThan(prev,vec2(0)))||any(greaterThan(prev,vec2(1)))||last.w<=0.)ratio=0.;
    vec4 old=texture(history,prev);
    if(!still){
        vec3 lo=compress(c),hi=lo;
        vec2 texel=1./vec2(textureSize(currentImage,0));
        for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
            vec3 tap=compress(texture(currentImage,st+vec2(i,j)*texel).rgb);
            lo=min(lo,tap);hi=max(hi,tap);
        }
        vec3 prior=clamp(compress(old.rgb),lo,hi);
        ratio*=mix(1.,.33,smoothstep(.06,.5,abs(old.a-last.w)));
        c=mix(compress(c),prior,ratio);
        c=c/(1.-max(c.x,max(c.y,c.z)));
    }else c=mix(c,old.rgb,ratio);
    color=vec4(c,-p.z);
}
`
