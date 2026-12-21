# Heliostat and Meridian

<p align="center">
  <a href="https://meetkorus.dev/">
    <picture>
      <source media="(max-width: 640px)" srcset=".github/korus-mobile.webp" />
      <img src=".github/korus.webp" width="100%" alt="Built with Korus · See how it works" />
    </picture>
  </a>
</p>

<p align="center">
  I built the engine and both scenes with Codex in <a href="https://meetkorus.dev/"><strong>Korus</strong></a>, right down to the ripples under your feet.
</p>

Open [the gallery](https://bonamy.fr/3d/) in a WebGL 2 browser. The engine can switch to [basic rendering](ENGINE.md#rendering-modes) when HDR is unavailable. Select either image to enter the scene. Use the back arrow to return to the gallery. The standalone **Heliostat.html** includes both scenes and the music offline. Use the scene picker or **N** to switch without interrupting the score.

- **Heliostat** is a sunlit hall with a working armillary sphere. Tap the water or walk through the pool to create ripples.
- **Meridian** is a moonlit observatory. Circle the telescope to see the library, star charts and brass globe.

Drag to orbit, scroll or pinch to zoom, and double-click away from the water to return to the opening shot. Move the pointer or tap to reveal the controls.

| Key | Action |
| --- | --- |
| N | Switch scenes |
| T | Start or stop the camera tour (54 seconds in Heliostat, 42 in Meridian) |
| 1–4 / C | Select or cycle camera views |
| Space | Pause or resume motion |
| M | Mute or resume the music |
| G / V | Toggle diffuse bounce light or volumetric shafts |
| L | Open exposure and lighting controls |
| F | Toggle fullscreen where supported |
| W / S | Walk forward or backward |
| A / D | Strafe left or right |
| Shift | Hold to run |

Start walking with WASD from any view. Drag to look around or click once while walking to capture the mouse. In Heliostat, aim the center of the view at the water and click to splash. Press Escape to release the mouse. Choose a numbered view to return to orbit controls.

*First Light*, a quiet piano piece, starts when you first interact with the scene. Use the speaker button or M to control it independently of motion.

## Rendering stack

[@Dimillian’s original tweet](https://x.com/Dimillian/status/2131676819099361417) about [Afterlight](https://afterlight-piscine-des-ormes.openai.chatgpt.site/) inspired the way Heliostat and Meridian combine precomputed lighting with real-time rendering.

Both demos build their [geometry in JavaScript](demos/) and use Three.js for cameras, GPU buffers and WebGL 2. A [C++ path tracer](bake/trace.cpp) bakes up to three diffuse light bounces into lightmaps and a grid of light probes. In the browser, [custom GLSL shaders](engine/shaders/) handle material shading, soft shadows, volumetric light shafts and HDR tone mapping. [Procedural skies](ENGINE.md#sky-and-weather) light the horizon and appear in the water and polished surfaces.

<details>
<summary>Read the original Afterlight tweet by @Dimillian</summary>

> Here is probably the most impressive demo you can experience right in your browser, built with GPT-6.3 Astra. My initial goal was to make it implement a cleanroom version of global illumination, but we went much further. Welcome to Afterlight!
>
> https://afterlight-piscine-des-ormes.openai.chatgpt.site
>
> This is a custom engine, use three.js for some base components like camera and GPU buffers, then it's C++ for multi bounce diffuse GI, GLSL for material shading and BRDF, custom HDR, custom volumetric lightning.
>
> I always loved GI because it can really transform a scene, and proper lightning and materials is 80% at how you get at a breathtaking picture. Just amazed at how far GPT-6.3 can really push a custom implementation.
>
> In term of assets it used imagen to create a bunch of textures map by itself and then its adding wear, tears and noise in code. All the other 3D models and assets are purely in code, no blender or any other modeling tools used.
>
> And this is just a 3H persistent job with some steering to get more details, effect etc... but nothing crazy!

</details>

## Development

Use Node 22.12 or newer. Run `npm ci` and `npm run dev`. Open `/` for the gallery, `/heliostat/` for Heliostat or `/meridian/` for Meridian. The lighting files are included.

- `npm run pack` rebuilds the static site in `dist/` and the standalone HTML.
- `SITE=http://127.0.0.1:5183/ npm run gallery` checks the gallery and both scene routes. Set SITE to the URL of the running site, including the trailing slash.
- `npm run posters` uses the packed viewer and cwebp to render the responsive gallery previews. Repack to include them in the site.
- `npm test` checks the geometry, baked light, camera paths, navigation, ripples and cloud continuity.
- `npx playwright install chromium --only-shell` installs the test browser. After packing, run `npm run smoke` for the offline browser checks.
- `SCENE=meridian npm run capture` saves a 4K still in `renders/`. Use W, H and SAMPLES to adjust resolution and sampling.
- `SCENE=meridian npm run tour` records a 1080p tour with the score at 24 fps. It requires FFmpeg with libx264 and AAC. Omit SCENE to capture Heliostat.

Use the [shared engine in your own project](ENGINE.md#use-the-engine-in-another-project). Start with a procedural model and add [lighting, weather, materials, mirrors and cutaways](ENGINE.md#configure-a-world) as needed. Each project supplies its own assets.

The [engine guide](ENGINE.md) covers [adding a scene](ENGINE.md#add-a-scene), [changing the light at runtime](ENGINE.md#change-the-light-at-runtime) and [when to rebake](ENGINE.md#when-to-bake).

## Games

[Play Rainline, Alpenglow, Snooker or Rift](https://www.bonamy.fr/3d-games/). The selector loads gameplay previews and opens each game in the same tab.

To build the games site, keep `3d-race`, `3d-snow`, `3d-snooker` and `3d-mtb` alongside this checkout and run `npm ci` in each project. Run `npm run games` here to preview [the selector](http://127.0.0.1:5194/3d-games/). Run `npm run games:test` against the preview or set `SITE` to a published URL with a trailing slash. `npm run games:build` writes the standalone site to `games/dist/3d-games/`.
