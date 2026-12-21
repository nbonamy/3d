// Assemble the standalone games site without touching the demo gallery or any game's dist.
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
const output = root + 'dist/3d-games'
await build({ root, configFile: false, base: './', build: { outDir: output, emptyOutDir: true } })
for (const [project, path] of [
  ['3d-race', 'rainline'],
  ['3d-snow', 'alpenglow'],
  ['3d-snooker', 'snooker'],
  ['3d-mtb', 'rift'],
]) {
  const cwd = root + '../../' + project
  execFileSync('npm', ['run', 'build', '--', '--base=./', '--outDir', output + '/' + path, '--emptyOutDir'], {
    cwd,
    stdio: 'inherit',
  })
}
const licenses = await Promise.all(
  [
    '../node_modules/three',
    '../node_modules/@fontsource/barlow-condensed',
    '../../3d-race/node_modules/@fontsource/barlow',
    '../../3d-snow/node_modules/@fontsource-variable/inter',
    '../../3d-snooker/node_modules/@fontsource-variable/manrope',
    '../../3d-snooker/node_modules/@fontsource/cormorant-garamond',
  ].map((path) => readFile(root + path + '/LICENSE', 'utf8')),
)
await writeFile(output + '/licenses.txt', licenses.join('\n'))
