import { batches } from './render/batches.js'
import { shadowState } from './render/shadows.js'
import { bindDetail } from './render/detail.js'
import * as T from 'three'
import { rng } from './geometry.js'
import { sceneCamera } from './world.js'
import { createSky } from './sky.js'
import { createGlass } from './render/glass.js'
import { createBlend } from './render/transparent.js'
import { createCameraFeed } from './render/camera-feed.js'
import { createLensDrops } from './render/lens.js'
import { createSprites } from './render/sprites.js'
import { programs } from './render/programs.js'
import { createMirrors } from './mirrors.js'
import { createContactMap } from './contacts.js'
import { environment as createEnvironment } from './render/environment.js'
import { createWaves, poolGeometry, poolVisibility } from './water.js'
import surface from './shaders/surface.glsl.js'
import waterVert from './shaders/water.vert.js'
import waterFrag from './shaders/water.frag.js'
import screenVert from './shaders/screen.vert.js'
import depth from './shaders/depth.glsl.js'
import haze from './shaders/haze.glsl.js'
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
function hdr(depthBuffer = false, format) {
  const rt = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, ...format, depthBuffer })
  if (depthBuffer) rt.depthTexture = new T.DepthTexture(1, 1)
  return rt
}
function matrix(camera, result = new T.Matrix4()) {
  camera.updateMatrixWorld()
  return result.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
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
  // Use three-channel storage only for positive radiance, never for depth,
  // temporal history, cloud transmission or the material tags in main.a.
  const rgb = options.compactHDR && renderer.extensions.has('EXT_color_buffer_float')
    ? { type: T.UnsignedInt101111Type, format: T.RGBFormat }
    : { type: T.HalfFloatType }
  const mirror = water ? hdr(true, rgb) : null,
    main = hdr(true),
    fog = options.volumetrics === false ? null : hdr(),
    combined = hdr()
  const sprites =
    options.sprites && createSprites(options.sprites, world.spriteMap, sharp && main.depthTexture, jitter)
  const env = environmentReflections ? new T.WebGLCubeRenderTarget(environment.resolution ?? 256, {
    ...rgb,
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
    steps: u(options.volumetrics?.steps ?? 56),
    eye: u(camera.position),
    inverseProjection: u(camera.projectionMatrixInverse),
    toWorld: u(camera.matrixWorld),
    zBuffer: u(main.depthTexture),
    sceneImage: u(main.texture),
    fogImage: u(fog?.texture ?? null),
    reprojection: u(new T.Matrix4()),
  }
  // Match the exact UNORM8 sky visibility used by water and volumetric light.
  if (!world.assets.irradiance) uniforms.skyVisibility = u(lightmap.image.data[3] / 255)
  const model = world.build()
  const { geometry, skinning } = model
  if (skinning) {
    defines.BONE_PALETTE = 1
    Object.assign(uniforms, skinning.uniforms)
  }
  if (model.rigid) {
    defines.RIGID_PALETTE = 1
    uniforms.rigidMatrices = u(model.rigid.matrices)
  }
  defines.HAS_SPIN = geometry.hasAttribute('spin')
  defines.HAS_BEVEL = geometry.hasAttribute('edge')
  bindDetail(geometry, defines)
  const mesh = new T.Mesh(
    geometry,
    shader(pipeline.vertex, pipeline.fragment, uniforms, { side: T.DoubleSide, defines }),
  )
  scene.add(mesh)
  const feed = options.cameraFeed ? createCameraFeed(options, scene, mesh, rgb) : null
  let warmPanel = !!feed?.panel
  const glass = defines.HAS_TINTED_GLASS && createGlass(geometry, pipeline, uniforms, options)
  if (glass) scene.add(glass)
  const blend = createBlend(mesh, world)
  if (blend) scene.add(blend)
  if (sprites && !sharp) scene.add(sprites.mesh)
  const mirrors = options.mirrors && createMirrors(options.mirrors, renderer, camera, mesh, uniforms, rgb)
  const depthOnly = shader(pipeline.vertex, pipeline.depth, uniforms, {
    side: T.DoubleSide,
    colorWrite: false,
    defines: { ...defines, DEPTH_ONLY: 1 },
  })
  const geometryPasses = batches(scene, mesh, world, {
    shadowMaterial: depthOnly, glass, blend, direct: !!renderer.compilePasses,
  })
  const casters = shadow && shadowState(model, options, uniforms, water)
  function cast() {
    uniforms.shadowPass.value = true
    renderer.setRenderTarget(shadow)
    geometryPasses.cast(renderer, light)
    renderer.setRenderTarget(null)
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
  let pool, waves, seesPool
  if (water) {
    pool = new T.Mesh(
      poolGeometry(water),
      shader(surface + waterVert, common + surface + waterFrag, uniforms),
    )
    if (defines.SUN_MASK) pool.material.defines.SUN_MASK = 1
    seesPool = poolVisibility(pool.geometry, geometry)
    scene.add(pool)
    waves = createWaves(water, camera, mesh, renderer, post, draw, model.rigid)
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
    rgb,
  )
  scene.add(sky.mesh)
  const screenEffects = common + depth + haze + compose
  const air = fog && post(common + depth + volume)
  const ssr = world.surfaces.reflections && options.reflections !== false
  const lowAO = options.occlusion?.scale === 0.5 ? hdr() : null
  const lowSSR = ssr && options.reflections?.scale === 0.5 ? hdr() : null
  const ambient = lowAO && post(screenEffects)
  const reflect = lowSSR && post(screenEffects)
  const resolve = post(screenEffects, {
    ...uniforms,
    aoImage: u(lowAO?.texture),
    reflectionImage: u(lowSSR?.texture),
  })
  if (options.volumetrics?.adaptive) air.defines.ADAPTIVE_VOLUME = 1
  if (!fog) resolve.defines.NO_VOLUME = 1
  if (ambient) {
    ambient.defines.AO_PASS = 1
    resolve.defines.REDUCED_AO = 1
  }
  if (ssr) {
    for (const effect of [resolve, reflect]) {
      if (!effect) continue
      effect.defines.SCREEN_REFLECTIONS = 1
      if (defines.SCATTER_HIGHLIGHTS) effect.defines.SCATTER_HIGHLIGHTS = 1
    }
    if (reflect) {
      reflect.defines.REFLECTION_PASS = 1
      resolve.defines.REDUCED_REFLECTIONS = 1
    }
  }
  let history = temporalAA ? hdr() : null,
    result = temporalAA || sharp ? hdr() : null,
    samples = 0, resumeFrame = 0
  const prev = new T.Matrix4()
  const aa = post(depth + temporal, {
    ...uniforms,
    currentImage: u(combined.texture),
    history: u(null),
    weight: u(0),
    still: u(false),
  })
  const blurInputs = { direction: u(new T.Vector2()), source: u(null) }
  const blur = post(bloom, blurInputs), prefilter = post(bloom, blurInputs)
  prefilter.defines.PREFILTER = 1
  const levels = [2, 6, 16].map((scale) => ({ scale, tmp: hdr(false, rgb), end: hdr(false, rgb) }))
  const grade = post(common + depth + haze + finish, {
    ...uniforms,
    viewport: u(new T.Vector2()),
    base: u(combined.texture),
    rawDepth: u(false),
    directHaze: u(false),
    spriteLayer: u(null),
    hasSpriteLayer: u(false),
    shutter: u(0),
    halo: u(levels[0].end.texture),
    wide: u(levels[1].end.texture),
    glow: u(levels[2].end.texture),
  })
  if (defines.HEIGHT_HAZE) {
    resolve.defines.HEIGHT_HAZE = 1
    grade.defines.HEIGHT_HAZE = 1
  }
  const drops = options.lens && createLensDrops(options.lens, grade.uniforms)
  const clearColor = new T.Color()
  if (drops) quad.add(drops.mesh)
  function resize(width, height, aspect) {
    renderer.setSize(width, height, false)
    camera.aspect = aspect
    camera.updateProjectionMatrix()
    grade.uniforms.viewport.value.set(width, height)
    drops?.resize(width, height)
    reset()
  }
  function resizeTargets(w, h) {
    uniforms.sizeScale.value = h / 940
    main.setSize(w, h)
    history?.setSize(w, h)
    result?.setSize(w, h)
    samples = 0
    combined.setSize(w, h)
    mirror?.setSize(Math.ceil(w * 0.75), Math.ceil(h * 0.75))
    for (const target of [fog, lowAO, lowSSR]) target?.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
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
  const lightProjection = new T.Matrix4(), reflectedDirection = v3()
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
      const e = matrix(light, lightProjection).elements
      for (const i of [12, 13]) {
        const texels = (e[i] * size) / 2
        light.projectionMatrix.elements[i] += ((Math.round(texels) - texels) * 2) / size
      }
      light.projectionMatrixInverse.copy(light.projectionMatrix).invert()
    }
    matrix(light, lightProjection)
    if (!uniforms.lightMatrix.value.equals(lightProjection)) {
      uniforms.lightMatrix.value.copy(lightProjection)
      casters.invalidate()
    }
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
    casters?.invalidate()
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
  function render(time, still = false, copies) {
    if (sky.update()) {
      bakedEnvironment = undefined
      reset()
    }
    if (waves) uniforms.rippleMap.value = waves.updatePool(time)
    const phase = samples ? (uniforms.frame.value + 1) % 32 : resumeFrame
    const frame = temporalAA ? phase : 0
    resumeFrame = 0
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
    uniforms.clipRange.value.set(camera.near, camera.far)
    uniforms.reprojection.value.multiplyMatrices(prev, camera.matrixWorld)
    if (glass) glass.visible = false
    if (blend) blend.visible = false
    if (sprites) sprites.mesh.visible = false
    motes.visible = false
    if (pool) pool.visible = false
    if (casters?.update(time, waves?.version)) cast()
    if (capture && bakedEnvironment !== uniforms.bounce.value) updateEnvironment()
    mirrors?.render()
    if (pool && seesPool(camera)) {
      mirrorCam.copy(camera)
      mirrorCam.position.y *= -1
      mirrorCam.up.set(0, -1, 0)
      const dir = camera.getWorldDirection(reflectedDirection)
      dir.y *= -1
      mirrorCam.lookAt(dir.add(mirrorCam.position))
      matrix(mirrorCam, uniforms.mirrorMatrix.value)
      uniforms.mirror.value = uniforms.mirrorDepth.value = null
      uniforms.pass.value = 1
      renderer.setRenderTarget(mirror)
      renderer.render(scene, mirrorCam)
      pool.visible = true
      uniforms.mirror.value = mirror.texture
      uniforms.mirrorDepth.value = mirror.depthTexture
    }
    const panel = feed?.render(time, renderer)
    if (glass) glass.visible = true
    if (blend) blend.visible = true
    if (sprites) sprites.mesh.visible = true
    motes.visible = true
    uniforms.pass.value = 0
    renderer.setRenderTarget(main)
    if (warmPanel && renderer.compile) {
      // Compile against the main HDR format during startup. Changing the
      // camera while playing should never have to link a new shader.
      renderer.compile(feed.panel, camera, scene)
      warmPanel = false
    }
    geometryPasses.render(renderer, camera)
    if (panel) panel.visible = false
    const volumeActive = fog && uniforms.shafts.value !== 0 && uniforms.fogDensity.value > 0
    const occlusionActive = uniforms.aoStrength.value > 0
    const composite = volumeActive || occlusionActive || ssr
    if (volumeActive) draw(fog, air)
    if (ambient && occlusionActive) draw(lowAO, ambient)
    if (reflect) draw(lowSSR, reflect)
    if (composite) draw(combined, resolve)
    const current = composite ? combined.texture : main.texture
    aa.uniforms.currentImage.value = current
    grade.uniforms.rawDepth.value = !composite && !temporalAA
    grade.uniforms.directHaze.value = !composite && uniforms.hazeDensity.value > 0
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
    let source = temporalAA ? history.texture : current
    grade.uniforms.base.value = source
    for (const { tmp, end } of levels) {
      blur.uniforms.source.value = source
      blur.uniforms.direction.value.set(1 / tmp.width, 0)
      draw(tmp, source === grade.uniforms.base.value ? prefilter : blur)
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
    prev.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    samples++
  }
  // Prepare all regular pipelines without drawing or claiming the canvas.
  // A host can still install its dynamic buffers after load() resolves.
  function compile() {
    const postPass = material => [material, quad.geometry, combined]
    return renderer.compilePasses([
      [shadow && depthOnly, geometry, shadow],
      [mesh.material, geometry, main],
      [feed?.panel?.material, feed?.panel?.geometry, main],
      [glass?.material, geometry, main],
      [blend?.material, geometry, main],
      [sky.mesh.material, sky.mesh.geometry, main],
      [sprites?.mesh.material, sprites?.mesh.geometry, sharp ? result : main],
      [drops?.mesh.material, drops?.mesh.geometry, null],
      ...[sky.scatter, sky.layers, air, resolve, temporalAA && aa, prefilter, blur].map(postPass),
      [grade, quad.geometry, null],
    ])
  }
  // The graph owns its cameras, live uniforms, model and CPU-side textures.
  // A new renderer needs fresh targets, even for an idle camera.
  function replaceRenderer(next) {
    renderer = next
    // Discard the lost history but redraw at the same subpixel position.
    // Otherwise the jitter pattern jumps on a stationary or paused camera.
    resumeFrame = uniforms.frame.value
    renderer.setClearColor(new T.Color(...lighting.background))
    sky.invalidate()
    feed?.invalidate()
    casters?.invalidate()
    bakedEnvironment = undefined
    uniforms.shadowPass.value = false
    uniforms.radiance.value = null
    if (drops) drops.mesh.visible = false
    reset()
  }
  function dispose() {
    feed?.dispose()
    geometryPasses.dispose()
    glass?.material.dispose()
    blend?.material.dispose()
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
      lowAO,
      lowSSR,
      ambient,
      reflect,
      prefilter,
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
    ...(renderer.compilePasses && { compile, replaceRenderer }),
    setSprites: sprites?.setSprites,
    setLensDrops: drops?.setLensDrops,
    setCameraFeed: feed?.setCameraFeed,
    camera,
    focus,
    uniforms,
    resize,
    resizeTargets,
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
