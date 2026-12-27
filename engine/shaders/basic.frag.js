import { sunMask } from './common.glsl.js'
import { heightHaze } from './haze.glsl.js'

export const inputs = /* glsl */ `
${sunMask}
${heightHaze}
in vec3 P,N,localP,localN;
in vec2 coord;
in vec3 mat;
flat in float materialCode;
uniform sampler2D contacts;
#ifdef RECEIVER_PATCH
uniform sampler2D receiverDepth,receiverColor;
#endif
uniform vec4 contactUV;
uniform vec3 sun,skyTint,core;
uniform float exposure,lampsOn,hazeDensity,time;
uniform vec3 haze;
out vec4 color;
`

export default /* glsl */ `
#ifdef STATIC_CACHE
// The opaque cache has one free byte. Spread consecutive IDs apart so a
// mixed MSAA edge normally retains the captured colour of both surfaces.
float receiverTag(){return mod(round(materialOf(materialCode))*31.,255.)/255.;}
#endif
vec4 basicOutput(vec3 rgb){
    float depth=hazeDensity*distance(cameraPosition,P);
#ifdef HEIGHT_HAZE
    depth*=hazeFraction(cameraPosition.y,P.y-cameraPosition.y);
#endif
    rgb=mix(haze,rgb,exp(-depth));
    rgb*=exposure;
    float alpha=1.;
#ifdef STATIC_CACHE
    if(capturingStatic)alpha=receiverTag();
#endif
#ifdef BLEND_PASS
    alpha=surfaceCoverage(materialOf(materialCode));
#endif
    return displayTexel(vec4(rgb/(1.+.36*rgb),alpha));
}
void main(){
#ifdef RECEIVER_PATCH
    // Re-shade only the visible surface. Allow for depth quantization and
    // subpixel MSAA coverage on slopes, while rejecting gaps and occluders.
    ivec2 pixel=ivec2(gl_FragCoord.xy);
    float z=texelFetch(receiverDepth,pixel,0).r;
    float tag=texelFetch(receiverColor,pixel,0).a;
    if(z>=1.||abs(gl_FragCoord.z-z)>.5*fwidth(gl_FragCoord.z)+.0000003||abs(tag-receiverTag())>.5/255.)discard;
#endif
#ifdef FLOOR_OPENINGS
    if(isOverview()&&!visibleThroughFloor(P))discard;
#endif
    vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);
    float kind=materialOf(materialCode);
    vec3 eye=normalize(cameraPosition-P);
#ifdef CUSTOM_SURFACE
    vec3 shaded;
    if(shadeSurface(kind,P,n,eye,mat.rgb,coord,shaded)){
        color=basicOutput(shaded);
        return;
    }
#endif
    vec3 albedo=mat.rgb,f0=vec3(.04);
    float rough=.78;
    vec3 emitted=vec3(0.);
#ifdef FINISHES
    vec3 axis=abs(normalize(localN));
    vec2 uv=axis.y>.65?localP.xz:axis.z>axis.x?localP.xy:localP.zy;
    float reflection=0.;
    bool coated=false;
    if(!sceneryPart(sectionOf(materialCode)))finishMaterial(uv,kind,n,albedo,f0,rough,reflection,coated,emitted);
#endif
#if defined(HAS_CUTOUT) && !defined(SOLID_BATCH)
    if(kind==MAT_CUTOUT){
        vec4 texel=texture(cutoutMap,coord);
        if(texel.a<.45)discard;
        albedo=mat.rgb*texel.rgb;
    }
#endif
    float visibility=sunVisibility(P);
    float diffuse=visibility*max(0.,dot(n,sun));
    float up=.5+.5*n.y;
    vec3 sky=skyTint*(.17+.24*up+.32*diffuse);
    vec3 d=core-P;
    float direct=max(0.,dot(n,d))*inversesqrt(.01+dot(d,d))/(.48+dot(d,d));
    vec3 room=vec3(.09)+lampsOn*vec3(1.,.79,.56)*(.16+.48*direct);
    float gloss=visibility*pow(max(0.,dot(n,normalize(sun+eye))),mix(84.,6.,rough));
    vec3 rgb=albedo*(room+sky)*mix(1.,up,hemisphere)*contactVisibility(P,normalize(N));
    rgb+=f0*(1.-rough)*(.22+gloss)*skyTint;
    if(kind==MAT_LUMINAIRE)rgb+=lampsOn*litEmission(P);
    if(kind==MAT_SHADE)rgb+=lampsOn*vec3(.60,.38,.20);
    float power;
    if(ledPower(kind,power))rgb=mat.rgb*power;
    color=basicOutput(rgb+emitted);
}
`
