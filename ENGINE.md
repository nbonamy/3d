# Shared 3D engine

[Heliostat](demos/heliostat/index.js) and [Meridian](demos/meridian/index.js) share a Three.js renderer, a procedural sky and a C++ diffuse light baker. Each scene supplies its own geometry, camera views, lighting and horizon. The [viewer](src/main.js) owns input, navigation between scenes and music.

## Use the engine in another project

Install the [Git dependency](https://github.com/nbonamy/3d) alongside Three.js. The package includes the engine and C++ baker. Each application owns its models, textures, lighting files and controls. Keep the resolved commit in your lockfile.

```sh
npm install "@nbonamy/3d@git+https://github.com/nbonamy/3d.git" three@0.187.0
```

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

## Rendering modes

The engine requires WebGL 2. In the default `auto` mode it uses HDR when available. It switches to basic rendering if floating-point targets are unavailable, a shader fails to link, or the browser restores a lost context. The camera, floor and live geometry stay in place. The engine keeps that mode for subsequent scene loads.

Read `scene.mode` after rendering to check for `hdr` or `basic`. To start directly in basic mode, use `createEngine(canvas, { mode: 'basic' })`. It draws the model in one pass with procedural finishes, contact shadows and floor cutaways. It skips texture downloads, baked lighting, reflections, water, weather effects and post-processing.

## Configure a world

`build()` returns a fresh model with a merged `geometry` using the [builder attributes](engine/geometry.js). Use Y up and metres. The optional `focus` is a point of interest. `lighting` describes the sun, local lamps, ambient visibility, shadow bounds, exposure and fog. `environment` positions the reflection probe. Supply `assets.irradiance`, `assets.probes`, `atlasSize` and `probes` together to replace uniform ambient visibility with baked data.

Put optional passes and surface choices in `world.rendering`. The engine composes them for each loaded world. Uniform values can change each frame. Use `engine.load` again for structural changes such as a new material palette or a different number of lamps.

| Option | Use |
| --- | --- |
| `camera` | Set `fov` in degrees and `near` and `far` in metres. Both water and reflective surfaces use the same depth range. |
| `shadow`, `occlusion` | Choose shadow `size`, light `distance` and clip planes. Set `occlusion.temporal` to rotate samples across frames, or set `strength` to zero to disable darkening. |
| [`materials`](engine/render/surfaces.js) | Bind named finishes to local IDs with `types`, for example `{ paint: 8, hardwood: 10, steel: 12 }`. Specify tile patterns, decking pitch, glass, visible windows, recesses, emitter colors and contact occluders in world units. |
| [`sections`](engine/render/sections.js) | Pack groups with a `stride`. Set `hidden`, `overviewOnly`, `scenery`, material IDs in `nonCasters` and camera-dependent wall visibility. Each `overview.levels` entry can hide sections, clip geometry, define a floor opening or place a backdrop. Call `scene.setLevel(1)` for the first level. |
| [`lighting`](engine/render/lights.js) | Define circuits, ordered regions, fixtures, vertical boundaries, transition volumes, portals, light spill and shield planes. `fixtures.lights` follows the order of `world.lighting.lamps`. |
| [`responses`](engine/layers.js) | Blend seasonal bakes and independent circuit contributions. `tintBounce` also applies the sky tint to the indirect sky response. |
| [`contacts`](engine/contacts.js) | Supply XZ `bounds`, `density` in texels per metre, receiver `planes`, `fixed` footprints and a `moving()` callback. Each footprint has `x, z, w, d, height, opacity`. Call `scene.moved()` after editing geometry. |
| [`mirrors`](engine/mirrors.js) | Describe vertical `panes` with a center, unit normal and width/height pair in `size`. The nearest visible pane receives a perspective-correct reflection. Limit its viewing region with `visibleFrom` or change `resolution` and `far`. |
| [`weather`](engine/render/weather.js) | Define exposed regions, wet surfaces, `particles` bounds and count, optional overview limits, and visibility boxes for idle rendering. |
| [`exposure`](engine/render/environment.js) | Configure overview brightness, shaft sample counts and indoor/outdoor adaptation. |

Bounds use axis ranges such as `{ x: [-2, 2], z: [0, null] }`. The lower endpoint is inclusive, the upper endpoint exclusive. Null endpoints and missing axes are unbounded. Regions use the first matching entry. Circuit and room IDs start at zero.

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
scene.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 2))
world.views.setView(scene.camera, world.views.presets[0])
for (let i = 0; i < 16; i++) scene.render(5, true)
```

- For animation, call `scene.render(seconds)` once per frame. For a still, hold time and camera fixed and pass `true` to accumulate samples.
- Call `scene.resize(width, height, pixelRatio)` on resize and reapply the view for portrait framing. Call `scene.reset()` after a camera cut to clear the previous image history.
- Reuse the engine and canvas across scenes. `await engine.load(nextWorld)` replaces the current scene when assets are ready. A superseded request returns `null`. Call `engine.dispose()` when closing the viewer.

## Add a scene

1. Create a module under `demos/` and register it in [demos/index.js](demos/index.js). The first entry opens by default. Keep the module importable from Node and the browser. Give it a unique `id`, a `title` and two distinct literal URLs in `assets.irradiance` and `assets.probes` under `public/`.
2. Implement `build()` with [createBuilder](engine/geometry.js). Work in metres with Y up. Place the orbit subject at the origin. Give static boxes positive texel density to allocate their lightmap charts. Call `endStatic()` once, add movable objects and small details at density zero, then return `finish()`. Use a stable seed so geometry matches the bake.
3. Define `atlasSize`, the probe box `{ lo, hi, dims }` and the [lighting settings](demos/heliostat/index.js). Use linear RGB for lights and materials. Fit the shadow bounds around all casters. The probe box also limits indoor fog and light shafts.
4. Set the camera focus, environment capture point and exclusion radius, dust bounds and count. The optional `dust.intensity` scales particle brightness and defaults to 1. Supply the sky function below.
5. Use [createViews](engine/camera.js) for presets and a closed tour. Each pose stores eye X/Y/Z, target X/Y on the Z=0 plane and vertical field of view in degrees. Set a minimum aspect for narrow screens. Supply a rectangle or radius, a floor-height function and circular obstacles to the [walker](engine/walk.js).
6. For a horizontal pool at Y=0, supply a [water mask](demos/heliostat/layout.js) for wet cells, pointer hits and footsteps. Omit `water` to skip the ripple simulation and planar reflection pass.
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
| Movable object | Update the mesh and any collision bounds. Refresh shadows and reflections with `relight` if scene time is paused. |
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
