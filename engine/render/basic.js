import { Color, DoubleSide, GLSL3, Mesh, Scene, ShaderMaterial, Vector2, Vector3 } from 'three'
import { createContactMap } from '../contacts.js'
import { sceneCamera } from '../world.js'
import { sections } from './sections.js'
import { finishRules, materialDefines } from './surfaces.js'
import { noise } from '../shaders/common.glsl.js'
import { bump } from '../shaders/mesh.glsl.js'
import textile from '../shaders/textile.glsl.js'
import finishes from '../shaders/finishes.glsl.js'
import vertex from '../shaders/stone.vert.js'
import fragment, { inputs } from '../shaders/basic.frag.js'

// Draw straight to the canvas. Keep the model (including movable ranges),
// section transforms and camera so switching modes doesn't restart a visit.
export function basicScene(renderer, world, previous) {
  const { rendering = {}, lighting } = world
  const model = previous?.model ?? world.build()
  const camera = previous?.camera ?? sceneCamera(rendering.camera)
  camera.updateProjectionMatrix() // drop the previous frame's temporal jitter
  const parts = sections(rendering.sections)
  const { palette, visibility } = finishRules(rendering)
  const contacts = rendering.contacts && createContactMap(rendering.contacts)
  const old = previous?.uniforms
  const lamps = (power) => (power?.length ? power.reduce((a, b) => a + b, 0) / power.length : 0)
  const uniforms = {
    floorIndex: old?.floorIndex ?? { value: 1 },
    clockAngles: old?.clockAngles ?? { value: new Vector2() },
    spinCenter: { value: world.focus },
    time: { value: 0 },
    shadowPass: { value: false },
    contacts: { value: contacts?.texture },
    contactUV: { value: contacts?.uv },
    core: { value: lighting.core },
    sun: old?.sun ?? { value: lighting.sun },
    skyTint: old?.skyTint ?? { value: new Vector3(...lighting.skyTint) },
    exposure: old?.exposure ?? { value: lighting.exposure },
    lampsOn: old?.lampsOn ?? { value: lamps(old?.circuitPower?.value) },
    bounce: { value: 0 },
    shafts: { value: 0 },
  }
  const scene = new Scene()
  scene.background = new Color(...lighting.background)
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    side: DoubleSide,
    defines: {
      SECTION_TRANSFORM: 1,
      FINISHES: !!rendering.materials,
      ...materialDefines(rendering.materials?.types),
    },
    vertexShader: parts.vertex + vertex,
    fragmentShader: [
      inputs, parts.shared, parts.fragment, noise, textile, palette, visibility,
      ...(rendering.materials ? [bump, finishes] : []),
      fragment,
    ].join('\n'),
    uniforms,
  })
  scene.add(new Mesh(model.geometry, material))
  return {
    mode: 'basic',
    renderer,
    model,
    camera,
    uniforms,
    waves: undefined,
    environment: {
      change(look) {
        uniforms.sun.value.copy(look.sun)
        uniforms.skyTint.value.fromArray(look.sky)
        uniforms.exposure.value = look.exposure
        uniforms.lampsOn.value = lamps(look.switches)
        uniforms.clockAngles.value.fromArray(look.angles)
      },
      update: () => false,
    },
    setLevel(level) {
      uniforms.floorIndex.value = level
    },
    resize(width, height, ratio = 1) {
      renderer.setSize(Math.floor(width * ratio), Math.floor(height * ratio), false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    },
    render(time) {
      uniforms.time.value = time
      renderer.render(scene, camera)
    },
    reset() {},
    relight() {},
    moved() {
      contacts?.update()
    },
    dispose() {
      contacts?.dispose()
      material.dispose()
      model.geometry.dispose()
    },
  }
}
