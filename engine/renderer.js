import { bindDetail } from './render/detail.js'
import * as T from 'three'
import { rng } from './geometry.js'
import { sceneCamera } from './world.js'
import { createSky } from './sky.js'
import { createGlass } from './render/glass.js'
import { createLensDrops } from './render/lens.js'
import { createSprites } from './render/sprites.js'
import { programs } from './render/programs.js'
import { createMirrors } from './mirrors.js'
import { createContactMap } from './contacts.js'
import { environment as createEnvironment } from './render/environment.js'
import { createWaves } from './water.js'
import surface from './shaders/surface.glsl.js'
import waterVert from './shaders/water.vert.js'
import waterFrag from './shaders/water.frag.js'
import screenVert from './shaders/screen.vert.js'
import depth from './shaders/depth.glsl.js'
import compose from './shaders/compose.frag.js'
import volume from './shaders/volume.frag.js'
import bloom from './shaders/bloom.frag.js'
import temporal from './shaders/temporal.frag.js'
import finish from './shaders/finish.frag.js'

const v3 = (...args) => new T.Vector3(...args)
const u = (value) => ({ value })
function shader(vertexShader, fragmentShader, uniforms, options = {}) {
  return new T.ShaderMaterial({ glslVersion: T.GLSL3, vertexShader, fragmentShader, uniforms, ...options })
}
function hdr(depthBuffer = false) {
  const rt = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer })
  if (depthBuffer) rt.depthTexture = new T.DepthTexture(1, 1)
  return rt
}
function matrix(camera) {
  camera.updateMatrixWorld()
  return new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
}
export function prepareScene(renderer, world, stone, bronze, atlas, data, volumeNoise, layers) {
  const { probes, atlasSize, lighting, environment, water, rendering: options = {} } = world
  const { sun, sunlight, core = world.focus, lamps = [], shadowRadius, shadowCenter } = lighting
  const { shadow: shadows = {}, weather } = options
  const shadowsEnabled = shadows !== false
  const environmentReflections = options.environmentReflections !== false
  const dust = weather?.particles ?? world.dust ?? { min: [0, 0, 0], size: [1, 1, 1], count: 0 }
  let temporalAA = options.temporal !== false
  const jitter = new T.Vector2()
  const sharp = options.sprites?.sharp === true
  const contacts = options.contacts && createContactMap(options.contacts)
  const pipeline = programs(world, lamps, layers, contacts)
  const { common, defines } = pipeline
  if (atlas.byteLength !== atlasSize * atlasSize * 4) throw Error('Missing lightmap')
  const lightmap = new T.DataTexture(new Uint8Array(atlas), atlasSize, atlasSize)
  lightmap.needsUpdate = true
  lightmap.magFilter = T.LinearFilter
  lightmap.generateMipmaps = false
  lightmap.minFilter = T.LinearFilter
  if (data.byteLength !== probes.dims.reduce((x, y) => x * y, 4)) throw Error('Missing probe bake')
  const grid = new T.Data3DTexture(new Uint8Array(data), ...probes.dims)
  grid.minFilter = grid.magFilter = T.LinearFilter
  grid.needsUpdate = true
  const camera = sceneCamera(options.camera)
  // Keep the lens on a moving subject without shifting the world or its probe.
  const focus = world.focus.clone()
  const mirrorCam = water ? camera.clone() : null
  const light = new T.OrthographicCamera(
    -shadowRadius,
    shadowRadius,
    shadowRadius,
    -shadowRadius,
    shadows.near ?? 0.1,
    shadows.far ?? 66,
  )
  const center = v3(...shadowCenter)
  light.position
    .copy(sun)
    .multiplyScalar(shadows.distance ?? 31)
    .add(center)
  light.lookAt(center)
  const size = Math.min(renderer.capabilities.maxTextureSize, shadows.size ?? 3072)
  const shadow = shadowsEnabled ? new T.WebGLRenderTarget(size, size) : null
  const z = shadowsEnabled ? new T.DepthTexture(size, size) : null
  if (shadow) {
    shadow.depthTexture = z
    z.compareFunction = T.LessEqualCompare
    z.minFilter = z.magFilter = T.LinearFilter
  }
  const scene = new T.Scene()
  const mirror = water ? hdr(true) : null,
    main = hdr(true),
    fog = hdr(),
    combined = hdr()
  const sprites =
    options.sprites && createSprites(options.sprites, world.spriteMap, sharp && main.depthTexture, jitter)
  const env = environmentReflections ? new T.WebGLCubeRenderTarget(environment.resolution ?? 256, {
    type: T.HalfFloatType,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  }) : null
  const capture = env ? new T.CubeCamera(environment.near ?? 0.08, environment.far ?? 70, env) : null
  capture?.position.copy(environment.center)
  const uniforms = {
    ...pipeline.uniforms,
    clipRange: u(new T.Vector2(camera.near, camera.far)),
    rippleMap: u(null),
    poolBounds: u(water?.bounds),
    grid: u(grid),
    gridLo: u(v3(...probes.lo)),
    gridHi: u(v3(...probes.hi)),
    lamps: u(lamps),
    lampColor: u(v3(...(lighting.lampColor ?? [0, 0, 0]))),
    lampRange: u(new T.Vector2(...(lighting.lampRange ?? [2, 8]))),
    skyTint: u(v3(...lighting.skyTint)),
    bulb: u(v3(...(lighting.bulb ?? [0, 0, 0]))),
    environmentCenter: u(environment.center),
    environmentExclusion: u(environment.exclude),
    sceneProjection: u(camera.projectionMatrix),
    reflectionDistance: u(options.reflections?.distance ?? 23),
    reflectionRipple: u(options.reflections?.ripple ?? 1),
    haze: u(v3(...(options.haze?.color ?? lighting.skyTint))),
    hazeDensity: u(options.haze?.density ?? 0),
    sunGlow: u(options.haze?.sunGlow ?? 0),
    fogDensity: u(lighting.fog),
    fogRange: u(lighting.fogRange ?? 33),
    dustIntensity: u(dust.intensity ?? 1),
    dustRange: u(new T.Vector2(dust.min[1], dust.size[1])),
    sun: u(sun),
    sunlight: u(v3(...sunlight)),
    core: u(core),
    spinCenter: u(world.focus),
    shadowAtlas: u(z),
    lightMatrix: u(matrix(light)),
    shadowFade: u(0),
    bronzeMap: u(bronze),
    stoneMap: u(stone),
    lightmap: u(lightmap),
    mirror: u(null),
    mirrorDepth: u(null),
    mirrorMatrix: u(new T.Matrix4()),
    radiance: u(null),
    focus: u(10),
    apertureScale: u(world.aperture ?? 1),
    sizeScale: u(1),
    frame: u(0),
    time: u(0),
    bounce: u(1),
    pass: u(0),
    shafts: u(options.volumetrics === false ? 0 : 1),
    exposure: u(lighting.exposure),
    steps: u(56),
    eye: u(camera.position),
    inverseProjection: u(camera.projectionMatrixInverse),
    toWorld: u(camera.matrixWorld),
    zBuffer: u(main.depthTexture),
    sceneImage: u(main.texture),
    fogImage: u(fog.texture),
  }
  const model = world.build()
  const { geometry, skinning } = model
  if (skinning) {
    defines.BONE_PALETTE = 1
    Object.assign(uniforms, skinning.uniforms)
  }
  bindDetail(geometry, defines)
  const mesh = new T.Mesh(
    geometry,
    shader(pipeline.vertex, pipeline.fragment, uniforms, { side: T.DoubleSide, defines }),
  )
  scene.add(mesh)
  const glass = defines.HAS_TINTED_GLASS && createGlass(geometry, pipeline, uniforms, options)
  if (glass) scene.add(glass)
  if (sprites && !sharp) scene.add(sprites.mesh)
  const mirrors = options.mirrors && createMirrors(options.mirrors, renderer, camera, mesh, uniforms)
  const depthOnly = shader(pipeline.vertex, pipeline.depth, uniforms, {
    side: T.DoubleSide,
    colorWrite: false,
    defines,
  })
  function cast() {
    uniforms.shadowPass.value = true
    sky.mesh.visible = false
    scene.overrideMaterial = depthOnly
    renderer.setRenderTarget(shadow)
    renderer.render(scene, light)
    renderer.setRenderTarget(null)
    scene.overrideMaterial = null
    sky.mesh.visible = true
    uniforms.shadowPass.value = false
  }
  renderer.setClearColor(new T.Color(...lighting.background))
  let bakedEnvironment
  function updateEnvironment() {
    uniforms.pass.value = 2
    uniforms.radiance.value = null
    capture.update(renderer, scene)
    uniforms.radiance.value = env.texture
    bakedEnvironment = uniforms.bounce.value
  }
  let pool, waves
  if (water) {
    const [width, depth] = water.extent
    const [x, z] = water.center
    pool = new T.Mesh(
      new T.PlaneGeometry(width, depth, width * 8, depth * 8).rotateX(-Math.PI / 2).translate(x, 0, z),
      shader(surface + waterVert, common + surface + waterFrag, uniforms),
    )
    scene.add(pool)
    waves = createWaves(water, camera, mesh, renderer, post, draw)
  }
  const particles = new T.BufferGeometry(),
    random = rng(dust.seed ?? 17751)
  const dots = []
  for (let i = 0; i < dust.count; i++)
    for (let axis = 0; axis < 3; axis++) dots.push(random() * dust.size[axis] + dust.min[axis])
  particles.setAttribute('position', new T.Float32BufferAttribute(dots, 3))
  const motes = new T.Points(
    particles,
    shader(pipeline.dustVertex, pipeline.dustFragment, uniforms, {
      depthWrite: false,
      transparent: true,
      blending: T.AdditiveBlending,
    }),
  )
  if (dust.count) scene.add(motes)
  const screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2))
  quad.frustumCulled = false
  function post(frag, values = uniforms) {
    return shader(screenVert, frag, values, { depthTest: false, depthWrite: false })
  }
  function draw(target, material) {
    renderer.setRenderTarget(target)
    quad.material = material
    renderer.render(quad, screen)
  }
  const sky = createSky(
    { ...world, sky: pipeline.atmosphere },
    uniforms,
    volumeNoise,
    shader,
    post,
    draw,
    renderer.capabilities.maxTextureSize,
  )
  scene.add(sky.mesh)
  const air = post(common + depth + volume),
    resolve = post(common + depth + compose)
  if (world.surfaces.reflections && options.reflections !== false) {
    resolve.defines.SCREEN_REFLECTIONS = 1
    if (defines.SCATTER_HIGHLIGHTS) resolve.defines.SCATTER_HIGHLIGHTS = 1
  }
  let history = temporalAA ? hdr() : null,
    result = temporalAA || sharp ? hdr() : null,
    samples = 0
  const prev = new T.Matrix4()
  const aa = post(depth + temporal, {
    ...uniforms,
    currentImage: u(combined.texture),
    history: u(null),
    previousVP: u(prev),
    weight: u(0),
    still: u(false),
  })
  const blur = post(bloom, { direction: u(new T.Vector2()), source: u(null), prefilter: u(false) })
  const levels = [2, 6, 16].map((scale) => ({ scale, tmp: hdr(), end: hdr() }))
  const grade = post(common + finish, {
    ...uniforms,
    base: u(combined.texture),
    spriteLayer: u(null),
    hasSpriteLayer: u(false),
    previousVP: u(prev),
    shutter: u(0),
    halo: u(levels[0].end.texture),
    wide: u(levels[1].end.texture),
    glow: u(levels[2].end.texture),
  })
  const drops = options.lens && createLensDrops(options.lens, grade.uniforms)
  const clearColor = new T.Color()
  if (drops) quad.add(drops.mesh)
  function resize(width, height, ratio = 1) {
    const w = Math.floor(width * ratio),
      h = Math.floor(height * ratio)
    renderer.setSize(w, h, false)
    uniforms.sizeScale.value = h / 940
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    main.setSize(w, h)
    drops?.resize(w, h)
    history?.setSize(w, h)
    result?.setSize(w, h)
    samples = 0
    combined.setSize(w, h)
    mirror?.setSize(Math.ceil(w * 0.75), Math.ceil(h * 0.75))
    fog.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
    for (const { scale, tmp, end } of levels) {
      tmp.setSize(Math.ceil(w / scale), Math.ceil(h / scale))
      end.setSize(tmp.width, tmp.height)
    }
  }
  function reset() {
    samples = 0
  }
  function setTemporal(enabled) {
    if (enabled === temporalAA) return
    temporalAA = enabled
    // Allocate on first use and keep the targets across camera changes.
    if (enabled && !history) {
      history = hdr()
      result ??= hdr()
      history.setSize(main.width, main.height)
      result.setSize(main.width, main.height)
    }
    jitter.set(0, 0)
    camera.updateProjectionMatrix()
    reset()
  }
  function setShadowCenter(x, y, z) {
    if (!shadowsEnabled) return
    center.set(x, y, z)
    uniforms.shadowFade.value = 1
    updateLight()
  }
  function updateLight() {
    if (!shadowsEnabled) return
    light.position
      .copy(uniforms.sun.value)
      .multiplyScalar(shadows.distance ?? 31)
      .add(center)
    light.lookAt(center)
    light.updateProjectionMatrix()
    if (uniforms.shadowFade.value) {
      // Anchor the map's texel lattice to the world while its window moves.
      const e = matrix(light).elements
      for (const i of [12, 13]) {
        const texels = (e[i] * size) / 2
        light.projectionMatrix.elements[i] += ((Math.round(texels) - texels) * 2) / size
      }
      light.projectionMatrixInverse.copy(light.projectionMatrix).invert()
    }
    uniforms.lightMatrix.value.copy(matrix(light))
    shadowTime = -1
  }
  function relight(state) {
    if (state) sky.set(state)
    updateLight()
    bakedEnvironment = undefined
    reset()
  }
  const environmentState = createEnvironment(options, camera, uniforms, relight)
  function setLevel(level) {
    uniforms.floorIndex.value = level
    reset()
  }
  function moved() {
    contacts?.update()
    relight()
  }
  function halton(i, b) {
    let fraction = 1,
      value = 0
    while (i > 0) {
      fraction /= b
      value += fraction * (i % b)
      i = Math.floor(i / b)
    }
    return value
  }
  let shadowTime = -1,
    shadowPose,
    shadowVersion = -1
  function render(time, still = false, copies) {
    if (sky.update()) {
      bakedEnvironment = undefined
      reset()
    }
    if (waves) uniforms.rippleMap.value = waves.updatePool(time)
    const frame = temporalAA ? samples % 32 : 0
    uniforms.frame.value = frame
    if (temporalAA) {
      jitter.set(
        (2 * (halton(frame + 1, 2) - 0.5)) / main.width,
        (2 * (halton(frame + 1, 3) - 0.5)) / main.height,
      )
      camera.updateProjectionMatrix()
      camera.projectionMatrix.elements[8] += jitter.x
      camera.projectionMatrix.elements[9] += jitter.y
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    }
    uniforms.focus.value = camera.position.distanceTo(focus)
    uniforms.time.value = time
    camera.updateMatrixWorld()
    if (glass) glass.visible = false
    if (sprites) sprites.mesh.visible = false
    motes.visible = false
    if (pool) pool.visible = false
    if (shadow && (time !== shadowTime || shadowVersion !== geometry.attributes.position.version || shadowPose !== skinning?.version)) {
      shadowPose = skinning?.version
      shadowVersion = geometry.attributes.position.version
      cast()
      shadowTime = time
    }
    if (capture && bakedEnvironment !== uniforms.bounce.value) updateEnvironment()
    mirrors?.render()
    if (pool) {
      mirrorCam.copy(camera)
      mirrorCam.position.y *= -1
      mirrorCam.up.set(0, -1, 0)
      const dir = camera.getWorldDirection(v3())
      dir.y *= -1
      mirrorCam.lookAt(dir.add(mirrorCam.position))
      uniforms.mirrorMatrix.value.copy(matrix(mirrorCam))
      uniforms.mirror.value = uniforms.mirrorDepth.value = null
      uniforms.pass.value = 1
      renderer.setRenderTarget(mirror)
      renderer.render(scene, mirrorCam)
      pool.visible = true
      uniforms.mirror.value = mirror.texture
      uniforms.mirrorDepth.value = mirror.depthTexture
    }
    if (glass) glass.visible = true
    if (sprites) sprites.mesh.visible = true
    motes.visible = true
    uniforms.pass.value = 0
    renderer.setRenderTarget(main)
    renderer.render(scene, camera)
    if (uniforms.shafts.value !== 0) draw(fog, air)
    draw(combined, resolve)
    if (temporalAA) {
      aa.uniforms.history.value = history.texture
      aa.uniforms.weight.value = still ? samples / (samples + 1) : Math.min(0.814, samples / (samples + 1))
      aa.uniforms.still.value = still
      draw(result, aa)
      const prior = history
      history = result
      result = prior
    }
    // The previous history target is free after the swap. Keep stretched
    // particles out of the next frame's history and the background's motion vector.
    const showSprites = sharp && sprites.mesh.geometry.instanceCount > 0
    grade.uniforms.hasSpriteLayer.value = showSprites
    grade.uniforms.spriteLayer.value = showSprites ? result.texture : null
    if (showSprites) {
      const alpha = renderer.getClearAlpha()
      renderer.getClearColor(clearColor)
      renderer.setRenderTarget(result)
      renderer.setClearColor(0, 0)
      try {
        renderer.render(sprites.mesh, camera)
      } finally {
        renderer.setClearColor(clearColor, alpha)
      }
    }
    let source = (temporalAA ? history : combined).texture
    grade.uniforms.base.value = source
    for (const { tmp, end } of levels) {
      blur.uniforms.prefilter.value = source === grade.uniforms.base.value
      blur.uniforms.source.value = source
      blur.uniforms.direction.value.set(1 / tmp.width, 0)
      draw(tmp, blur)
      blur.uniforms.prefilter.value = false
      blur.uniforms.source.value = tmp.texture
      blur.uniforms.direction.value.set(0, 1 / tmp.height)
      draw(end, blur)
      source = end.texture
    }
    grade.uniforms.shutter.value = samples && !still ? uniforms.motionBlur.value : 0
    // Only the final draw sees lens water. It never feeds temporal history.
    if (drops) drops.mesh.visible = drops.mesh.geometry.instanceCount > 0
    draw(null, grade)
    if (drops) drops.mesh.visible = false
    copies?.render(renderer, camera, main.depthTexture, jitter)
    prev.copy(matrix(camera))
    samples++
  }
  function dispose() {
    glass?.material.dispose()
    glass?.geometry.dispose()
    drops?.dispose()
    sprites?.dispose()
    contacts?.dispose()
    mirrors?.dispose()
    waves?.dispose()
    sky.dispose()
    for (const resource of [
      lightmap,
      grid,
      shadow,
      mirror,
      main,
      fog,
      combined,
      env,
      history,
      result,
      mesh.geometry,
      mesh.material,
      depthOnly,
      pool?.geometry,
      pool?.material,
      particles,
      motes.material,
      quad.geometry,
      air,
      resolve,
      aa,
      blur,
      grade,
      ...levels.flatMap(({ tmp, end }) => [tmp, end]),
    ])
      resource?.dispose()
  }
  return {
    model,
    setSprites: sprites?.setSprites,
    setLensDrops: drops?.setLensDrops,
    camera,
    focus,
    uniforms,
    resize,
    render,
    renderer,
    reset,
    setTemporal,
    relight,
    waves,
    dispose,
    setLevel,
    setShadowCenter,
    moved,
    environment: environmentState,
  }
}
