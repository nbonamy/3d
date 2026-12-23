import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const { browser, page, errors } = await launch(320, 200)
try {
  const requests = []
  let resume
  const gate = new Promise((resolve) => {
    resume = resolve
  })
  await page.route('**/*.svg', async (route) => {
    requests.push(new URL(route.request().url()).pathname)
    await gate
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
    })
  })
  await page.route('**/fixture.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<body></body>' }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  await page.evaluate(
    async (irradiance) => {
      const { createEngine, createBuilder } = await import('/engine/index.js')
      const pixel = document.createElement('canvas').toDataURL()
      window.makeEngine = (mode) =>
        createEngine(document.createElement('canvas'), { mode, embedded: { pixel } })
      window.engine = makeEngine('auto')
      window.events = []
      window.progress = { onProgress: ({ completed, total }) => events.push([completed, total]) }
      window.world = {
        build() {
          events.push('build')
          const b = createBuilder(64)
          b.box(0, 0, 0, 1, 1, 1, [1, 1, 1, 8], 0)
          return b.finish()
        },
        rendering: { materials: { types: { cutout: 25 } }, shadow: { size: 128 } },
        textures: { cutout: 'slow.svg', stone: 'pixel', bronze: 'pixel', unused: 'unused.svg' },
        assets: { irradiance, probes: 'data:application/octet-stream;base64,AAAAAA==' },
        atlasSize: 1,
        probes: { dims: [1, 1, 1], lo: [-1, -1, -1], hi: [1, 1, 1] },
      }
      window.pending = engine.load(world, progress)
    },
    'data:application/octet-stream;base64,' + gzipSync(Buffer.alloc(4)).toString('base64'),
  )
  const hdr = [[0, 4], [1, 4], [2, 4], [3, 4], [4, 4], 'build']
  assert.equal(await page.evaluate(() => engine.supportsLoadMode), true)
  assert.deepEqual(await page.evaluate(() => events[0]), hdr[0])
  await page.waitForFunction(() => events.length === 4, null, { timeout: 5000 })
  assert.deepEqual(await page.evaluate(() => events), hdr.slice(0, 4))
  resume()
  assert.equal(await page.evaluate(async () => (await pending).mode), 'hdr')
  assert.deepEqual(await page.evaluate(() => events), hdr)
  assert.deepEqual(
    await page.evaluate(async () => {
      events.length = 0
      await engine.load(world, progress)
      return events
    }),
    hdr,
  )
  assert.deepEqual(requests, ['/slow.svg'])
  const basic = [[0, 1], [1, 1], 'build']
  const switches = await page.evaluate(async () => {
    const renderer = (await pending).renderer
    const gl = renderer.getContext()
    const loads = []
    for (const mode of ['basic', 'auto', 'basic', undefined]) {
      events.length = 0
      const scene = await engine.load(world, { ...progress, mode })
      scene.resize(240, 160)
      scene.camera.position.z = 3
      scene.render(1)
      loads.push([scene.mode, scene.renderer === renderer, gl.getError(), [...events]])
    }
    return loads
  })
  assert.deepEqual(switches, [
    ['basic', true, 0, basic],
    ['hdr', true, 0, hdr],
    ['basic', true, 0, basic],
    ['hdr', true, 0, hdr],
  ])
  assert.deepEqual(requests, ['/slow.svg'])
  await assert.rejects(page.evaluate(() => engine.load(world, { mode: 'high' })), /auto or basic/)
  assert.deepEqual(
    await page.evaluate(async () => {
      events.length = 0
      await engine.load({ build: world.build }, progress)
      engine.dispose()
      window.engine = makeEngine('basic')
      await engine.load(world, progress)
      return events
    }),
    [[0, 0], 'build', [0, 1], [1, 1], 'build'],
  )
  assert.deepEqual(
    await page.evaluate(async () => {
      events.length = 0
      const stale = engine.load(world, progress)
      const current = await engine.load({ build: world.build }, { mode: 'auto' })
      const result = await stale
      const last = engine.load(world, progress)
      engine.dispose()
      return [result, current.mode, await last, events]
    }),
    [null, 'hdr', null, [[0, 1], 'build', [0, 1]]],
  )
  assert.deepEqual(
    await page.evaluate(async () => {
      const { resolveAssets } = await import('/engine/assets.js')
      const updates = []
      let finish
      const late = new Promise((resolve) => {
        finish = resolve
      })
      const failure = new Error('Bad asset')
      const error = await resolveAssets([Promise.reject(failure), late], (event) =>
        updates.push(event),
      ).catch((error) => error)
      finish()
      await late
      return [error === failure, updates]
    }),
    [
      true,
      [
        { completed: 0, total: 2 },
        { completed: 1, total: 2 },
      ],
    ],
  )
  assert.deepEqual(errors, [])
  console.log(
    'Asset progress passed for delayed, shared, cached, embedded, baked, basic and superseded loads',
  )
} finally {
  await browser.close()
  await server.close()
}
