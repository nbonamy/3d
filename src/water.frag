in vec3 P;
uniform sampler2D mirror;
uniform mat4 mirrorMatrix;
out vec4 color;
float wave(vec2 p){
    vec2 drift=vec2(.077,-.035)*time;
    float r=length(p);
    return .52*noise(p*vec2(1.7,3.2)+drift)+.24*noise(p*vec2(3.,8.)-drift*1.43)
      +.088*noise(p*vec2(8.,19.)+drift*2.1)+.093*sin(r*11.-time*1.15+noise(p*1.7));
}
void main(){
    vec3 v=normalize(cameraPosition-P);
    vec2 e=vec2(.012,0);
    vec2 slope=vec2(wave(P.xz+e.xy)-wave(P.xz-e.xy),wave(P.xz+e.yx)-wave(P.xz-e.yx));
    vec3 n=normalize(vec3(-slope.x*.52,1.,-slope.y*.52));
    vec4 q=mirrorMatrix*vec4(P,1.);
    vec2 uv=q.xy/q.w*.5+.5;
    vec2 shift=vec2((n.z*v.x-n.x*v.z)*.146,(n.x*v.x+n.z*v.z)*.35);
    shift*=smoothstep(0.,.05,min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)));
    vec3 reflection=texture(mirror,clamp(uv+shift,.001,.999)).rgb;
    float f=.104+.86*pow(1.-clamp(dot(n,v),0.,1.),4.2);
    vec3 through=vec3(.006,.064,.068)*(.21+decodeGI(probe(P+vec3(0,.39,0))));
    float light=visible(P,n);
    if(light>.0){
        vec2 floorPt=(P+.16*refract(-v,n,.75)).xz;
        float caustic=wave(floorPt*1.3)+wave(floorPt.yx*2.)*.47;
        float focus=pow(max(0.,1.-abs(caustic-.657)),23.);
        through+=vec3(.005,.036,.041)*sunlight*light*(.38+.67*focus);
    }
    vec3 R=reflect(-v,n);
    vec3 c=mix(through,reflection,f);
    c+=sunlight*pow(max(0.,dot(R,sun)),520.)*light*6.;
    color=vec4(c,1.);
}
