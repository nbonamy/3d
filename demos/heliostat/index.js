import { createHall, sun, sunlight, core, lanterns, atlasSize, probes } from './hall.js'
import { navigation, water } from './layout.js'
import { views } from './views.js'
import { sky } from './sky.js'

export const heliostat = {
  id: 'heliostat',
  title: 'Heliostat',
  build: createHall,
  atlasSize,
  probes,
  assets: { irradiance: '/irradiance.bin', probes: '/probes.bin' },
  lighting: {
    sun,
    sunlight,
    skyTint: [0.4, 0.95, 1.55],
    core,
    bulb: [3.8, 1.41, 0.325],
    lamps: lanterns,
    lampColor: [0.66, 0.22, 0.043],
    shadowCenter: [0, 3, 2],
    shadowRadius: 17,
    background: [1.3, 1.68, 2.05],
    exposure: 0.91,
    fog: 1,
  },
  focus: core,
  environment: { center: core, exclude: 2.26 },
  dust: { count: 5300, min: [-7, 0, -5], size: [14, 8, 17] },
  sky,
  atmosphere: { cover: 0.18, offset: 0.54 },
  navigation,
  views,
  water,
}
