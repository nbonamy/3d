import { terrainNames } from '../materials/terrain.js'
import { scalar as f, vector as v, inside, member, lines, indexOf } from './regions.js'

const finishes = [
  'tile',
  'mirror',
  'porcelain',
  'luminaire',
  'paint',
  'gloss',
  'hardwood',
  'linen',
  'rug',
  'quartz',
  'sheer',
  'print',
  'screen',
  'pattern',
  'damask',
  'brocade',
  'masonry',
  'composite',
  'brick',
  'mesh',
  'glass',
  'chevron',
  'stripe',
  'lattice',
  'shade',
  'steel',
  'tintedGlass',
  ...terrainNames,
  'clearcoat',
  'metallicPaint',
  'led',
  'cutout',
]

// Sentinel IDs support shared expressions in related finishes. Whole
// unbound branches are omitted when generating the shader.
function bindPalette(names, types, prefix) {
  const used = new Set()
  for (const [key, id] of Object.entries(types)) {
    if (!names.includes(key) || !Number.isSafeInteger(id) || id < 0 || used.has(id))
      throw RangeError('Invalid or duplicate material binding: ' + key)
    used.add(id)
  }
  return Object.fromEntries(names.map((key, i) => [prefix + key.toUpperCase(), f(types[key] ?? -1 - i)]))
}

export const materialDefines = (types = {}) => ({
  ...bindPalette(finishes, types, 'MAT_'),
  HAS_CUTOUT: types.cutout != null,
})
const scenery = ['evergreen', 'deciduous', 'timber', 'paving', 'brick', 'glass', 'litGlass', 'tower']
export const sceneryDefines = (types = {}) => bindPalette(scenery, types, 'SCENERY_')

// A named finish can replace any built-in material, including emissive IDs.
// Unbound IDs retain the stock shading model.
function substrate(types = {}) {
  const base = { tile: 0, mirror: 1, porcelain: 9, gloss: 9, hardwood: 9, quartz: 9, screen: 9, glass: 9 }
  return Object.entries(types)
    .map(([name, id]) => 'if(id==' + f(id) + ')return ' + f(base[name] ?? 8) + ';')
    .join('\n')
}

// Both renderers use the same material patterns and contact shadows.
export function finishRules({ materials = {}, contacts, groundShadow, groundShadows = [] } = {}) {
  const { tiles = {}, deckPitch = 0.15, recesses, occluders, emission, leds = [] } = materials
  const shadow = ({ size, opacity = 0.8 }, pose) =>
    `visibility=min(visibility,footprintVisibility(p,${pose},${v(size, 2)},${f(opacity)}));`
  const waterline = lines(
    tiles.patterns,
    ({ bounds, pattern }) =>
      `if(${inside('P', bounds)})return ${indexOf(['tile', 'plank', 'mosaic'].indexOf(pattern), 3)};`,
  )
  return {
    palette: `
 const float boardPitch=${f(deckPitch)};
 const float staggerAbove=${f(tiles.staggerAbove ?? 1e7)};
 int tilePattern(){
    if(N.y>.9){${waterline}}
    return 0;
 }
 vec3 litEmission(vec3 p){
    ${lines(emission, ({ bounds, color }) => `if(${inside('p', bounds)})return ${v(color)};`)}
    return mat.rgb;
 }`,
    visibility: `
 uniform float ledIntensity,hemisphere;
 ${leds.length ? `uniform float ledIntensities[${leds.length}];` : ''}
 bool ledPower(float kind,out float power){
   #ifdef FINISHES
   ${materials.types?.led != null ? 'if(kind==MAT_LED){power=ledIntensity;return true;}' : ''}
   ${lines(leds, (id, i) => `if(kind==${f(id)}){power=ledIntensities[${i}];return true;}`)}
   #endif
   return false;
 }
 #ifdef HAS_CUTOUT
 uniform sampler2D cutoutMap;
 #endif
 uniform mat4 groundTransform;
 ${groundShadows.length ? `uniform mat4 groundTransforms[${groundShadows.length}];` : ''}
 float footprintVisibility(vec3 p,mat4 pose,vec2 size,float opacity){
   vec3 q=transpose(mat3(pose))*(p-pose[3].xyz);
   vec2 d=abs(q.xz)*2./size;
   float footprint=1.-smoothstep(.48,1.22,length(max(d-.4,0.))+.4);
   return 1.-opacity*footprint*(1.-smoothstep(.04,.26,abs(q.y)));
 }
 float groundVisibility(vec3 p){
   float visibility=1.;
   ${groundShadow ? shadow(groundShadow, 'groundTransform') : ''}
   ${lines(groundShadows, (s, i) => shadow(s, `groundTransforms[${i}]`))}
   return visibility;
 }
 float contactVisibility(vec3 p,vec3 n){
   if(n.y<.65)return 1.;
   float visibility=1.;
   ${lines(
     contacts?.planes,
     ({
       bounds,
       height,
       tolerance = 0.025,
     }) => `if(${inside('p', bounds)}&&abs(p.y-(${f(height)}))<${f(tolerance)})
        visibility=texture(contacts,p.xz*contactUV.xy+contactUV.zw).r;`,
   )}
   ${lines(
     occluders,
     ({
       center,
       radii,
       opacity,
       decay,
       core = 0,
       radius = 0,
       ellipse = false,
       tolerance = 0.01,
       material,
     }) => `
    if(${material == null ? 'true' : 'materialOf(materialCode)==' + f(material)}&&abs(p.y-(${f(center[1])}))<${f(tolerance)}){
       vec2 offset=p.xz-${v([center[0], center[2]], 2)};
       float edge=${ellipse ? `length(offset/${v(radii, 2)})-1.` : `square(offset,${v(radii, 2)})-${f(radius)}`};
       visibility-=${f(opacity)}*exp(-${f(decay)}*max(edge,0.))+${f(core)}*exp(-edge);
    }`,
   )}
    return max(0.,visibility)*groundVisibility(p);
 }
 float recessDepth(vec3 p){
   ${lines(recesses, ({ bounds, center, depth }) => `if(${inside('p', bounds)})return clamp((${f(center[1])}-p.y)/${f(depth)},0.,1.);`)}
   return 0.;
 }`,
  }
}

