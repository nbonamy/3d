// Translate the engine's assembled GLSL variants at build time. There is no
// shader translator, Rust toolchain or GPU readback in the browser bundle.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { definesOf, programKey } from '../../engine/webgpu/programs.js'
import { nativePack } from '../../engine/webgpu/native.js'

function expand(material, stage) {
  const vertex = stage === 'vert'
  // Naga's SPIR-V reader drops ConstOffset on texelFetchOffset. Fold
  // integer offsets into the address before translating palette fetches.
  let code = (vertex ? material.vertexShader : material.fragmentShader)
    .replace(/texelFetchOffset\((\w+),(\w+),0,(ivec2\(\d+,0\))\)/g, 'texelFetch($1,$2+$3,0)')
  if (code.includes('texelFetchOffset')) throw Error('Unsupported texture offset')
  if (!vertex && material.screen)
    code = code.replaceAll('gl_FragCoord.xy', 'vec2(gl_FragCoord.x,float(textureSize(base,0).y)-gl_FragCoord.y)')
  const lines = definesOf(material).map(([k, v]) => '#define ' + k + ' ' + v)
  const builtins = vertex
    ? { position: 'vec3', normal: 'vec3', uv: 'vec2', projectionMatrix: 'mat4', viewMatrix: 'mat4', modelViewMatrix: 'mat4' }
    : {}
  builtins.cameraPosition = 'vec3'
  for (const [k, t] of Object.entries(builtins))
    if (new RegExp('\\b' + k + '\\b').test(code))
      lines.push((['position', 'normal', 'uv'].includes(k) ? 'in ' : 'uniform ') + t + ' ' + k + ';')
  if (code.includes('gl_FragColor')) lines.push('out vec4 compatColor;', '#define gl_FragColor compatColor')
  const input = [
    '#version 450', '#define gl_VertexID gl_VertexIndex', '#define texture2D texture',
    '#define attribute in', '#define varying ' + (vertex ? 'out' : 'in'), ...lines,
    code.replace('#include <colorspace_fragment>', ''),
  ].join('\n')
  return execFileSync('glslc', ['-E', '-fshader-stage=' + stage, '-'], { input, encoding: 'utf8' })
    .replace(/^#.*$/gm, '').replace(/precision\s+\w+\s+\w+\s*;/g, '')
}

// This intentionally handles the engine's declarations, not arbitrary GLSL.
export function shaderInputs(vert, frag) {
  const textures = [], fields = [], attributes = [], varyings = new Map(), declarations = new Map()
  const block = [], resources = []
  let floats = 0
  function uniform(type, name, size) {
    if (declarations.has(name)) {
      if (declarations.get(name) !== type) throw Error('Incompatible uniform ' + name)
      return
    }
    declarations.set(name, type)
    if (type.startsWith('sampler')) {
      const slot = 1 + textures.length * 2
      const dimension = type.slice(7).replace('Shadow', '')
      const sampler = type.endsWith('Shadow') ? 'samplerShadow' : 'sampler'
      textures.push({ name, type, slot })
      resources.push('layout(set=0,binding=' + slot + ') uniform texture' + dimension + ' img_' + name + ';',
        'layout(set=0,binding=' + (slot + 1) + ') uniform ' + sampler + ' smp_' + name + ';',
        '#define ' + name + ' ' + type + '(img_' + name + ', smp_' + name + ')')
    } else {
      const width = { bool: 1, int: 1, float: 1, vec2: 2, vec3: 3, vec4: 4, mat4: 16 }[type]
      if (!width || (size && width < 3)) throw Error('Unsupported uniform ' + type + ' ' + name)
      fields.push({ name, type, count: size || 1, offset: floats })
      block.push(type + ' ' + name + (size ? '[' + size + ']' : '') + ';')
      if (!size) for (let i = width; i < 4; i++) block.push('float pad' + floats + '_' + i + ';')
      floats += Math.max(width, 4) * (size || 1)
    }
  }
  function stage(source, vertex) {
    return source.replace(/(^|(?<=[;{}\n]))\s*(flat\s+)?(uniform|in|out)\s+(?:highp\s+)?(\w+)\s+([\w,\s\[\]]+);/g,
      (_, prefix, flat, direction, type, names) => {
        const parts = []
        for (const item of names.split(',')) {
          const match = /^(\w+)(?:\s*\[\s*(\d+)\s*\])?$/.exec(item.trim())
          if (!match) throw Error('Invalid declaration ' + item)
          const [, name, size] = match
          if (direction === 'uniform') {
            uniform(type, name, Number(size))
            continue
          }
          let location
          if (vertex && direction === 'in') {
            location = attributes.length
            attributes.push(name)
          } else if (vertex) {
            location = varyings.size
            varyings.set(name, location)
          } else if (direction === 'out') location = 0
          else location = varyings.get(name)
          if (location == null) throw Error('Missing varying ' + name)
          parts.push('layout(location=' + location + ') ' + (flat ? 'flat ' : '') + direction + ' ' + type + ' ' + name)
        }
        return prefix + '\n' + (parts.length ? parts.join(';\n') + ';' : '')
      })
  }
  const v = stage(vert, true), f = stage(frag, false)
  const header = ['#version 450', block.length ? 'layout(std140,set=0,binding=0) uniform Frame {\n' +
    block.join('\n') + '\n};' : '', ...resources, ''].join('\n')
  return { fields, floats, attributes, textures, vert: header + v, frag: header + f }
}

// The engine's sampled depth is nearest and clamp-to-edge. WebGPU requires
// a depth view, even for an ordinary non-comparison fetch.
function adaptDepth(code) {
  if (code.includes('var img_zBuffer:')) {
    code = code.replace('var img_zBuffer: texture_2d<f32>;', 'var img_zBuffer: texture_depth_2d;')
      .replace(/@group\(0\) @binding\(\d+\)\s+var smp_zBuffer: sampler;/, '')
      .replace(/textureSample(?:Level)?\(img_zBuffer, smp_zBuffer, (.*?)(?:, 0f)?\);/g, 'readDepth($1);')
    if (code.includes('smp_zBuffer')) throw Error('Unsupported depth tap')
    code += `
fn readDepth(uv: vec2f) -> vec4f {
  let size = vec2i(textureDimensions(img_zBuffer));
  let p = clamp(vec2i(uv * vec2f(size)), vec2i(0), size - 1);
  return vec4f(textureLoad(img_zBuffer, p, 0));
}
`
  }
  return code.replace('var img_opaqueDepth: texture_2d<f32>;', 'var img_opaqueDepth: texture_depth_2d;')
    .replace(/textureLoad\(img_opaqueDepth, (.*)\);/g, 'vec4f(textureLoad(img_opaqueDepth, $1));')
}

function translate(source, stage, tmp) {
  const path = join(tmp, 'shader.' + stage)
  writeFileSync(path, source)
  if (process.env.DEBUG_SHADER) writeFileSync(process.env.DEBUG_SHADER + '.' + stage, source)
  execFileSync('glslc', [path, '-o', path + '.spv'], { encoding: 'utf8' })
  execFileSync(process.env.NAGA || 'naga', ['--keep-coordinate-space', '--compact', path + '.spv', path + '.wgsl'],
    { encoding: 'utf8' })
  return 'diagnostic(off, derivative_uniformity);\n' + readFileSync(path + '.wgsl', 'utf8')
}

export function compile(materials, { native = [] } = {}) {
  if (native === 'all') return nativePack(materials)
  if (materials.some(mat => mat.mist || mat.horizonCache))
    throw Error('WebGPU mist and horizon caching require native: "all"')
  for (const pass of native) {
    if (!['scene', 'reflections', 'sky'].includes(pass) || !materials.some(mat => mat.pass === pass))
      throw Error('Missing or unknown native pass ' + pass)
  }
  const selected = materials.filter(({ pass }) => native.includes(pass) ||
    (native.includes('scene') && ['shadow', 'glass', 'panel', 'blend'].includes(pass)))
  const result = selected.length ? nativePack(selected) : {}
  if (selected.length === materials.length) return result
  const tmp = mkdtempSync(join(tmpdir(), 'shader-'))
  try {
    for (const mat of materials) {
      const key = programKey(mat)
      if (result[key]) continue
      const { vert, frag, ...plan } = shaderInputs(expand(mat, 'vert'), expand(mat, 'frag'))
      // Render textures keep GL's row order. Only presentation is upright.
      const flip = mat.screen ? '' : 'gl_Position.y=-gl_Position.y;'
      const vs = translate(vert.replace(/void\s+main\s*\(/, 'void meshMain(') +
        '\nvoid main(){meshMain();gl_Position.z=.5*(gl_Position.z+gl_Position.w);' + flip + '}\n', 'vert', tmp)
      const fs = adaptDepth(translate(frag, 'frag', tmp))
      const slots = new Set([...((vs + fs).matchAll(/@binding\((\d+)\)/g))].map(m => Number(m[1])))
      plan.textures = plan.textures.filter(t => slots.has(t.slot))
      for (const texture of plan.textures) texture.sampler = slots.has(texture.slot + 1)
      if (!slots.has(0)) {
        plan.fields = []
        plan.floats = 0
      }
      result[key] = { ...plan, vs, fs, screen: mat.screen, state: mat.state }
    }
    return result
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
