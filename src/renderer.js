import * as T from 'three'
import { createHall, sun, sunlight, probes, core, atlasSize, lanterns, rng } from './hall.js'
import motesVert from './motes.vert?raw'
import motesFrag from './motes.frag?raw'
import common from './common.glsl?raw'
import stoneVert from './stone.vert?raw'
import stoneFrag from './stone.frag?raw'
import { bounds, width as poolWidth, height as poolHeight, Impacts, pickWater, poolMask } from './ripples.js'
import rippleFrag from './ripples.frag?raw'
import surface from './surface.glsl?raw'
import waterVert from './water.vert?raw'
import waterFrag from './water.frag?raw'
import screenVert from './screen.vert?raw'
import depth from './depth.glsl?raw'
import compose from './compose.frag?raw'
import volume from './volume.frag?raw'
import bloom from './bloom.frag?raw'
import temporal from './temporal.frag?raw'
import finish from './finish.frag?raw'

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
export async function engine(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false })
  if (!renderer.extensions.has('EXT_color_buffer_float'))
    throw Error('HDR requires floating-point WebGL 2 render targets.')
  const load = new T.TextureLoader()
  const [stone, bronze, atlas, data] = await Promise.all([
    load.loadAsync('/stone.jpg'),
    load.loadAsync('/bronze.jpg'),
    fetch('/irradiance.bin').then((r) =>
      new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),
    ),
    fetch('/probes.bin').then((r) => r.arrayBuffer()),
  ])
  stone.wrapS = stone.wrapT = T.RepeatWrapping
  stone.anisotropy = 4
  bronze.wrapS = bronze.wrapT = T.RepeatWrapping
  bronze.anisotropy = 4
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
  const camera = new T.PerspectiveCamera(43, 1, 0.075, 85)
  const mirrorCam = camera.clone()
  const light = new T.OrthographicCamera(-17, 17, 17, -17, 0.1, 66)
  light.position
    .copy(sun)
    .multiplyScalar(31)
    .add(v3(0, 3, 2))
  light.lookAt(0, 3, 2)
  const size = Math.min(renderer.capabilities.maxTextureSize, 3072)
  const shadow = new T.WebGLRenderTarget(size, size)
  const z = (shadow.depthTexture = new T.DepthTexture(size, size))
  z.compareFunction = T.LessEqualCompare
  z.minFilter = z.magFilter = T.LinearFilter
  const scene = new T.Scene()
  const mirror = hdr(true),
    main = hdr(true),
    fog = hdr(),
    combined = hdr()
  const env = new T.WebGLCubeRenderTarget(256, {
    type: T.HalfFloatType,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const capture = new T.CubeCamera(0.08, 70, env)
  capture.position.copy(core)
  const uniforms = {
    rippleMap: u(null),
    poolBounds: u(bounds),
    grid: u(grid),
    gridLo: u(v3(...probes.lo)),
    gridHi: u(v3(...probes.hi)),
    lamps: u(lanterns),
    sun: u(sun),
    sunlight: u(v3(...sunlight)),
    core: u(core),
    shadowAtlas: u(z),
    lightMatrix: u(matrix(light)),
    bronzeMap: u(bronze),
    stoneMap: u(stone),
    lightmap: u(lightmap),
    mirror: u(null),
    mirrorDepth: u(null),
    mirrorMatrix: u(new T.Matrix4()),
    radiance: u(null),
    focus: u(10),
    sizeScale: u(1),
    frame: u(0),
    time: u(0),
    bounce: u(1),
    pass: u(0),
    shafts: u(1),
    exposure: u(0.91),
    steps: u(56),
    eye: u(camera.position),
    inverseProjection: u(camera.projectionMatrixInverse),
    toWorld: u(camera.matrixWorld),
    zBuffer: u(main.depthTexture),
    sceneImage: u(main.texture),
    fogImage: u(fog.texture),
  }
  const { geometry } = createHall()
  const hall = new T.Mesh(
    geometry,
    shader(surface + stoneVert, common + stoneFrag, uniforms, { side: T.DoubleSide }),
  )
  scene.add(hall)
  const depthOnly = shader(surface + stoneVert, 'out vec4 frag; void main(){frag=vec4(1.);}', uniforms, {
    side: T.DoubleSide,
    colorWrite: false,
  })
  function cast() {
    scene.overrideMaterial = depthOnly
    renderer.setRenderTarget(shadow)
    renderer.render(scene, light)
    renderer.setRenderTarget(null)
    scene.overrideMaterial = null
  }
  renderer.setClearColor(new T.Color(1.3, 1.68, 2.05))
  let bakedEnvironment
  function updateEnvironment() {
    uniforms.pass.value = 2
    uniforms.radiance.value = null
    capture.update(renderer, scene)
    uniforms.radiance.value = env.texture
    bakedEnvironment = uniforms.bounce.value
  }
  const pool = new T.Mesh(
    new T.PlaneGeometry(20, 28, 160, 224).rotateX(-Math.PI / 2).translate(0, 0, 1.5),
    shader(surface + waterVert, common + surface + waterFrag, uniforms),
  )
  scene.add(pool)
  const dust = new T.BufferGeometry(),
    random = rng(17751)
  const dots = []
  for (let i = 0; i < 5300; i++) dots.push(random() * 14 - 7, random() * 8, random() * 17 - 5)
  dust.setAttribute('position', new T.Float32BufferAttribute(dots, 3))
  const motes = new T.Points(
    dust,
    shader(common + motesVert, motesFrag, uniforms, {
      depthWrite: false,
      transparent: true,
      blending: T.AdditiveBlending,
    }),
  )
  scene.add(motes)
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
  const impacts = new Impacts()
  const mask = new T.DataTexture(poolMask(), poolWidth, poolHeight, T.RedFormat)
  mask.needsUpdate = true
  function field() {
    const t = new T.WebGLRenderTarget(poolWidth, poolHeight, {
      type: T.HalfFloatType,
      format: T.RGFormat,
      depthBuffer: false,
    })
    renderer.initRenderTarget(t)
    return t
  }
  let read = field(),
    write = field(),
    previousTime,
    accumulator = 0
  const pulses = Array.from({ length: 8 }, () => new T.Vector4())
  const simulate = post(rippleFrag, {
    field: u(null),
    mask: u(mask),
    bounds: u(bounds),
    impacts: u(pulses),
    count: u(0),
  })
  function updatePool(time) {
    const delta = time - (previousTime ?? time)
    previousTime = time
    accumulator += Math.max(0, Math.min(delta, 0.1)) * 90
    while (accumulator >= 1 - 1e-8) {
      simulate.uniforms.count.value = impacts.advance(pulses)
      simulate.uniforms.field.value = read.texture
      draw(write, simulate)
      const prior = read
      read = write
      write = prior
      accumulator--
    }
    uniforms.rippleMap.value = read.texture
  }
  function splash(x, y) {
    const hit = pickWater(camera, hall, x, y)
    if (hit) impacts.add(hit.x, hit.z)
    return !!hit
  }
  const air = post(common + depth + volume),
    resolve = post(common + depth + compose)
  let history = hdr(),
    result = hdr(),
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
    halo: u(levels[0].end.texture),
    wide: u(levels[1].end.texture),
    glow: u(levels[2].end.texture),
  })
  function resize(width, height, ratio = 1) {
    const w = Math.floor(width * ratio),
      h = Math.floor(height * ratio)
    renderer.setSize(w, h, false)
    uniforms.sizeScale.value = h / 940
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    main.setSize(w, h)
    history.setSize(w, h)
    result.setSize(w, h)
    samples = 0
    combined.setSize(w, h)
    mirror.setSize(Math.ceil(w * 0.75), Math.ceil(h * 0.75))
    fog.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
    for (const { scale, tmp, end } of levels) {
      tmp.setSize(Math.ceil(w / scale), Math.ceil(h / scale))
      end.setSize(tmp.width, tmp.height)
    }
  }
  function reset() {
    samples = 0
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
  let shadowTime = -1
  function render(time, still = false) {
    updatePool(time)
    const frame = samples % 32
    uniforms.frame.value = frame
    camera.projectionMatrix.elements[8] = (2 * (halton(frame + 1, 2) - 0.5)) / main.width
    camera.projectionMatrix.elements[9] = (2 * (halton(frame + 1, 3) - 0.5)) / main.height
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    uniforms.focus.value = camera.position.distanceTo(core)
    uniforms.time.value = time
    camera.updateMatrixWorld()
    mirrorCam.copy(camera)
    mirrorCam.position.y *= -1
    mirrorCam.up.set(0, -1, 0)
    const dir = camera.getWorldDirection(v3())
    dir.y *= -1
    mirrorCam.lookAt(dir.add(mirrorCam.position))
    uniforms.mirrorMatrix.value.copy(matrix(mirrorCam))
    motes.visible = pool.visible = false
    if (time !== shadowTime) {
      cast()
      shadowTime = time
    }
    if (bakedEnvironment !== uniforms.bounce.value) updateEnvironment()
    uniforms.mirror.value = uniforms.mirrorDepth.value = null
    uniforms.pass.value = 1
    renderer.setRenderTarget(mirror)
    renderer.render(scene, mirrorCam)
    motes.visible = pool.visible = true
    uniforms.pass.value = 0
    uniforms.mirror.value = mirror.texture
    uniforms.mirrorDepth.value = mirror.depthTexture
    renderer.setRenderTarget(main)
    renderer.render(scene, camera)
    draw(fog, air)
    draw(combined, resolve)
    aa.uniforms.history.value = history.texture
    aa.uniforms.weight.value = still ? samples / (samples + 1) : Math.min(0.814, samples / (samples + 1))
    aa.uniforms.still.value = still
    draw(result, aa)
    prev.copy(matrix(camera))
    let source = result.texture
    grade.uniforms.base.value = source
    for (const { tmp, end } of levels) {
      blur.uniforms.prefilter.value = source === result.texture
      blur.uniforms.source.value = source
      blur.uniforms.direction.value.set(1 / tmp.width, 0)
      draw(tmp, blur)
      blur.uniforms.prefilter.value = false
      blur.uniforms.source.value = tmp.texture
      blur.uniforms.direction.value.set(0, 1 / tmp.height)
      draw(end, blur)
      source = end.texture
    }
    draw(null, grade)
    const prior = history
    history = result
    result = prior
    samples++
  }
  return { camera, uniforms, resize, render, renderer, reset, impacts, splash }
}
