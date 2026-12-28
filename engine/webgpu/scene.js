import { Color, DoubleSide, BackSide, StaticDrawUsage, WebGLCoordinateSystem } from 'three'
import { prepareScene } from '../renderer.js'
import { createCopies } from '../render/copies.js'
import { ambientSample, sceneOptions } from '../world.js'
import { assetURL, readBuffer } from '../assets.js'
import { cloudVolume, skyVertex } from '../sky.js'
import { textureLibrary, surfaceMaps, stoneNeutral, metalNeutral } from '../render/maps.js'
import { drawList, programKey } from './programs.js'
import compose from '../shaders/compose.frag.js'
import meshVertex from '../shaders/stone.vert.js'
import air from '../shaders/air.frag.js'
import clouds from '../shaders/clouds.frag.js'
import temporal from '../shaders/temporal.frag.js'
import bloom from '../shaders/bloom.frag.js'
import finish, { grading } from '../shaders/finish.frag.js'
import volume from '../shaders/volume.frag.js'

// Feed the existing HDR pass graph with its original projection matrices.
// WebGPU vertex stages handle the texture origin and clip-space depth.
export function passState(maxTextureSize) {
  const color = new Color()
  let target = null, face = 0, alpha = 1, width = 1, height = 1
  return {
    coordinateSystem: WebGLCoordinateSystem,
    xr: { enabled: false },
    extensions: { has: () => false },
    capabilities: { maxTextureSize },
    getRenderTarget: () => target,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(next, index = 0) { target = next; face = index },
    getClearAlpha: () => alpha,
    getClearColor: (out) => out.copy(color),
    setClearColor(c, a = 1) { color.set(c); alpha = a },
    setSize(w, h) { width = w; height = h },
    getDrawingBufferSize: out => out.set(width, height),
  }
}

export function checkWorld(world) {
  const { rendering: options = {} } = world
  if (world.water || options.mirrors || options.weather?.particles || options.compactHDR ||
      options.responses || world.dust?.count)
    throw Error('This scene requires WebGL2')
}

export function cellControls(renderer, scene, world) {
  const { materials, sections } = world.rendering ?? {}
  if (!renderer.setDrawCells || materials?.types?.cutout == null || materials.shader) return {}
  return {
    setDrawCells(cells, firstMoving) {
      const { geometry } = scene.model
      if (cells && geometry.index?.usage === StaticDrawUsage)
        throw Error('Draw cells require a dynamic index before the first draw')
      renderer.setDrawCells(geometry, cells, firstMoving, {
        stride: sections?.stride, alpha: materials.types.cutout, glass: materials.types.tintedGlass,
        blended: [...world.surfaces.blended.keys()],
      })
    },
  }
}

// Reuse the HDR graph's half-size target and restore the original bounded
// fog settings if the graph is handed back to WebGL after device loss.
export function configureMist(world) {
  const { rendering, lighting } = world
  if (!rendering?.mist) return
  const { density, distance = 80, steps = 12 } = rendering.mist
  if (!Number.isFinite(density) || density <= 0 || !Number.isFinite(distance) || distance <= 0 ||
      !Number.isInteger(steps) || steps < 1 || steps > 64)
    throw RangeError('Mist requires positive density, distance and 1 to 64 steps')
  if (rendering.shadow === false) throw Error('Lit mist requires a shadow map')
  world.rendering = { ...rendering, volumetrics: { steps } }
  world.lighting = { ...lighting, fog: density, fogRange: distance }
  return uniforms => {
    world.rendering = rendering
    world.lighting = lighting
    if (!uniforms) return
    uniforms.fogDensity.value = lighting.fog
    uniforms.fogRange.value = lighting.fogRange ?? 33
    uniforms.shafts.value = rendering.volumetrics === false ? 0 : 1
    uniforms.steps.value = rendering.volumetrics?.steps ?? 56
  }
}

