export default /* glsl */ `
// Single scattering at ground level on a spherical Earth, in kilometres.
// Integrate on the small sky-view map only when the celestial lights move.
in vec2 st;
out vec4 color;
const float ground=6360.;
const float top=6460.;
const vec3 rayleigh=vec3(.005802,.013558,.03310);
const vec3 ozone=vec3(.00065,.001881,.000085);
float exitDistance(vec3 p,vec3 d) {
    float b=dot(p,d);
    return sqrt(max(0.,b*b+top*top-dot(p,p)))-b;
}
vec3 density(float altitude){
    return vec3(exp(-altitude/8.),exp(-altitude/1.22),max(0.,1.-abs(altitude-25.)/15.));
}
vec3 extinction(vec3 mass,float haze){
    return mass.x*rayleigh+mass.y*(.00444*haze)+mass.z*ozone;
}
vec3 transmission(vec3 p,float haze) {
    float altitude=length(p)-ground;
    float horizon=dot(p,solar)/ground+sqrt(max(0.,2.*altitude/ground));
    if(horizon<=-.005)return vec3(0.);
    float dist=exitDistance(p,solar);
    vec3 mass=vec3(0.);
    float last=0.;
    for(int j=1;j<=10;j++){
        float stepEnd=dist*pow(float(j)*.1,2.);
        float h=length(p+solar*((last+stepEnd)*.5))-ground;
        mass+=density(max(0.,h))*(stepEnd-last);
        last=stepEnd;
    }
    return exp(-extinction(mass,haze))*smoothstep(-.005,.005,horizon);
}
vec3 sunlightAlong(vec3 d){
    vec3 eye=vec3(0.,ground+.02,0.);
    float dist=exitDistance(eye,d);
    float mu=dot(d,solar);
    float molecular=3./(16.*PI)*(1.+mu*mu);
    float g=.79;
    float aerosol=(1.-g*g)/(4.*PI*pow(max(.01,1.+g*g-2.*g*mu),1.5));
    float haze=1.+1.4*skyWeather.x;
    vec3 viewTrans=vec3(1.),radiance=vec3(0.);
    float last=0.;
    for(int i=1;i<=26;i++){
        float stepEnd=dist*pow(float(i)/26.,2.);
        float ds=stepEnd-last;
        vec3 p=eye+d*((stepEnd+last)*.5);
        vec3 rho=density(length(p)-ground);
        vec3 tau=extinction(rho,haze)*ds;
        vec3 src=rayleigh*(molecular*rho.x)+vec3(.003996*haze*aerosol*rho.y);
        vec3 segment=exp(-tau);
        radiance+=viewTrans*transmission(p,haze)*src*ds*exp(-.5*tau);
        viewTrans*=segment;
        last=stepEnd;
    }
    // A small diffuse component keeps the anti-solar horizon luminous.
    return radiance*vec3(22.2,21.2,20.9)+(1.-viewTrans)*vec3(.14,.2,.275)*sunlightFraction();
}
void main(){
    vec3 d=skyRay(st);
    float night=nightFraction();
    vec3 day=night<1.?sunlightAlong(d):vec3(0.);
    float low=exp(-6.8*d.y);
    vec3 dark=vec3(.0035,.006,.0185)+vec3(.055,.094,.19)*low;
    float dusk=smoothstep(-.235,-.06,solar.y)*(1.-smoothstep(.022,.185,solar.y));
    float toward=clamp(.5+.5*dot(d,solar),0.,1.);
    vec3 twilight=vec3(.014,.032,.105)+low*mix(vec3(.19,.054,.096),vec3(1.27,.216,.035),toward*toward);
    vec3 sky=day*mix(vec3(1.),vec3(.75,.83,.95),sunlightFraction())+dark*(1.-sunlightFraction())+dusk*twilight;
    float dim=smoothstep(.28,.98,skyWeather.x);
    vec3 haze=mix(vec3(.026,.05,.099),vec3(.79,.94,1.14),sunlightFraction());
    sky=mix(sky,haze*(1.-.39*d.y),dim*.77);
    color=vec4(sky,1.);
}
`
