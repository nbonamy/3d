// Build a portable file that doesn't need a server, CDN or file origin permissions.
import { readFileSync, writeFileSync } from 'node:fs'
import { scenes } from '../demos/index.js'
import { textures } from '../src/textures.js'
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
  const js = read(file)
  const assets = {}
  const bakes = scenes.flatMap((scene) => Object.values(scene.assets))
  for (const path of new Set([...Object.values(textures), ...bakes])) {
    const type = path.endsWith('.bin') ? 'application/octet-stream' : 'image/jpeg'
    assets[path] = 'data:' + type + ';base64,' + readFileSync('dist' + path).toString('base64')
  }
  const embedded =
    '<script type="application/json" id="scene-assets">' +
    JSON.stringify(assets).replaceAll('<', '\\u003c') +
    '</script>'
  return embedded + '<script type="module">' + js.replaceAll('</script', '<\\/script') + '</script>'
})
if (page.includes('"../assets/')) throw Error('Unpacked asset')
const license = readFileSync('node_modules/three/LICENSE', 'utf8')
writeFileSync('Heliostat.html', page + '\n<!-- Three.js\n' + license + '-->\n')

// Keep the athlete, typeface and code in a separate portable viewer.
function motionAsset(file, type) {
  const bytes = readFileSync('dist/motion/assets/' + file)
  return 'data:' + type + ';base64,' + bytes.toString('base64')
}
const stride = read('motion/index.html')
  .replace(/<link rel="stylesheet"[^>]+href="\.\/(assets\/[^"]+)">/, (_, file) => {
    const css = read('motion/' + file).replace(
      /url\(\.\/([\w-]+\.(woff2?))\)/g,
      (_, name, ext) => 'url(' + motionAsset(name, 'font/' + ext) + ')',
    )
    return '<style>' + css + '</style>'
  })
  .replace(/<script type="module"[^>]+src="\.\/(assets\/[^"]+)"><\/script>/, (_, file) => {
    const js = read('motion/' + file).replace(/athlete-[\w-]+\.glb/g, (name) =>
      motionAsset(name, 'model/gltf-binary'),
    )
    return '<script type="module">' + js.replaceAll('</script', '<\\/script') + '</script>'
  })
if (
  stride.includes('"./assets/') ||
  !stride.includes('data:model/gltf-binary;') ||
  !stride.includes('data:font/')
)
  throw Error('Unpacked Stride asset')
writeFileSync('Stride.html', stride + '\n<!--\n' + read('licenses.txt') + '-->\n')
