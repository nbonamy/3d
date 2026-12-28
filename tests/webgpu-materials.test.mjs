import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector2, Vector3, Vector4, Matrix4 } from 'three'
import meshVertex from '../engine/shaders/stone.vert.js'
import { describeDraw, checkWorld } from '../engine/webgpu/scene.js'
import { nativeShader } from '../engine/webgpu/native.js'
import { writeUniforms, programKey } from '../engine/webgpu/programs.js'

function scene(materials, options = {}, defines = {}, assets = {}) {
  const material = { vertexShader: meshVertex, fragmentShader: '', uniforms: {}, defines }
  const draw = { material, geometry: { attributes: {} } }
  const world = { rendering: { materials, ...options }, assets }
  checkWorld(world)
  return describeDraw(draw, {}, world)
}

const wgsl = 'fn shadeSurface(id:u32,p:vec3f,n:vec3f,eye:vec3f,tint:vec3f,uv:vec2f)->vec4f{return vec4f(0);}'

test('native surface arrays keep their live values and uniform stride, including one element', () => {
  const uniforms = {
    uVectors: { value: [new Vector3(1,2,3), new Vector3(4,5,6)] },
    uPair: { value: new Float32Array([7,8]), itemSize: 2 },
    uTime: { value: new Float32Array([9,10]) },
    uBox: { value: new Float32Array([11,12,13,14,15,16,17,18]), itemSize: 4 },
    uWeight: { value: [new Vector4(19,20,21,22)] },
    uUv: { value: [new Vector2(23,24), new Vector2(25,26)] },
    uOn: { value: true }, uAtlas: { value: null },
  }
  const s = nativeShader(scene({ shader: { wgsl, uniforms } }))
  const values = new Float32Array(s.floats)
  const ints = new Int32Array(values.buffer)
  const offset = name => s.fields.find(f => f.name === name).offset
  const camera = { matrixWorld: new Matrix4() }
  const write = () => writeUniforms(s.fields, values, uniforms, camera, ints)
  write()
  assert.match(s.fs, /uPair: array<vec4f, 1>/)
  assert.match(s.fs, /uTime: array<vec4f, 2>/)
  assert.match(s.fs, /uVectors: array<vec3f, 2>/)
  assert.deepEqual([...values.slice(offset('uVectors'), offset('uOn'))],
    [1,2,3,0,4,5,6,0,7,8,0,0,9,0,0,0,10,0,0,0,11,12,13,14,15,16,17,18,19,20,21,22,23,24,0,0,25,26,0,0])
  assert.equal(ints[offset('uOn')], 1)
  assert.ok(s.textures.some(t => t.name === 'uAtlas'))
  uniforms.uPair.value[1] = 45
  uniforms.uOn.value = false
  write()
  assert.equal(values[offset('uPair') + 1], 45)
  assert.equal(ints[offset('uOn')], 0)
  // An accidental change of length cannot spill into adjacent bindings.
  for (const name of ['uPair', 'uTime', 'uBox']) {
    const saved = uniforms[name].value
    uniforms[name].value = new Float32Array(saved.length + 1)
    assert.throws(write, new RegExp(name))
    uniforms[name].value = saved
  }
  for (const binding of [{ value: new Float32Array(2), itemSize: 3 }, { value: [] }, { value: [1, new Vector2()] }])
    assert.throws(() => scene({ shader: { wgsl, uniforms: { uBad: binding } } }), /uBad/)
})

test('custom surfaces can modify material parameters and the shadow lookup independently', () => {
  const shader = {
    wgsl,
    wgslFinish: 'fn finishSurface(v: Vertex,n: vec3f,base: Surface)->Surface{return base;}',
    wgslShadow: 'fn shadowPoint(v: Vertex,axis: vec3f)->vec3f{return v.p;}',
  }
  const override = scene({ shader })
  const { fs } = nativeShader(override)
  assert.match(fs, /fragCoord = v.clip/)
  assert.match(fs, /atlasUV = v\./)
  assert.match(fs, /finishSurface\(v, n, material\(v, n\)\)/)
  assert.match(fs, /sunVisibility\(shadowPoint\(v, axis\), axis\)/)
  const plain = scene({ shader: { wgsl } })
  assert.notEqual(programKey(plain), programKey(override))
  assert.doesNotMatch(nativeShader(plain).fs, /finishSurface|shadowPoint/)
})

test('native terrain and woven finishes only bind requested textures', () => {
  const terrain = { types: { snow: 13, ice: 14, rug: 15, damask: 16 } }
  const color = nativeShader(scene(terrain, {}, { SNOW_MAP: 1, ICE_MAP: 1 }))
  for (const map of ['snowMap','iceMap']) assert.ok(color.textures.some(t => t.name === map))
  assert.doesNotMatch(nativeShader(scene(terrain)).fs, /snowMap|iceMap/)
  assert.doesNotMatch(nativeShader(scene({})).fs, /weave\(|snowParams|iceParams/)
})

test('lightmaps, volume probes and floor contacts are available without a response bake', () => {
  const options = { contacts: { planes: [{ height: 0, bounds: { x: [-2, 1] } }] } }
  const baked = scene({}, options, {}, { irradiance: 'map', probes: 'grid' })
  const s = nativeShader(baked)
  for (const map of ['lightmap','grid','contacts']) assert.ok(s.textures.some(t => t.name === map))
  assert.match(s.fs, /u.bounce/)
  assert.match(s.fs, /u.contactUV/)
  assert.notEqual(programKey(baked), programKey(scene({})))
  assert.throws(() => scene({}, { responses: {} }), /WebGL2/)
  assert.doesNotMatch(nativeShader(scene({})).fs, /lightmap|gridSampler|contactUV/)
})
