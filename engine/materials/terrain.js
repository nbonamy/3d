import { Vector3 } from 'three'
import { rock, frost, aggregate, film } from './terrain.glsl.js'

export const terrainNames = ['cliff', 'snow', 'ice', 'wetAsphalt', 'roadPaint']

// Optional presets. The renderer only sees the requested maps, shading
// functions and reflection capabilities, independent of material names.
export function addTerrainPresets(plan, rendering) {
  const { materials: { types = {} } = {}, asphalt } = rendering
  const { uniforms, maps, helpers, cases } = plan
  const frozen = types.snow != null || types.ice != null
  const reflective = types.wetAsphalt != null || types.roadPaint != null
  const detailed = reflective && !!asphalt
  for (const [name, size, active] of [
    ['cliff', 8, types.cliff != null],
    ['snow', 4, types.snow != null],
    ['ice', 6, types.ice != null],
    ['asphalt', 4, detailed],
  ]) {
    const { tileSize = size, relief = 1, wetness = 1 } = rendering[name] || {}
    if (
      ![tileSize, relief, wetness].every(Number.isFinite) ||
      tileSize <= 0 ||
      relief < 0 ||
      wetness < 0 ||
      wetness > 1
    )
      throw RangeError('Invalid surface scale, relief or wetness')
    if (!active) continue
    uniforms[name + 'Params'] = { value: new Vector3(tileSize, relief, wetness) }
    maps.push({
      key: name,
      uniform: name + 'Map',
      srgb: name !== 'asphalt',
      mapDefine: name.toUpperCase() + '_MAP',
    })
  }
  if (types.cliff != null) {
    helpers.push(rock)
    cases.push(`if(kind==MAT_CLIFF){
        cliffSurface(n,diffuse,f0,rough);
        return;
    }`)
  }
  if (frozen) {
    helpers.push(frost)
    cases.push(`if(kind==MAT_SNOW||kind==MAT_ICE){
        coated=kind==MAT_ICE;
        frozenSurface(coated,n,diffuse,f0,rough);
        return;
    }`)
  }
  if (detailed) {
    helpers.push(aggregate)
    cases.push(`if(kind==MAT_WETASPHALT||kind==MAT_ROADPAINT){
        bool paint=kind==MAT_ROADPAINT;
        roadSurface(paint,drainage,n,diffuse,f0,rough);
        reflection=asphaltParams.z*(paint?.42:1.);
        return;
    }`)
  } else if (reflective) cases.push(film)
  plan.triplanar = frozen || types.cliff != null
  plan.reflections = reflective
  plan.scatter = detailed
}
