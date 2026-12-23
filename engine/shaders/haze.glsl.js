export default /* glsl */ `
uniform vec3 haze;
uniform float hazeDensity,sunGlow;
vec3 distanceHaze(vec3 surface,vec3 p){
    vec3 air=haze;
    if(sunGlow>0.){
        float mu=dot(mat3(toWorld)*normalize(p),sun);
        float phase=1./(1.+8.*max(0.,1.-mu));
        air+=sunlight*sunGlow*phase*phase;
    }
    return mix(air,surface,exp(-length(p)*hazeDensity));
}
`
