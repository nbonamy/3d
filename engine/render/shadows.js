import { trackVersions } from './versions.js'

// The depth image depends on caster positions and cutout coverage. Changing
// the eye, lighting intensity, normals or a static world's clock is harmless.
export function shadowState(model, options, uniforms, water) {
  const { geometry } = model
  const rotors = options.sections?.rotors?.length
  const cutout = options.materials?.types?.cutout != null
  const changed = trackVersions()
  let dirty = true,
    floating = false,
    spinning = false
  function update(time, waveVersion) {
    const { position, pigment, uv, spin, lm } = geometry.attributes
    const paint = changed('pigment', pigment)
    if (water && paint) {
      floating = false
      for (let i = 0; i < pigment.count; i++) {
        const id = pigment.getW(i)
        if (id > 5.5 && id < 6.5) {
          floating = true
          break
        }
      }
    }
    if (changed('spin', spin)) {
      spinning = false
      if (spin)
        for (let i = 0; i < spin.count; i++) {
          if (spin.getW(i)) {
            spinning = true
            break
          }
        }
      dirty = true
    }
    // Always consume every version, even if an earlier test already hit.
    if (changed('position', position)) dirty = true
    if (changed('index', geometry.index)) dirty = true
    if (changed('range', geometry.drawRange.start, geometry.drawRange.count)) dirty = true
    if (changed('skin', model.skinning)) dirty = true
    if (changed('rigid', model.rigid)) dirty = true
    if (model.rigid && changed('slot', lm)) dirty = true
    if (cutout) {
      if (changed('uv', uv)) dirty = true
      if (changed('cutout', uniforms.cutoutMap.value)) dirty = true
    }
    const angles = uniforms.clockAngles.value
    if (rotors && changed('hands', angles.x, angles.y)) dirty = true
    if (spinning && changed('time', time)) dirty = true
    // A height field can advance with no change in geometry attributes.
    if (floating && changed('waves', waveVersion)) dirty = true
    const draw = dirty || paint
    dirty = false
    return draw
  }
  return {
    update,
    invalidate() {
      dirty = true
    },
  }
}