export async function preparePreview(renderer, description, onProgress) {
  const world = sceneOptions(description)
  checkWorld(world)
  configureMist(world)
  const { textures = {} } = world
  renderer.shaderKey = (draw, target) => programKey(describeDraw(draw, target, description))
  const { acquire } = textureLibrary()
  const url = path => assetURL(path, world.assetBase)
  const refs = [], base = []
  let scene, volume, copies
  function dispose() {
    copies?.dispose()
    scene?.dispose()
    volume?.dispose()
    for (const ref of [...refs, ...base]) ref.release()
  }
  try {
    const ready = surfaceMaps(world, textures, acquire, url, refs)
    const stone = acquire(textures.stone && url(textures.stone), stoneNeutral)
    const metal = acquire(textures.bronze && url(textures.bronze), metalNeutral)
    // Keep the same binding order and color spaces as the WebGL renderer.
    base.push(stone, metal)
    const { irradiance, probes } = world.assets
    const ambient = ambientSample(world.lighting.ambient)
    const [atlas, grid] = await ready([
      irradiance ? readBuffer(url(irradiance), true) : ambient,
      probes ? readBuffer(url(probes)) : ambient,
      textures.stone && stone.ready, textures.bronze && metal.ready,
    ], onProgress)
    const [rock, bronze] = await Promise.all([stone.ready, metal.ready])
    if (renderer.prepareImages) {
      const maps = new Set(await Promise.all(refs.map(ref => ref.ready)))
      await renderer.prepareImages(maps.add(rock).add(bronze))
    }
    volume = cloudVolume()
    scene = prepareScene(renderer, world, rock, bronze, atlas, grid, volume)
    function setTranslucentCopies(items, settings) {
      if (!copies && !items.length) return
      if (!scene.model.copyParts) throw TypeError('Translucent copies require createModelBuilder')
      copies ??= createCopies(scene.model, world)
      copies.set(items, settings)
    }
    return {
      ...scene, mode: 'hdr', dispose, setTranslucentCopies,
      render: (time, still) => scene.render(time, still, copies),
      ...cellControls(renderer, scene, world),
    }
  } catch (error) {
    dispose()
    throw error
  }
}

function valueType(value) {
  if (typeof value === 'number') return 'float'
  if (typeof value === 'boolean') return 'int'
  if (value?.isVector2) return 'vec2'
  if (value?.isVector3 || value?.isColor) return 'vec3'
  if (value?.isVector4) return 'vec4'
  if (value?.isMatrix4) return 'mat4'
}

// Only the material description crosses the offline compiler boundary.
// In particular, keep live application objects and custom uniforms out.
function customSurface(shader) {
  if (!shader?.wgsl) throw Error('A custom surface requires shader.wgsl')
  const bindings = {}
  for (const [name, { value, itemSize = 1 }] of Object.entries(shader.uniforms ?? {})) {
    if (value === null || (value?.isTexture && !value.isData3DTexture && !value.isCubeTexture))
      bindings[name] = 'sampler2D'
    else if (value instanceof Float32Array) {
      if (value.length && [1, 2, 3, 4].includes(itemSize) && value.length % itemSize === 0)
        bindings[name] = { type: itemSize === 1 ? 'float' : 'vec' + itemSize, count: value.length / itemSize }
    } else if (Array.isArray(value)) {
      const type = valueType(value[0])
      if (type && type !== 'int' && value.every(v => valueType(v) === type))
        bindings[name] = { type, count: value.length }
    } else bindings[name] = valueType(value)
    if (!bindings[name]) throw Error('Unsupported WebGPU surface uniform ' + name)
  }
  const { wgsl, wgslFinish, wgslShadow } = shader
  return { wgsl, wgslFinish, wgslShadow, bindings }
}

function meshProfile({ rendering: r = {} }) {
  const { materials = {}, lighting = {}, sections = {} } = r
  const extras = (obj, allowed) => Object.keys(obj).filter(k => obj[k] != null && !allowed.includes(k))
  const unsupported = [
    ...extras(materials, ['types', 'surfaces', 'layers', 'leds', 'shader']),
    ...extras(lighting, ['primary', 'fixtures', 'contactStrength']),
    ...extras(sections, ['stride', 'nonCasters']),
  ]
  if (r.tintBounce) unsupported.push('tinted bounce')
  const { types, surfaces, layers, leds } = materials
  const { primary, fixtures } = lighting
  return {
    unsupported, types, surfaces, layers, leds, stride: sections.stride,
    nonCasters: sections.nonCasters, custom: materials.shader && customSurface(materials.shader),
    groundShadow: r.groundShadow, groundShadows: r.groundShadows, asphalt: !!r.asphalt,
    planes: r.contacts?.planes,
    primary: { bias: primary?.bias, roughness: primary?.roughness },
    fixtures: { bias: fixtures?.bias, roughness: fixtures?.roughness },
  }
}

