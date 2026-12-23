export default function emission({ types = {}, leds = [] }) {
  return /* glsl */ `
bool unlit(float kind,vec3 n){
${types.led != null || leds.length ? `float power;
if(ledPower(kind,power)){color=vec4(mat.rgb*power,atlasUV.y< -1.5 ? 2. : 1.);return true;}` : ''}
${types.mirror != null ? `if(kind==MAT_MIRROR&&pass==0&&seesMirror(P)){
    vec3 reflected=texture(planarImage,vec2(1.-coord.x,coord.y)).rgb;
    color=vec4(reflected*vec3(.889,.927,.916)+skyTint*.007,1.);
    return true;
}` : ''}
${types.sheer != null ? `if(kind==MAT_SHEER){
    float weave=noise(P.yz*280.)*.02;
    float fold=.49+.29*abs(n.x)+.095*sin(PI*coord.x*20.);
    vec3 muslin=vec3(.97,1.,1.06)*fold;
    vec3 through=skyTint*1.11+horizon*.18;
    if(conditions.y>.0){
        float trail=noise(vec2(P.z*119.,P.y*2.1+weatherTime*.85));
        through*=.90+.17*smoothstep(.64,.86,trail);
    }
    color=vec4(muslin*((through+weave*skyTint)*(.49+.51*smoothstep(.28,1.65,P.y))+roomGlow(P)*3.),1.);
    return true;
}` : ''}
${types.luminaire != null ? `if(kind==MAT_LUMINAIRE){
    if(mat.g>mat.r*1.4){color=vec4(mat.rgb*1.6,1.);return true;}
    float on=switchAt(P);
    vec3 fixture=mat.rgb*(.33*skyTint+roomGlow(P));
    vec3 emission=litEmission(P);
    color=vec4(mix(fixture,emission,on),1.);
    return true;
}` : ''}
return false;
}
`
}
