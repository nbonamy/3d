export const rock = /* glsl */ `
uniform vec3 cliffParams;
#ifdef CLIFF_MAP
uniform sampler2D cliffMap;
#endif

void cliffSurface(inout vec3 n,inout vec3 diffuse,inout vec3 f0,inout float rough){
    vec3 w=projectionWeights();
    vec3 p=P/cliffParams.x;
#ifdef CLIFF_MAP
    vec3 tint=triplanar(cliffMap,p,w).rgb;
#else
    vec3 tint=vec3(1.+.42*triplanarNoise(p*6.,w)+.17*triplanarNoise(p*37.,w));
#endif
    float height=dot(tint,vec3(.2126,.7152,.0722));
    diffuse=mat.rgb*tint;
    rough=clamp(.94-.2*height,.72,.94);
    f0=vec3(.04);
    n=bump(normalize(N)*(gl_FrontFacing?1.:-1.),height*.065*cliffParams.y);
}
`

export const frost = /* glsl */ `
uniform vec3 snowParams,iceParams;
#ifdef SNOW_MAP
uniform sampler2D snowMap;
#endif
#ifdef ICE_MAP
uniform sampler2D iceMap;
#endif
void frozenSurface(bool ice,inout vec3 n,inout vec3 diffuse,inout vec3 f0,inout float rough){
    vec3 params=ice?iceParams:snowParams;
    vec3 w=ice?projectionWeights():vec3(0.,1.,0.);
    vec3 tint=vec3(1.);
#ifdef ICE_MAP
    if(ice)tint=triplanar(iceMap,P/params.x,w).rgb;
#endif
#ifdef SNOW_MAP
    if(!ice)tint=texture(snowMap,P.xz/params.x).rgb;
#endif
    float grain=ice?triplanarNoise(P*65.,w):noise(P.xz*65.)-.5;
    float drift=ice?triplanarNoise(P*vec3(.8,2.4,2.4),w):noise(P.xz*vec2(.8,2.4))-.5;
    float height=dot(tint,vec3(.2126,.7152,.0722));
    float detail=1.-smoothstep(.012,.065,ice?length(fwidth(P)):length(fwidth(P.xz)));
    diffuse=mat.rgb*tint*(1.+drift*.09+grain*.08*detail);
    float relief=ice?.0018:.008;
    vec3 base=ice?normalize(N)*(gl_FrontFacing?1.:-1.):n;
    n=bump(base,params.y*(height*relief+drift*relief*.75+grain*detail*.00052));
    rough=ice?.16+.13*(1.-height):.63+.12*drift-.32*smoothstep(.3,.48,grain)*detail;
    f0=ice?vec3(.052):vec3(.037);
}
`

export const aggregate = /* glsl */ `
uniform vec3 asphaltParams;
#ifdef ASPHALT_MAP
uniform sampler2D asphaltMap;
#endif
void roadSurface(bool paint,float drainage,inout vec3 n,inout vec3 diffuse,inout vec3 f0,inout float rough){
    vec2 p=P.xz;
    float footprint=length(fwidth(p));
    float chip=(noise(p*97.)-.5)*(1.-smoothstep(.012,.07,footprint));
    float grit=noise(p*27.)-.5;
    vec3 texel=vec3(.5+grit,.5+chip,.5+chip*.6);
#ifdef ASPHALT_MAP
    vec2 uv=p/asphaltParams.x;
    texel=texture(asphaltMap,uv).rgb;
    // A second, larger layer keeps the aggregate readable beyond the first mip levels.
    texel+=.47*(texture(asphaltMap,mat2(.31,.17,-.17,.31)*uv).rgb-.5);
#endif
    float pits=texel.r-.5;
    float patchiness=noise(p*.39)*.55+noise(p*1.6)*.28+noise(p*6.7)*.17;
    float fill=patchiness-.22*pits-.24*(texel.g-.5)+.12*grit;
    float water=(1.-drainage)*asphaltParams.z*smoothstep(.35,.65,fill);
    float aggregate=clamp(2.*texel.b+.48*pits+.42*chip+.29*grit,.18,1.9);
    diffuse=mat.rgb*aggregate*mix(.90,.38,water);
    rough=clamp(.27+.32*texel.g-.33*water,.075,.68);
    if(paint){
        float exposed=smoothstep(.16,.42,-pits+.18*grit+.18*chip);
        diffuse=mix(mat.rgb*(.64+.24*aggregate),vec3(.048)*aggregate,exposed);
        rough=min(.76,rough+.095);
    }
    f0=vec3(.038+.029*water);
    float relief=(pits*.0038+chip*.0012+grit*.0018)*mix(1.,.12,water);
    n=bump(normalize(N)*(gl_FrontFacing?1.:-1.),asphaltParams.y*(relief+.0008*noise(p*4.)));
}
`

export const film = /* glsl */ `
    if(kind==MAT_WETASPHALT){
        vec2 p=P.xz;
        float grain=(noise(p*84.)-.5)*(1.-smoothstep(.008,.045,length(fwidth(p))));
        float water=(1.-drainage)*smoothstep(.42,.68,noise(p*.56)*.72+noise(p*2.7)*.22+noise(p*12.)*.12);
        diffuse=mat.rgb*(.82+.6*grain+.16*noise(p*9.))*(1.-.44*water);
        rough=mix(.37,.085,water);
        f0=vec3(.055);
        n=bump(n,grain*.0015*(1.-water)+noise(p*5.)*.0009);
        reflection=1.;
        return;
    }
`
