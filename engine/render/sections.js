import { scalar as f, vector as v, inside, member, lines, indexOf } from './regions.js'

// Geometry may pack a section and a material into pigment.w. With no
// stride the entire value remains available for the material palette.
export function sections({ stride, hidden, overviewOnly, scenery, nonCasters, rotors, overview } = {}) {
  if (stride != null && (!Number.isSafeInteger(stride) || stride <= 0))
    throw RangeError('Invalid section stride')
  const levels = overview?.levels ?? []
  const shared = `
 uniform float floorIndex;
 float sectionOf(float code){return ${stride ? 'floor((code+.5)/' + f(stride) + ')' : '0.'};}
 float materialOf(float code){return ${stride ? 'mod(floor(code+.5),' + f(stride) + ')' : 'code'};}
 bool isOverview(){return ${overview ? 'cameraPosition.y>' + f(overview.height) : 'false'};}
 bool sceneryPart(float part){return ${member('part', scenery)};}
 `
  const rotate = lines(
    rotors,
    ({ material, axis, pivot, hand }) => `
 if(id==${f(material)}){
    vec3 a=normalize(${v(axis)}),hub=${v(pivot)};
    float t=clockAngles[${indexOf(hand, 2)}],c=cos(t),s=sin(t);
    vec3 d=p-hub;
    p=hub+d*c+cross(a,d)*s+a*dot(a,d)*(1.-c);
    n=n*c+cross(a,n)*s+a*dot(a,n)*(1.-c);
 }`,
  )
  const clipping = lines(
    levels,
    ({ hide, clips, compressBelow }, i) => `
 if(floorIndex==${f(i + 1)}){
   if(${member('part', hide)})return false;
   ${compressBelow ? `if(p.y<${f(compressBelow[0])})p.y=${f(compressBelow[0])}+(p.y-(${f(compressBelow[0])}))*${f(compressBelow[1])};` : ''}
   ${lines(
     clips,
     ({ parts, when, min, max }) => `
    if(${parts ? member('part', parts) : 'true'}&&${inside('cameraPosition', when)}){
     ${min != null ? 'p.y=max(p.y,' + f(min) + ');' : ''}
     ${max != null ? 'p.y=min(p.y,' + f(max) + ');' : ''}
    }`,
   )}
 }`,
  )
  const vertex =
    shared +
    `
 uniform bool shadowPass;
 uniform vec2 clockAngles;
 bool transformSection(inout vec3 p,inout vec3 n,float code){
   float id=materialOf(code),part=sectionOf(code);
   ${rotate}
   if(${member('part', hidden)})return false;
   if(${member('part', overviewOnly)}&&(shadowPass||!isOverview()))return false;
   if(sceneryPart(part))return !shadowPass&&!isOverview();
   if(shadowPass)return !(${member('id', nonCasters)});
   if(!isOverview())return true;
   ${lines(overview?.walls, ({ parts, when }) => `if(${member('part', parts)}&&${inside('cameraPosition', when)})return false;`)}
   ${clipping}
   return true;
 }`
  const fragment = `
 bool visibleThroughFloor(vec3 p){
    ${lines(levels, ({ opening }, i) =>
      opening
        ? `
     if(floorIndex==${f(i + 1)}&&p.y<${f(opening.below ?? opening.y)}){
       vec3 hit=mix(p,cameraPosition,(${f(opening.y)}-p.y)/(cameraPosition.y-p.y));
       return ${opening.areas.map((area) => inside('hit', area)).join('||') || 'false'};
     }`
        : '',
    )}
    return true;
 }`
  const sky = `
 vec3 atmosphere(vec3 d){
    ${lines(levels, ({ backdrop }, i) =>
      backdrop
        ? `
     if(isOverview()&&floorIndex==${f(i + 1)}){
        vec2 foot=cameraPosition.xz-d.xz*(cameraPosition.y-(${f(backdrop.y)}))/min(-.0001,d.y);
        vec2 over=max(abs(foot-${v(backdrop.center, 2)})-${v(backdrop.extent, 2)},0.);
        float shade=1.-.44*exp(-1.66*length(over));
        return mix(vec3(.016,.028,.051),vec3(.042,.051,.059),dayLight)*shade*(.84+.16*d.y);
     }`
        : '',
    )}
    vec3 haze=mix(skyTint*.22,horizon*.41,conditions.w);
    vec3 ground=haze*mix(1.,.37,smoothstep(.0,.26,-d.y));
    return mix(skyRadiance(d),ground,smoothstep(0.,.018,-d.y));
 }`
  return { shared, vertex, fragment, sky }
}
