import { PlaneGeometry } from 'three'
import { createModelBuilder } from '../engine/index.js'
import { stadium } from './stadium.js'
import { sky } from './sky.js'
import { materials, textures } from './materials.js'

function lanes(b) {
  const lanes = new PlaneGeometry(12.2, 320).rotateX(-Math.PI / 2)
  const { uv } = lanes.attributes
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 5 + 0.5, uv.getY(i) * 80)
  b.emit(lanes, [0.84, 0.77, 0.71, 10])
  const grass = [0.031, 0.076, 0.044, 18]
  const chalk = [0.48, 0.48, 0.41, 8]
  for (const s of [-1, 1]) {
    b.box(s * 6.37, -0.018, 0, 0.54, 0.04, 320, [0.058, 0.15, 0.15, 8])
    b.box(s * 6.62, 0.02, 0, 0.08, 0.08, 320, chalk)
    b.box(s * 56.65, -0.13, 0, 100, 0.2, 320, grass)
  }
}

export function track(runner) {
  return {
    build() {
      const b = createModelBuilder(64)
      lanes(b)
      stadium(b)
      const finishes = {
        Singlet: [1.65, 1.86, 1.48, 12],
        Skin: [1, 1, 1, 13],
        Hair: [1, 1, 1, 14],
        Visor: [1, 1, 1, 15],
      }
      runner.traverse((node) => {
        if (node.isSkinnedMesh) b.skinned(node, finishes[node.material.name] ?? [1, 1, 1, 11])
      })
      return b.finish()
    },
    sky,
    textures: textures(),
    aperture: 1.24,
    focus: [0, 1, 0],
    environment: { center: [0, 1.3, 0], exclude: 3, resolution: 128 },
    lighting: {
      sun: [1, 0.196, -0.135],
      sunlight: [4.3, 2.52, 1.48],
      ambient: 0.44,
      skyTint: [0.82, 0.94, 1.18],
      exposure: 0.85,
      shadowRadius: 8,
    },
    rendering: {
      shadow: { size: 1536 },
      camera: { fov: 33, near: 0.045, far: 170 },
      hemisphere: 0.6,
      temporal: false,
      volumetrics: false,
      basicSky: true,
      materials,
      sections: { nonCasters: [5, 16, 17, 18] },
      groundShadows: [
        { size: [0.2, 0.34], opacity: 0.78 },
        { size: [0.2, 0.34], opacity: 0.78 },
      ],
      haze: { color: [0.35, 0.3, 0.34], density: 0.005, sunGlow: 0.104 },
    },
  }
}
