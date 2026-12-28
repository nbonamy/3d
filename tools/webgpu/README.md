# WebGPU comparisons

Follow the [native renderer guide](../../engine/webgpu/README.md) to select a backend. Use identical input sequences, simulation ticks, seeds, quality, cameras and viewport sizes. Keep WebGL2 and WebGPU runs separate. Fail the comparison if the requested renderer, HDR mode or resolution changes.

## Validate

Run `npm test` for unit checks. On a machine with WebGPU, run `npm run smoke:webgpu` and `WEBKIT=1 npm run smoke:webgpu`. These exercise backend selection through `createEngine`, resolution changes, photo capture, replacement loads, device loss, GPU index readback, moving geometry, shader coverage and depth.

## Optional shader packs

The native renderer can discover each layout as it draws, or use a prepared pack. A pack lets the device create pipelines asynchronously before the first frame. Collect materials on a separate copy of the scene in a browser. Supply fresh geometry each time and configure the same dynamic buffers before drawing.

```js
import { collectPrograms } from '@nbonamy/3d/engine/webgpu/scene.js'

const sources = await collectPrograms(await describe(), configure)
```

Pass the resulting plain objects to the build tool in this checkout, using Node. Combine all material variations and keep a consistent pairing of GLSL and WGSL atmospheres. When using translucent copies, enable each required type of copy in the collection callback. Rebuild whenever the world shader, its defines or the engine shaders change.

```js
import { compile } from './tools/webgpu/compile.mjs'
import { writeFileSync } from 'node:fs'

const shaders = compile(sources, { native: 'all' })
writeFileSync('pack.json', JSON.stringify(shaders))
```

Pass `shaders: async () => (await fetch('./pack.json')).json()` to `openPreview`. The `'all'` option accepts only supported native passes. It needs no external compiler.

For historical comparisons, omit `native` to translate the engine’s GLSL or select a subset such as `native: ['scene', 'reflections', 'sky']`. The scene selection includes the shadow, glass, blended surfaces and camera feed. Remaining passes use offline translation. Horizon caching and lit mist require the full native path.

Translation requires `glslc` and `naga` on PATH, tested with shaderc 2026.4 and naga-cli 31.0.1. Set `NAGA` to another executable path if needed. Use `TRANSLATED=1 node tests/webgpu-browser.mjs` to include the translated control in the browser test.

## Time the drive

For a repeatable comparison, provide the real simulation step and write the inputs, camera and pose to a fixed-size vector each frame. For example, an eight-value camera sample can include the position, quaternion and field of view.

```js
import { measureDrive, sameDrive } from './tools/webgpu/measure.mjs'

async function timeRun(preview, step, signal) {
  const { camera } = preview.scene
  let tick = 0
  return measureDrive({
    ...preview,
    frame() {
      step(tick++)
      preview.scene.render(tick / 60)
    },
    sample(array, start) {
      camera.position.toArray(array, start)
      camera.quaternion.toArray(array, start + 3)
      array[start + 7] = camera.fov
    },
  }, { frames: 900, warmup: 120, stride: 8, signal })
}

// Run sequentially with independent simulations and matching seeds.
// sameDrive(webglResult, webgpuResult) throws on the first mismatch.
```

In normal playback `intervals` records animation timestamps, `callbackGaps` records elapsed time between callback starts and `cpu` measures simulation plus draw submission. All values are in milliseconds. Use `times.spikes` (at least 25 ms), `times.stalls` (at least 50 ms), p95, p99 and the maximum to report pacing. These are browser timings. Physical presentation and energy consumption require separate instrumentation.

Set `batch: 24` for a separate throughput run. This waits for completion once per 24 draws with a one-pixel WebGL2 readback or a WebGPU queue wait. The reported intervals are batch averages per frame, including synchronization costs. Avoid using them to infer individual frame spikes.
