export default /* glsl */ `
float ripples(vec2 p){
    vec2 cell=floor(p);
    float s=hash(cell);
    float age=fract(weatherTime*1.64+s);
    vec2 center=.5+.34*(vec2(hash(cell+.172),hash(cell+31.))-.5);
    float r=length(fract(p)-center);
    float wave=r-age*.32;
    return sin(150.*wave)*exp(-wave*wave*460.)*(1.-age)*smoothstep(.0,.12,age);
}
void weatherSurface(inout vec3 n,inout vec3 diffuse,inout vec3 f0,inout float rough){
    float up=smoothstep(.27,.93,n.y)*exposureAt(P);
    float snow=conditions.z*up;
    float rain=conditions.y*exposureAt(P);
    if(snow>.0){
        float crystals=noise(P.xz*218.);
        float drift=noise(P.xz*3.7);
        float weight=clamp(snow*(.865+.31*drift),0.,1.);
        diffuse=mix(diffuse,vec3(.77,.841,.937)*(.82+.23*drift+.13*crystals),weight);
        rough=mix(rough,.93,weight);
        f0=mix(f0,vec3(.03),weight);
    }
    if(rain>.0){
        float puddles=smoothstep(.32,.77,noise(1.7*P.xz+.11));
        diffuse*=1.-rain*(.23+.28*up+.21*puddles*up);
        rough=mix(rough,.173,rain*up*(.52+.48*puddles));
        if(up>.6&&P.y<rippleCeiling){
            float drop=ripples(P.xz*3.1)+ripples(P.xz*5.9+3.4)*.58;
            n=bump(n,.00052*drop+.0008*noise(P.xz*28.));
        }
    }
}
vec3 outdoorLight(vec3 c,vec3 v,vec3 n,float roughness){
    float outdoor=exposureAt(P);
    if(outdoor<=0.)return c;
    float wet=conditions.y*outdoor*max(n.y,0.);
    vec3 r=reflect(-v,n);
    // Approximate the sky occluded by the perimeter walls.
    float fres=pow(clamp(1.-dot(n,v),0.,1.),3.);
    float sky=smoothstep(.07,.6,r.y);
    vec3 reflected=skyField(r).rgb*.67;
    c+=wet*(.068+.47*fres)*reflected*(.16+.84*sky)*(.82-.53*roughness);
    float path=length(P-cameraPosition)*outdoor;
    float air=.14*conditions.w+.006*conditions.y+.01*conditions.z;
    if(isOverview())path=2.*outdoor;
    vec3 veil=mix(vec3(.019,.033,.065),vec3(.66,.761,.85),dayLight);
    return mix(c,veil,1.-exp(-air*path));
}
`
