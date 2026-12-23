import { Box3, Frustum, Matrix4, Vector3 } from 'three'
import { blendKeys } from '../layers.js'

// Apply a daylight sample to every pass in the scene. Time controls,
// navigation and persistence stay with the host application.
export function environment(rendering, camera, u, relight) {
  const { responses, weather, exposure, lighting } = rendering
  const areas = (weather?.visibility ?? []).map(({ min, max, rainOnly }) => ({
    rainOnly,
    box: new Box3(new Vector3(...min), new Vector3(...max)),
  }))
  const clip = new Matrix4(),
    frustum = new Frustum()
  let look
  function change(sample) {
    look = sample
    const moonUp = look.moonlight.some((x) => x > 0)
    const power = u.circuitPower.value
    if (power.length && power.length !== look.switches.length)
      throw RangeError('Circuit count does not match the light controls')
    if (power.length) power.set(look.switches)
    u.sun.value.copy(moonUp ? look.moon : look.sun)
    u.sunlight.value.fromArray(moonUp ? look.moonlight : look.sunlight)
    u.skyTint.value.fromArray(look.sky)
    u.horizon.value.fromArray(look.horizon)
    if (responses?.seasons?.length) {
      if (look.sunMix.length !== 4) throw Error('A solar layer requires four sample weights')
      u.seasonKeys.value.fromArray(blendKeys(responses.seasons, look.season))
      u.sunWeights.value.fromArray(look.sunMix).multiplyScalar(moonUp ? 0 : 1)
    }
    u.conditions.value.fromArray(look.weather)
    u.clockAngles.value.fromArray(look.angles)
    u.dayLight.value = look.day
    u.leafCover.value = Math.min(1, Math.max(0, (look.season + 0.23) * 2.5))
    u.fogDensity.value = look.fog
    u.exposure.value = look.exposure
    const primary = lighting?.primary
    if (primary?.color)
      u.bulb.value
        .fromArray(primary.color)
        .multiplyScalar(primary.circuit == null ? 1 : power[primary.circuit])
    if (lighting?.fixtures?.color) u.lampColor.value.fromArray(lighting.fixtures.color)
    relight({ sun: look.solar, moon: look.moon, weather: look.weather, rotation: look.angles[0] / 2 })
  }
  function visibleWeather() {
    if (!look.animated || !weather) return false
    if (!areas.length) return true
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    return areas.some(({ box, rainOnly }) => (!rainOnly || look.weather[1] > 0) && frustum.intersectsBox(box))
  }
  function update({ overview = false, reducedMotion = false, seconds = 0 } = {}) {
    if (!look) return false
    if (exposure) {
      const { outside, night = 0, day = 0, overviewScale = 1, steps = rendering.volumetrics?.steps ?? 56, overviewSteps = steps } = exposure
      const p = camera.position
      const outdoor = outside
        ? Math.min(1, Math.max(0, p.x * outside[0] + p.y * outside[1] + p.z * outside[2] + outside[3]))
        : 0
      const adaptation = 1 + outdoor * (night * (1 - look.day) + day * look.day)
      u.exposure.value = look.exposure * (overview ? overviewScale : adaptation)
      u.shafts.value = rendering.volumetrics === false || (overview && exposure.overviewShafts === false) ? 0 : 1
      u.steps.value = overview ? overviewSteps : steps
    }
    const animated = !reducedMotion && visibleWeather()
    u.weatherTime.value = animated ? seconds : (weather?.stillTime ?? 0)
    return animated
  }
  return { change, update }
}
