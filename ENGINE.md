# Shared 3D engine

`engine/index.js` owns a WebGL 2 renderer and the shared surface textures. Loading a scene replaces its geometry, lightmaps, probes, shaders and render targets. The viewer in `src/main.js` keeps the same canvas, controls and audio element.

```js
import { createEngine } from './engine/index.js'
import { findScene } from './demos/index.js'

const engine = createEngine(document.querySelector('canvas'))
const world = findScene('meridian')
const scene = await engine.load(world)
scene.resize(innerWidth, innerHeight)
world.views.setView(scene.camera, world.views.presets[0])
scene.render(5)
```

Call `render(seconds)` on each frame. Call `reset()` after a camera cut or lighting change to clear the temporal history. A new `load` supersedes earlier pending loads, which return null. Call `engine.dispose()` when retiring the viewer.

## Adding a scene

1. Create a folder under `demos/` and register the scene in `demos/index.js`. The first entry opens by default. Use a unique id and distinct literal URLs for the two bake files under `public/`. Keep the scene definition importable in Node so the baker and browser share it.
2. Build indexed geometry with `createBuilder(atlasSize, seed)`. Use metres, Y up, and the origin for the orbit center. Boxes with a positive texel density receive individual atlas charts. Static meshes before `endStatic()` occlude bounced light. Add moving elements and fine details after that call with density zero. They use the 3D probes. Return `finish()`.
3. Define the directional light, sky tint, primary point light, fill lamps, shadow bounds, exposure, fog, environment capture, focus, dust and a GLSL `atmosphere(dir)` function. RGB values are linear. Each material has three color components and a surface type.
4. Supply a walkable rectangle or circle, a floor-height function and circular obstacles. Use `createViews` for presets and a closed tour. A pose holds eye X/Y/Z, target X/Y on the Z=0 plane, and vertical field of view in degrees. Set a minimum aspect for portrait framing. A circular orbit takes the shorter arc between views.
5. Add `water` only for a horizontal pool at Y=0. The mask function determines wet cells, pointer hits and footfalls. Dry scenes omit the wave simulation and planar reflection pass.

| Surface | Type |
| --- | --- |
| Stone / honed stone | 0 / 1 |
| Patinated / polished metal | 2 / 3 |
| Animated emitter / lamp | 4 / 5 |
| Foliage / wood / matte / enamel | 6 / 7 / 8 / 9 |

## Baking and verification

Use a C++17 compiler to run `npm run bake -- meridian 64` for a draft or `npm run bake -- meridian` for 768 paths per texel. Substitute the scene id for a different world. Each run updates that scene's two buffers and its fingerprint in `bake/manifest.json`. Run `npm test`, `npm run pack` and `npm run smoke` after baking.

The C++ path tracer computes up to three diffuse bounces and separates direct sky visibility from reflected light. Rebake after editing static geometry, traced materials, probe bounds, directional light, sky tint or the primary point light. Small fill lamps and moving parts use real-time shading.

Three.js supplies the scene graph, geometry buffers, camera math and WebGL calls. The engine runs the shadow, environment, optional planar reflection, material, volumetric, ambient occlusion, temporal antialiasing, bloom and film passes. See `engine/renderer.js` for their order and `engine/shaders/` for the GLSL.
