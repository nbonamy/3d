import { createViews } from '../../engine/camera.js'

const presets = [
  [5.3, 1.32, 12.8, -0.6, 1.32, 43],
  [0, 1.63, 10.86, 0, 2.23, 43],
  [-4.1, 1.85, 10, 0.6, 2.19, 43],
  [-1.92, 3.52, 4.53, 0.02, 3.06, 41],
]

const path = [
  presets[0],
  [3, 1.52, 11.82, 0, 1.95, 41],
  presets[1],
  presets[2],
  [-5.89, 2.52, 6.25, 0, 2.32, 44],
  presets[3],
  [0.73, 2.84, 4.64, 0, 3.07, 39],
  [3.84, 1.89, 6.73, -0.31, 2.64, 44],
  [6.25, 2.91, 9.86, -0.43, 1.83, 45],
]

export const views = createViews({
  presets,
  path,
  duration: 54,
  orbit: {
    yaw: 1.38,
    near: 3.57,
    far: 13.95,
    halfWidth: 6.95,
    height: [0.99, 6.58],
    target: [1.28, 3.12],
    lift: [1.7, 4, 13.8],
  },
})
