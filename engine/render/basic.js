import { batches } from './batches.js'
import { bindDetail } from './detail.js'
import { skyVertex } from '../sky.js'
import { createSprites } from './sprites.js'
import { createBlend } from './transparent.js'
import { staticCache } from './static-cache.js'
import {
  BackSide,
  BoxGeometry,
  Color,
  DepthTexture,
  Matrix4,
  DoubleSide,
  GLSL3,
  Mesh,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from 'three'
import { createContactMap } from '../contacts.js'
import { sceneCamera } from '../world.js'
import { sections } from './sections.js'
import { finishRules, materialDefines } from './surfaces.js'
import { noise } from '../shaders/common.glsl.js'
import { bump } from '../shaders/mesh.glsl.js'
import textile from '../shaders/textile.glsl.js'
import vertex from '../shaders/stone.vert.js'
import fragment, { inputs } from '../shaders/basic.frag.js'
import screen from '../shaders/screen.vert.js'

// Basic draws directly at 100%. Only a smaller scene needs a separate
// framebuffer. Keep the same MSAA coverage and expose its depth to copies.
function scaledOutput(renderer) {
  const target = new WebGLRenderTarget(1, 1, {
    colorSpace: SRGBColorSpace,
    samples: Math.min(renderer.capabilities.samples, renderer.capabilities.maxSamples),
    depthTexture: new DepthTexture(1, 1),
  })
  const quad = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      glslVersion: GLSL3,
      uniforms: { image: { value: target.texture } },
      depthTest: false,
      depthWrite: false,
      vertexShader: screen,
      fragmentShader: `
        in vec2 st;
        uniform sampler2D image;
        out vec4 color;
        void main(){color=linearToOutputTexel(texture(image,st));}`,
    }),
  )
  quad.frustumCulled = false
  function dispose() {
    target.dispose()
    quad.geometry.dispose()
    quad.material.dispose()
  }
  return { target, quad, dispose }
}

