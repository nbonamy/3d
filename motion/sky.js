export const sky = /* glsl */ `
  vec3 atmosphere(vec3 d) {
    // Stretch thin veils of cloud along the horizon over three receding ridges.
    float h=max(0.,d.y);
    float gap=length(d-solar);
    float glow=1./(1.+gap*gap*4.2);
    vec3 ivory=vec3(1.34,.77,.46);
    vec3 air=mix(vec3(.87,.64,.59),ivory,glow);
    vec3 sky=mix(vec3(.08,.255,.47),air,exp(-h*7.5));
    vec2 p=d.xz*(.96/(.08+h));
    float billow=noise(p*2.)+.54*noise(p*6.)+.23*noise(p*20.)+.11*noise(p*42.);
    sky=mix(sky,air*vec3(1.52,1.10,.88),.67*smoothstep(.88,1.43,billow));
    sky+=vec3(.93,.34,.067)*glow*glow;
    sky+=vec3(2.5,1.19,.42)*exp(-gap*9.);
    sky+=vec3(14.,11.,6.)*(1.-smoothstep(.017,.019,gap));
    for(int i=0;i<3;i++){
      float layer=float(i);
      vec2 q=d.xz*4.1+layer*18.-27.4;
      float ridge=.11-.032*layer+.13*(noise(q)-.57)
          +.037*(noise(q*4.7)-.5)+.013*noise(q*11.3)+.008*noise(q*30.6)+.002*noise(q*105.);
      vec3 hill=mix(vec3(.23,.222,.266),vec3(.043,.082,.122),layer*.5);
      hill+=glow*vec3(.29,.133,.038);
      float detail=noise(q*17.+h*20.)*.05+.013*noise(q*153.+h*132.);
      hill*=.84+detail*4.;
      hill+=vec3(.26,.17,.13)*(1.-smoothstep(-.036,.13-.036*layer,h));
      sky=mix(sky,hill,1.-smoothstep(ridge-.0013,ridge+.0013,d.y));
    }
    return sky;
  }
`
