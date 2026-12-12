import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import { scenes } from './demos/index.js'

// All scene directories share a single viewer template, including under /3d/.
export default defineConfig({
  base: './',
  build: { rolldownOptions: { input: ['index.html', 'view/index.html'] } },
  plugins: [
    {
      name: 'scene-pages',
      enforce: 'post',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = new URL(req.url, 'http://localhost')
          if (scenes.some(({ id }) => url.pathname === '/' + id + '/'))
            req.url = '/view/index.html' + url.search
          next()
        })
      },
      generateBundle(_, bundle) {
        const licenses = ['three', '@fontsource/cormorant-garamond'].map((name) =>
          readFileSync('node_modules/' + name + '/LICENSE', 'utf8'),
        )
        this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: licenses.join('\n') })
        const page = bundle['view/index.html']
        if (!page) throw Error('Missing viewer template')
        for (const { id, title } of scenes) {
          this.emitFile({
            type: 'asset',
            fileName: id + '/index.html',
            source: page.source
              .replace('<title>Heliostat</title>', '<title>' + title + '</title>')
              .replace('>HELIOSTAT</div>', '>' + title.toUpperCase() + '</div>'),
          })
        }
        delete bundle['view/index.html']
      },
    },
  ],
})
