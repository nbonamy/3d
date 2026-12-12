in vec3 P,N,localP,localN;
in vec4 mat;
in vec2 atlasUV,dimensions,coord;
uniform sampler2D stoneMap, bronzeMap, lightmap;
uniform samplerCube radiance;
uniform sampler2D mirror,mirrorDepth;
uniform mat4 mirrorMatrix;
uniform int pass;
uniform vec3 environmentCenter;
uniform float environmentExclusion;
#if LAMP_COUNT > 0
uniform vec3 lamps[LAMP_COUNT], lampColor;
uniform vec2 lampRange;
#endif
out vec4 color;

vec3 fresnel(vec3 f0,float cosine){
    return f0+(1.-f0)*pow(clamp(1.-cosine,0.,1.),5.);
}
// Isotropic GGX with correlated Smith visibility. Light units are irradiance/pi.
vec3 brdf(vec3 n,vec3 v,vec3 l,vec3 diffuse,vec3 f0,float rough){
    vec3 h=normalize(v+l);
    float nl=max(0.,dot(n,l)), nv=max(.001,dot(n,v)), nh=max(0.,dot(n,h));
    float a2=pow(rough,4.);
    float q=nh*nh*(a2-1.)+1.;
    float D=a2/max(1e-7,q*q);
    float vis=.5/max(.0001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
    vec3 f=fresnel(f0,max(0.,dot(v,h)));
    return (diffuse*(1.-f)+D*vis*f)*nl;
}
vec3 bump(vec3 n,float height){
    vec3 a=dFdx(P),b=dFdy(P),x=cross(b,n),y=cross(n,a);
    float det=dot(a,x);
    vec3 grad=(x*dFdx(height)+y*dFdy(height))*sign(det);
    return normalize(n-grad/max(abs(det),1.e-9));
}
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
    float z=.075*85./(85.-depth*(85.-.075));
    float cameraZ=(mirrorMatrix*vec4(p,1.)).w;
    float farZ=(mirrorMatrix*vec4(dir,0.)).w;
    float d=clamp((z-cameraZ)/max(.12,farZ),.1,35.);
    hit=mirrorMatrix*vec4(p+dir*d,1.);
    xy=hit.xy/hit.w*.5+.5+n.xz*.049;
    vec2 o=vec2(.0018,.0031);
    return .25*(texture(mirror,xy+o).rgb+texture(mirror,xy-o).rgb+
                texture(mirror,xy+vec2(o.x,-o.y)).rgb+texture(mirror,xy+vec2(-o.x,o.y)).rgb);
}
void main(){
    if(pass==1 && P.y<-.074)discard;
    if(pass==2 && distance(P,environmentCenter)<environmentExclusion)discard;
    vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);
    vec3 v=normalize(cameraPosition-P);
    float kind=mat.w;
    if(kind>5.5 && kind<6.5){
        float vein=1.-smoothstep(.0,.058,abs(coord.y-.5));
        float variation=.76+.35*noise(coord*15.)+.3*vein;
        vec3 gi=decodeGI(probe(P+vec3(0,.2,0)));
        float light=visible(P,sun)*(.23+.67*abs(dot(n,sun)));
        vec3 leaf=mat.rgb*variation*(gi+sunlight*light+bulb/(.5+dot(core-P,core-P)));
        leaf+=.042*sunlight*light*pow(max(0.,dot(n,normalize(sun+v))),14.);
        color=vec4(leaf,1.);
        return;
    }
    if(kind>3.5 && kind<5.5){
        if(kind>4.5){color=vec4(mat.rgb*(3.5+.84*sin(P.y*12.)),1.);return;}
        vec3 p=(P-core);
        vec3 uvw=p*7.1;
        float slow=time*.073;
        vec3 flow=vec3(plasma(uvw+slow),plasma(uvw.yxz-slow),plasma(uvw.xzy+slow));
        uvw+=flow*1.65;
        float fire=.49*plasma(uvw-slow)+.25*plasma(uvw*3.1+slow)
                    +.16*plasma(uvw*7.7)+.10*plasma(uvw*19.7-slow);
        float limb=pow(1.-max(0.,dot(n,v)),2.);
        color=vec4(mix(vec3(1.32,.118,.009),vec3(9.4,3.62,.69),smoothstep(.27,.699,fire))+limb*vec3(15.,7.,2.5),1.);
        return;
    }
    vec3 axis=abs(normalize(localN));
    vec2 uv=axis.y>.65?localP.xz:axis.z>axis.x?localP.xy:localP.zy;
    vec3 sampleA=texture(stoneMap,uv*.49).rgb;
    float grain=sampleA.g-.765;
    float stain=texture(stoneMap,uv*.135+vec2(.2,.35)).g-.765;
    float patina=noise(uv*3.1)+noise(uv*18.)*.18+stain;
#ifdef HAS_WATER
    float wet=1.-smoothstep(.05,max(.11,.51+stain),P.y);
#else
    float wet=0.;
