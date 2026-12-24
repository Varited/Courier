# Dead Air

A standalone single-player bodycam FPS mission set in a derelict transit depot.
It runs in a WebGL 2 browser and doesn't import Courier, use its backend, or
require a package install.

From the repository root:

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory deadair
```

Open <http://127.0.0.1:4173/> and select **Deploy**. Serve this source directory
over HTTP because browsers restrict local ES module imports. A GPU with hardware
acceleration is recommended. Lower render scale in Settings on slower systems.

## Mission

Clear the bridge and both levels of the depot. Use the crates as cover and watch
the gallery above the hall. The staircase is on your right as you enter. After
all six guards are down, reach the ground-floor green exit under the large **17**.
There is no automatic health recovery. Reloading takes time but spare magazines
are unlimited.

| Action | Desktop |
| --- | --- |
| Move / sprint | WASD / hold Shift while moving forward |
| Look | Mouse or arrows |
| Aim | Hold right mouse or Q |
| Fire | Left mouse or Space |
| Reload | R |
| Pause / resume | Escape or P / select Resume |

On touch screens, play in landscape. Move with the left stick, drag the scene to
look, tap ADS to toggle aim, hold Fire, and tap R to reload. When a browser blocks
pointer lock, the keyboard controls still work.

## Engine

- `mesh.js` batches triangles in interleaved buffers. `depot.js` builds the
  architecture, cover, stairs, railings and collision boxes in metres.
- `renderer.js` and `shaders.js` implement the WebGL 2 pipeline directly:
  fixed and moving shadow maps, projected materials, floor contact masks,
  a separate weapon depth range, then a depth-aware lens pass with occlusion,
  highlight bleed, radial distortion, chromatic separation and sensor noise.
- `weapon.js` and `actors.js` generate animated geometry from joint positions
  and profiles. `sound.js` synthesizes audio with a Web Audio convolution tail.
- `game.js` handles simulation and ray tests independently of the DOM. Run
  `node --test deadair/test-game.mjs` with Node 22+ from the repository root.

## Asset credits

The meshes, graphics code, signage and synthesized sounds are original. Scans
from [Poly Haven](https://polyhaven.com/license) (CC0) were resized, mixed,
desaturated or contrast adjusted for the local maps:

- `horizon`: `derelict_airfield_01`
- `floor`: `concrete_floor_damaged_01`, `concrete_floor_worn_02`
- `cement`: `concrete_layers_02`, `cracked_concrete_wall`
- `mint`: `painted_concrete`, `blue_plaster_weathered`
- `plaster`: `worn_plaster_wall`, `concrete_wall_007`
- `grit`, `distress`: `concrete_floor_painted`
- `steel`, `tiles`, `wood`: `rusty_metal_05`, `checkered_pavement_tiles`, `wood_planks_grey`

Anton, Barlow Condensed and IBM Plex Mono are bundled via Fontsource. Their
SIL Open Font License notices are alongside the fonts in `art/`.