export function surfaceCode(options = {}, circuitCount) {
  const { materials = {}, mirrors, lighting } = options
  const { recesses, glazing, windows, accents } = materials
  const power = (i) => (i == null ? '1.' : `circuitPower[${indexOf(i, circuitCount)}]`)
  // Some finishes replace color but keep the stock bump (snow, glass,
  // clearcoat and the procedural wet film). Only bypass a fully replaced base.
  const independent = new Set(['paint', 'gloss', 'tile', 'steel', 'mirror', 'screen',
    'metallicPaint', 'composite', 'ice', 'cliff'])
  if (options.asphalt) {
    independent.add('wetAsphalt')
    independent.add('roadPaint')
  }
  const ids = Object.entries(materials.types ?? {})
    .filter(([name]) => independent.has(name))
    .map(([, id]) => id)
  for (const { id } of materials.surfaces ?? []) ids.push(id)
  const { palette, visibility } = finishRules(options)
  return `
 bool independentFinish(float kind){return ${member('kind', ids)};}
 float baseMaterial(float id){
    ${lines(materials.surfaces, ({ id }) => `if(id==${f(id)})return 8.;`)}
    ${substrate(materials.types)}
    return id;
 }${palette}
 vec3 localAccent(float id,vec3 p){
    ${lines(accents, ({ material, color, circuit }) => `if(id==${f(material)})return ${v(color)}*${power(circuit)};`)}
    return vec3(0.);
 }
 float fillVisibility(vec3 p){
   ${lighting?.fade ? `return mix(1.,smoothstep(${f(lighting.fade.range[0])},${f(lighting.fade.range[1])},dot(${v(lighting.fade.plane, 4)},vec4(p,1.))),${lighting.fade.band == null ? '1.' : 'stratum(' + indexOf(lighting.fade.band, 65536) + ',p)'});` : 'return 1.;'}
 }${visibility}
 vec3 brushedReflection(vec3 ray,float rough,vec3 gi){
   vec3 env=textureLod(radiance,ray,log2(152.*rough*rough)).rgb;
   ${lines(
     recesses,
     ({ bounds, center, radius, extent }) => `
    if(${inside('P', bounds)}&&P.y<${f(center[1])}){
       vec3 d=P-${v(center)};
       float travel=-d.y/max(ray.y,.03);
       float blur=.024+rough*.95*travel;
       float gap=square(d.xz+ray.xz*travel,${v(extent, 2)})-${f(radius)};
       float opening=(1.-smoothstep(-blur,blur,gap))*smoothstep(.02,.28,ray.y);
       env=mix(env,gi*1.05,smoothstep(.2,.62,ray.z)*.56);
       return mix(mix(env,gi,.32)*.77,env,opening);
    }`,
   )}
    return env;
 }
 float pane(vec3 v,vec3 normal,float roughness){
    vec3 ray=reflect(-v,normal);
    float value=0.;
    ${lines(
      windows,
      ({ normal, center, right, extent, softness, spread, bounds }) => `{
     vec3 axis=${v(normal)},d=P-${v(center)},tangent=${v(right)};
     float facing=dot(axis,ray),distanceToPlane=dot(axis,d);
     if(facing<-.1&&${inside('P', bounds)}){
       vec3 hit=d-ray*distanceToPlane/facing;
       vec2 q=vec2(dot(hit,tangent),dot(hit,cross(axis,tangent)));
       float soft=${f(softness)}+roughness*abs(distanceToPlane)*${f(spread)};
       value=max(value,1.-smoothstep(-soft,soft,square(q,${v(extent, 2)})));
     }
    }`,
    )}
    return value;
 }
 vec3 throughGlass(vec3 c,vec3 v){
   ${lines(
     glazing,
     ({ bounds, box, z, radius = 0, tint = [0.97, 0.997, 0.993] }) => `
    if(${inside('P', bounds)}&&(P.z-(${f(z)}))*(cameraPosition.z-(${f(z)}))<0.){
       vec2 q=P.xy+v.xy*((${f(z)}-P.z)/v.z);
       vec4 box=${v(box, 4)};
       vec2 corner=max(vec2(0.),vec2(box.x-q.x,q.y-box.w)+${f(radius)});
       if(all(greaterThanEqual(q,box.xy))&&all(lessThanEqual(q,box.zw))&&dot(corner,corner)<=${f(radius * radius)}){
          vec3 reflected=textureLod(radiance,vec3(-v.xy,v.z),1.25).rgb;
          c=mix(c*${v(tint)},reflected,.063+.39*pow(1.-abs(v.z),5.));
       }
    }`,
   )}
    return c;
 }
 bool seesMirror(vec3 p){
   ${lines(mirrors?.panes, ({ center, normal, size }, index) => `if(activeMirror==${f(index + 1)}&&distance(p,${v(center)})<${f(Math.hypot(...size) / 2 + 0.02)}&&abs(dot(p-${v(center)},${v(normal)}))<.02)return true;`)}
   return false;
 }`
}
