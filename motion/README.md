# Stride

Run `npm run dev` at the repository root and open `/motion/`. To use it offline, run `npm run pack` and open `Stride.html`. The two architecture scenes have their own viewer.

| Control | Action |
| --- | --- |
| 1–4 | Walk, run, sprint or jump |
| Space | Pause or resume |
| Left and right arrows | Step one frame at 60 fps |
| Timeline | Pause and scrub |
| Speed button | Cycle through 1×, 0.5× and 0.25× |
| S | Show the major joints of the live skeleton |
| C | Cycle through three-quarter, side, front and rear views |
| Drag, scroll or pinch | Orbit and zoom |
| Double-click | Restore the opening camera |
| F | Toggle full screen where available |

The viewer starts paused when the browser requests reduced motion. Add `?basic` to try the lightweight renderer.

## Example code

- [Stride](stride.js) builds four Three.js clips from gait timing, the shoe profile and a two-bone leg solver. Distances are in metres and times in seconds.
- [Playback](playback.js) blends and synchronizes cycles, moves the athlete along the track and keeps the soles above the ground during transitions.
- [The world](world.js) registers the skinned mesh primitives with the [shared engine](../ENGINE.md#skeletal-animation). [The overlay](overlay.js) projects the same joints used to draw the athlete.

## Athlete

The body, morph targets, game rig and skin weights in `athlete.glb` are adapted from [MakeHuman community assets distributed with MPFB2](https://github.com/makehumancommunity/mpfb2/tree/30c159e4632ce72a6c0c6ec9650987cf432608cc/src/mpfb/data) under [CC0](https://github.com/makehumancommunity/mpfb2/blob/30c159e4632ce72a6c0c6ec9650987cf432608cc/LICENSE.md). The running kit, shoes, hair, eyewear, watch, graphics and animation are original to this example. The athlete is fictional.
