import { Vector3 } from 'three'
import { blendKeys } from './layers.js'
export function lightWeights(keys, phase) {
  const [a, b, t] = blendKeys(keys, phase)
  return keys.map((_, i) => (i === a ? 1 - t : i === b ? t : 0))
}
export const profiles = {
  // Cloud cover, rain, snow, mist, skylight and direct sun transmission.
  clear: [0.07, 0, 0, 0, 1, 1],
  cloudy: [0.86, 0, 0, 0.04, 0.73, 0.09],
  rain: [0.98, 1, 0, 0.048, 0.4, 0.016],
  snow: [0.95, 0, 1, 0.067, 1.01, 0.064],
  fog: [0.89, 0, 0, 0.86, 0.61, 0.044],
}
export const weatherTypes = Object.keys(profiles)
const scale = (rgb, k) => rgb.map((v) => v * k)
const mix = (a, b, x) => a.map((v, i) => v + (b[i] - v) * x)
function smooth(a, b, v) {
  const x = Math.max(0, Math.min(1, (v - a) / (b - a)))
  return x * x * (3 - 2 * x)
}

// Everything is scene-linear here. The controls specify the world, and the
// viewer picks the exposure and direct/indirect light balance.
export function daylight({
  minutes,
  solar,
  weather = 'clear',
  switches = [],
  phases = [0, 1 / 3, 2 / 3, 1],
}) {
  const hour = minutes / 60
  const { direction, phase, season } = solar
  const sun = direction.clone()
  const height = sun.y
  const [cover, rain, snow, mist, transmission, direct] =
    typeof weather === 'string' ? profiles[weather] : weather
  const day = smooth(-0.17, 0.46, height)
  const twilight = smooth(-0.23, -0.018, height) * (1 - smooth(0.006, 0.42, height))
  const horizonGlow = twilight * (1 - cover * 0.92)
  const high = smooth(0.03, 0.62, height)
  const afternoon = smooth(0.35, 0.65, phase)
  const warmth = mix([1.15, 0.59, 0.35], [1.25, 0.448, 0.134], afternoon)
  const skyBase = mix([0.99, 1.1, 1.3], [0.913, 1.048, 1.24], cover)
  const night = [0.011, 0.024, 0.057]
  let sky = mix(night, skyBase, day)
  sky = scale(sky, transmission * (0.78 + 0.22 * high))
  sky = sky.map((v, i) => v + horizonGlow * [0.144, 0.032, 0.002][i])
  const sunlight = scale(
    mix(mix([1, 0.38, 0.17], [1, 0.247, 0.052], afternoon), [1, 0.904, 0.777], smooth(0.0, 0.59, height)),
    (1.88 + 0.29 * (1 - high)) * smooth(0.001, 0.155, height) * direct,
  )
  // The separate artistic moon arc only lights the scene once the sun has set.
  const orbit = ((hour + 6) % 24) / 12
  const bearing = (orbit - 0.5) * 3.34
  const moon = new Vector3(
    Math.sin(bearing),
    0.364 * Math.sin(orbit * Math.PI),
    -Math.cos(bearing),
  ).normalize()
  const moonlight = scale(
    [0.023, 0.052, 0.093],
    (1 - cover) ** 2 * smooth(0.012, 0.25, moon.y) * smooth(0.04, 0.2, -height),
  )
  const horizon = mix(mix([0.023, 0.044, 0.096], [1.28, 1.63, 2.3], day), warmth, horizonGlow * 0.92)
  // No negative-height direct source or discontinuity in the shadow projection at midnight.

  sun.y = Math.max(0.00001, height)
  sun.normalize()

  const lightCount = switches.reduce((s, x) => s + x, 0)
  const exposure = 1.365 + (1 - day) * (0.37 + 0.95 / (1 + lightCount)) + (1 - transmission) * 0.5
  return {
    solar: direction,
    sun,
    sunlight,
    moon,
    moonlight,
    sky,
    horizon,
    day,
    twilight,
    weather: [cover, rain, snow, mist],
    switches,
    season,
    sunMix: lightWeights(phases, phase),
    exposure,
    fog: 0.25 * direct * smooth(0.01, 0.17, height) * (1 - 0.58 * high) + 0.018,
    angles: [(hour * Math.PI) / 6, ((minutes % 60) * Math.PI) / 30],
    animated: !!(rain || snow),
  }
}
