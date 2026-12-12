# Heliostat and Meridian

Open [the gallery](https://bonamy.fr/3d/) in a WebGL 2 browser with floating-point render targets. Select either image to enter the scene. Use the back arrow to return to the gallery. The standalone **Heliostat.html** includes both scenes and the music offline. Use the scene picker or **N** to switch without interrupting the score.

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

## Development

Use Node 22.12 or newer. Run `npm ci` and `npm run dev`. Open `/` for the gallery, `/heliostat/` for Heliostat or `/meridian/` for Meridian. The lighting files are included.

- `npm run pack` rebuilds the static site in `dist/` and the standalone HTML.
- `SITE=http://127.0.0.1:5183/ npm run gallery` checks the gallery and both scene routes. Set SITE to the URL of the running site, including the trailing slash.
- `npm run posters` uses the packed viewer and cwebp to render the responsive gallery previews. Repack to include them in the site.
- `npm test` checks the geometry, baked light, camera paths, navigation and ripples.
- `npx playwright install chromium --only-shell` installs the test browser. After packing, run `npm run smoke` for the offline browser checks.
- `SCENE=meridian npm run capture` saves a 4K still in `renders/`. Use W, H and SAMPLES to adjust resolution and sampling.
- `SCENE=meridian npm run tour` records a 1080p tour with the score at 24 fps. It requires FFmpeg with libx264 and AAC. Omit SCENE to capture Heliostat.

See [the engine guide](ENGINE.md) to create a scene or rebake its lighting.