// Keep the model (including movable ranges),
// section transforms and camera so switching modes doesn't restart a visit.
export function basicScene(renderer, world, previous) {
  const { rendering = {}, lighting } = world
  const model = previous?.model ?? world.build()
  const cacheOptions = !model.skinning && rendering.staticCache
  bindDetail(model.geometry, world.surfaces.defines)
  const camera = previous?.camera ?? sceneCamera(rendering.camera)
  camera.updateProjectionMatrix() // drop the previous frame's temporal jitter
  const parts = sections(rendering.sections)
  const { palette, visibility } = finishRules(rendering)
  const contacts = rendering.contacts && createContactMap(rendering.contacts)
  const old = previous?.uniforms
  const lamps = (power) => (power?.length ? power.reduce((a, b) => a + b, 0) / power.length : 0)
  const uniforms = {
    ...world.surfaces.uniforms,
    ...model.skinning?.uniforms,
    rigidMatrices: { value: model.rigid?.matrices },
    groundTransform: old?.groundTransform ?? { value: new Matrix4() },
    cutoutMap: { value: world.cutoutMap },
    motionBlur: old?.motionBlur ?? { value: 0 },
    hemisphere: { value: rendering.hemisphere ?? 0 },
    ledIntensity: old?.ledIntensity ?? { value: 1 },
    haze: { value: new Vector3(...(rendering.haze?.color ?? lighting.skyTint)) },
    hazeDensity: { value: rendering.haze?.density ?? 0 },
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
  if (cacheOptions) uniforms.capturingStatic = { value: false }
  // Store display values before MSAA resolves, just as on the default framebuffer.
  const output = cacheOptions
    ? `uniform bool capturingStatic;
       vec4 displayTexel(vec4 c){return capturingStatic?sRGBTransferOETF(c):linearToOutputTexel(c);}`
    : '#define displayTexel linearToOutputTexel'
  const sprites = rendering.sprites && createSprites(rendering.sprites, world.spriteMap)
  if (sprites) scene.add(sprites.mesh)
  scene.background = new Color(...lighting.background)
  let sky
  if (world.sky && (world.skyMap || rendering.basicSky)) {
    sky = new Mesh(
      new BoxGeometry(2, 2, 2),
      new ShaderMaterial({
        glslVersion: GLSL3,
        side: BackSide,
        depthWrite: false,
        uniforms: { ...uniforms, solar: uniforms.sun, panorama: { value: world.skyMap } },
        vertexShader: skyVertex,
        fragmentShader: `
        ${world.skyMap ? 'uniform sampler2D panorama;' : ''}
        uniform vec3 skyTint,sun,solar;
        uniform float time;
        const float PI=3.14159265;
        in vec3 direction;
        out vec4 color;
        ${output}
        ${noise}
        vec3 skyRadiance(vec3 d){return skyTint*(.85-.44*max(d.y,0.));}
        ${world.sky}
        void main(){color=displayTexel(vec4(atmosphere(normalize(direction)),1.));}
      `,
      }),
    )
    sky.frustumCulled = false
    sky.renderOrder = 1000
    scene.add(sky)
  }
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    side: DoubleSide,
    defines: {
      ...world.surfaces.defines,
      BONE_PALETTE: !!model.skinning,
      RIGID_PALETTE: !!model.rigid,
      HAS_SPIN: model.geometry.hasAttribute('spin'),
      STATIC_CACHE: !!cacheOptions,
      SECTION_TRANSFORM: 1,
      FLOOR_OPENINGS: !!rendering.sections?.overview?.levels?.some((level) => level.opening),
      FINISHES: !!rendering.materials,
      ...materialDefines(rendering.materials?.types),
    },
    vertexShader: parts.vertex + vertex,
    fragmentShader: [
      inputs,
      output,
      parts.shared,
      parts.fragment,
      noise,
      textile,
      palette,
      visibility,
      ...(rendering.materials ? [bump, world.surfaces.shader] : []),
      world.surfaces.custom,
      fragment,
    ].join('\n'),
    uniforms,
  })
  const mesh = new Mesh(model.geometry, material)
  scene.add(mesh)
  const blend = createBlend(mesh, world)
  if (blend) scene.add(blend)
  const geometryPasses = batches(scene, mesh, world, { blend })
  const cache = cacheOptions
    ? staticCache(renderer, scene, camera, model, mesh, sky, cacheOptions)
    : null
  let scaled
  function reset() {
    cache?.reset()
  }
  return {
    mode: 'basic',
    setStaticCache: cache?.enable,
    setSprites: sprites?.setSprites,
    setLensDrops() {},
    renderer,
    model,
    camera,
    focus: previous?.focus ?? world.focus.clone(),
    uniforms,
    waves: undefined,
    environment: {
      change(look) {
        reset()
        uniforms.sun.value.copy(look.sun)
        uniforms.skyTint.value.fromArray(look.sky)
        uniforms.exposure.value = look.exposure
        uniforms.lampsOn.value = lamps(look.switches)
        uniforms.clockAngles.value.fromArray(look.angles)
      },
      update: () => false,
    },
    setLevel(level) {
      if (level !== uniforms.floorIndex.value) reset()
      uniforms.floorIndex.value = level
    },
    resize(width, height, aspect) {
      reset()
      renderer.setSize(width, height, false)
      camera.aspect = aspect
      camera.updateProjectionMatrix()
    },
    resizeTargets(w, h) {
      reset()
      if (w === renderer.domElement.width && h === renderer.domElement.height) {
        scaled?.dispose()
        scaled = undefined
      } else {
        scaled ??= scaledOutput(renderer)
        scaled.target.setSize(w, h)
      }
    },
    render(time, still, copies) {
      uniforms.time.value = time
      if (scaled) renderer.setRenderTarget(scaled.target)
      try {
        cache?.update()
        geometryPasses.render(renderer, camera)
      } finally {
        if (scaled) renderer.setRenderTarget(null)
      }
      if (scaled) renderer.render(scaled.quad, camera)
      copies?.render(renderer, camera, scaled?.target.depthTexture)
    },
    setShadowCenter() {},
    setTemporal() {},
    reset,
    relight() {},
    moved() {
      contacts?.update()
      reset()
    },
    dispose() {
      geometryPasses.dispose()
      scaled?.dispose()
      cache?.dispose()
      sky?.geometry.dispose()
      sky?.material.dispose()
      blend?.material.dispose()
      sprites?.dispose()
      contacts?.dispose()
      material.dispose()
      model.geometry.dispose()
    },
  }
}
