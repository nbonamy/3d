# Shared 3D engine

The engine provides geometry, materials, lighting, animation and rendering. Applications choose the assets, material bindings, camera behavior, controls and simulation. [Heliostat](demos/heliostat/index.js) and [Meridian](demos/meridian/index.js) share a Three.js renderer, a procedural sky and a C++ diffuse light baker. The [viewer](src/main.js) owns input, navigation between scenes and music.

## Use the engine in another project

Install the [Git dependency](https://github.com/nbonamy/3d) alongside Three.js. The package includes the engine and C++ baker. Each application owns its models, textures, lighting files and controls. Keep the resolved commit in your lockfile.

```sh
npm install "@nbonamy/3d@git+https://github.com/nbonamy/3d.git" three@0.187.0
```

To work on the engine alongside an application, install dependencies in the sibling `../3d` checkout first. From the application, run `npm install --no-save @nbonamy/3d@file:../3d` to link that checkout while keeping the GitHub dependency and lockfile intact. Run `npm ci` in the application to restore the pinned version.

This module renders a studio study into a `<canvas>`. It uses regular ES modules, including for the GLSL sources. You can start with procedural geometry, neutral materials and a uniform ambient term before adding textures or a light bake.

```js
import { createEngine, createBuilder } from '@nbonamy/3d'

const engine = createEngine(document.querySelector('canvas'))
const scene = await engine.load({
  build() {
    const b = createBuilder(64, 123)
    b.box(0, 0, 0, 1, 1, 1, [0.83, 0.26, 0.07, 8], 0)
    b.box(0, -0.55, 0, 3, 0.1, 3, [0.26, 0.52, 0.53, 1], 0)
    return b.finish()
  },
  lighting: { ambient: 0.4 },
  rendering: { camera: { fov: 51 }, shadow: { size: 1024 } },
})
scene.resize(960, 600)
scene.camera.position.set(1.8, 1.3, 2.6)
scene.camera.lookAt(0, 0, 0)
for (let frame = 0; frame < 16; frame++) scene.render(0, true)
```

For a nested page use `createEngine(canvas, { assetBase: './', textures: { stone: 'stone.jpg', bronze: 'bronze.jpg' } })`. A world can override either texture or the base. Paths with a leading slash are relative to this base, too. Absolute URLs, blobs and data URLs pass through. For an offline viewer, `embedded` maps original paths to data URLs. Textures are shared while referenced and released on replacement or disposal.

Use `engine.load(world, { onProgress })` to track assets before `world.build()`. The callback receives `{ completed, total }` at zero and after each distinct request settles. The count includes cached and embedded textures and any baked lighting the selected renderer needs. Shared textures count once. Generated defaults are skipped, so an empty load reports `{ completed: 0, total: 0 }`. Updates stop on failure, replacement or disposal. Await the load promise to check success and get the scene.

## Rendering modes

Press **Backquote** (the key below Esc on a US keyboard) to toggle the FPS counter in either mode. It counts browser frames in which the engine draws to the canvas, updates twice per second and reads zero when idle. The shortcut leaves typing and modified keys alone.

`createEngine` uses WebGL 2 by default. In the default `auto` mode it uses HDR when available. If floating-point targets are unavailable, an HDR shader fails to link, or the browser restores a lost WebGL context, subsequent WebGL loads use basic rendering even when requesting `auto`. An automatic fallback keeps the current camera, floor and live geometry.

Pass `{ backend: 'webgpu' }` to prefer [native WebGPU](engine/webgpu/README.md) for supported HDR scenes. Check `scene.backend` for `webgpu` or `webgl2` and `scene.fallback` for a diagnostic if WebGPU failed. Unsupported scenes, unavailable devices and device loss use WebGL 2. Basic mode always uses WebGL 2. The same resolution settings, FPS counter and `scene.renderCapture(time)` work on both backends.

Use `engine.load(world, { backend: 'webgl2' })` to select WebGL 2 for one scene while retaining HDR. Omitting `backend` on the next load restores the preference set on the engine. A game can use a query parameter to force WebGL 2 for comparisons.

```js
const useGPU = navigator.gpu && !new URLSearchParams(location.search).has('webgl2')
const engine = createEngine(canvas, { backend: useGPU ? 'webgpu' : 'webgl2' })
```

Read `engine.canvas` for the current drawing surface. Browsers bind a canvas to one context type. When switching types the engine replaces the canvas in place and calls `onCanvasChange(next, previous)` if supplied. Rebind canvas-specific controls there or attach them to a stable parent. Keep HUD elements outside the canvas.

Use `engine.load(world, { mode: 'basic', onProgress })` for one lower-cost scene and `engine.load(world, { mode: 'auto', onProgress })` to restore automatic selection. Omitting `mode` uses the constructor default. Check `engine.supportsLoadMode === true` when supporting older versions that ignore the override.

Switching modes through `load` calls `world.build()` for a fresh scene. Keep simulation state in the application, resize the returned scene and reapply camera and object poses. The previous scene remains live during loading, including asynchronous shader compilation. Keep new movable keys separate until the load resolves. A successful load releases the previous scene. A load superseded by a newer request returns `null`.

Read `scene.mode` after rendering to check for `hdr` or `basic`. To start directly in basic mode, use `createEngine(canvas, { mode: 'basic' })`. It draws the model in one pass with procedural finishes, contact shadows and floor cutaways. It keeps silhouette textures, sprites and distance haze while skipping stone and bronze maps, baked lighting, reflections, water, precipitation and post-processing.

## Configure a world

`build()` returns a fresh model with a merged `geometry` using the [builder attributes](engine/geometry.js). Use Y up and metres. The optional `focus` is a point of interest. `lighting` describes the sun, local lamps, ambient visibility, shadow bounds, exposure and fog. `environment` positions the reflection probe. Supply `assets.irradiance`, `assets.probes`, `atlasSize` and `probes` together to replace uniform ambient visibility with baked data.

Put optional passes and surface choices in `world.rendering`. The engine composes them for each loaded world. Uniform values can change each frame. Use `engine.load` again for structural changes such as a new material palette or a different number of lamps.

| Option | Use |
| --- | --- |
| `camera` | Set `fov` in degrees and `near` and `far` in metres. Both water and reflective surfaces use the same depth range. |
| `shadow`, `occlusion` | Choose shadow `size`, light `distance` and clip planes. Set `shadow: false` to skip shadow-map allocation, rendering and sampling while retaining the HDR lighting/material pipeline. Set `occlusion.temporal` to rotate samples across frames, or set `strength` to zero to disable darkening. |
| [`materials`](engine/render/surfaces.js) | Define [surfaces](#define-surfaces) by their properties or bind presets to local IDs with `types`, for example `{ paint: 8, hardwood: 10, steel: 12 }`. |
| [`sections`](engine/render/sections.js) | Pack groups with a `stride`. Set `hidden`, `overviewOnly`, `scenery`, material IDs in `nonCasters` and camera-dependent wall visibility. Each `overview.levels` entry can hide sections, clip geometry, define a floor opening or place a backdrop. Call `scene.setLevel(1)` for the first level. |
| [`lighting`](engine/render/lights.js) | Define circuits, ordered regions, fixtures, vertical boundaries, transition volumes, portals, light spill and shield planes. `fixtures.lights` follows the order of `world.lighting.lamps`. |
| [`responses`](engine/layers.js) | Blend seasonal bakes and independent circuit contributions. `tintBounce` also applies the sky tint to the indirect sky response. |
| [`contacts`](engine/contacts.js) | Supply XZ `bounds`, `density` in texels per metre, receiver `planes`, `fixed` footprints and a `moving()` callback. Each footprint has `x, z, w, d, height, opacity`. Call `scene.moved()` after editing geometry. |
| [`mirrors`](engine/mirrors.js) | Describe vertical `panes` with a center, unit normal and width/height pair in `size`. The nearest visible pane receives a perspective-correct reflection. Limit its viewing region with `visibleFrom` or change `resolution` and `far`. |
| [`weather`](engine/render/weather.js) | Define exposed regions, wet surfaces, `particles` bounds and count, optional overview limits, and visibility boxes for idle rendering. |
| [`exposure`](engine/render/environment.js) | Configure overview brightness, shaft sample counts and indoor/outdoor adaptation. |

Bounds use axis ranges such as `{ x: [-2, 2], z: [0, null] }`. The lower endpoint is inclusive, the upper endpoint exclusive. Null endpoints and missing axes are unbounded. Regions use the first matching entry. Circuit and room IDs start at zero.

### Resolution

Pass the viewport size in CSS pixels to `scene.resize`. Size the canvas with CSS and keep text and controls in a DOM overlay or separate full-resolution canvas. The camera, HUD and pointer coordinates then stay aligned as resolution changes.

```js
const options = { resolutionBasis: 'viewport', resolutionKey: 'viewer.resolution' }
const engine = createEngine(canvas, options)
const scene = await engine.load(world)
const resize = () => scene.resize(canvas.clientWidth, canvas.clientHeight)
resize()
window.addEventListener('resize', resize)
for (const value of engine.resolutionModes) {
  selector.add(new Option(value === 'auto' ? 'Auto' : value * 100 + '%', value))
}
selector.value = String(engine.getResolution().mode)
selector.onchange = () => engine.setResolution(selector.value === 'auto' ? 'auto' : Number(selector.value))
```

With `resolutionBasis: 'viewport'`, Auto is the default. The fixed choices are 100%, 75%, 50% and 25% of each CSS dimension, rounded down to whole pixels. For example, 100% draws 1728 × 1117 for a 1728 × 1117 viewport at any display density and quality. Fixed sizes apply to both the canvas and the 3D targets in HDR and basic mode. They stay locked through slow frames. Limits on texture, renderbuffer and viewport size and an 8,388,608-pixel budget protect large allocations. Request a redraw for an idle view after changing the setting.

**Supersampling.** Add `allowSupersampling: true` to offer 150% and 200%. A manual selection works even on a 1× display. On High, Auto compares the opening scene at 100% with the highest supported choice, trying 150% if 200% costs too many frames. It skips choices above the display density or allocation limits. Keep drawing on animation frames while `engine.getResolution().testing` is true. The engine times those draws, ignores warmup and saves only a completed result. Auto stays selected. Medium, Low and custom profiles keep their budgets.

**Saved settings.** The optional `resolutionKey` remembers the choice per application. High Auto saves its measured ceiling separately under `<resolutionKey>.autoCeiling`. With storage unavailable the settings last for the engine session. Viewport mode maps saved 85% and 70% choices to 75%. Preview a setting with `engine.setResolution(value, { persist: false })` and call `engine.setResolution(value)` to save it. A menu that opens before WebGL starts can import `resolutionPreference` from `@nbonamy/3d` and use `resolutionPreference(window, options.resolutionKey, options)` for the same `modes`, `mode` and `set(value)`.

`engine.getResolution()` reports the selected `mode`, 3D target `width` and `height`, canvas `outputWidth` and `outputHeight`, and the internal `scale` relative to the canvas. Dimensions are zero until the first resize. Viewport mode also reports `limited` for a clamped manual size, `saved` for an existing choice, `testing` for an active measurement and `autoCeiling` for its result (initially `null`).

| Auto profile in `scene.resize(w, h, profile)` | Maximum pixels before calibration |
| --- | ---: |
| `'high'` (default) | 2,350,000 |
| `'medium'` | 2,000,000 |
| `'low'` | 640,000 |

Auto uses at most 100% of the viewport unless supersampling qualifies on High. For a custom budget, pass both limits, as in `scene.resize(w, h, { maxDpr: 1, maxPixels: 780000 })`. After sustained slow frames the engine checks GPU completion asynchronously. A reduction requires repeated late GPU work. Auto reverses a reduction if frame rate fails to improve and gradually restores detail during stable play. Use `scene.render(seconds, false, false)` on paused or intermittent frames to suspend adaptive scaling.

Set `rendering.renderScale` for a lower Auto ceiling or `rendering.adaptiveResolution: { targetFPS: 60, minScale: 0.65 }` to tune adaptation. Set `adaptiveResolution: false` for fixed workloads. Stills with `scene.render(seconds, true)` restore the Auto ceiling and respect a manual lock. For full-detail exports use `scene.resize(w, h, numericRatio)` followed by `scene.renderCapture(seconds)`. The numeric ratio explicitly sizes the output. Restore the viewport profile after export.

For applications that scale only the internal 3D targets, `resolutionBasis: 'output'` (the compatibility default) accepts any fraction in `(0, 1]` of the density-adjusted output. The High, Medium and Low output density limits are 2×, 1.25× and 1×. The canvas size remains fixed when changing the fraction. `renderCapture` draws at full output size for that sample. The next ordinary draw resumes the selected fraction.

### Tune performance

| Optional setting in `rendering` | Effect |
| --- | --- |
| `occlusion.scale: 0.5` or `reflections.scale: 0.5` | Compute the selected screen-space effect at half width and height, then upsample using depth. Fine detail can soften. |
| `volumetrics: { steps: 24, adaptive: true }` | Limit the number of samples in a light shaft and use fewer for short rays. The default is 56 fixed steps. Set `volumetrics: false` to omit the pass entirely. |
| `shadow.secondarySamples: 1` | Use one shadow sample in mirrors, water reflections and the environment probe. The main view keeps nine. |
| `compactHDR: true` | Store positive RGB lighting and bloom in a packed 32-bit format where supported. This trades precision for bandwidth. |
| `materials.frontSide: [8, 12]` | Cull back faces on closed solids with these material IDs. Keep open sheets and two-sided surfaces out of the list. |
| `depthPrepass: true` | Draw solid depth before shading. Measure on the target device because the extra draw only helps when enough expensive pixels are hidden. |

The renderer batches stable triangle lists automatically. Set `DynamicDrawUsage` on streamed index or pigment buffers before the first frame. When editing arrays directly, mark the changed attributes with `needsUpdate = true` and maintain the geometry bounds. Changes to the index, material IDs or draw range switch to the live geometry. The depth prepass requires a stable full draw range and stock shading without floor openings. Builders omit unused `spin` and `edge` attributes.

### Define surfaces

Use `rendering.materials.surfaces` to choose texture mapping, relief, roughness and reflection independently. Each `id` matches the fourth component of the model's material. Keep IDs unique across surfaces and named presets. For example, a gallery can reuse the same image on a framed print and a curved wall, with a reflective floor underneath.

```js
world.textures = { artwork: 'print.webp' }
world.rendering = {
  materials: {
    surfaces: [
      { id: 4, texture: 'artwork', projection: 'uv' },
      { id: 5, texture: 'artwork', projection: 'triplanar', tileSize: 2, relief: 0.002 },
      { id: 12, roughness: 0.08, reflection: 0.8 },
    ],
  },
  reflections: { distance: 10, ripple: 0 },
}
```

- `texture` selects an sRGB image by key. Its color multiplies the mesh tint. Omit the key to use the mesh color alone.
- `alphaMode` defaults to `'opaque'`. For fine patterns such as woven fabric, use `{ id: 19, texture: 'fabric', alphaMode: 'blend' }`. Both rendering modes filter texture alpha with distance and blend the shaded color over the view behind it. Use one double-sided sheet with a uniform ID per triangle. Opaque geometry in front hides it. Blended surfaces share a draw in triangle order, skip depth writes, and cast no real-time shadows. For overlapping transparent layers, arrange the geometry back to front. Check `engine.supportsSurfaceAlpha === true` when supporting older engines.
- `projection` defaults to mesh `uv`. Use `xz` for a horizontal world projection or `triplanar` to blend three projections on curved and steep surfaces. `tileSize` sets the repeat interval in UV units or world metres and defaults to 1.
- `relief` scales luminance into bump height in metres and defaults to 0. `roughness` runs from smooth (0) to rough (1) and defaults to 0.65.
- `reflection` controls reflection strength from 0 (default) to 1 in HDR. The environment probe supplies offscreen reflections. Set `rendering.reflections` to `false` to skip screen-space tracing, or configure the trace distance in metres, ripple strength and optional highlight scattering with `{ distance: 23, ripple: 1, scatter: true }`.
- Set `rendering.environmentReflections: false` to also skip the cubemap allocation/capture and reflected scene images in standard opaque materials and tinted glass. This preserves direct highlights, diffuse lighting, sky, textures and transparent glass. Combine it with `reflections: false` for an inexpensive HDR scene without either reflection path. Custom HDR shaders can honor `NO_ENVIRONMENT_REFLECTIONS`; planar mirror/water effects and baked visibility are independent.
- `emission` adds a glow in both rendering modes. Set a nonnegative multiplier such as `{ id: 31, texture: 'signs', emission: 2 }`. The renderer multiplies the linear texture color by the mesh tint, texture alpha and emission strength. In the default opaque mode, alpha controls only brightness. Without a texture the entire surface emits its tint. The default is 0. Use fixtures to illuminate nearby objects.

### Display a second camera on a surface

Set `rendering.cameraFeed = { material: 13, resolution: [448, 112], fps: 20 }` to share a live view among screens. Use an opaque local material ID with stable triangles. The screen UVs select the crop from the same image, with (0, 0) at bottom left. Reverse U for a mirror. Resolution and update rate are optional and default to the values shown.

```js
const monitor = new THREE.PerspectiveCamera(36, 448 / 112, 0.1, 150)
monitor.position.set(0, 2, 5)
monitor.lookAt(0, 1, 12)
scene.setCameraFeed?.(monitor)
```

Update the camera in world space before `scene.render(time)`. Include geometry visible from either camera if you manage visibility yourself. The engine uses time in seconds to refresh the opaque scene and sky. A separate depth-tested draw displays the image without adding a sampler to the main material. The feed skips post-processing, translucent layers and recursive views.

Call `scene.setCameraFeed?.(null)` to stop both the capture and the screen draw. Disabled feeds and basic rendering show the original material.

### Customize surface shading

Use `rendering.materials.shader` to supply a GLSL 3 function for the mesh. Return `true` with a linear RGB color to replace the material and lighting for a pixel. Return `false` to keep the usual shading. Both paths use the renderer's exposure and output conversion. A blended surface retains its texture alpha when you override the color.

```js
const uStrength = { value: 1 }
world.rendering.materials.shader = {
  uniforms: { uStrength },
  fragment: `
    uniform float uStrength;
    bool shadeSurface(float id, vec3 p, vec3 n, vec3 viewDir, vec3 albedo, vec2 uv, out vec3 rgb) {
      if (id != 15.) return false;
      float rim = pow(1. - clamp(dot(n, viewDir), 0., 1.), 3.);
      rgb = albedo * (.2 + uStrength * rim);
      return true;
    }
  `,
}
```

- `id` is the material ID within the section. `p` and the viewer-facing unit normal `n` are in world space. `viewDir` points toward the camera. `albedo` is the original mesh tint and `uv` is the mesh UV. The shader also has `cameraPosition`, `time`, and the vertex position and normal before shader animation (`localP` and `localN`).
- Prefix application uniforms with `u` and declare them in the fragment source. Update their Three.js wrappers directly, for example `uStrength.value = 2`. The same objects are available through `scene.uniforms`. The application owns the lifetime of any textures supplied as uniforms.
- Use `#ifdef SURFACE_HDR` for HDR-only code. In HDR, `pass == 2` captures the environment probe. Skip sampling `radiance` during that pass. The hook runs before stock cutout and lighting rules. Depth-only shadows and transparent glass use separate shaders.
- If a program fails to link, the engine retries in basic mode. If the custom surface still fails, the engine logs a warning and renders the stock materials.

### Layer surface details

Use `rendering.materials.layers` to add detail to a surface or a named finish by local ID. Each ID takes one layer. For example, a weathered metal panel can combine a painted wear mask with reflective flecks and water droplets.

```js
world.textures.patina = 'patina.png'
world.rendering.materials.layers = [{ id: 12, mask: 'patina', flakes: 0.4, beads: 0.6 }]
```

The mask uses repeating mesh UVs and linear RGB. Red darkens the base color and reflection, green reduces reflection and drains water on wet finishes, and blue increases roughness. Black preserves the original surface. `flakes` and `beads` range from 0 to 1 and default to 0. Both stay anchored to the original geometry as rigid objects move.

### Build movable objects

`createModelBuilder` provides grouped transforms, sections, rounded solids, extrusions, curves, patches and movable geometry. Use the same stride in the builder and the renderer. Reserve positions in the static lightmap for fixed geometry. Deferred details and movable objects sample the light probes.

```js
import { createModelBuilder } from '@nbonamy/3d'

const marker = { x: 1, z: 0 }
const world = {
  rendering: { sections: { stride: 32 } },
  build() {
    const model = createModelBuilder(128, { sectionStride: 32 })
    model.box(0, -0.05, 0, 4, 0.1, 4, [0.4, 0.4, 0.4, 0], 4)
    model.movable(marker, () => {
      model.round(marker.x, 0.3, marker.z, 0.5, 0.6, 0.5, 0.04, [0.8, 0.1, 0.1, 9])
    })
    return model.finish()
  },
}
const scene = await engine.load(world)
marker.x += 0.5
scene.model.updatePosition(marker)
scene.moved()
```

Repeated poses skip vertex uploads. The default CPU path keeps world-space positions and normals readable. If profiling shows that uploads dominate, try `createModelBuilder(128, { gpuTransforms: true })`. This uploads a matrix palette instead and leaves the CPU attributes in their original pose. The GPU does extra work in each geometry pass. Water picking, shadows and translucent copies support both paths.

### Reuse a fixed view in basic mode

When only a few objects move, the engine can retain the rest of the scene as color and depth on the GPU. Use the same movable keys and `scene.render()` as usual. The cache starts disabled. Turn it off during continuous camera or background animation.

```js
world.rendering.staticCache = { dynamic: [marker] }
const scene = await engine.load(world, { mode: 'basic' })
scene.setStaticCache?.(true)
scene.model.updateTransform(marker, matrix)
scene.render(time)
```

The cache refreshes on camera, projection, size, context, level, environment, contact and fixed geometry changes. Call `scene.reset()` after directly changing uniforms that affect the fixed view. Time-dependent effects on fixed surfaces stay frozen until the next refresh. HDR and skinned worlds use their normal rendering path.

For a moving mark or shadow, add `patches: [geometry]` and `capture: uniforms.uCapture` to `staticCache`. Supply the same boolean uniform object to the custom shader. It is true only while capturing the fixed view, when the shader should omit moving marks. The engine shades each patch with the live material uniforms where its depth and material ID match the visible surface. Patches are opaque and share the original depth, so overlapping patches do not accumulate opacity.

Each patch is an application-owned Three.js `BufferGeometry` with world-space `position`, `normal`, `pigment` and optional `uv`. Update attributes and draw ranges in place. Dispose patch geometry when the application releases the scene. The cache preserves canvas antialiasing. At mixed edges a single resolved depth sample can differ slightly from a full redraw.

### Skeletal animation

Use `createModelBuilder().skinned(mesh, material)` for a bound Three.js `SkinnedMesh`. It joins the world's merged geometry and shares the normal material, shadow and reflection passes. Both HDR and basic mode deform positions and normals on the GPU. The [Stride example](motion/) uses one rig across its body and clothing.

Load a glTF asset with its own clips and supply an engine material for each mesh. The example uses a neutral matte finish. Run the frame function once per simulation tick.

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createAnimator, createModelBuilder } from '@nbonamy/3d'

const { scene: actor, animations } = await new GLTFLoader().loadAsync('./character.glb')
const player = createAnimator(actor, animations)
const scene = await engine.load({
  build() {
    const b = createModelBuilder(64)
    actor.traverse(mesh => {
      if (mesh.isSkinnedMesh) b.skinned(mesh, [1, 1, 1, 8])
    })
    return b.finish()
  },
})
scene.resize(960, 600)
scene.camera.position.set(1, 1.4, 4)
scene.camera.lookAt(0, 1, 0)
player.play(animations[0].name)

function frame(deltaSeconds, elapsedSeconds) {
  player.update(deltaSeconds)
  scene.render(elapsedSeconds)
}
```

The application owns the source hierarchy, materials and animation clock. Keep it alive while the world uses it. Position a character by moving its root. Mesh UVs and vertex colors are preserved. Supply a linear `[r, g, b, id]` to tint the colors and select a surface, or omit it to keep a builder geometry's per-vertex `pigment`. Map imported textures through [engine surfaces](#define-surfaces). The renderer uses the bound geometry and skeleton. Morph targets and Three.js material programs are outside this path.

Skins are excluded from the static bake and receive probe lighting. The engine packs their influences once, shares pose matrices between garments with the same skeleton and placement, and updates poses before drawing. Moving bones directly works even with a paused render clock. Set `scene.focus.set(x, y, z)` to track a subject with the HDR lens independently of camera aim. Use `scene.setShadowCenter(x, y, z)` for a moving shadow region.

#### Build a rig in code

List joints parent first, with unique names. Positions are local XYZ offsets and optional quaternions use XYZW order. Bind a source geometry in the rig's rest frame. This copies the geometry and accepts a joint name, a weight dictionary or a function of `(x, y, z, vertexIndex)`. Give each vertex one to four nonnegative weights with a positive sum. The rig normalizes them.

```js
import { BoxGeometry, Vector3 } from 'three'
import { createRig, solveTwoBoneIK } from '@nbonamy/3d'

const rig = createRig([
  { name: 'shoulder', position: [0, 1.5, 0] },
  { name: 'elbow', parent: 'shoulder', position: [0, -0.4, 0] },
  { name: 'wrist', parent: 'elbow', position: [0, -0.4, 0] },
])
const arm = new BoxGeometry(0.1, 0.8, 0.1, 1, 16, 1).translate(0, 1.1, 0)
const sleeve = rig.bind(arm, (x, y) => {
  const upper = Math.max(0, Math.min(1, (y - 1) / 0.2))
  return { shoulder: upper, elbow: 1 - upper }
})
// In build(), register the sleeve with b.skinned(sleeve, [0.2, 0.5, 0.7, 8]).
const { bone } = rig
solveTwoBoneIK(bone('shoulder'), bone('elbow'), bone('wrist'),
  new Vector3(0.4, 1, 0.2), new Vector3(0, 0, -1))
```

`rig.root` places the character. `rig.bone(name)` returns a Three.js bone for direct posing or attachments. Use `rig.reset()` to restore the joints while retaining root placement. Standard `skinIndex` and `skinWeight` attributes use four components per vertex. Reuse an existing skeleton across meshes, or give each independently animated character its own skeleton.

Call `solveTwoBoneIK(base, hinge, tip, target, pole)` after clip playback to reach for a world-space point. The pole is a world-space point toward which the hinge bends. Use a direct parent-child chain and uniform scale. The solver preserves segment lengths, clamps unreachable targets and returns whether the target was reachable.

#### Control playback

`createAnimator(root, clips = root.animations)` accepts uniquely named Three.js clips. Use separate players for independent poses. All times are in seconds.

| Call | Effect |
| --- | --- |
| `player.play(name, { fade, speed, loop, time, sync })` | Select a clip and return its action. Defaults to immediate playback from zero at 1×, looping. Fading back to a clip still fading out preserves its time. Set `loop: false` to hold the final pose. |
| `player.play('Run', { fade: 0.24, sync: true })` | Match the current phase and keep cycles of different durations aligned during the fade. Use this for clips with matching beats. An explicit `time` overrides the start phase. |
| `player.update(dt)` | Advance playback and any blend once. Rendering is independent, so drawing multiple views cannot advance the pose. |
| `player.paused = true` | Freeze the clock. Set to `false` to resume. |
| `player.seek(t)` | Finish any blend and sample the current clip immediately, even while paused. Each seek restores the keyed properties, including constant tracks, so you can apply IK again at the same time. Unkeyed properties keep their values. Time is clamped to the clip. |
| `player.current`, `player.mixer` | Access the Three.js action and animation mixer. |
| `player.stop()`, `player.dispose()` | Stop and restore the original pose. Dispose also releases mixer bindings. |

### Preview a movable object

Use `scene.setTranslucentCopies` to show another pose without changing the model. Each entry takes a key registered with `model.movable` and an absolute Three.js `Matrix4` from the original geometry to the desired pose. The scene copies the matrices at the call. Reuse a key to show it in several places.

```js
scene.setTranslucentCopies([{ item: marker, matrix: placement }], {
  opacity: 0.5,
  color: [0.25, 0.85, 1],
})
```

For an independently posed preview, pass a bound mesh directly and animate its own skeleton. Leave preview-only meshes out of the opaque model. Reuse the mesh across frames. The optional `material` works like `b.skinned`, and the optional `matrix` adds placement after posing.

```js
scene.setTranslucentCopies([
  { mesh: replayBody, material: [1, 1, 1, 8] },
  { item: marker, matrix: placement },
], { opacity: 0.4, color: [0.25, 0.85, 1] })
```

All entries share one layer. Only the nearest visible surface blends with the frame, even where parts overlap. Opaque geometry occludes the layer in both HDR and basic mode. The preview uses vertex colors, cutout textures and simple shading with a tinted rim. It does not contribute to shadows, reflections, lighting or temporal history.

Opacity ranges from 0 to 1 and defaults to 0.5. The optional linear RGB tint defaults to black (no added color). Pass `[]` to clear the layer. The renderer caches each requested part and skips the extra passes while the layer is empty or fully transparent.

### Outdoor lighting and foliage

Use `rendering.hemisphere` from 0 to 1 to reduce ambient light on surfaces facing the ground. The default is 0. With 0.55, upward normals receive full ambient light, vertical faces 72.5% and undersides 45%. This is especially useful for scenes without baked lighting.

For two-sided leaves or fences, bind `rendering.materials.types.cutout` to an unused material ID and set `world.textures.cutout` to an sRGB image URL or data URL. Map the geometry UVs to the image and use linear material RGB as a tint. Pixels with alpha below 0.45 leave holes in both the visible surface and its real-time shadow. A single quad draws both sides. Leave space between atlas cells to avoid bleeding at a distance.

For broad shadows from terrain or clouds, supply a sun visibility map. It stays fixed in world space as the camera and local shadow map move. To keep mist in a valley, give distance haze a base elevation and a height falloff. The two options work independently in HDR and basic mode.

```js
world.textures.sunMask = 'sun-visibility.png'
world.rendering.sunMask = { origin: [-600, -400], size: [1200, 800], strength: 0.8 }
world.rendering.haze = {
  color: [0.35, 0.46, 0.6], density: 0.003, sunGlow: 0.2,
  height: { base: 120, falloff: 70 },
}
```

The top-left corner of the image is `origin` in world XZ. Columns run toward +X and rows toward +Z over the two positive distances in `size`, in metres. Use an opaque image with linear red values from 0 (shade) to 1 (full sun). The mask multiplies direct diffuse and specular sunlight alongside local shadows. Sky fill, lamps, emissions and positions outside the rectangle are unaffected. Strength defaults to 1. Set it to 0 or omit `rendering.sunMask` to skip loading and sampling the map. An active mask uses one extra texture sampler and no extra render pass.

Haze keeps its full density up to world Y = `base`. Each positive `falloff` metres above that reduces density to about 37% of the previous value. The renderer integrates density along the line of sight to each surface and leaves the sky clear. Omit `height` for uniform density.

### Animate rigid parts and wet surfaces

Build each moving part around its pivot inside `model.movable(part, buildLocal)`. Before rendering, pass an absolute local-to-world Three.js `Matrix4` to `scene.model.updateTransform(part, matrix)`. Use rotation and translation only. Each update starts from the original vertices and normals and uploads just the ranges for this part. Give separately rotating parts their own keys and compose their world matrices in the application. Dynamic shadows follow the geometry. Reserve `scene.moved()` for refreshing contact maps and the environment capture.

For fast outdoor motion, these options go in `world.rendering`.

```js
{
  materials: { types: { wetAsphalt: 26, clearcoat: 27, led: 28 } },
  groundShadow: { size: [1.9, 4.3], opacity: 0.8 },
  haze: { color: [0.19, 0.24, 0.32], density: 0.004 },
  reflections: { distance: 45, ripple: 0.5 },
  sprites: { capacity: 500, sharp: true, color: [0.55, 0.63, 0.74] },
  temporal: false,
  volumetrics: false,
  occlusion: { strength: 0 },
}
```

- `wetAsphalt` varies the water film and grain in world space. `clearcoat` gives paint a glossy finish. `led` multiplies linear RGB by `scene.uniforms.ledIntensity.value` (default 1) across all emitters of that type.
- Copy a rigid pose into `scene.uniforms.groundTransform.value` to place one soft contact shadow at the ground surface. Its local X and Z axes follow the width and length in metres. Align local Y with the ground normal.
- For independent emitters, set `rendering.materials.leds: [20, 21]` and update `scene.uniforms.ledIntensities.value[i]` in list order. Each multiplier starts at 1. Use distinct material IDs within the model's section stride.
- For independent contact shadows, set `rendering.groundShadows: [{ size: [2, 4], opacity: 0.9 }]` and call `scene.uniforms.groundTransforms.value[i].copy(pose)` for each entry before drawing. Poses start at identity. Where shadows overlap, the darker one wins.
- Both lists work independently in HDR and basic mode. They can coexist with `types.led` and `groundShadow`, which keep their own controls outside the lists.
- `scene.setSprites([{ x, y, z, size, opacity }])` replaces the visible particles. Supply world coordinates and height in metres, with opacity from 0 to 1. Optional `aspect` sets width divided by height, and `rotation` turns the sprite counterclockwise in radians. Set `world.textures.sprite` to an image with an alpha mask. Pass `textured: false` on individual particles to use the soft radial falloff. Set a particle’s `color: [r, g, b]` in linear RGB to override the batch tint. Stay within the configured capacity. Pass an empty array to clear the batch.
- For rain or spray already stretched along its velocity, set `sprites.sharp: true`. HDR draws the particles with scene depth in a separate layer after temporal filtering, bloom and camera blur. Lens drops still refract the layer.
- Haze density is exponential per metre. In HDR, set `haze.sunGlow` to a nonnegative multiplier of `lighting.sunlight` to brighten distant haze toward the sun. It defaults to 0. This directional glow leaves the sky unchanged and works independently of volumetric shafts.
- Temporal filtering, projection jitter, volumetric light shafts and screen-space ambient occlusion are disabled in this example. Set `world.aperture` to 0 for a sharp chase camera.

### Water on the camera lens

Enable `rendering.lens = { capacity: 64 }` to refract the HDR image through individual drops. The application controls their positions and lifetime. Each call replaces the entire list.

```js
scene.setLensDrops([{ x: 0.18, y: 0.77, size: 0.032, aspect: 0.85, opacity: 0.7 }])
```

Coordinates run from 0 to 1 from the bottom left. Size is the diameter as a fraction of viewport height. Aspect is width divided by height. Aspect and opacity default to 1. Call `scene.setLensDrops([])` to clear the lens before rendering a photograph. Drops stay out of reflections and temporal history. Basic mode accepts the list without drawing it.

### Outdoor surfaces, sky and camera motion

Choose local IDs for optional presets in `rendering.materials.types`. Supply paths or data URLs in `world.textures`.

| Finish | Configuration |
| --- | --- |
| `metallicPaint` | A pigmented metallic base with a smooth top coat, tinted highlights and retained diffuse shading. Add a `materials.layers` entry with `flakes` for fine metallic grain. Uses environment reflections when enabled, without requiring screen-space reflections. |
| `wetAsphalt`, `roadPaint` | Enable `rendering.asphalt = { tileSize: 4, wetness: 1, relief: 1 }`. Both materials use the same aggregate. Paint takes its tint from the model with a worn finish and weaker reflections. The optional linear `textures.asphalt` PNG packs height in red, roughness in green and albedo in blue (0.5 neutral). Keep alpha opaque. |
| `snow`, `ice`, `cliff` | Set `textures.snow`, `textures.ice` or `textures.cliff` to a tileable sRGB image. Luminance drives relief and RGB multiplies the model tint. Ice and rough cliffs use triplanar mapping to keep detail on steep faces. Snow projects onto the XZ plane. Each material accepts `tileSize` in metres and a `relief` multiplier, e.g. `rendering.cliff = { tileSize: 8, relief: 1 }`. Default tile sizes are 4 m for snow, 6 m for ice and 8 m for cliffs. Relief defaults to 1. |
| `tintedGlass` | Use single panes with a uniform material ID per triangle. HDR blends reflected light and the view through the tint. `rendering.glassOpacity` defaults to 0.45. Basic mode keeps the opaque tint. |

- For a long route, call `scene.setShadowCenter(x, y, z)` before drawing. The HDR shadow camera follows the point on a stable texel grid. Shadows fade near the map edges. This leaves the sky and environment probe cached.
- Set `rendering.basicSky: true` to run a procedural `world.sky` in basic mode without a panorama. The shader receives `time`, `sun`, `skyTint` and `solar` (an alias of `sun` in basic mode). If the atmosphere fails to compile, the viewer uses `lighting.background`.
- With `world.textures.sky` and a custom `world.sky`, the engine declares `uniform sampler2D panorama` for the sRGB image. The U axis repeats and V clamps. Sample it in `atmosphere(dir)`. Both modes support `PI`, `noise(vec2)` and `skyRadiance(dir)`. Basic mode uses a sky gradient behind the panorama.
- Set `rendering.motionBlur` or update `scene.uniforms.motionBlur.value` with a shutter fraction from 0 to 1. HDR uses camera motion between frames and exempts movable geometry. Call `scene.reset()` on camera cuts. Still renders skip the effect.

### Aim a spotlight

In HDR mode, add `spot` to any entry in `rendering.lighting.fixtures.lights`. The entry index matches `lighting.lamps`. Set a nonzero `lighting.lampColor` and use the fixture's linear `color` for its individual tint.

```js
const headlight = {
  color: [680, 600, 480],
  spot: { direction: [0, -0.045, -1], inner: 6, outer: 17, range: [20, 40] },
}
```

The inner and outer values are half-angles in degrees, with full intensity inside the inner cone and a smooth fade out to the outer edge. The optional range gives the fade start and end in metres. Omitting it uses the shared `lighting.lampRange` in squared metres. A spotlight overrides the downward `cone` setting on that fixture.

Point the direction away from the lamp. Update the world position and unit direction before each render. A rigid transform can move both with the vehicle.

```js
if (scene.mode === 'hdr') {
  scene.uniforms.lamps.value[i].set(0.6, 0.5, -2.3).applyMatrix4(pose)
  scene.uniforms.fixtureDirection.value[i].set(0, -0.045, -1).transformDirection(pose)
}
```

### Daylight, weather and circuits

`createSunPath` accepts latitude, east longitude, an IANA time zone and the bearing of world −Z in degrees clockwise from north. It supplies the civil date, sunrise, solar noon, sunset and sun direction. `daylight` accepts local minutes since midnight and a weather profile. Options include `clear`, `cloudy`, `rain`, `snow` and `fog`. Set `rendering.weather.particles` on the world to see precipitation.

```js
import { createSunPath, daylight } from '@nbonamy/3d'

const path = createSunPath({ latitude: 48.86, longitude: 2.35, timeZone: 'Europe/Paris' })
const minutes = 810
const solar = path.sunlightAt('2026-05-01', minutes)
scene.environment.change(daylight({ solar, minutes, weather: 'cloudy' }))
scene.environment.update({ seconds: performance.now() / 1000, overview: false })
scene.render(0)
```

Call `environment.update` each frame while the weather is animated. It returns whether another frame of precipitation is visible and accepts `reducedMotion`. To switch fixtures, supply `rendering.lighting.circuits` and pass one weight per circuit in `daylight({ ..., switches })`. For baked circuits the number of colors also sets the count.

### Bake multiple light sources

For a fixed indoor lighting setup, combine the reflected light from several fixtures in a single RGB bake. Pass one lighting description to `bakeLayers` and use the resulting `buffers.irradiance` and `buffers.probes`.

```js
const lighting = {
  ...world.lighting,
  bulb: [0, 0, 0],
  bakeLights: [
    { position: [-2, 1.8, 0], color: [0.8, 0.4, 0.16] },
    { position: [2, 1.8, 0], color: [0.8, 0.4, 0.16] },
  ],
}
const { buffers } = bakeLayers(world, [lighting], { samples: 256 })
```

Each bake light is a point source with a position in world metres and a nonnegative linear RGB strength. The tracer checks visibility to each light separately at each bounce. Like the original `core` light, each source contributes within 15 metres and uses `1 / (distance² + 0.36)` attenuation. Set `bulb` to zero when the list includes that light. Keep emitters clear of closed geometry in the traced mesh. Configure direct lights separately through `lighting.lamps` and `rendering.lighting.fixtures`. Animated lights and spot cones affect direct shading only.

### Bake independent lighting responses

Import `bakeLayers` and `bakeInputs` from `@nbonamy/3d/bake/layers.mjs` in a Node.js script. Pass the world and an ordered array of lighting descriptions. Start with the sky, add four sun directions per seasonal key, then one white light per circuit. The renderer interpolates the decoded lighting in linear space.

```js
const { buffers, geometry, sources } = bakeLayers(world, lights, {
  samples: 768,
  sourceSamples: 192,
  root: '.cache/lighting',
})
```

Save `buffers.irradiance` and `buffers.relight` as gzip bytes and `buffers.probes` as raw bytes at the corresponding `world.assets` URLs. The files are ready to write as returned. Keep the geometry and source digests to detect stale bakes. `rendering.responses.seasons` holds the sorted seasonal keys and `colors` contains RGB factors per circuit. Pass the four sample phases used for the bake to `daylight`. The engine packs volume layers to fit the GPU. Supply `seams` to blend charts with different texel densities along a shared vertical wall.

## Run a gallery scene

Use Node.js 22.12 or later. Run `npm ci` and `npm run dev`, then open `/heliostat/` or `/meridian/` on the local server. The repository includes both sets of baked lighting. HDR requires `EXT_color_buffer_float`.

This example renders a still in a Vite page with a canvas. The imports are relative to the project root. The gallery chooses a shared asset folder one level above its viewer pages.

```js
import { createEngine } from './engine/index.js'
import { findScene } from './demos/index.js'
import { textures } from './src/textures.js'

const engine = createEngine(document.querySelector('canvas'), { assetBase: '../', textures })
const world = findScene('heliostat')
const scene = await engine.load(world)
scene.resize(innerWidth, innerHeight)
world.views.setView(scene.camera, world.views.presets[0])
for (let i = 0; i < 16; i++) scene.render(5, true)
```

- For animation, call `scene.render(seconds)` once per frame. For a still, hold time and camera fixed and pass `true` to accumulate samples.
- For a stable overhead or precision view, call `scene.setTemporal(false)` before rendering. It immediately removes projection jitter and disables temporal filtering. Call `scene.setTemporal(true)` to resume. Each change resets history. Repeating the same setting preserves history. HDR starts with `rendering.temporal` (default `true`). Basic mode accepts either setting and always renders without jitter.
- Call [`scene.resize(width, height)`](#resolution) on resize and reapply the view for portrait framing. Call `scene.reset()` after a camera cut to clear the previous image history.
- Reuse the engine and canvas across scenes. `await engine.load(nextWorld)` replaces the current scene when assets are ready. A superseded request returns `null`. Call `engine.dispose()` when closing the viewer.

## Add a scene

1. Create a module under `demos/` and register it in [demos/index.js](demos/index.js). The first entry opens by default. Keep the module importable from Node and the browser. Give it a unique `id`, a `title` and two distinct literal URLs in `assets.irradiance` and `assets.probes` under `public/`.
2. Implement `build()` with [createBuilder](engine/geometry.js). Work in metres with Y up. Place the orbit subject at the origin. Give static boxes positive texel density to allocate their lightmap charts. Call `endStatic()` once, add movable objects and small details at density zero, then return `finish()`. Use a stable seed so geometry matches the bake.
3. Define `atlasSize`, the probe box `{ lo, hi, dims }` and the [lighting settings](demos/heliostat/index.js). Use linear RGB for lights and materials. Fit the shadow bounds around all casters. The probe box also limits indoor fog and light shafts.
4. Set the camera focus, environment capture point and exclusion radius, dust bounds and count. The optional `dust.intensity` scales particle brightness and defaults to 1. Supply the sky function below.
5. Use [createViews](engine/camera.js) for presets and a closed tour. Each pose stores eye X/Y/Z, target X/Y on the Z=0 plane and vertical field of view in degrees. Set a minimum aspect for narrow screens. Supply a rectangle or radius, a floor-height function and circular obstacles to the [walker](engine/walk.js).
6. For a horizontal pool at Y=0, supply a [water mask](demos/heliostat/layout.js) for wet cells, pointer hits and footsteps. Optionally return false from `water.keepCell(x0, z0, x1, z1)` to omit a fully covered quad from the visible surface. Keep boundary cells to avoid gaps. Omit `water` to skip the ripple simulation and planar reflection pass.
7. Bake the scene and verify it using the commands below. The gallery links and posters are authored separately.

Pass materials to the builder as `[red, green, blue, type]`. The [surface shader](engine/shaders/stone.frag.js) interprets the last component.

| Surface | Type |
| --- | --- |
| Stone / honed stone | 0 / 1 |
| Patinated / polished metal | 2 / 3 |
| Animated emitter / lamp | 4 / 5 |
| Foliage / wood / matte / enamel | 6 / 7 / 8 / 9 |

## Sky and weather

Set `world.sky` to a GLSL string defining `atmosphere`. The input is a normalized world-space viewing direction and the return value is linear HDR radiance. For an unobstructed sky, use this function.

```glsl
vec3 atmosphere(vec3 dir) {
    return skyRadiance(dir);
}
```

Layer scenery over `skyRadiance(dir)` for a custom horizon. [Heliostat](demos/heliostat/sky.js) adds distant hills. [Meridian](demos/meridian/sky.js) adds mountains and valley lights. The main view, water reflection and environment cubemap all render this same sky. Keep scene-specific helper names distinct from [the shared sky functions](engine/shaders/stars.glsl.js).

Configure the initial appearance with the optional `world.atmosphere` object.

| Field | Default | Effect |
| --- | --- | --- |
| `cover` | `0.08` | Cloud cover from 0 to 1 |
| `offset` | `0` | Offset into the repeating cloud noise field |
| `night` | `false` | Use `lighting.sun` as the moon direction and start the sun below the horizon |
| `moonRadius` | `0.018` | Positive angular radius in radians |
| `stars` | `1` | Star brightness multiplier |

### Change the light at runtime

The sky uses independent sun and moon directions. The shadow map follows one direct light. Set the source and its color, then call `relight` when the light or weather changes. The example below keeps the moon below the horizon and uses the sun for shadows.

```js
import { Vector3 } from 'three'

const sun = new Vector3(-0.7, 0.35, -0.4).normalize()
const moon = new Vector3(0, -1, 0)
const u = scene.uniforms
u.sun.value = sun.clone()
u.sunlight.value.set(1.2, 0.95, 0.7)
u.skyTint.value.set(0.48, 0.72, 1.05)
scene.relight({ sun, moon, weather: [0.35, 0, 0, 0], rotation: 0 })
for (let i = 0; i < 8; i++) scene.render(5, true)
```

Use unit vectors pointing toward the celestial bodies. Preserve negative Y values below the horizon for twilight. For moonlight, set `u.sun.value` to a clone of the moon direction and adjust `u.sunlight.value` accordingly. `weather` contains cloud cover, rain, snow and fog in that order, each from 0 to 1. These values affect the sky. Use the optional weather pass for precipitation and wet surfaces. The optional star rotation is in radians.

[The sky renderer](engine/sky.js) caches [atmospheric scattering](engine/shaders/air.frag.js) and [volumetric clouds](engine/shaders/clouds.frag.js) in HDR. The first render builds the full sky. Changes to celestial directions or weather use a 512 × 128 preview. Render three more frames with stable inputs to refine it. The sun, moon, stars and thin cirrus render at the target resolution. Camera movement reuses the cached sky.

## When to bake

The [C++ tracer](bake/trace.cpp) computes up to three diffuse bounces. Static surfaces sample a lightmap. Objects added after `endStatic()` sample a 3D grid of light probes. Both store direct sky visibility separately from bounced light.

| Change | What to do |
| --- | --- |
| Camera, exposure, clouds, stars or horizon | Render again. Use `relight` for changes to the sky state. |
| Movable object | Update the mesh and any collision bounds. Shadows follow changed poses automatically. Call `scene.moved()` to refresh contacts and the reflection probe. |
| Runtime sun direction, sky tint or lamp intensity | Update uniforms and call `relight`. Direct shading, shadows and reflections respond immediately. Static bakes stay fixed. Response layers can reweight previously traced contributions. |
| Static geometry, traced materials, probe bounds or permanent changes to traced lights | Rebake for consistent indirect lighting. |

Use a C++17 compiler. A draft with fewer paths is faster and can show blotches on broad, flat surfaces. Each run replaces the selected scene’s lightmap, probe grid and entry in [the manifest](bake/manifest.json).

```sh
npm run bake -- meridian 64
npm run bake -- meridian
```

The second command uses the default 768 paths per texel. Substitute the new scene id when authoring another scene.

## Verify changes

```sh
npm test
npm run pack
npx playwright install chromium --only-shell
npm run smoke
```

The tests cover independent scene configuration, geometry, light fingerprints, navigation, ripples and cloud continuity. Packing builds `dist/` and the offline `Heliostat.html`. The browser checks exercise scene changes, water, sound and [sky reflections](tests/sky-browser.mjs) in the packed viewer. For a focused check after packing, run `node tests/sky-browser.mjs`.

For WebKit coverage, run `npx playwright install webkit` and use `WEBKIT=1` on individual browser checks. For example, `WEBKIT=1 node tests/skinning-browser.mjs` verifies that the rig and replay survive context loss and release their resources cleanly.

Run `npm run benchmark -- /path/to/previous/Heliostat.html` to compare both packed viewers in Chromium. Omit the path to measure repeatability. The benchmark alternates captures of the same scenes, waits for GPU completion and reports image differences, draw counts, uploaded bytes and frame times. Close other GPU-intensive applications before comparing timings.
