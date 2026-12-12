import { MathUtils, Vector3 } from 'three'
import { createViews } from '../../engine/camera.js'
import { observatory, desk, lamps, pivot, atlasSize } from './observatory.js'
import { sky } from './sky.js'

const presets = [
  [-0.85, 1.54, 5.52, 0.03, 2.02, 51],
  [4.07, 2.33, 3.64, 0.14, 2.29, 53],
  [-4.88, 2.25, -1.88, 0.21, 2.12, 48],
  [1.16, 2.56, -5.23, 0, 2.25, 54],
]
const views = createViews({
  presets,
  duration: 42,
  minimumAspect: 1.24,
  path: [
    presets[0],
    [1.7, 1.63, 4.88, 0.03, 2.1, 50],
    presets[1],
    [5.52, 2.6, 0.66, 0, 2.35, 55],
    [4.48, 2.87, -3.09, 0.07, 2.33, 53],
    presets[3],
    [-2.23, 1.84, -4.46, 0.21, 2.16, 54],
    presets[2],
    [-5.36, 2.87, 1.31, -0.12, 1.76, 50],
    [-3.56, 2.45, 4.27, -0.41, 1.92, 50],
  ],
  orbit: {
    circular: true,
    near: 2.75,
    far: 5.72,
    height: [1.07, 4.18],
    target: [1.22, 2.77],
    lift: [0.4, 2.8, 5.55],
  },
})
export const meridian = {
  id: 'meridian',
  title: 'Meridian',
  build: observatory,
  atlasSize,
  probes: { lo: [-7, 0, -7], hi: [7, 9, 7], dims: [33, 22, 33] },
  assets: { irradiance: '/meridian/irradiance.bin', probes: '/meridian/probes.bin' },
  lighting: {
    sun: new Vector3(-0.157, 0.312, -1).normalize(),
    sunlight: [0.255, 0.56, 1.28],
    skyTint: [0.058, 0.097, 0.22],
    core: desk,
    bulb: [1.42, 0.55, 0.13],
    lamps,
    lampColor: [1.35, 0.556, 0.158],
    lampRange: [8, 64],
    shadowCenter: [0, 3, 0],
    shadowRadius: 10,
    background: [0.053, 0.109, 0.29],
    exposure: 1.19,
    fog: 0.3,
    fogRange: 12,
  },
  focus: pivot,
  aperture: 0.35,
  environment: { center: pivot, exclude: 1.33 },
  dust: { count: 2600, intensity: 0.22, min: [-5, 0, -5], size: [10, 6, 10] },
  navigation: {
    radius: 5.76,
    obstacles: [
      { x: 0, z: 0, r: 1.62 },
      { x: -3.04, z: 1.52, r: 1.48 },
      { x: 3.27, z: -1.48, r: 1.1 },
    ],
    floor: (x, z) => 0.13 * (1 - MathUtils.smoothstep(Math.hypot(x, z), 1.86, 2.29)),
  },
  sky,
  atmosphere: { night: true, moonRadius: 0.068, stars: 1.35, cover: 0.055, offset: 0.21 },
  views,
}
