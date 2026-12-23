import { scalar as f, vector as v, inside, lines, indexOf } from './regions.js'

// Ordered spatial records describe which circuit and room contain a point.
// Broad fallback volumes may follow more specific rooms and openings.
function classify(name, zones, count) {
  return `int ${name}(vec3 p){
 ${lines(zones, ({ bounds, id }) => `if(${inside('p', bounds)})return ${indexOf(id, count)};`)}
 return -1;
 }`
}

function strata(boundaries = []) {
  return `float stratum(int band, vec3 p){
    float weight=1.;
    ${lines(
      boundaries,
      ({ y, transitions }, i) => `{
      float upper=step(${f(y)},p.y);
      ${lines(transitions, ({ bounds, fade }) => `if(${inside('p', bounds)})upper=smoothstep(${f(fade[0])},${f(fade[1])},p.y);`)}
      weight*=band>${i}?upper:1.-upper;
    }`,
    )}
    return band<0?1.:weight;
 }`
}

function volumeWeight(s) {
  return s.band == null ? '1.' : `stratum(${indexOf(s.band, 65536)},p)`
}

function mask(light) {
  const clauses = []
  if (light.bounds) clauses.push(inside('p', light.bounds))
  if (light.room != null) clauses.push(`room==${indexOf(light.room, 65536)}`)
  if (light.exclude) clauses.push(`!${inside('p', light.exclude)}`)
  return clauses.join('&&') || 'true'
}

