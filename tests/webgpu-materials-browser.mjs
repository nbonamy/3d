import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { createServer } from 'vite'
import { launch } from './browser.mjs'

const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0, watch: null } })
await server.listen()
const { browser, page, errors } = await launch(320, 160)
try {
  const uri = bytes => 'data:application/octet-stream;base64,' + bytes.toString('base64')
  await page.route('**/materials.html', r => r.fulfill({ contentType: 'text/html', body: '<body></body>' }))
  await page.goto(server.resolvedUrls.local[0] + 'materials.html')
  const pixels = await page.evaluate(async assets => {
    const { createEngine, createBuilder } = await import('/engine/index.js')
    const T = await import('/node_modules/three/build/three.module.js')
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.canvas.width = 320
    ctx.canvas.height = 160
    const frames = {}
    const white = [1, 1, 1]
    ctx.fillStyle = '#c9e6f4'
    ctx.fillRect(0, 0, 320, 160)
    const map = ctx.canvas.toDataURL()
    const base = {
      lighting: { sunlight: [0, 0, 0], skyTint: white, ambient: 1 },
      environment: { resolution: 32 }, aperture: 0,
    }
    const settings = { shadow: false, temporal: false, occlusion: { strength: 0 }, reflections: false }
    function check(s, backend) {
      if (s.mode !== 'hdr' || s.backend !== backend)
        throw Error('Expected ' + backend + ' HDR, got ' + s.backend + ' ' + s.mode + ' ' + s.fallback)
    }
    for (const backend of ['webgl2', 'webgpu']) {
      const canvas = document.createElement('canvas')
      document.body.replaceChildren(canvas)
      const engine = createEngine(canvas, { backend })
      const samples = frames[backend] = []
      async function draw(view) {
        check(view, backend)
        view.resize(320, 160, 1)
        view.camera.position.set(0, 4, 0)
        view.camera.up.set(0, 0, -1)
        view.camera.lookAt(0, 0, 0)
        // A second photo can be requested before the next animation frame.
        view.renderCapture(0)
        const image = new Image()
        image.src = engine.canvas.toDataURL()
        await image.decode()
        check(view, backend)
        ctx.drawImage(image, 0, 0)
        for (const x of [40, 80, 120, 200, 240, 280])
          samples.push([...ctx.getImageData(x, 80, 1, 1).data].slice(0, 3))
      }
      // The left half has a red atlas and the right half receives a blue probe.
      // Moving the contact shadow should change only the central sample on the left.
      let shade = true
      const room = await engine.load({
        ...base, assets, atlasSize: 32, probes: { dims: [2,2,2], lo: [-4,-1,-2], hi: [4,1,2] },
        build() {
          const b = createBuilder(32, 1)
          b.box(-1.6, -.1, 0, 3.2, .2, 4, [...white, 8], 1)
          b.box(1.6, -.1, 0, 3.2, .2, 4, [...white, 8], 0)
          return b.finish()
        },
        rendering: {
          ...settings, volumetrics: { steps: 4 },
          contacts: { bounds: [-4,-2,4,2], planes: [{ height: 0, bounds: { x: [-4,0] } }],
            moving: () => shade ? [{ x: -1.6, z: 0, w: 1, d: 1, height: .05 }] : [] },
        },
      })
      await draw(room)
      shade = false
      room.moved()
      await draw(room)
      room.uniforms.bounce.value = 0
      await draw(room)

      const normals = new Uint8Array(64 * 64)
      for (let i = 0; i < normals.length; ++i) normals[i] = i % 2 ? 255 : 0
      const tex = new T.DataTexture(normals, 64, 64, T.RedFormat)
      tex.wrapS = tex.wrapT = T.RepeatWrapping
      tex.minFilter = T.LinearMipmapLinearFilter
      tex.magFilter = T.LinearFilter
      tex.anisotropy = 4
      tex.generateMipmaps = true
      tex.needsUpdate = true
      const uniforms = {
        uStrip: { value: tex }, uExtra: { value: null }, uOn: { value: true },
        uPair: { value: new Float32Array([0, .6]), itemSize: 2 },
        uT: { value: new Float32Array([.08, .3]) },
        uColors: { value: [new T.Vector3(1,1,1), new T.Vector3(0,1,0)] },
      }
      const shader = {
        uniforms,
        fragment: `
          uniform sampler2D uStrip, uExtra;
          uniform bool uOn;
          uniform vec2 uPair[1];
          uniform float uT[2];
          uniform vec3 uColors[2];
          bool shadeSurface(float id,vec3 p,vec3 n,vec3 eye,vec3 tint,vec2 uv,out vec3 rgb){
            if (id!=30.) return false;
            rgb=uOn?vec3(textureLod(uStrip,uv,4.).r,uPair[0].y,uT[1])*uColors[0]:texture(uExtra,uv).rrr*uColors[1];
            return true;
          }`,
        wgsl: `
          fn shadeSurface(id:u32,p:vec3f,n:vec3f,eye:vec3f,tint:vec3f,uv:vec2f) -> vec4f {
            if (id != 30u || fragCoord.x < 0.0) { return vec4f(0); }
            if (u.uOn == 0) { return vec4f(textureSample(uExtra, uExtraSampler, uv).rrr * u.uColors[1], 1); }
            let grain = textureSampleLevel(uStrip, uStripSampler, uv, 4).r;
            return vec4f(vec3f(grain, u.uPair[0].y, u.uT[1].x) * u.uColors[0], 1);
          }`,
        wgslFinish: `
          fn finishSurface(v: Vertex, n: vec3f, base: Surface) -> Surface {
            if (v.uv.x < -1.0) { discard; }
            return base;
          }`,
        wgslShadow: 'fn shadowPoint(v: Vertex, axis: vec3f) -> vec3f { return v.p; }',
      }
      const surface = await engine.load({
        ...base, textures: { snow: map, ice: map },
        sky: 'vec3 atmosphere(vec3 d){ return cameraPosition * .01; }',
        skyWGSL: 'fn atmosphere(d: vec3f, air: vec3f) -> vec3f { return u.cameraPosition * .01; }',
        rendering: { ...settings, volumetrics: false,
          materials: { shader, types: { snow: 13, ice: 14, rug: 15, damask: 16 } } },
        build() {
          const b = createBuilder(32, 1)
          for (const [i, id] of [13,14,30,30,15,16].entries()) {
            const x = [-2.4,-1.6,-.8,.8,1.6,2.4][i]
            b.box(x, -.1, 0, .75, .2, 4, [.62,.51,.36,id], 0)
          }
          return b.finish()
        },
      })
      await draw(surface)
      uniforms.uOn.value = false
      uniforms.uExtra.value = tex
      await draw(surface)
      // Both triangles end at vertex 1, the only green corner. Changing the
      // order of the left triangle must update only its flat material.
      const patch = await engine.load({
        ...base,
        rendering: { ...settings, flatMaterial: 'last', materials: { shader } },
        build() {
          const b = createBuilder(32, 1)
          b.add(new T.PlaneGeometry(8, 6).rotateX(-Math.PI / 2), [.6, .6, .6, 8])
          const model = b.finish()
          model.geometry.attributes.pigment.setW(1, 30)
          return model
        },
      })
      const { index } = patch.model.geometry
      await draw(patch)
      if (String(index.array) !== '0,2,1,2,3,1') throw Error('Index order changed')
      index.array.set([1, 0, 2])
      index.addUpdateRange(0, 3)
      index.needsUpdate = true
      await draw(patch)
      if (String(index.array) !== '1,0,2,2,3,1') throw Error('Updated index order changed')
      engine.dispose()
      tex.dispose()
    }
    return frames
  }, {
    irradiance: uri(gzipSync(Buffer.alloc(32 * 32 * 4, Buffer.from([110, 0, 0, 0])))),
    probes: uri(Buffer.alloc(2 * 2 * 2 * 4, Buffer.from([0, 0, 110, 0]))),
  })
  const { webgl2, webgpu } = pixels
  assert.deepEqual(errors, [])
  assert.ok(webgpu[0][0] > webgpu[0][2] + 90 && webgpu[4][2] > webgpu[4][0] + 90, 'Atlas and grid')
  assert.ok(webgpu[7][0] > webgpu[1][0] + 90, 'Moving contact')
  assert.ok(webgpu[12][0] < 20 && webgpu[16][2] < 20, 'Bounce off')
  assert.ok(webgpu[20].every(v => v > 100), 'Single-channel mipmap and uniform array')
  assert.ok(webgpu[26][1] > webgpu[26][0] + 90, 'Changed texture and boolean')
  const green = ([r,g]) => g > r + 90
  for (const samples of [webgl2, webgpu]) {
    assert.ok(samples.slice(30, 36).every(green), 'Both faces use the last corner')
    assert.ok(!green(samples[36]) && green(samples[41]), 'Partial triangle update')
  }
  for (let i = 0; i < webgl2.length; i++) {
    const delta = Math.max(...webgl2[i].map((v, j) => Math.abs(v - webgpu[i][j])))
    assert.ok(delta <= 7, 'Sample ' + i + ': ' + JSON.stringify(pixels))
  }
  console.log('✓ Native and WebGL2 baked lighting, contacts, terrain, woven finishes and live shader data agree')
} finally {
  await browser.close()
  await server.close()
}
