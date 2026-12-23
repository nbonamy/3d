export default /* glsl */ `
uniform float frame;
uniform vec3 eye;
uniform int steps;
void main(){
    vec3 ray=mat3(toWorld)*positionAt(st);
    float d=min(fogRange,length(ray));
    ray=normalize(ray);
    vec2 segment=fogInterval(eye,ray,d);
    if(segment.y<=.0001){color=vec4(0.,0.,0.,d);return;}
    int count=steps;
#ifdef ADAPTIVE_VOLUME
    float fraction=segment.y/max(.0001,min(fogRange,length(gridHi-gridLo)));
    count=int(ceil(float(steps)*clamp(fraction,.25,1.)));
#endif
    float spacing=segment.y/float(count),jitter=fract(hash(gl_FragCoord.xy)+frame*.61803398875);
    float sunCos=dot(ray,sun);
    float phase=.36+.11/pow(max(.05,1.3-1.1*sunCos),1.5);
    vec3 scatter=vec3(0.);
    float start=segment.x+jitter*spacing;
    vec3 p=eye+ray*start,stepP=ray*spacing,delta=core-p;
    vec3 size=vec3(textureSize(grid,0));
    vec3 scale=(size-1.)/size/(gridHi-gridLo);
    vec3 uv=(p-gridLo)*scale+.5/size,stepUV=stepP*scale;
    vec3 shadow=shadowUV(p),stepShadow=mat3(lightMatrix)*stepP*.5;
    float attenuation=exp(-start*.038)*spacing*.0125*fogDensity;
    float decay=exp(-spacing*.038);
    vec3 sunColor=sunlight*phase*.89;
    for(int i=0;i<count;i++){
        float light=1.;
#ifndef NO_SHADOWS
        light=texture(shadowAtlas,shadow);
#endif
        vec3 sky=decodeGI(textureLod(grid,uv,0.));
        float r2=dot(delta,delta);
        scatter+=(light*sunColor+sky*.86+bulb/(r2+.08)*.65)*attenuation;
        attenuation*=decay;
        shadow+=stepShadow;
        uv+=stepUV;
        delta-=stepP;
    }
    color=vec4(scatter,d);
}
`
