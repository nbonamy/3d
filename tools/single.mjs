// Build a portable file that doesn't need a server, CDN or file origin permissions.
import { readFileSync, writeFileSync } from 'node:fs'
const read = (path) => readFileSync('dist/' + path, 'utf8')
let page = read('index.html')
page = page.replace(
  /<link rel="stylesheet"[^>]+href="\/(assets\/[^"]+)">/,
  (_, file) => '<style>' + read(file) + '</style>',
)
page = page.replace(/<script type="module"[^>]+src="\/(assets\/[^"]+)"><\/script>/, (_, file) => {
  let js = read(file)
  for (const path of ['stone.jpg', 'bronze.jpg', 'irradiance.bin', 'probes.bin']) {
    if (!js.includes('/' + path)) throw Error('Cannot find ' + path + ' in bundle')
    const type = path.endsWith('.bin') ? 'application/octet-stream' : 'image/jpeg'
    js = js.replaceAll(
      '/' + path,
      'data:' + type + ';base64,' + readFileSync('dist/' + path).toString('base64'),
    )
  }
  return '<script type="module">' + js.replaceAll('</script', '<\\/script') + '</script>'
})
if (page.includes('"/assets/')) throw Error('Unpacked asset')
const license = readFileSync('node_modules/three/LICENSE', 'utf8')
writeFileSync('Heliostat.html', page + '\n<!-- Three.js\n' + license + '-->\n')
