export const inputs = /* glsl */ `
in vec3 P,N,localP,localN;
in vec2 coord;
in vec3 mat;
flat in float materialCode;
uniform sampler2D contacts;
uniform vec4 contactUV;
uniform vec3 sun,skyTint,core;
uniform float exposure,lampsOn,hazeDensity,time;
uniform vec3 haze;
out vec4 color;
`

export default /* glsl */ `
vec4 basicOutput(vec3 rgb){
    rgb=mix(haze,rgb,exp(-hazeDensity*distance(cameraPosition,P)));
    rgb*=exposure;
    return linearToOutputTexel(vec4(rgb/(1.+.36*rgb),1.));
}
void main(){
    if(isOverview()&&!visibleThroughFloor(P))discard;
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
#ifdef HAS_CUTOUT
    if(kind==MAT_CUTOUT){
        vec4 texel=texture(cutoutMap,coord);
        if(texel.a<.45)discard;
        albedo=mat.rgb*texel.rgb;
    }
#endif
    float diffuse=max(0.,dot(n,sun));
    float up=.5+.5*n.y;
    vec3 sky=skyTint*(.17+.24*up+.32*diffuse);
    vec3 d=core-P;
    float direct=max(0.,dot(n,d))*inversesqrt(.01+dot(d,d))/(.48+dot(d,d));
    vec3 room=vec3(.09)+lampsOn*vec3(1.,.79,.56)*(.16+.48*direct);
    float gloss=pow(max(0.,dot(n,normalize(sun+eye))),mix(84.,6.,rough));
    vec3 rgb=albedo*(room+sky)*mix(1.,up,hemisphere)*contactVisibility(P,normalize(N));
    rgb+=f0*(1.-rough)*(.22+gloss)*skyTint;
    if(kind==MAT_LUMINAIRE)rgb+=lampsOn*litEmission(P);
    if(kind==MAT_SHADE)rgb+=lampsOn*vec3(.60,.38,.20);
    float power;
    if(ledPower(kind,power))rgb=mat.rgb*power;
    color=basicOutput(rgb+emitted);
}
`
