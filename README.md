# Heliostat

Open **Heliostat.html** directly in a WebGL 2 browser with floating-point render targets. It works offline. Drag to orbit, scroll or pinch to approach, and double-click away from the water to reset the view. Move the pointer or tap the scene to reveal the controls.

| Key | Action |
| --- | --- |
| T | Start or stop the 54-second tour |
| 1–4 / C | Select or cycle camera views |
| Space | Pause or resume motion |
| G / V | Toggle diffuse bounce light or volumetric shafts |
| L | Open exposure and lighting controls |
| F | Toggle fullscreen where supported |
| W / S | Walk forward or backward |
| A / D | Strafe left or right |
| Shift | Hold to run |

Click or tap the water to send ripples across the pool. Wading makes a wake. With the mouse captured, aim the center of the view at the water and click.

Start walking with WASD from any view. Drag to look around or click once while in walk mode to capture the mouse. Press Escape to release it. Choose a numbered view to return to orbit controls.

The PNGs and silent MP4 in `renders/` come from the WebGL renderer. `Bounce-on.png` and `Bounce-off.png` use the same camera, animation time and exposure.

## Development

Use Node 22.12 or newer. The lightmaps are included. Run `npm ci` and `npm run dev` for live edits. Run `npm run pack` to rebuild both the static site in `dist/` and the standalone HTML.

- `npm test` checks the atlas, baked geometry fingerprint, light buffers, camera path and framing.
- `npx playwright install chromium --only-shell` installs the capture browser. After packing, `npm run smoke` tests the offline file, controls, motion, lighting and portrait layout. It also compares matching frames to verify that clicks and taps send a wave outward.
- `npm run capture` saves a 4K still. Set W, H and SAMPLES to change resolution or subpixel sampling.
- `npm run tour` records the camera path at 1920×1080, 24 fps with six time samples per frame. Requires FFmpeg with libx264 on PATH.

## Editing the light

`src/hall.js` builds the geometry shared by Three.js and the offline C++17 tracer. `src/garden.js` generates folded leaves and stems. The stone and bronze JPEGs are generated texture maps. All 3D forms are made in code.

After changing architecture, sun direction, probe layout or baked materials, run `npm run bake -- 64` for a draft, then `npm run bake` for the full 768 paths per texel. A C++17 compiler is required only to bake. Repack after baking.

The tracer uses the static hall and plinth, up to three diffuse bounces, a 1024×1024 irradiance atlas and 19,840 volume probes. Direct sky visibility is stored separately from reflected irradiance. Small decorative elements and moving rings sample the probe field. Moving geometry casts real-time sun shadows, while its indirect contribution is approximated by the static lighting field.

Custom GLSL handles GGX shading, filtered shadows, screen-space occlusion, ray-marched scattering, reflection rendering, ripples, temporal antialiasing, bloom and tone mapping. Wet tiles reuse the pool reflection with a depth correction. Brass uses a local environment cubemap. The lenses and exposure are controlled in `src/renderer.js`, `src/views.js` and `src/finish.frag`.
