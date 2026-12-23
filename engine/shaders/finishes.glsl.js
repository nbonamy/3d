// Only splice branches whose local material IDs exist in this world.
// Porcelain shares the gloss branch after the HDR glaze remapping.
export default function finishes(cases, types) {
  function branch(keys, body) {
    const ids = keys.filter((key) => types[key] != null || (key === 'gloss' && types.porcelain != null))
    if (!ids.length) return ''
    const test = ids.map((key) => 'kind==MAT_' + key.toUpperCase()).join('||')
    return `if(${test}){${body}
        return;
    }`
  }
  return /* glsl */ `
void baseFinish(vec2 uv, float kind, inout vec3 n, inout vec3 diffuse, inout vec3 f0, inout float rough, inout float reflection, inout bool coated,float drainage,inout vec3 emitted){
    ${cases}
    ${branch(['metallicPaint'], /* glsl */ `
        // Pigmented metallic base beneath a smooth dielectric top coat.
        // Keep a diffuse component so paint remains readable without reflections.
        n=normalize(N)*(gl_FrontFacing?1.:-1.);
        diffuse=mat.rgb*.72;
        f0=vec3(.055)+mat.rgb*.30;
        rough=.21;
        coated=true;`)}
    ${branch(['clearcoat'], /* glsl */ `
        diffuse=mat.rgb;
        f0=vec3(.075)+mat.rgb*.08;
        rough=.145;
        coated=true;`)}
    ${branch(['tile'], /* glsl */ `
        int pattern=tilePattern();
        bool mosaic=pattern==2;
        bool plank=pattern==1;
        vec2 tile=uv/(plank?vec2(.92,.152):vec2(.61,.305));
        if(P.y>=staggerAbove)tile.x+=.5*mod(floor(tile.y),2.);
        float grout=max(stitch(tile.x,.003),stitch(tile.y,.006));
        float grain=noise(uv*29.)*.026+noise(uv*6.)*.044;
        if(mosaic){
            // A staggered grid of small dark hexagons with softened edges.
            vec2 p=uv/.025,stepSize=vec2(1.,1.73205);
            vec2 a=mod(p,stepSize)-.5*stepSize,b=mod(p+.5*stepSize,stepSize)-.5*stepSize;
            vec2 q=dot(a,a)<dot(b,b)?a:b;
            vec2 h=abs(q);
            float edge=max(h.x,dot(h,vec2(.5,.866025)));
            float blur=clamp(fwidth(edge),.015,.32);
            grout=smoothstep(.443-blur,.443+blur,edge);
            grain=.16*hash(floor((p-q)*4.+.5));
        }else if(plank){
            float seed=hash(floor(tile));
            float streak=noise(vec2(uv.x*3.+seed*5.,uv.y*113.+noise(uv*4.)));
            grain+=.1*(seed-.5)-.35*smoothstep(.64,.94,streak);
        }
        diffuse=mat.rgb*(mosaic?.46+grain-.22*grout:.957+grain-.27*grout);
        rough=.44+.19*grout;
        n=bump(normalize(N)*(gl_FrontFacing?1.:-1.),grain*.0017-grout*.0005);`)}
    ${branch(['mirror'], /* glsl */ `
        diffuse=mat.rgb*vec3(.52,.56,.58);
        n=normalize(N)*(gl_FrontFacing?1.:-1.);
        f0=vec3(.38);rough=.125;`)}
    ${branch(['paint', 'gloss'], /* glsl */ `
        diffuse=mat.rgb*(.991+.019*noise(uv*81.));
        n=normalize(N)*(gl_FrontFacing?1.:-1.);
        rough=kind==MAT_PAINT?.865:.20;`)}
    ${branch(['hardwood'], /* glsl */ `
        // Short lengths of blond maple with staggered butt joints.
        vec2 q=vec2(P.x/.061,P.z);
        float row=floor(q.x);
        float len=.91+.83*hash(vec2(row,34.));
        q.y=(q.y+5.*hash(vec2(row,-15.)))/len;
        float seed=hash(floor(q)+.45);
        vec2 h=vec2(P.z*2.3+seed*61.,fract(q.x)+3.*row);
        float figure=noise(h*vec2(.46,2.4));
        float waves=sin(44.*h.y+noise(h*vec2(.51,4.))*5.+figure*24.);
        float grain=noise(h*vec2(3.4,26.));
        float gap=max(stitch(q.x,.006),stitch(q.y,.00065));
        gap*=1.-smoothstep(.13,.73,fwidth(q.x));
        float surface=1.037+.17*(figure-.5)+.11*(grain-.5)+.035*waves;
        diffuse*=surface*(.752+.425*seed)*(1.-.24*gap);
        diffuse.b*=.906+.152*figure;
        rough=.274+.096*seed+.055*figure;
        f0=vec3(.042);
        n=bump(n,.00026*surface-.00023*gap);`)}
    ${branch(['linen', 'shade'], /* glsl */ `
        diffuse=mat.rgb*weave(uv)*(.971+.07*noise(uv*117.));
        rough=.87;`)}
    ${branch(['rug'], /* glsl */ `
        vec2 p=uv*vec2(40.,18.);
        float r=p.y+abs(fract(p.x)-.5)*1.1;
        float zig=stitch(r,.225)*(.94+.06*sin(55.*r));
        diffuse*=mix(.52,1.39,zig)*weave(uv);
        rough=.89;`)}
    ${branch(['quartz'], /* glsl */ `
        float quartz=pow(noise(uv*490.),3.);
        diffuse*=.79+1.55*quartz;
        diffuse+=.0014*noise(uv*22.);
        rough=.206+.08*quartz;`)}
    ${branch(['print'], /* glsl */ `
        // Small abstract prints. The patterns are wholly procedural.
        vec2 p=coord-.5;
        float phase=mat.r*13.+mat.b*23.;
        float slope=sin(11.*p.x+phase)*.07;
        vec3 ink=mat.rgb*.49;
        vec3 base=vec3(.88,.822,.729);
        vec3 c=mix(base,mat.rgb,step(length(p-vec2(.012,.071)),.344));
        if(p.y<.12+slope)c=mix(c,ink,.66);
        if(p.y<-.13+.16*sin(5.*p.x+phase))c=mix(mat.rgb,base,.23);
        if(length(p-vec2(.14,.21))<.092)c=vec3(.863,.477,.174);
        if(square(p+vec2(.163,.076),vec2(.066,.261))<0.)c=mix(c,vec3(.134,.209,.219),.83);
        if(max(abs(p.x),abs(p.y))>.46)c=base;
        diffuse=c*(.93+.13*noise(uv*178.));`)}
    ${branch(['screen'], /* glsl */ `
        f0=vec3(.069,.073,.078);
        n=normalize(N)*(gl_FrontFacing?1.:-1.);
        diffuse=mat.rgb*.22;rough=.185;`)}
    ${branch(['pattern', 'damask', 'brocade'], /* glsl */ `
        vec2 q=uv*vec2(5.4,4.17);
        q.x+=.5*mod(floor(q.y),2.);
        q=abs(fract(q)-.5);
        float radius=length(q);
        float petals=.108+.031*cos(6.*atan(q.y,q.x+.000001));
        float motif=step(abs(radius-.192-petals),.028)+.91*step(radius,petals);
        motif+=.77*step(length(q-vec2(.204,.15)),.047);
        if(kind==MAT_PATTERN)diffuse*=1.-clamp(motif,0.,1.)*.435;
        else if(kind==MAT_DAMASK)diffuse*=weave(uv)*(.95+.17*motif);
        else{
            float t=fract(coord.x+.16*coord.y);
            vec3 a=vec3(.307,.058,.044),b=vec3(.493,.382,.085),c=vec3(.244,.165,.118);
            diffuse=mix(mix(a,b,smoothstep(.31,.39,t)),c,smoothstep(.66,.70,t))*(.918+.35*motif);
        }`)}
    ${branch(['masonry'], /* glsl */ `
        vec2 q=vec2((P.x-P.z)*1.85,P.y*6.);
        q.x+=.5*floor(q.y);
        float gap=max(stitch(q.x,.003),stitch(q.y,.005));
        diffuse*=(1.-gap*.109)*(.832+.148*noise(q*vec2(3.,13.))+.22*hash(floor(q)));`)}
    ${branch(['composite'], /* glsl */ `
        // Follow the grain along Z and offset the pattern
        // at every joint. Narrow embossing fades out at grazing angles.
        float row=P.x/boardPitch;
        vec2 seed=vec2(hash(vec2(floor(row),4.)),hash(vec2(2.,floor(row))))*71.;
        vec2 board=vec2(fract(row),P.z)+seed;
        float width=fwidth(row);
        float drift=noise(board*vec2(2.73,1.4))-.5;
        board.x+=.043*drift+.014*noise(board*vec2(6.,3.3));
        float ribbon=smoothstep(.44,.92,noise(board*vec2(7.,1.6)));
        float grain=noise(board*vec2(25.,7.))-.5;
        float strand=noise(board*vec2(61.,12.))-.5;
        float pores=noise(board*vec2(147.,45.))-.5;
        float rings=sin(183.*board.x+7.*grain+4.*strand);
        float groove=(.093*rings+.35*strand)*(1.-smoothstep(.008,.046,width));
        float edge=smoothstep(.017,.039,min(fract(row),1.-fract(row)));
        float tone=1.075+.19*drift-.29*ribbon+.25*grain+.18*pores+groove;
        vec3 tint=mix(vec3(.96,1.,1.065),vec3(.8,.91,1.15),ribbon);
        diffuse=mat.rgb*tint*tone*(.77+.23*edge);
        n=bump(normalize(N)*(gl_FrontFacing?1.:-1.),.00029*grain+.00075*groove+.0012*edge);
        f0=vec3(.039);
        rough=.6+.13*strand-.067*ribbon;`)}
    ${branch(['brick'], /* glsl */ `
        vec2 q=uv/vec2(.24,.082);
        q.x+=.5*floor(q.y);
        float gap=max(stitch(q.x,.016),stitch(q.y,.049));
        diffuse=mix(diffuse*(.742+.46*hash(floor(q))+.174*noise(uv*148.)),vec3(.6,.52,.44),gap*.84);
        n=bump(n,.00041*noise(q*16.)-.0017*gap);`)}
    ${branch(['glass'], /* glsl */ `
        diffuse=vec3(.038,.043,.047);f0=vec3(.078);rough=.077;`)}
    ${branch(['steel'], /* glsl */ `
        // Clean stainless steel. Use the stamped normals instead of the shared
        // weathered metal texture, and soften fine brushing in the distance.
        n=normalize(N)*(gl_FrontFacing?1.:-1.);
        float polished=step(.6,mat.r);
        float lines=uv.y*1240.;
        float brushing=(noise(vec2(uv.x*31.,lines))-.5)*(1.-smoothstep(.5,3.,fwidth(lines)));
        float depth=recessDepth(P);
        float openLight=1.-depth*.165;
        f0=mat.rgb*openLight*(1.+.17*brushing);
        rough=mix(.339,.191,polished)+.048*brushing;
        diffuse=mat.rgb*mix(.195,.064,polished)*openLight;`)}
    ${branch(['chevron', 'stripe', 'lattice'], /* glsl */ `
        vec2 p=coord;
        float q=kind==MAT_LATTICE?29.:4.;
        float chevron=stitch(q*p.y+abs(fract(p.x*q*.55)-.5)*1.5,.16);
        float a=kind==MAT_CHEVRON?chevron:kind==MAT_STRIPE?1.-stitch(p.y*11.+abs(fract(p.x*6.)-.5),.095):
         .25+.52*stitch(p.x*33.+p.y*33.,.205)*stitch(p.x*33.-p.y*33.,.32);
        diffuse=mix(vec3(.029,.049,.102),vec3(.90,.858,.716),a)*weave(uv);`)}
}
`
}
