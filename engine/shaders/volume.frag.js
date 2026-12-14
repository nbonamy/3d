export default /* glsl */ `
uniform float frame;
uniform vec3 eye;
uniform int steps;
void main(){
    vec3 ray=mat3(toWorld)*positionAt(st);
    float d=min(fogRange,length(ray));
    ray=normalize(ray);
    vec2 segment=fogInterval(eye,ray,d);
    float spacing=segment.y/float(steps),jitter=fract(hash(gl_FragCoord.xy)+frame*.61803398875);
    float sunCos=dot(ray,sun);
    float phase=.36+.11/pow(max(.05,1.3-1.1*sunCos),1.5);
    vec3 scatter=vec3(0.);
    for(int i=0;i<steps;i++){
        float t=segment.x+(float(i)+jitter)*spacing;
        vec3 p=eye+ray*t;
        float light=texture(shadowAtlas,shadowUV(p));
        vec3 sky=decodeGI(probe(p));
        vec3 delta=core-p;
        float r2=dot(delta,delta);
        vec3 source=light*sunlight*phase*.89+sky*.86+bulb/(r2+.08)*.65;
        scatter+=source*exp(-t*.038)*spacing*.0125*fogDensity;
    }
    color=vec4(scatter,d);
}
`
