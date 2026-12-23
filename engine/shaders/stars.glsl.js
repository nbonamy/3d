export default /* glsl */ `
// Stars, lunar terrain and the sun are evaluated at the native pixel scale.
// Stereographic star coordinates have neither a seam nor a pole singularity.
float turbulence(vec2 p){
    float f=0.,a=.52;
    for(int i=0;i<6;i++){
        f+=a*noise(p);
        p=mat2(1.68,1.19,-1.19,1.68)*p+13.68;
        a*=.49;
    }
    return f;
}
vec3 starLayer(vec2 p,float seed, float footprint) {
    vec2 id=floor(p);
    float u=hash(id+seed);
    float magnitude=pow(u,26.);
    vec2 d=fract(p)-.16-.68*vec2(hash(id+2.41),hash(id+12.68));
    float width=.00091+.0032*magnitude, blur=width+.15*footprint*footprint;
    float r=dot(d,d)/blur;
    vec3 tint=mix(vec3(.55,.771,1.2),vec3(1.24,.87,.62),pow(hash(id+7.),2.));
    float flicker=.95+.05*sin(91.*u+time*1.42);
    return tint*(exp(-r)+.061*exp(-.097*r))*magnitude*(width/blur)*flicker;
}
vec3 starlight(vec3 d,float footprint){
    float c=cos(starAngle), s=sin(starAngle);
    vec2 uv=mat2(c,s,-s,c)*d.xz/(1.+max(.0,d.y));
    vec2 p=mat2(.86,-.51,.51,.86)*uv;
    float lat=dot(vec3(.71,.97,.297),vec3(uv.x*(1.+d.y),d.y,uv.y*(1.+d.y)))-.08;
    float dust=turbulence(p*24.);
    float lane=lat+.18*(dust-.5);
    float band=exp(-43.*lane*lane);
    vec3 stars=starLayer(uv*72.,3.1,footprint*72.)+.54*starLayer(uv*155.,41.2,footprint*155.);
    vec3 nebulae=vec3(0.);
    if(band>.005){
        float filament=turbulence(p*62.+dust);
        float clumps=smoothstep(.17,.86,.56*dust+.44*filament);
        vec3 gas=mix(vec3(.039,.074,.157),vec3(.166,.132,.124),clumps*clumps);
        float split=1.-.89*exp(-924.*lane*lane)*smoothstep(.26,.67,dust);
        nebulae=gas*band*clumps*clumps*split;
        stars+=band*.42*starLayer(uv*309.,158.,footprint*309.);
    }
    return (stars*(.53+1.47*band)+nebulae)*smoothstep(.013,.23,d.y)*skyStyle.y;
}
float crater(vec2 p){
    vec2 cell=floor(p);
    vec2 local=fract(p)-.31-.38*vec2(hash(cell),hash(cell+9.2));
    float r=.072+pow(hash(cell+55.),3.)*.22;
    float dist=length(local)/r;
    return (.14-.28*smoothstep(.8,1.,dist))*exp(-21.*(dist-.92)*(dist-.92))*
      (local.x-.38*local.y)/r-.09*(1.-smoothstep(.73,.98,dist));
}
vec3 moonLight(vec3 d,float footprint){
    float radius=skyStyle.x;
    float dist=length(d-lunar);
    float r=dist/radius;
    vec3 halo=vec3(.064,.145,.34)*(exp(-dist*10.)+1.51*exp(-abs(dist-radius)*61.));
    if(r>1.+footprint/radius)return halo;
    vec3 right=normalize(cross(lunar,vec3(0.,1.,0.)));
    vec3 up=cross(right,lunar);
    vec2 uv=vec2(dot(d,right),dot(d,up))/radius;
    vec3 n=vec3(uv,sqrt(max(0.,1.-dot(uv,uv))));
    vec2 p=uv+n.z*vec2(.186,.105);
    float seas=turbulence(p*2.21+17.);
    float highlands=smoothstep(.395,.63,seas+.174*(turbulence(p*18.)-.5));
    float rock=.248+.46*highlands+.21*turbulence(p*51.);
    rock+=crater(p*4.45)+.52*crater(p*11.5)+.35*crater(p*26.);
    float ndl=dot(n,normalize(vec3(-.563,.22,.763)));
    vec3 surface=mix(vec3(.063,.113,.195),vec3(1.26,1.475,1.78)*rock,
        smoothstep(-.09,.23,ndl)*(.78+.22*max(ndl,0.)));
    float feather=.6*footprint;
    return mix(surface,halo,smoothstep(radius-feather,radius+feather,dist));
}
// Thin ice clouds drift above the lower cloud layer on the scene clock.
float cirrus(vec3 d){
    vec2 p=d.xz/(.12+max(0.,d.y))+vec2(.0042,.0016)*time;
    vec3 q=vec3(.056*p.x,.22*p.y,skyStyle.z+.34);
    vec4 s=cells(q+cells(q.yzx*.42).rgb*.17);
    float f=dot(s,vec4(.49,.25,.17,.09));
    f+=.17*(cells(5.8*q+.15*s.rgb).r-.5);
    return smoothstep(.48,.76,f)*smoothstep(.015,.25,d.y);
}
vec3 skyRadiance(vec3 d){
    vec4 field=skyField(d);
    float footprint=clamp(max(length(dFdx(d)),length(dFdy(d))),.0001,.018);
    float night=nightFraction();
    float overcast=smoothstep(.25,.97,skyWeather.x);
    float wisps=field.a>.005 && d.y>.015?cirrus(d)*(.27-.10*overcast):0.;
    vec3 direct,ambient;
    cloudLight(overcast,direct,ambient);
    field.rgb=mix(field.rgb,ambient+direct*.85,wisps*field.a);
    field.a*=1.-.64*wisps;
    vec3 light=vec3(0.);
    if(night>.0){
        float away=smoothstep(skyStyle.x,skyStyle.x*4.,length(d-lunar));
        light+=(starlight(d,footprint)*away+moonLight(d,footprint))*night;
    }
    if(solar.y>-.015){
        float r=length(d-solar);
        vec3 tint=mix(vec3(1.,.195,.036),vec3(1.,.898,.69),smoothstep(.0,.37,solar.y));
        float disc=1.-smoothstep(.008-footprint*.55,.008+footprint*.55,r);
        light+=tint*(26.*disc+2.6*exp(-44.*r)+.32*exp(-8.*r))*smoothstep(-.011,.048,solar.y);
    }
    return field.rgb+field.a*light;
}
`
