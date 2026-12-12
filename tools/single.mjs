// Build a portable file that doesn't need a server, CDN or file origin permissions.
import { readFileSync, writeFileSync } from 'node:fs'
import { scenes } from '../demos/index.js'
const read = (path) => readFileSync('dist/' + path, 'utf8')
let page = read(scenes[0].id + '/index.html')
if (!page.includes('../first-light.mp3')) throw Error('Cannot find soundtrack in page')
page = page.replace(
  '../first-light.mp3',
  'data:audio/mpeg;base64,' + readFileSync('dist/first-light.mp3').toString('base64'),
)
page = page.replace(
  /<link rel="stylesheet"[^>]+href="\.\.\/(assets\/[^"]+)">/,
  (_, file) => '<style>' + read(file) + '</style>',
)
page = page.replace(/<script type="module"[^>]+src="\.\.\/(assets\/[^"]+)"><\/script>/, (_, file) => {
  let js = read(file)
  const bakes = scenes.flatMap((scene) => Object.values(scene.assets))
  for (const path of new Set(['/stone.jpg', '/bronze.jpg', ...bakes])) {
    const literal = ['"', "'", '`'].map((q) => q + path + q).find((s) => js.includes(s))
    if (!literal) throw Error('Cannot find ' + path + ' in bundle')
    const type = path.endsWith('.bin') ? 'application/octet-stream' : 'image/jpeg'
    const data = 'data:' + type + ';base64,' + readFileSync('dist' + path).toString('base64')
    js = js.replaceAll(literal, JSON.stringify(data))
  }
  return '<script type="module">' + js.replaceAll('</script', '<\\/script') + '</script>'
})
if (page.includes('"../assets/')) throw Error('Unpacked asset')
const license = readFileSync('node_modules/three/LICENSE', 'utf8')
writeFileSync('Heliostat.html', page + '\n<!-- Three.js\n' + license + '-->\n')
