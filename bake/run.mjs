import { serialize, digest } from './geometry.mjs'
import { findScene } from '../demos/index.js'
import { execFileSync } from 'node:child_process'
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { gzipSync } from 'node:zlib'
import { availableParallelism } from 'node:os'

// With no scene id, keep "npm run bake -- 64" for a quick first-scene bake.
const args = process.argv.slice(2)
const scene = findScene(args[0] && !Number.isFinite(Number(args[0])) ? args.shift() : undefined)
const samples = Number(args[0] ?? 768)
if (args.length > 1 || !Number.isInteger(samples) || samples < 1 || samples > 4096)
  throw Error('Usage: npm run bake -- [scene] [samples from 1 to 4096]')
const data = serialize(scene)
const cwd = '.bake/' + scene.id
mkdirSync(cwd, { recursive: true })
writeFileSync(cwd + '/scene.f32', data)
execFileSync(
  process.env.CXX || 'c++',
  ['-std=c++17', '-O3', '-pthread', 'bake/trace.cpp', '-o', cwd + '/trace'],
  { stdio: 'inherit' },
)
execFileSync('./trace', [String(samples), String(Math.min(8, availableParallelism()))], {
  cwd,
  stdio: 'inherit',
})

// Keep RGB when sky visibility is zero. Browser image decoders can premultiply RGBA.
const atlas = readFileSync(cwd + '/atlas.rgba')
const grid = readFileSync(cwd + '/grid.rgba')
if (atlas.length !== scene.atlasSize ** 2 * 4 || grid.length !== scene.probes.dims.reduce((n, d) => n * d, 4))
  throw Error('Incorrect bake size')
function save(url, bytes) {
  const path = 'public' + url
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes)
}
save(scene.assets.irradiance, gzipSync(atlas))
save(scene.assets.probes, grid)
const manifest = JSON.parse(readFileSync('bake/manifest.json'))
manifest[scene.id] = { samples, geometry: digest(data) }
writeFileSync('bake/manifest.json', JSON.stringify(manifest, null, 2) + '\n')
