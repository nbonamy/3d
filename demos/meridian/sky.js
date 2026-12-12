// Angular coordinates keep stars and lunar relief fixed to the sky during a camera move.
export const sky = /* glsl */ `
float clouds(vec2 p) {
    mat2 turn=mat2(1.61,1.16,-1.16,1.61);
    float f=0., amplitude=.51;
    for(int i=0;i<5;++i) {
        f+=amplitude*noise(p);
        p=turn*p+13.667;
        amplitude*=.5;
    }
    return f;
}
float stars(vec2 p,float seed){
    vec2 id=floor(p);
    float u=hash(id+seed);
    vec2 d=fract(p)-.13-.74*vec2(hash(id+3.12),hash(id+23.6));
    float intensity=pow(u,22.);
    float kernel=dot(d,d)/(.00075+.0045*intensity);
    return (exp(-kernel)+.09*exp(-kernel*.10))*intensity*(.83+.17*sin(89.*u+time*1.32));
}
float crater(vec2 p) {
    vec2 cell=floor(p);
    vec2 local=fract(p)-.32-.36*vec2(hash(cell),hash(cell+9.2));
    float radius=.075+pow(hash(cell+55.),3.)*.23;
    float d=length(local)/radius;
    return (.05-.22*smoothstep(.85,1.,d))*exp(-21.*(d-.92)*(d-.92))*
        (local.x-.38*local.y)/radius-.11*(1.-smoothstep(.55,1.,d));
}
vec3 atmosphere(vec3 dir){
    vec2 coord=vec2(atan(dir.x,-dir.z),asin(clamp(dir.y,-1.,1.)));
    float h=coord.y;
    vec3 sky=mix(vec3(.087,.157,.32),vec3(.012,.024,.068),smoothstep(-.02,.21,h));
    sky=mix(sky,vec3(.0025,.005,.022),smoothstep(.11,.68,h));
    float galaxy=exp(-32.*pow(abs(dir.y-.73*dir.x-.365),2.));
    float wisps=clouds(coord*vec2(7.,12.));
    sky+=vec3(.063,.073,.145)*galaxy*wisps*wisps;
    sky+=vec3(.89,1.1,1.5)*(stars(coord*71.,1.)+.32*stars(coord*151.,12.))*
        (.45+galaxy*1.3)*smoothstep(.04,.28,h);
    float radius=.073;
    vec3 right=normalize(cross(sun,vec3(0.,1.,0.)));
    vec3 vertical=cross(right,sun);
    vec2 uv=vec2(dot(dir,right),dot(dir,vertical))/radius;
    float r=length(uv)+(dot(dir,sun)<0.?40.:0.);
    sky+=vec3(.075,.17,.37)*exp(-.75*r)+vec3(.24,.46,.8)*exp(-7.*abs(r-1.));
    if(r<1.03){
        vec3 n=vec3(uv,sqrt(max(0.,1.-r*r)));
        vec2 p=(n.xy+n.z*vec2(.19,.13));
        float maria=clouds(p*3.+17.)*.83+clouds(p*18.)*.27;
        float textureMoon=.27+.61*smoothstep(.4,.67,maria)+.13*noise(p*74.);
        textureMoon+=crater(p*4.5)+.51*crater(p*11.);
        textureMoon*=.76+.24*n.z;
        float phase=smoothstep(-.065,.27,dot(n,vec3(-.62,.22,.78)));
        vec3 moon=mix(vec3(.062,.119,.206),vec3(1.18,1.51,2.02)*textureMoon,phase);
        sky=mix(sky,moon,1.-smoothstep(.987,1.013,r));
    }
    float vapor=clouds(coord*vec2(3.8,24.)+vec2(.009*time,16.));
    sky=mix(sky,vec3(.065,.10,.175)+.08*exp(-r),smoothstep(.52,.88,vapor)*.53);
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
            float lights=stars(coord*vec2(243.,351.),83.)*valley;
            hill+=vec3(2.42,1.13,.33)*lights*smoothstep(.009,.024,ridge-h);
        }
        sky=mix(sky,hill,1.-smoothstep(ridge-.001,ridge+.001,h));
    }
    return sky;
}
`
