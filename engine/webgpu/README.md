# Native WebGPU

Use the shared engine to run an outdoor HDR scene on WebGPU. The default WebGL 2 path skips the WebGPU download. Both backends share scene construction, cameras, material IDs, lighting data and pass order. WebGPU compiles WGSL on the device without an offline build step.

## Choose the backend

```js
import { createEngine } from '@nbonamy/3d'

const engine = createEngine(canvas, { backend: 'webgpu', resolutionKey: 'example.resolution' })
const scene = await engine.load(world)
scene.resize(innerWidth, innerHeight, 'high')
scene.render(0)
```

Use the usual `engine.setResolution(value)`, `engine.getResolution()` and `scene.resize()` calls. For a full-detail still, call `scene.renderCapture(seconds)` followed by `engine.canvas.toDataURL()` in the same task. The next ordinary draw restores the playing resolution.

`scene.backend` reports the active renderer. `scene.mode` reports HDR or basic quality independently. `mode: 'basic'` selects WebGL 2. If a device, feature or pipeline is unavailable the engine selects WebGL 2 and reports the reason in `scene.fallback`. Losing a device keeps the scene, model, camera, uniforms and simulation live. The engine redraws the last view and retries WebGPU on the next eligible load. Use WebGL-specific APIs only while `scene.backend === 'webgl2'`.

The browser requires a different canvas when changing context types. Read `engine.canvas` at capture time. Attach input handlers to the parent or pass `onCanvasChange(next, previous)` to `createEngine` to rebind handlers when the canvas is replaced. The replacement inherits the old element's attributes and CSS.

## Benchmark a fixed-size view

The separate preview helper is for controlled comparisons at one render pixel per CSS pixel. It can require a particular backend and exposes its own loss callback.

```js
import { openPreview } from '@nbonamy/3d/engine/webgpu/preview.js'

const view = await openPreview(describeWorld, {
  width: innerWidth,
  height: innerHeight,
  backend: 'auto',
  configure({ camera }) {
    camera.position.set(0, 3, 10)
    camera.lookAt(0, 0, 0)
  },
})
container.append(view.canvas)
view.scene.render(1 / 60)
```

- `describeWorld()` returns the usual world description, with fresh geometry and textures on each call. It may be asynchronous. Set the camera and dynamic buffer usage in `configure` before the first frame.
- `auto` tries WebGPU and retries on a new WebGL2 canvas if initialization fails. Either callback may run twice. Check `view.backend`, `view.scene.mode` and `view.fallback`. Force `webgpu` or `webgl2` for benchmarks. An unsupported forced WebGPU run throws.
- Pass simulation time in seconds to `view.scene.render(seconds)`. Call `view.scene.resize(width, height)` when the viewport changes. Supply logical viewport dimensions on high-density screens. Keep the HUD separate.
- Use `onLoss(error)` to stop drawing after a device error and reopen with `backend: 'webgl2'`. Preserve gameplay state outside the view. Call `view.dispose()` when replacing it. Reserve `await view.completed()` for synchronization in tests.

## Choose a scene

WebGPU targets unbaked outdoor worlds with a perspective camera, a dynamic mesh, sun shadows and an environment probe. It supports CPU and GPU rigid transforms, skeletal animation, UV, world XZ and triplanar texture mapping, filtered transparency, cutouts, tinted glass, camera feeds, wet materials, clearcoat, metal, directional lamps, independent contact shadows and LED intensity controls. Rigid and independently posed translucent copies share a separate depth layer and blend once after grading. The frame includes the sky and weather maps, reflections, occlusion, haze, volumetric lighting, temporal antialiasing, bloom, motion blur, particles, lens droplets and display grading.

Mapped surfaces and layer masks each share a repeating sampler. A scene can bind more than 16 independent images on devices whose sampled-texture limit allows it. All images in a family use the same filtering. The renderer snapshots decoded images on load and releases them when the view is disposed.

Use WebGL 2 for baked lighting, water, planar mirrors and contact maps. For custom skies, keep the GLSL for fallback and supply a matching WGSL atmosphere. The engine provides a normalized world direction, scene-linear sky radiance, `u.time`, `u.solar`, `u.lunar`, `u.skyWeather`, `u.skyStyle` and `noise(vec2f)`. With `world.textures.sky`, sample `panorama` and `panoramaSampler`.

```js
world.sky = 'vec3 atmosphere(vec3 d) { return skyRadiance(d); }'
world.skyWGSL = 'fn atmosphere(d: vec3f, air: vec3f) -> vec3f { return air; }'
```

For a [custom surface](../../ENGINE.md#customize-surface-shading), supply `wgsl` on the same `rendering.materials.shader` object as the GLSL source and uniforms. The hook runs before stock shading. A positive alpha selects the scene-linear RGB result. Zero leaves the material to the engine, including cutout handling.

```js
world.rendering.materials.shader.wgsl = `
fn shadeSurface(id: u32, p: vec3f, n: vec3f, eye: vec3f, tint: vec3f, uv: vec2f) -> vec4f {
  if (id != 15u) { return vec4f(0); }
  let rim = pow(1.0 - clamp(dot(n, eye), 0.0, 1.0), 3.0);
  return vec4f(tint * (.2 + u.uStrength * rim), 1);
}
`
```

Numeric values, vectors, colors and 4×4 matrices use the `u.` prefix. A 2D texture named `detail` exposes `detail` and `detailSampler`. Reference each supplied texture in the hook. Use one material ID per triangle so the two backends agree on shared edges.

## Optional features

**Horizon cache.** Set `world.rendering.horizonCache = true` for a slowly changing, direction-based sky. The renderer samples two times one second apart and interpolates between them. It updates at most one angular sector per frame and evaluates missing directions directly. The cache uses about 23 MiB per view. Leave it off for a rapidly changing sky or when exact per-pixel evaluation matters.

**Lit mist.** Set `world.rendering.mist = { density: 0.0017, distance: 80, steps: 12 }` to scatter light through the air. It uses a half-width, half-height pass with the sun shadow and local lamps, followed by depth-aware reconstruction. Density is per metre, distance is in metres and the sun sample count ranges from 1 to 64. This replaces the regular bounded fog in the WebGPU view. WebGL2 keeps the original scene settings.

**Visibility.** With a dynamic 32-bit index buffer and cutouts, the renderer can classify solid, cutout and transparent triangles on the GPU. Each group preserves triangle order. The first vertex identifies a triangle's material. Mark changed index and pigment buffers with `needsUpdate`. Small-index and unindexed geometry use the direct shader.

For a world already divided into fixed spatial cells, register the cells once in `configure`. The renderer then tests bounds separately for each camera and the shadow map. Each cell has a world-space `Box3` and a list of triangle indices. Together the cells cover the entire static prefix of the mesh. `firstMoving` is an index offset. Moving objects start at that offset and are always included.

```js
import { DynamicDrawUsage } from 'three'

function configure({ model, setDrawCells }) {
  const { geometry, traceCount } = model
  geometry.index.setUsage(DynamicDrawUsage)
  if (setDrawCells) setDrawCells(cellsFor(model), traceCount)
}
```

Keep the full index available for the environment capture. While cells are active, they replace range-based visibility for nonempty draws. Re-register after index or pigment edits. Use the normal visibility logic when `setDrawCells` is absent. Call `setDrawCells(null)` to return to the regular path.
