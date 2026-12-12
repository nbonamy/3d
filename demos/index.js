import { heliostat } from './heliostat/index.js'
import { meridian } from './meridian/index.js'

export const scenes = [heliostat, meridian]
export function findScene(id = scenes[0].id) {
  const scene = scenes.find((item) => item.id === id)
  if (!scene) throw Error('Unknown scene ' + id)
  return scene
}
