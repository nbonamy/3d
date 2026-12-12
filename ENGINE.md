# Shared 3D engine

[Heliostat](demos/heliostat/index.js) and [Meridian](demos/meridian/index.js) share a Three.js renderer, a procedural sky and a C++ diffuse light baker. Each scene supplies its own geometry, camera views, lighting and horizon. The [viewer](src/main.js) owns input, navigation between scenes and music.

## Run a scene

Use Node.js 22.12 or later. Run `npm ci` and `npm run dev`, then open `/heliostat/` or `/meridian/` on the local server. The repository includes both sets of baked lighting. The browser needs WebGL 2 and `EXT_color_buffer_float`.

This example renders a still in a Vite page with a canvas. The imports are relative to the project root. The renderer resolves public assets one level above the viewer page so it can run under a subdirectory.

```js
import { createEngine } from './engine/index.js'
import { findScene } from './demos/index.js'

const engine = createEngine(document.querySelector('canvas'))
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

Pass materials to the builder as `[red, green, blue, type]`. The [surface shader](engine/shaders/stone.frag) interprets the last component.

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

Layer scenery over `skyRadiance(dir)` for a custom horizon. [Heliostat](demos/heliostat/sky.js) adds distant hills. [Meridian](demos/meridian/sky.js) adds mountains and valley lights. The main view, water reflection and environment cubemap all render this same sky. Keep scene-specific helper names distinct from [the shared sky functions](engine/shaders/stars.glsl).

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

Use unit vectors pointing toward the celestial bodies. Preserve negative Y values below the horizon for twilight. For moonlight, set `u.sun.value` to a clone of the moon direction and adjust `u.sunlight.value` accordingly. `weather` contains cloud cover, rain, snow and fog in that order, each from 0 to 1. These values affect the sky. A scene supplies its own precipitation and wet surfaces. The optional star rotation is in radians.

[The sky renderer](engine/sky.js) caches [atmospheric scattering](engine/shaders/air.frag) and [volumetric clouds](engine/shaders/clouds.frag) in HDR. The first render builds the full sky. Changes to celestial directions or weather use a 512 × 128 preview. Render three more frames with stable inputs to refine it. The sun, moon, stars and thin cirrus render at the target resolution. Camera movement reuses the cached sky.

## When to bake

The [C++ tracer](bake/trace.cpp) computes up to three diffuse bounces. Static surfaces sample a lightmap. Objects added after `endStatic()` sample a 3D grid of light probes. Both store direct sky visibility separately from bounced light.

| Change | What to do |
| --- | --- |
| Camera, exposure, clouds, stars or horizon | Render again. Use `relight` for changes to the sky state. |
| Movable object | Update the mesh and any collision bounds. Refresh shadows and reflections with `relight` if scene time is paused. |
| Runtime sun direction, sky tint or lamp intensity | Update uniforms and call `relight`. Direct shading, shadows and reflections respond immediately. Previously traced bounce light stays fixed. |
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

The tests check geometry, light fingerprints, navigation, ripples and cloud continuity. Packing builds `dist/` and the offline `Heliostat.html`. The browser checks exercise scene changes, water, sound and [sky reflections](tests/sky-browser.mjs) in the packed viewer. For a focused check after packing, run `node tests/sky-browser.mjs`.