#endif
    float isMetal=kind>1.5&&kind<3.5?1.:0.;
    bool wood=kind>6.5&&kind<7.5;
    bool enamel=kind>8.5;
    vec3 diffuse=mat.rgb*(1.-isMetal);
    vec3 f0=mix(vec3(.038),mat.rgb,isMetal);
    float rough=.71;
    vec2 dist=min(coord,1.-coord)*dimensions;
    float edgeDist=min(dist.x,dist.y);
    float bevel=dimensions.x>0.?max(0.,.025+grain*.024-edgeDist):0.;
    if(wood){
        // Undulating growth rings and fine pores under a polished finish.
        vec2 board=axis.y>.65?uv:uv.yx;
        float ring=board.y*29.+noise(board*vec2(.67,4.2))*1.5+.23*noise(board*vec2(1.1,15.));
        float grainLine=pow(.5+.5*sin(6.283*ring),4.);
        float pore=noise(board*vec2(9.,315.));
        float figure=noise(board*vec2(1.35,21.))-.5;
        diffuse*=.91+.38*figure+.32*pore-.25*grainLine+.55*grain;
        rough=clamp(.39+.12*figure+.07*grainLine+.21*grain,.2,.67);
        n=bump(n,figure*.00073-grainLine*.000061+grain*.00052-bevel*.25);
    }else if(enamel){
        float wear=noise(uv*52.);
        diffuse*=.92+grain*.21+wear*.135;
        f0=vec3(.058,.06,.061);
        rough=.212+wear*.047+.18*grain;
        n=bump(n,grain*.000083+stain*.00024);
    }else if(kind>7.5){
        diffuse*=.96+.4*grain+.18*stain;
        rough=.79;
        n=bump(n,grain*.00034);
    }else if(isMetal<.5){
        diffuse*=clamp(1.+grain*1.58+stain*.89,.17,1.56);
        diffuse*=mix(.85,1.1,patina)*(1.-wet*.49);
#ifdef HAS_WATER
        if(axis.y<.5){
            float runs=texture(stoneMap,uv*vec2(1.11,.088)).r;
            float moss=(1.-smoothstep(.09,.78+patina*1.15,P.y))*(1.-smoothstep(.61,.89,runs));
            diffuse*=mix(vec3(.82+.21*runs),vec3(.36,.584,.338),moss);
        }
#endif
        rough=clamp(.73-.23*kind-.36*wet+grain,.14,.93);
        n=bump(n,grain*.00175+stain*.003-bevel*.62);
    }else{
        vec3 brass=texture(bronzeMap,uv*1.18).rgb;
        float corrosion=1.-smoothstep(-.03,.189,brass.r-brass.g);
        float oxide=clamp((1.-smoothstep(.12,.52,patina))*.56+corrosion,.0,1.)*(kind>2.5?.09:.94);
        diffuse=vec3(.032,.14,.117)*oxide;
        float mottling=clamp(.56+brass.r,.68,1.26);
        f0=mix(f0*mottling,vec3(.05,.093,.081),oxide);
        rough=clamp((kind>2.5?.227:.34)+oxide*.38+grain*.21+.24*(.49-brass.g),.17,.87);
        n=bump(n,grain*.00026+brass.g*.00044);
    }
    vec3 gi=atlasUV.x<0.?decodeGI(probe(P+n*.29)):decodeGI(texture(lightmap,atlasUV));
    vec3 c=diffuse*gi;
    c+=sunlight*visible(P,normalize(N))*brdf(n,v,sun,diffuse,f0,rough);
    vec3 light=core-P;
    float d2=dot(light,light);
    c+=bulb/(.36+d2)*brdf(n,v,normalize(light),diffuse,f0,max(rough,.52));
#if LAMP_COUNT > 0
    for(int i=0;i<LAMP_COUNT;i++){
        vec3 l=lamps[i]-P;
        float dist2=dot(l,l);
        if(dist2<lampRange.y){
            float falloff=(1.-smoothstep(lampRange.x,lampRange.y,dist2))/(dist2+.08);
            c+=lampColor*falloff*brdf(n,v,normalize(l),diffuse,f0,max(rough,.48));
        }
    }
#endif
    if(pass!=2 && (isMetal>.5 || wet>.01 || wood || enamel)){
        vec3 env=textureLod(radiance,reflect(-v,n),rough*6.5).rgb;
#ifdef HAS_WATER
        if(pass==0 && isMetal<.5 && N.y>.995 && P.y<.25){
            float film=smoothstep(.27,.84,patina-stain);
            env=mix(env,wetReflection(P,v,n),film*.86);
        }
#endif
        c+=env*fresnel(f0,max(dot(n,v),.0))*(1.-rough*.63)*(wood?.61:enamel?.89:max(isMetal,wet*.6));
    }
    if(pass==1)c=mix(c,vec3(.085,.16,.2),1.-exp(-.008*distance(P,cameraPosition)));
    color=vec4(c,1.);
}
