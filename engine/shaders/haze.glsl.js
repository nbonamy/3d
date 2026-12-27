export const heightHaze = /* glsl */ `
#ifdef HEIGHT_HAZE
uniform vec2 hazeHeight; // base elevation, reciprocal scale height
// Average density along a straight segment. Integrate the part above
// the base from its lower end, keeping the exponential bounded downhill.
float hazeFraction(float eyeY,float dy){
    float top=(eyeY-hazeHeight.x+max(0.,dy))*hazeHeight.y;
    if(top<=0.)return 1.;
    float span=abs(dy)*hazeHeight.y;
    float rise=min(top,span);
    // The limit at horizontal incidence avoids cancellation and 0/0.
    float mean=rise<.001 ? exp(-top+.5*rise) : exp(rise-top)*(1.-exp(-rise))/rise;
    return top>=span ? mean : mix(1.,mean,top/span);
}
#endif
`

export default /* glsl */ `
${heightHaze}
uniform vec3 haze;
uniform float hazeDensity,sunGlow;
vec3 distanceHaze(vec3 surface,vec3 p){
    vec3 air=haze;
    if(sunGlow>0.){
        float mu=dot(mat3(toWorld)*normalize(p),sun);
        float phase=1./(1.+8.*max(0.,1.-mu));
        air+=sunlight*sunGlow*phase*phase;
    }
    float depth=length(p)*hazeDensity;
#ifdef HEIGHT_HAZE
    depth*=hazeFraction(toWorld[3].y,(mat3(toWorld)*p).y);
#endif
    return mix(air,surface,exp(-depth));
}
`
