import { scalar as f, vector as v, lines, inside } from './regions.js'

// Exposure is a union of volumes. A plane provides a smooth transition at
// each opening. Farther inside, the interior stays dry.
export function weatherCode({ exposure, rippleHeight = 1e6, particles } = {}) {
  const field = (regions) =>
    regions?.length
      ? `
 float value=0.;
 ${lines(regions, ({ bounds, plane, fade = [0, 0.15] }) => `if(${inside('p', bounds)})value=max(value,${plane ? `smoothstep(${f(fade[0])},${f(fade[1])},dot(${v(plane, 4)},vec4(p,1.)))` : '1.'});`)}
 return value;`
      : 'return 1.;'
  return {
    surfaces: `const float rippleCeiling=${f(rippleHeight)};
 float exposureAt(vec3 p){${field(exposure)}}`,
    particles: `float particleVisibility(vec3 p){
 ${particles?.overview ? `if(isOverview()&&!(${particles.overview.map(({ level, bounds }) => `(floorIndex==${f(level)}&&${inside('p', bounds)})`).join('||') || 'false'}))return 0.;` : ''}
 ${field(particles?.exposure ?? exposure)}
 }`,
  }
}
