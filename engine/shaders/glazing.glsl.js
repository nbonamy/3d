export default function glazing({ types = {}, accents, glazing }) {
  const finishes = ['gloss', 'hardwood', 'quartz', 'screen', 'glass']
    .filter((name) => types[name] != null || (name === 'gloss' && types.porcelain != null))
    .map((name) => 'kind==MAT_' + name.toUpperCase())
  return /* glsl */ `
vec3 finishLight(vec3 c,float kind,vec3 v,vec3 n,float rough,bool porcelain){
    ${finishes.length ? `if(pass!=2 && (${finishes.join('||')})){
      float glaze=pane(v,n,rough);
      float falloff=pow(max(0.,1.-abs(dot(n,v))),3.);
      float strength=kind==MAT_HARDWOOD?.155+.42*falloff:(kind==MAT_SCREEN?.053:.13);
      c+=skyTint*vec3(.834,.845,.792)*glaze*strength;
    }` : ''}
    ${types.screen != null ? 'if(kind==MAT_SCREEN)c+=(vec3(.006,.008,.010)+.012*max(0.,v.y))*(skyTint+roomGlow(P));' : ''}
    ${types.mesh != null ? 'if(kind==MAT_MESH)c+=switchAt(P)*vec3(.214,.109,.045)*(1.-.66*abs(2.*coord.y-1.));' : ''}
    ${types.porcelain != null ? 'if(porcelain)c*=.91+.09*smoothstep(0.,.27,coord.y)-.74*smoothstep(.59,.86,coord.y);' : ''}
    ${accents?.length ? 'c+=localAccent(kind,P);' : ''}
    ${glazing?.length ? 'if(pass!=2)c=throughGlass(c,v);' : ''}
    return c;
}
`
}
