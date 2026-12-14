export default /* glsl */ `
// Volumetric cumulus layer. RGB is the background seen from below, alpha
// is transmission for the full-resolution stellar and solar disc pass.
in vec2 st;
out vec4 color;
uniform sampler2D clearAir;
uniform int cloudSteps;
const float base=1.32, thickness=1.74, curvature=.0033;

float altitude(vec3 p){
    return (p.y+curvature*dot(p.xz,p.xz)-base)/thickness;
}
float layerDistance(float h,float y){
    return 2.*h/(sqrt(y*y+4.*curvature*h*(1.-y*y))+y);
}
float cloudDensity(vec3 p,float h,float cover,bool detail){
    if(h<=0.||h>=1.)return 0.;
    vec3 q=p*vec3(.089,.114,.089)+vec3(.041*h,.17,skyStyle.z);
    vec4 shape=cells(q);
    float body=dot(shape,vec4(.55,.265,.135,.05));
    // A flat condensation level, rounded turrets and wisps near the top.
    float threshold=.568-.32*cover+.155*h*h;
    threshold+=.27*(1.-smoothstep(.0,.155,h))+.28*smoothstep(.68,1.,h);
    float margin=body-threshold;
    if(margin<-.072)return 0.;
    if(detail){
        vec4 billow=cells(q.zxy*4.72+shape.bga*.106);
        margin+=dot(billow-.5,vec4(.061,.099,.083,.041));
        vec4 edge=cells(q.yzx*17.19+billow.rgb*.21);
        margin+=dot(edge-.5,vec4(.059,.059,.044,.03));
    }
    return smoothstep(-.02,.119,margin);
}
float shadowPath(vec3 p,vec3 light,float cover){
    float path=0.,stepSize=.075,dist=.055;
    for(int i=0;i<5;i++){
        vec3 q=p+light*dist;
        path+=stepSize*cloudDensity(q,altitude(q),cover,false);
        stepSize*=1.86;
        dist+=stepSize;
    }
    return path;
}
void main(){
    vec3 d=skyRay(st);
    float day=sunlightFraction(),night=nightFraction();
    float cover=skyWeather.x;
    float overcast=smoothstep(.25,.97,cover);
    vec3 sky=texture(clearAir,st).rgb;
    // Blend the light direction through dusk. Switching at a threshold
    // would make silhouettes pop as the moon rises.
    vec3 light=mix(solar,lunar,smoothstep(.05,.95,night));
    light.y=max(.035,light.y);
    light=normalize(light);
    float mu=max(0.,dot(d,light));
    vec3 direct,ambient;
    cloudLight(overcast,direct,ambient);
    float t0=layerDistance(base,d.y),t1=layerDistance(base+thickness,d.y);
    float len=(t1-t0)/float(cloudSteps);
    float sunWindow=1.-smoothstep(.939,.9995,mu)*(1.-overcast);
    float phase=.74+.22*pow(mu,5.)+.61*pow(mu,37.);
    vec3 scattered=vec3(0.);
    float trans=1.;
    for(int i=0;i<cloudSteps;i++){
        float t=t0+(float(i)+.5)*len;
        vec3 p=t*d;
        float h=altitude(p);
        float density=cloudDensity(p,h,cover,true)*sunWindow;
        if(density<.001)continue;
        float occlusion=shadowPath(p,light,cover);
        float through=exp(-7.4*occlusion);
        float broad=exp(-1.85*occlusion);
        float shade=.76*through+.24*broad;
        float a=1.-exp(-8.4*density*len);
        vec3 local=ambient*(.5+.94*h+.45*broad);
        local+=direct*phase*shade*(.68+.42*smoothstep(.0,.29,density));
        scattered+=trans*a*local;
        trans*=1.-a;
        if(trans<.003)break;
    }
    float haze=exp(-.035*(t0-1.3)*(1.-.66*overcast));
    sky=sky*(1.-haze*(1.-trans))+scattered*haze;
    float fog=skyWeather.w*(1.-.19*d.y);
    sky=mix(sky,mix(vec3(.023,.042,.074),vec3(.756,.891,1.),day),fog);
    color=vec4(sky,trans*(1.-fog));
}
`