export function lightingCode(
  { zones, rooms, boundaries, glow, ambient, portals, spill, primary, solar, fixtures, shields } = {},
  count = 0,
) {
  const power = (i) => (i == null ? '1.' : `circuitPower[${indexOf(i, count)}]`)
  const common = `
 ${classify('zoneAt', zones, count)}
 ${classify('roomAt', rooms, 65536)}
 ${strata(boundaries)}
 float switchAt(vec3 p){
  ${count ? 'int id=zoneAt(p);if(id>=0)return circuitPower[id];' : ''}
  return 1.;
 }
 vec3 roomGlow(vec3 p){
   vec3 c=vec3(0.);
   int room=roomAt(p);
   ${lines(
     glow,
     (s) => `if(${mask(s)}){
      vec3 d=p-${v(s.center)};
      c+=${v(s.color)}*${power(s.circuit)}*${volumeWeight(s)}/(1.+${f(s.decay)}*dot(d,d));
   }`,
   )}
   return c;
 }`
  const fill = `
 float areaLight(vec3 d,vec3 n,float reach){
    return (.30+.70*max(0.,dot(normalize(d),n)))/(1.+dot(d,d)/(reach*reach));
 }
 vec3 irradianceFill(vec3 p,vec3 n,bool overview){
   vec3 c=vec3(0.);
   int room=roomAt(p);
   ${lines(
     ambient,
     (s) => `if(${mask(s)}){
     vec3 light=${v(s.color)}*skyTint*(${f(s.constant ?? 1)}+${f(s.normal ?? 0)}*n.y);
     ${lines(s.portals, (t) => `light+=skyTint*${v(t.color)}*areaLight(${v(t.center)}-p,n,${f(t.reach)});`)}
     ${s.overview ? `if(overview)light+=(${v(s.overview.base)}+${v(s.overview.day)}*dayLight)*(${f(s.overview.constant)}+${f(s.overview.normal)}*n.y);` : ''}
     c+=light*${volumeWeight(s)};
   }`,
   )}
   ${lines(portals, (s) => `if(${mask(s)})c+=skyTint*${v(s.color)}*areaLight(${v(s.center)}-p,n,${f(s.reach)})*${volumeWeight(s)};`)}
   return c;
 }
 vec3 spillLight(vec3 p,vec3 n){
    vec3 c=vec3(0.);
    int room=roomAt(p);
   ${lines(
     spill,
     (s) => `if(${mask(s)}){
     vec3 d=${v(s.center)}-p;
     float depth=dot(d,${v(s.normal)});
     float edge=${f(s.softness)}+${f(s.spread)}*max(0.,depth);
     float gate=1.-smoothstep(${f(s.width / 2)}-edge,${f(s.width / 2)}+edge,abs(dot(d,${v(s.tangent)})));
     c+=${v(s.color)}*${power(s.circuit)}*gate*(.2+.8*max(0.,dot(n,normalize(d))))/(1.+${f(s.decay)}*dot(d,d))*exposureAt(p);
   }`,
   )}
   return c;
 }
 float sunScale(vec3 p){
   ${lines(solar, ({ bounds, scale }) => `if(${inside('p', bounds)})return ${f(scale)};`)}
   return 1.;
 }`
  const direct = `
 #if LAMP_COUNT > 0
 #ifdef SPOTLIGHTS
 uniform vec3 fixtureDirection[LAMP_COUNT];
 uniform vec4 fixtureSpot[LAMP_COUNT]; // outer/inner cosines and squared fade distances
 #endif
 uniform vec4 fixtureColor[LAMP_COUNT]; // linear tint and cone strength
 uniform vec3 fixtureGroup[LAMP_COUNT]; // circuit, room and vertical band, -1 for all
 #endif
 vec3 fixtureLight(vec3 p,vec3 n,vec3 v,vec3 albedo,vec3 f0,float rough){
   vec3 delta=core-p;
   float d2=dot(delta,delta);
   vec3 c=vec3(0.);
   if(dot(bulb,bulb)>0. && dot(n,delta)>0. && d2>1.e-10)
    c=${volumeWeight(primary ?? {})}*bulb/(${f(primary?.bias ?? 0.36)}+d2)*brdf(n,v,delta*inversesqrt(d2),albedo,f0,max(rough,${f(primary?.roughness ?? 0.52)}));
 #if LAMP_COUNT > 0
   if(dot(lampColor,lampColor)==0.)return c;
   int room=roomAt(p);
   for(int i=0;i<LAMP_COUNT;i++){
      vec3 pos=lamps[i],d=pos-p;
      float r2=dot(d,d);
      vec2 reach=lampRange;
 #ifdef SPOTLIGHTS
      vec4 spot=fixtureSpot[i];
      if(spot.w>0.)reach=spot.zw;
 #endif
      if(r2>=reach.y || r2<1.e-10 || dot(n,d)<=0.)continue;
      vec4 tint=fixtureColor[i];
      if(dot(tint.rgb,tint.rgb)==0.)continue;
      vec3 group=fixtureGroup[i];
      if(group.y>=0.&&int(group.y)!=room)continue;
      float weight=stratum(int(group.z),p);
      ${count ? 'if(group.x>=0.)weight*=circuitPower[int(group.x)];' : ''}
      if(weight<=0.)continue;
      ${lines(
        shields,
        (s) => `if(${inside('pos', s.from)}&&${inside('p', s.to)}){
        ${
          s.plane
            ? `float feather=${f(s.softness)}+${f(s.spread)}*smoothstep(${f(s.fade[0])},${f(s.fade[1])},p.y);
         weight*=smoothstep(-feather,feather,dot(${v(s.plane, 4)},vec4(p,1.)));`
            : 'continue;'
        }
      }`,
      )}
      vec3 direction=d*inversesqrt(r2);
      float cone=mix(1.,smoothstep(-.04,.65,d.y*inversesqrt(.001+r2)),tint.w);
 #ifdef SPOTLIGHTS
      if(spot.y>=0.){
         float alignment=dot(-direction,fixtureDirection[i]);
         if(alignment<=spot.x)continue;
         cone=smoothstep(spot.x,spot.y,alignment);
      }
 #endif
      if(cone<=0.||weight<=0.)continue;
      float falloff=(1.-smoothstep(reach.x,reach.y,r2))/(r2+${f(fixtures?.bias ?? 0.08)});
      c+=lampColor*tint.rgb*falloff*cone*weight*brdf(n,v,direction,albedo,f0,max(rough,${f(fixtures?.roughness ?? 0.48)}));
   }
 #endif
   return c;
 }`
  return [common, fill, direct].join('\n')
}
