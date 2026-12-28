// Both the reflection resolve and the direct-to-grade path use the
// integrated density between camera and hit point, in world metres.
export function haze(mat, uniform) {
  const height = mat.defines.HEIGHT_HAZE
  if (height) uniform('hazeHeight', 'vec2')
  return /* wgsl */ `
${height ? `fn hazeFraction(eyeY: f32, dy: f32) -> f32 {
  let top = (eyeY - u.hazeHeight.x + max(0.0, dy)) * u.hazeHeight.y;
  if (top <= 0.0) { return 1.0; }
  let span = abs(dy) * u.hazeHeight.y;
  let rise = min(top, span);
  var mean = exp(-top + .5 * rise);
  if (rise >= .001) { mean = exp(rise - top) * (1.0 - exp(-rise)) / rise; }
  if (top >= span) { return mean; }
  return mix(1.0, mean, top / span);
}
` : ''}
fn distanceHaze(surface: vec3f, p: vec3f) -> vec3f {
  var air = u.haze;
  if (u.sunGlow > 0.0) {
    let mu = dot(basis(u.toWorld) * normalize(p), u.sun);
    let phase = 1.0 / (1.0 + 8.0 * max(0.0, 1.0 - mu));
    air += u.sunlight * u.sunGlow * phase * phase;
  }
  var depth = length(p) * u.hazeDensity;
  ${height ? 'depth *= hazeFraction(u.toWorld[3].y, (basis(u.toWorld) * p).y);' : ''}
  return mix(air, surface, exp(-depth));
}
`
}
