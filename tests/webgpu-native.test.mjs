import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../tools/webgpu/compile.mjs'
import { programKey } from '../engine/webgpu/programs.js'

const state = { inputs: {}, color: true }
const reflections = {
  pass: 'reflections', state, screen: false, defines: { SCREEN_REFLECTIONS: 1, SCATTER_HIGHLIGHTS: 1, NO_VOLUME: 1 },
  vertexShader: 'deliberately invalid GLSL', fragmentShader: 'native-only resolve',
}

test('the native reflection pipeline needs neither a GLSL translator nor quad buffers', () => {
  const pack = compile([reflections], { native: ['reflections'] })
  const shader = pack[programKey(reflections)]
  assert.equal(shader.native, 'reflections')
  assert.equal(shader.vertices, 3)
  assert.deepEqual(shader.attributes, [])
  assert.deepEqual(shader.textures.map(t => [t.name, t.sampler]), [['zBuffer', false], ['sceneImage', true]])
  assert.match(shader.fs, /texture_depth_2d/)
  assert.match(shader.fs, /textureLoad\(zBuffer/)
  assert.match(shader.fs, /textureSampleLevel\(sceneImage/)
  assert.match(shader.fs, /aoStrength/)
  assert.match(shader.fs, /reflectionDistance/)
  assert.equal(shader.floats % 4, 0)
})

test('native requests fail explicitly if the pass is missing or includes unimplemented features', () => {
  assert.throws(() => compile([], { native: ['reflection'] }), /reflection/)
  assert.throws(() => compile([], { native: ['scene'] }), /scene/)
  assert.throws(() => compile([{ ...reflections, defines: { SCREEN_REFLECTIONS: 1 } }], {
    native: ['reflections'],
  }), /volume/i)
  assert.throws(() => compile([{ ...reflections, defines: { ...reflections.defines, REDUCED_AO: 1 } }], {
    native: ['reflections'],
  }), /REDUCED_AO/i)
})

const world = {
  state, screen: false, pass: 'scene', vertexShader: 'not GLSL', fragmentShader: 'materials',
  defines: { FINISHES: 1, BONE_PALETTE: 1, HAS_CUTOUT: true, HAS_TINTED_GLASS: 1, OBJECT_DETAIL: 1,
    LAMP_COUNT: 3, SPOTLIGHTS: 1, SECTION_TRANSFORM: 1 },
  profile: {
    stride: 64, types: { wetAsphalt: 50, tintedGlass: 51, cutout: 55, metallicPaint: 54 },
    surfaces: [{ id: 20, texture: 'atlas' }, { id: 21, texture: 'atlas', emission: 4, projection: 'xz' }],
    layers: [{ id: 50, mask: 'm' }, { id: 54, beads: 0.6 }], groundShadow: { size: [2, 4] },
    fixtures: {}, primary: {}, asphalt: true,
  },
}

test('scene, shadow and glass use native skin palettes, distinct vertex layouts and material bindings', () => {
  const sources = [world, ...['glass', 'shadow'].map(pass => ({ ...world, pass, fragmentShader: pass }))]
  const pack = compile(sources, { native: ['scene'] })
  const [main, glass, shadow] = sources.map(source => pack[programKey(source)])
  assert.deepEqual([main.native, glass.native, shadow.native], ['scene', 'glass', 'shadow'])
  for (const stage of [main, glass, shadow]) {
    assert.match(stage.vs, /var<storage, read> skinMatrices/)
    assert.doesNotMatch(stage.vs, /textureLoad/)
    assert.ok(stage.textures.some(t => t.name === 'skinInfluences' && t.type === 'storage'))
    assert.match(stage.vs, /64u/)
    assert.match(stage.vs, /51u/)
  }
  assert.equal(main.textures.filter(t => t.name.startsWith('surfaceMap')).length, 1)
  assert.ok(main.textures.some(t => t.name === 'layerMask0'))
  assert.ok(main.attributes.includes('restPosition'))
  assert.ok(!glass.attributes.includes('uv'))
  assert.ok(!shadow.attributes.includes('normal'))
  assert.ok(shadow.textures.some(t => t.name === 'cutoutMap'))
  assert.equal(main.fields.find(f => f.name === 'lamps').count, 3)
})

test('custom shaders and unsupported passes never silently use a lookalike material', () => {
  const attempt = patch => compile([{ ...world, ...patch }], { native: ['scene'] })
  assert.throws(() => attempt({ profile: { ...world.profile, unsupported: ['custom shader'] } }), /custom shader/)
  assert.throws(() => attempt({ defines: { ...world.defines, HAS_WATER: true } }), /HAS_WATER/)
  assert.throws(() => attempt({ profile: { ...world.profile, types: { masonry: 55 } } }), /masonry/)
  assert.throws(() => attempt({ profile: { ...world.profile, surfaces: [{ id: 20, projection: 'other' }] } }), /other/)
})

test('independent surface and wear images share repeat samplers even beyond 16 textures', () => {
  const surfaces = Array.from({ length: 20 }, (_, id) => ({ id: id + 8, texture: 'tile' + id }))
  const layers = surfaces.slice(0, 3).map(({ id }) => ({ id, mask: 'mask' + id }))
  const src = { ...world, profile: { ...world.profile, surfaces, layers } }
  const scene = compile([src], { native: 'all' })[programKey(src)]
  for (const stage of [scene, scene.layers[0]]) {
    const images = stage.textures.filter(t => t.name.startsWith('surfaceMap') || t.name.startsWith('layerMask'))
    assert.equal(images.length, 23)
    assert.equal(new Set(images.map(t => t.slot)).size, 23)
    assert.deepEqual(images.filter(t => t.sampler).map(t => t.name), ['surfaceMap0', 'layerMask0'])
    assert.match(stage.fs, /textureSample\(surfaceMap19, surfaceMap0Sampler/)
    assert.match(stage.fs, /textureSample\(layerMask2, layerMask0Sampler/)
    assert.ok(stage.textures.filter(t => t.sampler).length < 16)
  }
})

test('triplanar mapping uses unperturbed normals on the three projections', () => {
  const source = { ...world, profile: { ...world.profile, surfaces: [
    { id: 20, texture: 'a' }, { id: 21, texture: 'b', projection: 'triplanar', tileSize: 12, relief: .04 },
  ] } }
  const shader = compile([source], { native: 'all' })[programKey(source)]
  assert.match(shader.fs, /triplanar\(surfaceMap1, surfaceMap0Sampler, v.p \/ 12\.0*, n\)/)
  for (const pair of ['zy', 'xz', 'xy']) assert.ok(shader.fs.includes('p.' + pair))
  assert.ok(!compile([world], { native: 'all' })[programKey(world)].fs.includes('fn triplanar'))
})

test('the primary solid draw never discards, and only the cutout draw binds coverage', () => {
  const sources = [{ ...world, defines: { ...world.defines, SECONDARY_CLIP: 1 } }]
  const program = Object.values(compile(sources, { native: ['scene'] }))[0]
  assert.match(program.fs, /environmentExclusion/)
  const [solid, cutout] = program.layers
  assert.deepEqual(program.partition, { stride: 64, alpha: 55, glass: 51 })
  assert.deepEqual(program.layers.map(layer => layer.native), ['solid', 'cutout'])
  assert.doesNotMatch(solid.vs + cutout.vs, /v.clip = vec4f\(2, -2/)
  assert.doesNotMatch(solid.fs, /discard|cutoutMap/)
  assert.match(cutout.fs, /discard/)
  assert.doesNotMatch(cutout.fs, /brdf|asphalt|lampColor/)
  assert.ok(cutout.textures.some(t => t.name === 'cutoutMap'))
  assert.ok(!cutout.attributes.includes('restPosition'))
})

test('a scene without cutouts uses one indexed pipeline', () => {
  const single = { ...world, profile: { ...world.profile, types: { wetAsphalt: 50 } } }
  const [main] = Object.values(compile([single], { native: ['scene'] }))
  assert.equal(main.layers, undefined)
  assert.equal(main.partition, undefined)
})

test('native skies require an explicit atmosphere and sample the engine weather volume', () => {
  const sky = { state, pass: 'sky', defines: {}, vertexShader: '', fragmentShader: 'sky' }
  assert.throws(() => compile([sky], { native: ['sky'] }), /skyWGSL/)
  const skyWGSL = 'fn atmosphere(d: vec3f, air: vec3f) -> vec3f { return air * max(.1, d.y); }'
  const [shader] = Object.values(compile([{ ...sky, skyWGSL }], { native: ['sky'] }))
  assert.equal(shader.native, 'sky')
  assert.match(shader.fs, /texture_3d<f32>/)
  assert.ok(shader.fs.includes(skyWGSL))
  assert.deepEqual(shader.attributes, ['position'])
  assert.deepEqual(shader.textures.map(t => t.name), ['skyMap', 'weatherVolume'])
  const conflicting = skyWGSL.replace('.1', '.2')
  assert.throws(() => compile([{ ...sky, skyWGSL }, { ...sky, skyWGSL: conflicting }], {
    native: ['sky'],
  }), /conflicting/i)
})

test('native all rejects unknown passes before it can invoke a shader translator', () => {
  assert.throws(() => compile([{ ...world, pass: 'custom' }], { native: 'all' }), /custom/i)
  assert.throws(() => compile([{ ...world, pass: undefined }], { native: 'all' }), /unrecognized/i)
  assert.throws(() => compile([], { native: 'all' }), /empty/i)
})

test('native all covers the entire HDR frame including weather, temporal resolve and presentation', () => {
  const sources = ['air', 'clouds', 'temporal', 'sprites', 'prefilter', 'bloom', 'finish', 'lens'].map(pass => ({
    state, pass, screen: pass === 'finish' || pass === 'lens',
    vertexShader: 'deliberately invalid GLSL', fragmentShader: pass,
    defines: pass === 'sprites' ? { SHARP_SPRITES: true, SPRITE_MAP: true } :
      pass === 'prefilter' ? { PREFILTER: 1 } : {},
  }))
  const pack = compile([...sources, world, reflections], { native: 'all' })
  for (const mat of sources) {
    const shader = pack[programKey(mat)]
    assert.equal(shader.native, mat.pass)
    assert.equal(shader.screen, mat.screen)
    if (!['sprites', 'lens'].includes(mat.pass)) {
      assert.equal(shader.vertices, 3)
      assert.deepEqual(shader.attributes, [])
    }
    assert.equal(shader.floats % 4, 0)
    assert.match(shader.fs, /@fragment fn main/)
  }
  const byName = name => Object.values(pack).find(s => s.native === name)
  assert.match(byName('temporal').fs, /textureLoad\(currentImage/)
  assert.match(byName('finish').fs, /shutter/)
  for (const stage of ['finish', 'lens']) {
    assert.ok(byName(stage).fields.some(f => f.name === 'viewport'))
    assert.match(byName(stage).fs, /u\.viewport\.y - coord\.y/)
  }
  assert.match(byName('finish').fs, /textureLoad\(zBuffer, vec2i\(st \* size\)/)
  assert.match(byName('finish').fs, /textureSampleLevel\(sceneImage, baseSampler, st/)
  assert.match(byName('sprites').fs, /textureLoad\(opaqueDepth/)
  assert.match(byName('lens').fs, /refract\(/)
  assert.match(byName('clouds').fs, /texture_3d<f32>/)
  assert.match(byName('prefilter').fs, /2\.15/)
  assert.doesNotMatch(byName('bloom').fs, /2\.15/)
  assert.equal(byName('temporal').textures.find(t => t.name === 'currentImage').sampler, false)
})

test('outdoor mist uses depth, sun shadow and only the active scene light bindings', () => {
  const mat = { ...reflections, pass: 'mist', defines: {}, mist: { count: 4, spots: true } }
  const ambient = { ...mat, mist: { count: 0, spots: false } }
  const resolve = { ...reflections, mist: true, defines: { SCREEN_REFLECTIONS: 1 } }
  assert.notEqual(programKey(mat), programKey(ambient))
  const pack = compile([mat, ambient, resolve], { native: 'all' })
  const volume = pack[programKey(mat)], fog = pack[programKey(resolve)]
  assert.equal(volume.native, 'mist')
  assert.equal(volume.fields.find(f => f.name === 'lamps').count, 4)
  assert.ok(volume.textures.some(t => t.name === 'shadowAtlas'))
  assert.match(volume.fs, /textureSampleCompareLevel/)
  assert.match(volume.fs, /fixtureDirection/)
  assert.doesNotMatch(pack[programKey(ambient)].fs, /fixtureDirection|lamps/)
  assert.match(fog.fs, /textureLoad\(fogImage/)
  assert.ok(fog.textures.some(t => t.name === 'fogImage' && !t.sampler))
})

test('blended surfaces keep their filtered opacity and never cast solid shadows', () => {
  const sources = ['scene', 'shadow', 'blend', 'glass'].map(pass => ({
    ...world, pass, fragmentShader: pass,
    profile: { ...world.profile, surfaces: [...world.profile.surfaces, { id: 6, texture: 'atlas', alphaMode: 'blend' }] },
    defines: { ...world.defines, BLENDED_SURFACE: 'filter', BLEND_PASS: pass === 'blend' },
  }))
  const pack = compile(sources, { native: 'all' })
  const [main, shadow, blend, glass] = sources.map(s => pack[programKey(s)])
  assert.deepEqual(main.partition.blended, [6])
  for (const p of [main, shadow]) assert.match(p.vs, /kind == 6u/)
  assert.match(glass.vs, /kind != 51u/)
  assert.match(blend.vs, /kind != 6u/)
  assert.match(blend.fs, /coverage = texel.a/)
  assert.doesNotMatch(blend.fs, /-film\)/)
  assert.equal(blend.textures.filter(m => m.name.startsWith('surfaceMap')).length, 1)
})

test('camera feed receivers need only the main deformation, UV, motion tag and captured color', () => {
  const panel = { ...world, pass: 'panel' }
  const p = compile([panel], { native: 'all' })[programKey(panel)]
  assert.deepEqual(p.attributes, ['position', 'uv', 'lm'])
  assert.deepEqual(p.textures.map(t => t.name), ['skinInfluences', 'skinMatrices', 'cameraImage'])
  assert.match(p.vs, /transform\(index/)
  assert.match(p.fs, /textureSample\(cameraImage/)
})

test('GPU rigid transforms share the lightmap slot and a single palette across every mesh pass', () => {
  for (const pass of ['scene', 'glass', 'panel', 'shadow']) {
    const source = { ...world, pass, defines: { ...world.defines, RIGID_PALETTE: true } }
    const p = compile([source], { native: 'all' })[programKey(source)]
    for (const layer of [p, ...(p.layers ?? [])]) {
      assert.equal(layer.attributes.filter(a => a === 'lm').length, 1)
      assert.equal(layer.textures.filter(t => t.name === 'rigidMatrices' && t.type === 'storage').length, 1)
      assert.match(layer.vs, /lm.y < -2.5/)
      assert.match(layer.vs, /world = point.xyz \/ point.w/)
      assert.ok(layer.vs.indexOf('world = point.xyz') < layer.vs.indexOf('let pose = transform('))
    }
  }
})

test('stock skies, bounded fog and directional visibility are native without a world shader', () => {
  const sources = [
    { ...world, pass: 'sky', defines: {}, standardSky: true },
    { ...world, pass: 'volume', defines: { ADAPTIVE_VOLUME: 1 }, fragmentShader: 'volume' },
    { ...reflections, defines: {}, volume: true },
    { ...world, defines: { ...world.defines, SUN_MASK: 1, HEIGHT_HAZE: 1 } },
  ]
  const pack = compile(sources, { native: 'all' })
  const [sky, volume, resolve, main] = sources.map(s => pack[programKey(s)])
  assert.match(sky.fs, /u.skyTint/)
  assert.match(volume.fs, /fogInterval/)
  assert.match(volume.fs, /ceil\(f32\(u.steps\)/)
  assert.ok(volume.textures.some(t => t.name === 'shadowAtlas'))
  assert.match(resolve.fs, /textureSampleLevel\(fogImage/)
  assert.ok(!resolve.textures.some(t => t.name === 'weatherVolume'))
  for (const p of [main, ...main.layers]) {
    assert.match(p.fs, /sunMaskStrength/)
    assert.equal(p.textures.filter(t => t.name === 'sunMaskMap').length, 1)
  }
})

test('multiple contact transforms and LED channels retain separate aligned uniform slots', () => {
  const description = { ...world, profile: {
    ...world.profile, types: { ...world.profile.types, led: 28 }, leds: [36, 37],
    groundShadows: [{ size: [1, 3], opacity: .7 }, { size: [2, 4], opacity: .5 }],
  } }
  const main = compile([description], { native: 'all' })[programKey(description)]
  const fields = Object.fromEntries(main.fields.map(f => [f.name, f]))
  assert.equal(fields.groundTransform.count, 1)
  assert.equal(fields.groundTransforms.count, 2)
  assert.equal(fields.ledIntensity.count, 1)
  assert.equal(fields.ledIntensities.count, 2)
  assert.match(main.fs, /ledIntensities: array<vec4f, 2>/)
  for (const i of [0, 1]) {
    assert.ok(main.fs.includes('u.groundTransforms[' + i + ']'))
    assert.ok(main.fs.includes('u.ledIntensities[' + i + '].x'))
  }
})

test('translucent copy passes use an independent pose and composite once against opaque depth', () => {
  const shape = { ...world, pass: 'copy' }
  const overlay = { ...world, pass: 'overlay', screen: true, fragmentShader: 'overlay' }
  const pack = compile([shape, overlay], { native: 'all' })
  const copy = pack[programKey(shape)], result = pack[programKey(overlay)]
  assert.ok(copy.attributes.includes('uv'))
  assert.match(copy.fs, /texel.a < .45/)
  assert.match(copy.vs, /skinMatrices/)
  assert.ok(copy.fields.some(f => f.name === 'modelViewMatrix'))
  assert.match(result.fs, /textureLoad\(sceneDepth/)
  assert.equal(result.vertices, 3)
  assert.equal(result.screen, true)
})

test('custom shaders run before cutout and have explicit bindings, selective shadows and a panorama', () => {
  const profile = {
    fixtures: {}, primary: {}, types: { cutout: 10 }, nonCasters: [18, 22],
    custom: {
      wgsl: `fn shadeSurface(id: u32, p: vec3f, n: vec3f, eye: vec3f, tint: vec3f, uv: vec2f) -> vec4f {
        return textureSample(uLeaf, uLeafSampler, uv) * u.uGain;
      }`,
      bindings: { uGain: 'float', uLeaf: 'sampler2D' },
    },
  }
  const main = { ...world, profile, defines: { HAS_SPIN: true, HAS_CUTOUT: true, SECTION_TRANSFORM: true } }
  const shadow = { ...main, pass: 'shadow', defines: { ...main.defines, DEPTH_ONLY: 1 } }
  const sky = { ...world, pass: 'sky', defines: {}, panorama: true,
    skyWGSL: 'fn atmosphere(d: vec3f, air: vec3f) -> vec3f { return textureSampleLevel(panorama, panoramaSampler, d.xy, 0).rgb; }' }
  const shaders = compile([main, shadow, sky], { native: 'all' })
  const color = shaders[programKey(main)]
  assert.ok(color.fields.find(f => f.name === 'uGain'))
  assert.ok(color.textures.find(t => t.name === 'uLeaf'))
  const hook = color.fs.indexOf('shadeSurface(v.kind')
  assert.ok(hook !== -1 && hook < color.fs.indexOf('if (v.kind == 10u)'))
  assert.ok(color.attributes.includes('spin'))
  assert.equal(color.partition, undefined)
  assert.match(shaders[programKey(shadow)].vs, /kind == 18u \|\| kind == 22u/)
  assert.ok(shaders[programKey(sky)].textures.some(t => t.name === 'panorama'))
})

test('beveled stone and wood use box dimensions only in surface passes', () => {
  const scene = { ...world, defines: { ...world.defines, HAS_BEVEL: true } }
  const depth = { ...scene, pass: 'shadow', defines: { ...scene.defines, DEPTH_ONLY: 1 } }
  const pack = compile([scene, depth, world], { native: 'all' })
  const color = pack[programKey(scene)]
  assert.ok(color.attributes.includes('edge'))
  assert.match(color.fs, /min\(v\.uv, vec2f\(1\) - v\.uv\) \* v\.dimensions/)
  assert.match(color.fs, /bevel \* \.62/)
  assert.match(color.fs, /bevel \* \.25/)
  assert.ok(!pack[programKey(depth)].attributes.includes('edge'))
  assert.ok(!pack[programKey(world)].attributes.includes('edge'))
})

test('disabled shadows and reflections drop their bindings in every forward pass', () => {
  const sources = ['scene', 'glass', 'volume'].map(pass => ({
    ...world, pass, fragmentShader: pass,
    defines: { ...world.defines, NO_SHADOWS: 1, NO_ENVIRONMENT_REFLECTIONS: 1, SUN_MASK: 1 },
  }))
  const pack = compile(sources, { native: 'all' })
  const [main, glass, fog] = sources.map(source => pack[programKey(source)])
  for (const layer of [main, ...main.layers, glass, fog]) {
    assert.ok(!layer.textures.some(t => ['shadowAtlas', 'radiance'].includes(t.name)))
    assert.doesNotMatch(layer.fs, /shadowAtlas|radianceSampler|u\.lightMatrix/)
  }
  assert.match(main.fs, /return lit;/)
  assert.match(glass.fs, /mix\(u.opacity, .72, edge\)/)
})

test('steep rock supports both a triplanar image and procedural relief', () => {
  for (const mapped of [true, false]) {
    const source = { ...world, profile: { ...world.profile, types: { cliff: 23 } },
      defines: mapped ? { CLIFF_MAP: 1 } : {} }
    const program = compile([source], { native: 'all' })[programKey(source)]
    assert.equal(program.textures.some(t => t.name === 'cliffMap'), mapped)
    assert.match(program.fs, mapped ? /triplanar\(cliffMap/ : /triplanarNoise\(p \* 37/)
    assert.match(program.fs, /u\.cliffParams.y/)
  }
})

test('native mist changes only the prepared scene and releases its override for WebGL', async () => {
  const { configureMist } = await import('../engine/webgpu/scene.js')
  const rendering = { mist: { density: .002 }, volumetrics: false }, lighting = { fog: .015, fogRange: 24 }
  const world = { rendering, lighting }
  const restore = configureMist(world)
  assert.deepEqual(world.rendering.volumetrics, { steps: 12 })
  assert.equal(world.lighting.fogRange, 80)
  assert.equal(lighting.fog, .015)
  assert.equal(rendering.volumetrics, false)
  const uniforms = { fogDensity: {}, fogRange: {}, shafts: {}, steps: {} }
  restore(uniforms)
  assert.deepEqual([uniforms.fogDensity.value, uniforms.fogRange.value, uniforms.shafts.value], [.015, 24, 0])
  assert.equal(world.rendering, rendering)
  assert.equal(world.lighting, lighting)
})
