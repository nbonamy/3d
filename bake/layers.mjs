import { serialize, digest } from './geometry.mjs'
import { denoise, joinCharts } from './filter.mjs'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

// Serialize one copy of the geometry for all passes. The signature protects
// the fixed surfaces and light sources. Movable geometry isn't serialized.
export function bakeInputs(world, sources, built = world.build()) {
  const scene = { ...world, build: () => built }
  const base = serialize(scene)
  return {
    geometry: digest(base),
    sources: digest(Buffer.from(JSON.stringify(sources))),
    passes: sources.map((lighting) => serialize({ ...scene, lighting })),
  }
}

// Pack four independent monochrome responses in RGBA. Compute luminance
// after decoding the path tracer's square-root storage, then re-encode.
export function channel(data, target, index) {
  if (
    data.length !== target.length ||
    data.length % 4 !== 0 ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > 3
  )
    throw Error('Invalid light channel')
  for (let i = 0; i < data.length; i += 4) {
    target[i + index] = Math.round(
      Math.sqrt(0.2126 * data[i] ** 2 + 0.7152 * data[i + 1] ** 2 + 0.0722 * data[i + 2] ** 2),
    )
  }
}

// First pass is RGB sky visibility. Each subsequent group of four scalar
// sources occupies one RGBA layer. Empty channels stay black.
export function bakeLayers(
  world,
  lights,
  {
    samples = 768,
    sourceSamples = Math.ceil(samples / 4),
    root = '.cache/lighting',
    seams = [],
    threads = Math.min(8, availableParallelism()),
    progress = () => {},
  } = {},
) {
  if (!lights.length) throw Error('Missing sky response')
  if (
    !Number.isInteger(sourceSamples) ||
    sourceSamples < 1 ||
    sourceSamples > 4096 ||
    !Number.isInteger(threads) ||
    threads < 1
  )
    throw Error('Invalid source sampling configuration')
  if (!Number.isInteger(samples) || samples < 1 || samples > 4096)
    throw Error('Samples must be from 1 to 4096')
  const engine = fileURLToPath(new URL('./trace.cpp', import.meta.url))
  const version = digest(readFileSync(engine))
  mkdirSync(root, { recursive: true })
  execFileSync(process.env.CXX || 'c++', ['-std=c++17', '-O3', '-pthread', engine, '-o', root + '/trace'], {
    stdio: 'inherit',
  })
  const atlasBytes = world.atlasSize ** 2 * 4
  const gridBytes = world.probes.dims.reduce((n, v) => n * v, 4)
  const built = world.build()
  const { passes, geometry, sources } = bakeInputs(world, lights, built)
  const extra = Buffer.alloc(Math.ceil((passes.length - 1) / 4) * (atlasBytes + gridBytes))
  let sky, probes
  for (const [i, input] of passes.entries()) {
    const paths = i ? sourceSamples : samples
    const dir = root + '/' + digest(input).slice(0, 20) + '-' + version.slice(0, 10) + '-' + paths
    progress(i + 1, passes.length)
    const file = dir + '/atlas.rgba'
    if (!existsSync(dir + '/grid.rgba') || !existsSync(file)) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(dir + '/scene.f32', input)
      execFileSync('../trace', [String(paths), String(threads)], {
        cwd: dir,
        stdio: 'inherit',
      })
    }
    const grid = readFileSync(dir + '/grid.rgba')
    const raw = readFileSync(file)
    if (raw.length !== atlasBytes || grid.length !== gridBytes) throw Error('Invalid bake')
    const atlas = denoise(raw, input, paths)
    for (const seam of seams) joinCharts(atlas, world.atlasSize, built.charts, seam)
    if (!i) {
      sky = atlas
      probes = grid
    } else {
      const offset = Math.floor((i - 1) / 4) * (atlasBytes + gridBytes)
      const slot = (i - 1) % 4
      channel(atlas, extra.subarray(offset, offset + atlasBytes), slot)
      channel(grid, extra.subarray(offset + atlasBytes, offset + atlasBytes + gridBytes), slot)
    }
  }

  return {
    samples,
    sourceSamples,
    geometry,
    sources,
    buffers: { irradiance: gzipSync(sky, { level: 9 }), probes, relight: gzipSync(extra, { level: 9 }) },
  }
}
