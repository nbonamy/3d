export default /* glsl */ `
// Angles are measured in world space. Both HDR maps span the upper hemisphere.
uniform vec3 solar, lunar;
uniform vec4 skyWeather; // cover, rain, snow, fog
uniform vec3 skyStyle;   // moon radius, star intensity, weather offset
uniform float starAngle;
vec3 skyRay(vec2 uv){
    float azimuth=(uv.x-.5)*2.*PI, h=uv.y*.5*PI;
    return vec3(sin(azimuth)*cos(h),sin(h),-cos(azimuth)*cos(h));
}
float sunlightFraction(){
    return smoothstep(-.11,.18,solar.y);
}
float nightFraction(){
    return 1.-smoothstep(-.19,-.035,solar.y);
}

uniform highp sampler3D weatherVolume;
vec4 cells(vec3 p){
    return textureLod(weatherVolume,p,0.);
}

void cloudLight(float overcast,out vec3 direct,out vec3 ambient){
    float day=sunlightFraction(),night=nightFraction();
    float elevation=smoothstep(-.13,.41,solar.y);
    float dawn=smoothstep(-.124,-.006,solar.y)*(1.-smoothstep(.0,.31,solar.y));
    vec3 rim=mix(vec3(1.,.245,.061),vec3(1.,.956,.884),elevation);
    direct=rim*(1.6*day+.85*dawn)+vec3(.055,.096,.196)*night;
    direct*=1.-overcast*.85;
    ambient=mix(vec3(.012,.022,.051),vec3(.19,.31,.5),day)+vec3(.127,.02,.015)*dawn;
    ambient=mix(ambient,mix(vec3(.012,.021,.043),vec3(.58,.647,.746),day),overcast);
    ambient*=1.-.68*skyWeather.y+.55*skyWeather.z;
}
`
