export default /* glsl */ `
vec3 finishLight(vec3 c,float kind,vec3 v,vec3 n,float rough,bool porcelain){
    if(pass!=2 && (kind==MAT_GLOSS||kind==MAT_HARDWOOD||kind==MAT_QUARTZ||kind==MAT_SCREEN||kind==MAT_GLASS)){
      float glaze=pane(v,n,rough);
      float falloff=pow(max(0.,1.-abs(dot(n,v))),3.);
      float strength=kind==MAT_HARDWOOD?.155+.42*falloff:(kind==MAT_SCREEN?.053:.13);
      c+=skyTint*vec3(.834,.845,.792)*glaze*strength;
    }
    if(kind==MAT_SCREEN)c+=(vec3(.006,.008,.010)+.012*max(0.,v.y))*(skyTint+roomGlow(P));
    if(kind==MAT_MESH)c+=switchAt(P)*vec3(.214,.109,.045)*(1.-.66*abs(2.*coord.y-1.));
    if(porcelain)c*=.91+.09*smoothstep(0.,.27,coord.y)-.74*smoothstep(.59,.86,coord.y);
    c+=localAccent(kind,P);
    if(pass!=2)c=throughGlass(c,v);
    return c;
}
`
