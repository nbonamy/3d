// The mountain silhouette and far valley lights belong to the observatory.
export const sky = /* glsl */ `
float valleyLights(vec2 p,float seed){
    vec2 id=floor(p);
    float u=hash(id+seed);
    vec2 d=fract(p)-.13-.74*vec2(hash(id+3.12),hash(id+23.6));
    float intensity=pow(u,22.);
    float kernel=dot(d,d)/(.00075+.0045*intensity);
    return (exp(-kernel)+.09*exp(-kernel*.10))*intensity*(.83+.17*sin(89.*u+time*1.32));
}
vec3 atmosphere(vec3 dir){
    vec2 coord=vec2(atan(dir.x,-dir.z),asin(clamp(dir.y,-1.,1.)));
    float h=coord.y;
    vec3 sky=skyRadiance(dir);
    // Overlapping ridgelines fade to blue in the distance.
    for(int i=0;i<4;i++){
        float layer=float(i);
        float x=coord.x*5.4+layer*129.3;
        float ridge=.179-layer*.058+.10*(noise(vec2(x*.8,layer))-.42);
        ridge+=.042*noise(vec2(x*3.2,2.))+.022*noise(vec2(x*11.,7.));
        ridge+=.010*noise(vec2(x*22.,14.))+.003*noise(vec2(x*115.,11.));
        float snow=1.-smoothstep(-.012,.03,ridge-h+.03*noise(coord*137.));
        vec3 hill=mix(vec3(.044,.075,.132),vec3(.003,.008,.024),layer*.33);
        hill+=vec3(.11,.155,.23)*snow*max(0.,1.-layer*.56)*noise(coord*vec2(110.,61.));
        hill*=.88+.19*noise(coord*vec2(99.,41.))+.12*noise(coord*vec2(35.,6.));
        hill+=vec3(.015,.027,.05)*smoothstep(.01,.14,ridge-h);
        if(i==2){
            float valley=smoothstep(.48,.7,noise(coord*vec2(27.,46.)));
            float lights=valleyLights(coord*vec2(243.,351.),83.)*valley;
            hill+=vec3(2.42,1.13,.33)*lights*smoothstep(.009,.024,ridge-h);
        }
        sky=mix(sky,hill,1.-smoothstep(ridge-.001,ridge+.001,h));
    }
    return sky;
}
`
