export default /* glsl */ `
void main(){
    if(pass==1 && P.y<-.074)discard;
    if(pass==2 && distance(P,environmentCenter)<environmentExclusion)discard;
    vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);
    vec3 v=normalize(cameraPosition-P);
    float kind=materialOf(materialCode);
    if(pass==0&&isOverview()&&!visibleThroughFloor(P))discard;
#ifdef CUSTOM_SURFACE
    vec3 shaded;
    if(shadeSurface(kind,P,n,v,mat.rgb,coord,shaded)){
        color=vec4(shaded,atlasUV.y< -1.5 ? 2. : 1.);
        return;
    }
#endif
#ifdef HAS_CUTOUT
    if(kind==MAT_CUTOUT){
        vec4 texel=texture(cutoutMap,coord);
        if(texel.a<.45)discard;
        vec3 ambient=indirectLight(P+n*.29,atlasUV)*mix(1.,.5+.5*n.y,hemisphere);
        float light=visible(P,n)*(.24+.62*abs(dot(n,sun)));
        color=vec4(mat.rgb*texel.rgb*(ambient+sunlight*light),1.);
        return;
    }
#endif
#ifdef SCENERY
    if(sceneryPart(sectionOf(materialCode))){
        color=vec4(sceneryLight(n,v,kind),1.);
        return;
    }
#endif
#ifdef FINISHES
    bool porcelain=kind==MAT_PORCELAIN;
    if(porcelain)kind=MAT_GLOSS;
    // FXC can lose the output binding if unlit both writes color and discards.
    if(kind==MAT_MESH&&fract(coord.y*18.)<.24&&fract(coord.x*76.)<.32)discard;
    if(unlit(kind,n))return;
#endif
    float baseKind=baseMaterial(kind);
    if(baseKind>5.5 && baseKind<6.5){
        float vein=1.-smoothstep(.0,.058,abs(coord.y-.5));
        float variation=.76+.35*noise(coord*15.)+.3*vein;
        vec3 gi=indirectLight(P+vec3(0,.2,0),vec2(-1.))+roomGlow(P);
        float light=visible(P,sun)*(.23+.67*abs(dot(n,sun)));
        vec3 leaf=mat.rgb*variation*(gi+sunlight*light+bulb/(.5+dot(core-P,core-P)));
        leaf+=.042*sunlight*light*pow(max(0.,dot(n,normalize(sun+v))),14.);
#ifdef WEATHER
        leaf=mix(leaf,skyTint*.67,conditions.z*exposureAt(P)*smoothstep(.0,.87,n.y));
        leaf=outdoorLight(leaf,v,n,.82);
#endif
        color=vec4(leaf,1.);
        return;
    }
    if(baseKind>3.5 && baseKind<5.5){
        if(baseKind>4.5){color=vec4(mat.rgb*(3.5+.84*sin(P.y*12.)),1.);return;}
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
    float isMetal=baseKind>1.5&&baseKind<3.5?1.:0.;
    bool wood=baseKind>6.5&&baseKind<7.5;
    bool enamel=baseKind>8.5&&baseKind<9.5;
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
    }else if(baseKind>7.5){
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
        rough=clamp(.73-.23*baseKind-.36*wet+grain,.14,.93);
        n=bump(n,grain*.00175+stain*.003-bevel*.62);
    }else{
        vec3 brass=texture(bronzeMap,uv*1.18).rgb;
        float corrosion=1.-smoothstep(-.03,.189,brass.r-brass.g);
        float oxide=clamp((1.-smoothstep(.12,.52,patina))*.56+corrosion,.0,1.)*(baseKind>2.5?.09:.94);
        diffuse=vec3(.032,.14,.117)*oxide;
        float mottling=clamp(.56+brass.r,.68,1.26);
        f0=mix(f0*mottling,vec3(.05,.093,.081),oxide);
        rough=clamp((baseKind>2.5?.227:.34)+oxide*.38+grain*.21+.24*(.49-brass.g),.17,.87);
        n=bump(n,grain*.00026+brass.g*.00044);
    }
#ifdef FINISHES
    float reflection=0.;
    vec3 emitted=vec3(0.);
    finishMaterial(uv,kind,n,diffuse,f0,rough,reflection,enamel,emitted);
    if(kind==MAT_STEEL)isMetal=1.;
    if(reflection>0.)wet=reflection;
#endif
#ifdef WEATHER
    weatherSurface(n,diffuse,f0,rough);
#endif
    vec3 gi=indirectLight(P+n*.29,atlasUV);
    gi*=mix(1.,.5+.5*n.y,hemisphere);
    gi+=(irradianceFill(P,n,pass==0&&isOverview())+roomGlow(P))*fillVisibility(P)+spillLight(P,n);
    float contact=contactVisibility(P,normalize(N));
    vec3 c=diffuse*gi*contact;
    c+=sunScale(P)*sunlight*visible(P,normalize(N))*brdf(n,v,sun,diffuse,f0,rough);
    c+=fixtureLight(P,n,v,diffuse,f0,rough)*mix(1.,contact,contactStrength);
#ifndef NO_ENVIRONMENT_REFLECTIONS
    if(pass!=2 && (isMetal>.5 || wet>.01 || wood || enamel)){
        vec3 ray=reflect(-v,n);
        vec3 env=textureLod(radiance,ray,rough*6.5).rgb;
#ifdef FINISHES
        if(kind==MAT_STEEL)env=brushedReflection(ray,rough,gi);
#ifdef SCATTER_HIGHLIGHTS
        if(reflection>0.){
            // The probe includes the world's custom cloud layers and skyline.
            float pool=1.-smoothstep(.08,.47,rough);
            env=textureLod(radiance,ray,rough*rough*13.).rgb*mix(.32,1.65,pool);
        }
#endif
#endif
#ifdef HAS_WATER
        if(pass==0 && isMetal<.5 && N.y>.995 && P.y<.25){
            float film=smoothstep(.27,.84,patina-stain);
            env=mix(env,wetReflection(P,v,n),film*.86);
        }
#endif
        c+=env*fresnel(f0,max(dot(n,v),.0))*(1.-rough*.63)*(wood?.61:enamel?.89:max(isMetal,wet*.6));
    }
#else
    // Broad ambient illumination keeps metal readable without capturing
    // or sampling a reflected image of the scene.
    c+=gi*f0*isMetal*.25;
#endif
#ifdef FINISHES
    c=finishLight(c+emitted,kind,v,n,rough,porcelain);
#endif
#ifdef WEATHER
    c=outdoorLight(c,v,n,rough);
#endif
    if(pass==1)c=mix(c,vec3(.085,.16,.2),1.-exp(-.008*distance(P,cameraPosition)));
    color=vec4(c,atlasUV.y< -1.5 ? 2. : 1.);
#ifdef FINISHES
    if(reflection>0.){
        color.rgb*=contact;
        // A negative alpha tags reflective pixels for the depth-based reflection pass.
#ifdef SCATTER_HIGHLIGHTS
        color.a=-mix(.11,.83,1.-smoothstep(.065,.5,rough))*reflection*contact;
#else
        color.a=-mix(.78,.28,smoothstep(.085,.37,rough))*reflection*contact;
#endif
    }
#endif
}
`
