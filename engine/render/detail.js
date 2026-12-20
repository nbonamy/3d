import { scalar as f } from './regions.js'

// Only materials requesting procedural detail need the original positions.
// Preserve them when switching renderers after a transform or context loss.
export function bindDetail(geometry, defines) {
  if (defines.OBJECT_DETAIL && !geometry.hasAttribute('restPosition'))
    geometry.setAttribute('restPosition', geometry.attributes.position.clone())
}

export function surfaceLayers(plan, layers = []) {
  const ids = new Set()
  const masks = new Map()
  const rules = []
  for (const { id, mask, flakes = 0, beads = 0 } of layers) {
    if (!Number.isSafeInteger(id) || id < 0 || ids.has(id)) throw RangeError('Invalid or duplicate layer ID')
    ids.add(id)
    if (![flakes, beads].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
      throw RangeError('Layer strengths must be in [0, 1]')
    if (mask != null) {
      if (typeof mask !== 'string' || !mask) throw TypeError('Expected a layer mask texture key')
      if (!masks.has(mask)) {
        const uniform = 'layerMask' + masks.size
        masks.set(mask, uniform)
        plan.maps.push({ key: mask, uniform, srgb: false })
        plan.helpers.push('uniform sampler2D ' + uniform + ';')
      }
      rules.push(`if(kind==${f(id)}) wear=texture(${masks.get(mask)},coord).rgb;`)
    }
    if (flakes || beads) {
      plan.defines.OBJECT_DETAIL = 1
      rules.push(`if(kind==${f(id)}) detail=vec2(${f(flakes)},${f(beads)});`)
    }
  }
  return rules.join('\n')
}
