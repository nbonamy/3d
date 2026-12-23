export const bump = /* glsl */ `vec3 bump(vec3 n,float height){
    vec3 a=dFdx(P),b=dFdy(P),x=cross(b,n),y=cross(n,a);
    float det=dot(a,x);
    vec3 grad=(x*dFdx(height)+y*dFdy(height))*sign(det);
    return normalize(n-grad/max(abs(det),1.e-9));
}`

export default /* glsl */ `
in vec3 P,N,localP,localN;
in vec3 mat;
flat in float materialCode;
in vec2 atlasUV,dimensions,coord;
uniform sampler2D stoneMap, bronzeMap, lightmap;
uniform samplerCube radiance;
uniform sampler2D mirror,mirrorDepth;
uniform mat4 mirrorMatrix;
#ifndef SINGLE_SECONDARY_SHADOW
uniform int pass;
#endif
uniform vec3 environmentCenter;
uniform float environmentExclusion;
#if LAMP_COUNT > 0
uniform vec3 lamps[LAMP_COUNT], lampColor;
uniform vec2 lampRange;
#endif
out vec4 color;

vec3 fresnel(vec3 f0,float cosine){
    float a=clamp(1.-cosine,0.,1.),squareA=a*a;
    return f0+(1.-f0)*(squareA*squareA*a);
}
// Isotropic GGX with correlated Smith visibility. Light units are irradiance/pi.
vec3 brdf(vec3 n,vec3 v,vec3 l,vec3 diffuse,vec3 f0,float rough){
    vec3 h=normalize(v+l);
    float nl=max(0.,dot(n,l)), nv=max(.001,dot(n,v)), nh=max(0.,dot(n,h));
    float a=rough*rough,a2=a*a;
    float q=nh*nh*(a2-1.)+1.;
    float D=a2/max(1e-7,q*q);
    float vis=.5/max(.0001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
    vec3 f=fresnel(f0,max(0.,dot(v,h)));
    return (diffuse*(1.-f)+D*vis*f)*nl;
}
${bump}
float plasma(vec3 p){
    vec3 w=normalize(abs(p)+.001);
    w*=w;
    return dot(w,vec3(noise(p.yz),noise(p.zx),noise(p.xy)));
}
// Project the above-water tile onto the pool's reflected image. Use a depth
// sample to offset the lookup for the slight difference in reflector height.
vec3 wetReflection(vec3 p,vec3 v,vec3 n){
    vec3 dir=reflect(-v,vec3(0,1,0));
    vec4 hit=mirrorMatrix*vec4(p+dir*5.,1.);
    vec2 xy=hit.xy/hit.w*.5+.5;
    float depth=texture(mirrorDepth,xy).r;
    float z=linearDepth(depth);
    float cameraZ=(mirrorMatrix*vec4(p,1.)).w;
    float farZ=(mirrorMatrix*vec4(dir,0.)).w;
    float d=clamp((z-cameraZ)/max(.12,farZ),.1,35.);
    hit=mirrorMatrix*vec4(p+dir*d,1.);
    xy=hit.xy/hit.w*.5+.5+n.xz*.049;
    vec2 o=vec2(.0018,.0031);
    return .25*(texture(mirror,xy+o).rgb+texture(mirror,xy-o).rgb+
                texture(mirror,xy+vec2(o.x,-o.y)).rgb+texture(mirror,xy+vec2(-o.x,o.y)).rgb);
}
`
