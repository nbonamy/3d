export default /* glsl */ `
in vec3 P;
uniform sampler2D mirror,mirrorDepth;
uniform mat4 mirrorMatrix;
out vec4 color;
float wave(vec2 p){
    vec2 drift=vec2(.077,-.035)*time;
    return .52*noise(p*vec2(1.7,3.2)+drift)+.24*noise(p*vec2(3.,8.)-drift*1.43)
      +.088*noise(p*vec2(8.,19.)+drift*2.1);
}
// Integrate the derivative of the cubic interpolation across the sample
// footprint. The two axes share the same four corner hashes. At a lattice
// seam only the component crossing into the adjacent cell needs another tap.
vec2 slopeAt(vec2 p,vec2 span){
    vec2 i=floor(p),f=fract(p),w=f*f*(3.-2.*f);
    float a=hash(i),b=hash(i+vec2(1,0)),c=hash(i+vec2(0,1)),d=hash(i+1.);
    vec2 lo=vec2(mix(a,c,w.y),mix(a,b,w.x));
    vec2 hi=vec2(mix(b,d,w.y),mix(c,d,w.x));
    vec2 slope=(hi-lo)*(smoothstep(0.,1.,f+span)-smoothstep(0.,1.,f-span));
    if(f.x<span.x)slope.x+=lo.x-noise(p-vec2(span.x,0.));
    else if(f.x>1.-span.x)slope.x+=noise(p+vec2(span.x,0.))-hi.x;
    if(f.y<span.y)slope.y+=lo.y-noise(p-vec2(0.,span.y));
    else if(f.y>1.-span.y)slope.y+=noise(p+vec2(0.,span.y))-hi.y;
    return slope;
}
void main(){
    vec3 v=normalize(cameraPosition-P);
    vec2 drift=vec2(.077,-.035)*time;
    vec2 a=vec2(1.7,3.2),b=vec2(3.,8.),fine=vec2(8.,19.);
    vec2 slope=.52*slopeAt(P.xz*a+drift,.012*a)+.24*slopeAt(P.xz*b-1.43*drift,.012*b)
              +.088*slopeAt(P.xz*fine+2.1*drift,.012*fine);
    // Use the physical slope of the same heightfield that displaces the mesh.
    vec2 cell=vec2(poolBounds.z/float(textureSize(rippleMap,0).x),0.);
    vec4 taps=vec4(surface(P.xz+cell.xy),surface(P.xz-cell.xy),
                   surface(P.xz+cell.yx),surface(P.xz-cell.yx));
    vec2 gradient=(taps.xz-taps.yw)/(2.*cell.x);
    float curvature=(4.*surface(P.xz)-dot(taps,vec4(1.)))/(cell.x*cell.x);
    slope=slope*.205+gradient;
    vec3 n=normalize(vec3(-slope.x,1.,-slope.y));
    vec3 R=reflect(-v,n);
    vec4 q=mirrorMatrix*vec4(P.x,0.,P.z,1.);
    vec2 uv=q.xy/q.w*.5+.5;
    // Bend the reflected ray at the crest. Nearby reflections shift less
    // than the far wall at the same slope.
    float depth=texture(mirrorDepth,uv).r;
    float z=linearDepth(depth);
    vec3 offset=R-reflect(-v,vec3(0.,1.,0.));
    vec4 bent=q+(mirrorMatrix*vec4(offset,0.))*q.w*clamp(1.-q.w/z,.14,.72);
    vec2 shift=bent.xy/bent.w*.5+.5-uv;
    shift*=smoothstep(0.,.09,min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)));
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
    // Refraction compresses light onto the shallow bed under convex waves.
    through*=clamp(1.+.28*curvature,.40,2.6);
    vec3 c=mix(through,reflection,f);
    c+=sunlight*pow(max(0.,dot(R,sun)),520.)*light*6.;
    // Light gathered along the sun-facing lip, broken up by capillary waves.
    float ridge=max(0.,-dot(gradient,normalize(sun.xz)));
    float tilt=length(gradient);
    float sheen=(.20*tilt+.80*ridge)*(.55+.45*f);
    c+=vec3(.59,.84,.94)*sheen;
    c+=vec3(1.,.79,.47)*smoothstep(.026,.093,ridge+.17*tilt)*(.028+.14*light);
    color=vec4(c,1.);
}
`
