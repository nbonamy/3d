import { serialize, digest } from './geometry.mjs'
import { execFileSync } from 'node:child_process'
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { availableParallelism } from 'node:os'

mkdirSync('.bake', { recursive: true })
const scene = serialize()
const samples = Number(process.argv[2] || 768)
if (!Number.isInteger(samples) || samples < 1 || samples > 4096)
  throw Error('Expected 1 to 4096 samples per texel')
writeFileSync('.bake/scene.f32', scene)
execFileSync(
  process.env.CXX || 'c++',
  ['-std=c++17', '-O3', '-pthread', 'bake/trace.cpp', '-o', '.bake/trace'],
  { stdio: 'inherit' },
)
execFileSync('.bake/trace', [String(samples), String(Math.min(8, availableParallelism()))], {
  stdio: 'inherit',
})
// Keep RGB when sky visibility is zero. Browser image decoders can premultiply RGBA.
writeFileSync('public/irradiance.bin', gzipSync(readFileSync('.bake/atlas.rgba')))
writeFileSync('public/probes.bin', readFileSync('.bake/grid.rgba'))
writeFileSync('bake/manifest.json', JSON.stringify({ samples, geometry: digest(scene) }, null, 2) + '\n')