export function describeDraw({ material, geometry }, target, description) {
  if (Array.isArray(material)) throw Error('WebGPU requires a single dynamic batch')
  const { defines, vertexShader, fragmentShader } = material
  const inputs = {}
  for (const [name, attr] of Object.entries(geometry.attributes)) {
    inputs[name] = { size: attr.itemSize, step: attr.isInstancedBufferAttribute ? 'instance' : 'vertex' }
  }
  const state = {
    inputs, depth: !!target?.depthBuffer, color: material.colorWrite,
    test: material.depthTest, write: material.depthWrite, blend: material.transparent,
    cull: material.side === DoubleSide ? 'none' : material.side === BackSide ? 'front' : 'back',
  }
  const source = { defines, vertexShader, fragmentShader, screen: !target, state }
  if (vertexShader === skyVertex) {
    source.pass = 'sky'
    source.standardSky = !description.sky && !description.skyWGSL
    source.skyWGSL = description.skyWGSL
    source.panorama = !!material.uniforms.panorama?.value
    source.horizonCache = !!description.rendering?.horizonCache
  } else if (fragmentShader.endsWith(air)) source.pass = 'air'
  else if (fragmentShader.endsWith(clouds)) source.pass = 'clouds'
  else if (fragmentShader.endsWith(volume) && description.rendering?.mist) {
    source.pass = 'mist'
    source.mist = {
      count: material.uniforms.lamps.value.length,
      spots: !!material.uniforms.fixtureSpot,
    }
  } else if (fragmentShader.endsWith(volume)) source.pass = 'volume'
  else if (fragmentShader.endsWith(compose)) {
    source.pass = 'reflections'
    if (description.rendering?.mist) source.mist = true
    else if (!defines.NO_VOLUME) source.volume = true
  } else if (fragmentShader.endsWith(temporal)) source.pass = 'temporal'
  else if (fragmentShader === bloom) source.pass = defines.PREFILTER ? 'prefilter' : 'bloom'
  else if (fragmentShader.endsWith(finish)) source.pass = 'finish'
  else if (material.uniforms.sceneDepth && material.uniforms.opacity && material.uniforms.image) source.pass = 'overlay'
  else if (material.uniforms.tint && material.uniforms.jitter && inputs.pigment) {
    source.pass = 'copy'
    source.profile = meshProfile(description)
  } else if (inputs.bounds && inputs.strength && fragmentShader.includes(grading)) source.pass = 'lens'
  else if (inputs.centerSize && inputs.appearance && inputs.particleColor) source.pass = 'sprites'
  else if (vertexShader.endsWith(meshVertex)) {
    source.pass = material.uniforms.cameraImage ? 'panel' : defines.DEPTH_ONLY ? 'shadow'
      : defines.BLEND_PASS ? 'blend' : defines.GLASS_PASS ? 'glass' : 'scene'
    source.profile = meshProfile(description)
  }
  if (source.profile || source.pass === 'volume') {
    if (description.assets?.irradiance) source.defines = { ...source.defines, LIGHTMAP: 1 }
    // These switches are part of the GLSL prefix, outside Material.defines.
    if (description.rendering?.shadow === false) source.defines = { ...source.defines, NO_SHADOWS: 1 }
    if (description.rendering?.environmentReflections === false)
      source.defines = { ...source.defines, NO_ENVIRONMENT_REFLECTIONS: 1 }
  }
  return source
}

// One dry frame discovers variants, including those normally only visible
// once the first particles and lens drops have appeared. No GPU is required.
export async function collectPrograms(description, configure) {
  const shaders = new Map()
  const renderer = passState(8192)
  renderer.render = (root) => {
    for (const { material, geometry } of drawList(root)) {
      const source = describeDraw({ material, geometry }, renderer.getRenderTarget(), description)
      shaders.set(programKey(source), source)
    }
  }
  const scene = await preparePreview(renderer, description)
  try {
    configure?.(scene)
    scene.resize(64, 64, 1)
    scene.resizeTargets(64, 64)
    scene.setLensDrops?.([{ x: 0.5, y: 0.5, size: 0.1 }])
    scene.setSprites?.([{ x: 0, y: 0, z: -1, size: 0.1, opacity: 1 }])
    scene.setCameraFeed?.(scene.camera)
    scene.render(0)
    return [...shaders.values()]
  } finally {
    scene.dispose()
  }
}
