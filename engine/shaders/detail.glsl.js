export default function detail(rules) {
  return /* glsl */ `
#ifdef OBJECT_DETAIL
in vec3 detailPosition;
void microSurface(vec2 strength,inout vec3 n,inout vec3 f0,inout float rough){
    // Fade features smaller than the pixel footprint instead of sparkling at a distance.
    float footprint=length(fwidth(detailPosition));
    vec3 grain=floor(detailPosition*440.);
    float fleck=hash(grain.xy+grain.z*vec2(17.,53.));
    float metal=strength.x*(1.-smoothstep(.001,.006,footprint))*smoothstep(.62,1.,fleck);
    f0=mix(f0,vec3(.78),metal);
    rough=mix(rough,.09,metal);

    // Cut randomly sized spherical caps through the surface in rest space.
    vec3 p=detailPosition*56.;
    vec3 cell=floor(p);
    vec2 key=cell.xy+cell.z*vec2(31.,71.);
    vec3 offset=fract(p)-.5;
    offset+=.25*(vec3(hash(key),hash(key+12.),hash(key+45.))-.5);
    float radius=.14+.23*hash(key+29.);
    float cap=max(0.,radius*radius-dot(offset,offset));
    float amount=strength.y*(1.-smoothstep(.003,.014,footprint));
    float coverage=smoothstep(0.,.025,cap)*amount;
    n=bump(n,amount*cap*.026);
    rough=mix(rough,.065,coverage);
    f0=mix(f0,vec3(.055),coverage);
}
#endif
void finishMaterial(vec2 uv, float kind, inout vec3 n, inout vec3 diffuse, inout vec3 f0, inout float rough, inout float reflection, inout bool coated,inout vec3 emitted){
    vec3 wear=vec3(0.);
    vec2 detail=vec2(0.);
    ${rules}
    baseFinish(uv,kind,n,diffuse,f0,rough,reflection,coated,wear.g,emitted);
    diffuse*=1.-.65*wear.r;
    reflection*=(1.-.78*wear.r)*(1.-.95*wear.g);
    rough=mix(rough,1.,wear.b);
#ifdef OBJECT_DETAIL
    if(any(greaterThan(detail,vec2(0.))))microSurface(detail,n,f0,rough);
#endif
}
`
}
