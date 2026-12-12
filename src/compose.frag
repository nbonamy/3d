vec3 atmosphere(vec3 dir){
    // Distant hazy ridges break up the strips of sky beyond the galleries.
    float elevation=dir.y;
    float angle=atan(dir.x,-dir.z);
    float width=max(fwidth(elevation)*1.5,.0015);
    float haze=pow(max(0.,dot(dir,sun)),5.);
    vec3 sky=mix(vec3(1.68,2.34,2.62),vec3(.34,.75,1.44),smoothstep(.15,.74,elevation));
    for(int i=0;i<3;i++){
        vec2 p=vec2(angle*6.,float(i)*8.11);
        float height=.235-.083*float(i)+.16*noise(p)+.051*noise(4.*p)+.018*noise(17.*p)+.01*noise(63.*p);
        vec3 ridge=mix(vec3(.49,.81,1.04),vec3(.066,.18,.228),.39*float(i));
        sky=mix(ridge,sky,smoothstep(height-width,height+width,elevation));
    }
    return sky+vec3(5.,3.1,1.6)*haze;
}
uniform sampler2D sceneImage,fogImage;
uniform float shafts;
float occlusion(vec3 p){
    vec3 n=normalize(cross(dFdx(p),dFdy(p)));
    vec2 size=vec2(textureSize(zBuffer,0));
    float theta=hash(gl_FragCoord.xy)*6.283;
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
    return clamp(1.-ao*.158,.37,1.);
}
void main(){
    vec3 p=positionAt(st);
    float dist=min(33.,length(p));
    vec3 ray=normalize(mat3(toWorld)*p);
    vec3 surface=texture(sceneImage,st).rgb*occlusion(p);
    if(texture(zBuffer,st).r>=.999999)surface=atmosphere(ray);
    vec2 inv=1./vec2(textureSize(fogImage,0));
    vec3 fog=vec3(0.);float norm=0.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
        vec2 delta=vec2(x,y);
        vec4 tap=texture(fogImage,st+delta*inv);
        float w=exp(-abs(tap.w-dist)*1.7-.57*dot(delta,delta));
        norm+=w;fog+=tap.rgb*w;
    }
    fog=norm>.00001?fog/norm:texture(fogImage,st).rgb;
    color=vec4(surface*exp(-dist*.018*shafts)+fog*shafts,1.);
}
