export default /* glsl */ `
uniform sampler2D sceneImage,fogImage;
uniform float shafts,frame,aoRotation,aoStrength;
float occlusion(vec3 p,vec3 n){
    vec2 size=vec2(textureSize(zBuffer,0));
    float theta=fract(hash(gl_FragCoord.xy)+frame*aoRotation)*6.283;
    vec2 off=vec2(cos(theta),sin(theta));
    float ao=0.;
    for(int i=0;i<12;i++){
        float r=(float(i)+1.)/12.;
        vec2 xy=st+off*r*vec2(size.y/size.x,1.)*.38/max(.5,-p.z);
        vec3 q=positionAt(xy)-p;
        float len=length(q);
        ao+=max(0.,(dot(n,q)-.009)/(len+.0001))*(1.-smoothstep(.05,.54,len));
        off=mat2(-.7374,.67549,-.67549,-.7374)*off;
    }
    return clamp(1.-ao*.158*aoStrength,.37,1.);
}
#ifdef SCREEN_REFLECTIONS
uniform mat4 sceneProjection;
uniform float reflectionDistance,reflectionRipple;
// Trace in view space against this frame's opaque depth. The material already
// reflects the environment, so misses and objects outside the view need no fill.
vec3 reflectedLight(vec3 p,vec3 n,vec3 base,float film){
    // Break up the reflection in world space so the grain stays on the surface.
    vec3 worldP=(toWorld*vec4(p,1.)).xyz;
    vec3 axis=abs(mat3(toWorld)*n);
    vec2 plane=axis.y>=max(axis.x,axis.z)?worldP.xz:(axis.x>axis.z?worldP.zy:worldP.xy);
    float rough=1.-smoothstep(.2,.82,film);
    vec2 ripple=vec2(noise(plane*23.),noise(plane*37.))-.5;
#ifdef SCATTER_HIGHLIGHTS
    float grains=noise(plane*92.)-.5;
    float slope=(.034+.21*rough)*reflectionRipple;
    vec2 tilt=vec2(ripple.x*.59,ripple.y+grains*.87)*slope;
    n=normalize(n+vec3(tilt,0.));
#else
    n=normalize(n+vec3(ripple.x,ripple.y,0.)*(.018+.12*rough)*reflectionRipple);
#endif
    vec3 incident=normalize(p);
    vec3 ray=reflect(incident,n);
    vec4 clip0=sceneProjection*vec4(p,1.);
    vec4 clipDir=sceneProjection*vec4(ray,0.);
    vec2 size=vec2(textureSize(sceneImage,0));
    float t=.055;
    for(int i=0;i<48 && t<reflectionDistance;i++){
        float prior=t;
        t=min(t*1.14+.055,reflectionDistance);
        vec4 clip=clip0+t*clipDir;
        if(clip.w<=clipRange.x)break;
        vec2 uv=clip.xy/clip.w*.5+.5;
        if(any(lessThan(uv,vec2(0.)))||any(greaterThanEqual(uv,vec2(1.))))break;
        float delta=clip.w-linearDepth(textureLod(zBuffer,uv,0.).r);
        if(delta<=.015)continue;
        // At grazing angles several steps can still land in the originating
        // surface texel. Keep marching until we actually reach a reflector.
        if(texelFetch(sceneImage,ivec2(uv*size),0).a<0.)continue;
        if(delta>t-prior+.38)break;
        for(int j=0;j<5;j++){
            float mid=(prior+t)*.5;
            clip=clip0+mid*clipDir;
            uv=clip.xy/clip.w*.5+.5;
            if(clip.w>linearDepth(textureLod(zBuffer,uv,0.).r))t=mid;
            else prior=mid;
        }
        clip=clip0+t*clipDir;
        uv=clip.xy/clip.w*.5+.5;
        vec4 hit=textureLod(sceneImage,uv,0.);
        if(hit.a<0.)break;
#ifdef SCATTER_HIGHLIGHTS
        // The rough film scatters bright sources across a long vertical lobe.
        // Jitter its sample positions on the surface, independent of frame time.
        vec2 streak=n.xy*(.018+.14*rough)*min(1.,t/max(1.,-p.z)*5.);
        vec3 highlights=vec3(0.);
        for(int k=-4;k<=4;k++){
            float stepY=(float(k)+grains)*.25;
            vec3 tap=textureLod(sceneImage,uv+streak*stepY,0.).rgb;
            highlights+=max(tap-.85,vec3(0.))*(1.-abs(stepY)*.75);
        }
#endif
        vec2 edge=min(uv,1.-uv);
        float fade=smoothstep(0.,.065,min(edge.x,edge.y))*(1.-smoothstep(8./23.,1.,t/reflectionDistance));
        // Stretch highlights along the projected surface normal on rough patches.
        vec2 spread=n.xy*(.008+.06*rough)*min(1.,reflectionRipple)*min(1.,t/max(1.,-p.z)*4.);
        vec3 light=hit.rgb*.4;
        for(int k=1;k<=3;k++){
            vec2 offset=spread*(float(k)/3.);
            light+=.1*(textureLod(sceneImage,uv+offset,0.).rgb+textureLod(sceneImage,uv-offset,0.).rgb);
        }
#ifdef SCATTER_HIGHLIGHTS
        light+=highlights*(.08+.24*rough);
#endif
        float grazing=pow(1.-clamp(abs(dot(incident,n)),0.,1.),5.);
        return mix(base,light,mix(film,sqrt(film),grazing)*fade);
    }
    return base;
}
#endif
#if defined(REDUCED_AO) || defined(REDUCED_REFLECTIONS)
uniform sampler2D aoImage,reflectionImage;
// The fourth component stores eye depth, or zero for a missing reflection.
// Weight the four neighboring texels before interpolation to reject edges.
vec3 upsample(sampler2D image,float z,vec3 fallback){
    vec2 grid=st*vec2(textureSize(image,0))-.5;
    ivec2 extent=textureSize(image,0)-1;
    vec2 f=fract(grid);
    vec3 sum=vec3(0.);
    float total=0.;
    for(int y=0;y<2;y++)for(int x=0;x<2;x++){
        ivec2 at=clamp(ivec2(floor(grid))+ivec2(x,y),ivec2(0),extent);
        vec4 tap=texelFetch(image,at,0);
        vec2 weights=mix(1.-f,f,vec2(x,y));
        float w=weights.x*weights.y*(1.-smoothstep(.0,.08+.04*z,abs(tap.a-z)));
        if(tap.a>0.){sum+=tap.rgb*w;total+=w;}
    }
    return total>.0001?sum/total:fallback;
}
#endif
void main(){
    float z=texture(zBuffer,st).r;
    vec3 p=viewPosition(st,viewDepth(z));
    // Derivatives must be taken before diverging at a skyline.
    vec3 n=normalize(cross(dFdx(p),dFdy(p)));
#ifdef AO_PASS
    float ao=z<1.?occlusion(p,n):1.;
    color=vec4(ao,0.,0.,-p.z);
#elif defined(REFLECTION_PASS)
    ivec2 at=ivec2(st*vec2(textureSize(sceneImage,0)));
    vec4 image=texelFetch(sceneImage,at,0);
    color=vec4(0.);
    if(image.a<0. && -p.z<max(60.,reflectionDistance*2.))
        color=vec4(reflectedLight(p,n,image.rgb,-image.a)-image.rgb,-p.z);
#else
    vec4 image=texture(sceneImage,st);
    vec3 surface=image.rgb;
#ifdef SCREEN_REFLECTIONS
    if(image.a<0. && -p.z<max(60.,reflectionDistance*2.)){
#ifdef REDUCED_REFLECTIONS
        surface+=upsample(reflectionImage,-p.z,vec3(0.));
#else
        surface=reflectedLight(p,n,surface,-image.a);
#endif
    }
#endif
    if(z<1.){
        if(aoStrength>0.){
#ifdef REDUCED_AO
            surface*=upsample(aoImage,-p.z,vec3(1.)).r;
#else
            surface*=occlusion(p,n);
#endif
        }
        surface=distanceHaze(surface,p);
    }
#ifdef NO_VOLUME
    color=vec4(surface,-p.z);
#else
    if(shafts==0.||fogDensity<=0.){
        color=vec4(surface,-p.z);
        return;
    }
    float dist=min(fogRange,length(p));
    vec2 inv=1./vec2(textureSize(fogImage,0));
    vec3 fog=vec3(0.);float norm=0.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
        vec2 delta=vec2(x,y);
        vec4 tap=texture(fogImage,st+delta*inv);
        float w=exp(-abs(tap.w-dist)*1.7-.57*dot(delta,delta));
        norm+=w;fog+=tap.rgb*w;
    }
    fog=norm>.00001?fog/norm:texture(fogImage,st).rgb;
    float path=fogInterval(toWorld[3].xyz,normalize(mat3(toWorld)*p),dist).y;
    color=vec4(surface*exp(-path*.018*shafts*fogDensity)+fog*shafts,-p.z);
#endif
#endif
}
`
