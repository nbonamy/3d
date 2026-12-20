export default /* glsl */ `
uniform sampler2D sceneImage,fogImage;
uniform float shafts,frame,aoRotation,aoStrength;
float occlusion(vec3 p){
    vec3 n=normalize(cross(dFdx(p),dFdy(p)));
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
uniform vec3 haze;
uniform float hazeDensity,sunGlow;
#ifdef SCREEN_REFLECTIONS
uniform mat4 sceneProjection;
uniform float reflectionDistance,reflectionRipple;
vec2 projectUV(vec3 p){
    vec4 clip=sceneProjection*vec4(p,1.);
    return clip.xy/clip.w*.5+.5;
}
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
    vec3 ray=reflect(normalize(p),n);
    float t=.055;
    for(int i=0;i<48 && t<reflectionDistance;i++){
        float prior=t;
        t=min(t*1.14+.055,reflectionDistance);
        vec3 q=p+ray*t;
        if(q.z>=-clipRange.x)break;
        vec2 uv=projectUV(q);
        if(any(lessThan(uv,vec2(0.)))||any(greaterThanEqual(uv,vec2(1.))))break;
        float delta=-q.z-linearDepth(textureLod(zBuffer,uv,0.).r);
        if(delta<=.015)continue;
        // At grazing angles several steps can still land in the originating
        // surface texel. Keep marching until we actually reach a reflector.
        if(texelFetch(sceneImage,ivec2(uv*vec2(textureSize(sceneImage,0))),0).a<0.)continue;
        if(delta>t-prior+.38)break;
        for(int j=0;j<5;j++){
            float mid=(prior+t)*.5;
            q=p+ray*mid;
            uv=projectUV(q);
            if(-q.z>linearDepth(textureLod(zBuffer,uv,0.).r))t=mid;
            else prior=mid;
        }
        uv=projectUV(p+ray*t);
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
        float grazing=pow(1.-clamp(abs(dot(normalize(p),n)),0.,1.),5.);
        return mix(base,light,mix(film,sqrt(film),grazing)*fade);
    }
    return base;
}
#endif
void main(){
    vec3 p=positionAt(st);
    vec4 image=texture(sceneImage,st);
    vec3 surface=image.rgb;
#ifdef SCREEN_REFLECTIONS
    vec3 n=normalize(cross(dFdx(p),dFdy(p)));
    if(image.a<0. && -p.z<max(60.,reflectionDistance*2.))surface=reflectedLight(p,n,surface,-image.a);
#endif
    float ao=aoStrength>0.?occlusion(p):1.;
    if(texture(zBuffer,st).r<1.){
        vec3 air=haze;
        if(sunGlow>0.){
            // Normalized forward lobe, with the same extinction as the background haze.
            float mu=dot(mat3(toWorld)*normalize(p),sun);
            float phase=1./(1.+8.*max(0.,1.-mu));
            air+=sunlight*sunGlow*phase*phase;
        }
        surface=mix(air,surface*ao,exp(-length(p)*hazeDensity));
    }
    if(shafts==0.){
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
}
`
