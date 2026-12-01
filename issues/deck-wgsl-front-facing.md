# ScenegraphLayer: back faces of double-sided materials are lit as if facing away, on WebGPU

## Summary

On WebGPU, `ScenegraphLayer` never tells luma.gl's PBR module which side of a triangle it draws.
The PBR module therefore does not flip the normal of a back face of a double-sided material, and
it lights the back face from the wrong side. The back face is dark under a light that faces it.
WebGL is right, because the GLSL module reads `gl_FrontFacing` itself.

## Reproduction

- Model: Khronos glTF-Sample-Assets `TwoSidedPlane`, `glTF/TwoSidedPlane.gltf`. It is one
  double-sided, normal-mapped plane facing +Y.
- View: an `OrbitView` with orbitAxis Y looks from below, with `rotationX` -35, `rotationOrbit` 30
  and zoom 7.5. One directional light travels [0, 1, -0.5], from below. The ambient light is 0.2,
  and there is no environment.
- Backend: WebGPU, with WebGL for reference.
- Command, in this project: `npm run qa -- --case deck-wgsl-front-facing`.

## Actual

On [WebGPU](../results/deck-wgsl-front-facing/webgpu-before.png) the underside is nearly black.

## Expected

The underside is lit, with the wood grain as visible as on the top side, as
[WebGL](../results/deck-wgsl-front-facing/webgl-before.png) draws it. The captures after the fix
are [WebGPU](../results/deck-wgsl-front-facing/webgpu-after.png),
[sheet](../results/deck-wgsl-front-facing/webgpu-sheet.png) and
[WebGL and WebGPU after](../results/deck-wgsl-front-facing/backends-after-sheet.png).

RMSE is the normalized root-mean-square error between two images. The RMSE of before against
after is 0.0903 on WebGPU and 0 on WebGL. The RMSE between the backends is 0.0908 before and
0.0066 after.

## Cause

- luma.gl's WGSL `pbrMaterial`, in
  `modules/shaders/src/modules/lighting/pbr-material/pbr-material-wgsl.ts`, declares
  `var<private> pbr_frontFacing: bool = true;`. Under `DOUBLE_SIDED`, `getTBN` flips the basis
  when `pbr_frontFacing` is false. luma.gl's own glTF fragment entry point, in
  `modules/engine/src/gltf/gltf/create-gltf-model.ts`, sets `pbr_frontFacing` from
  `@builtin(front_facing)`.
- `fragmentMain` in deck.gl's `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.wgsl.ts`
  does not take `@builtin(front_facing)` and never sets `pbr_frontFacing`. The variable stays
  true, so back faces keep the front normal.

## Proposed fix

The patch is
[`patches/deck.gl/deck-wgsl-front-facing.patch`](../patches/deck.gl/deck-wgsl-front-facing.patch),
on branch `qa/deck-wgsl-front-facing`. It changes 1 file, +5 −1. With the fix, `fragmentMain`
takes `@builtin(front_facing) frontFacing: bool` and sets `pbr_frontFacing = frontFacing` under
`DOUBLE_SIDED`, as luma.gl's glTF entry point does.

Known limits:

- Front faces do not change. A check from above with the light above gives identical WebGPU images
  before and after.
- A mirrored node has a negative determinant, and its outside faces are wound clockwise. luma.gl
  master keeps counter-clockwise front faces. After this fix, WebGPU therefore flips the normals of
  those outside faces, and a mirrored double-sided mesh is lit from the inside, as it already is on
  WebGL master. In `NegativeScaleTest` the mirrored white sphere goes from lit by accident to flat
  gray, as this [sheet](../results/deck-wgsl-front-facing-negative-scale/webgpu-sheet.png) shows.
  luma.gl has a clockwise-front-face fix for mirrored nodes on `qa/luma-mirrored-node-front-face`,
  described in [luma-mirrored-node-front-face.md](luma-mirrored-node-front-face.md). With that fix
  in place, both sphere columns are right with and without this fix, as this
  [sheet](../results/deck-wgsl-front-facing-negative-scale-with-luma-front-face/webgpu-sheet.png)
  shows. The two fixes should land together, or this one after the luma.gl fix.
- The commands for those two cases are
  `npm run qa -- --case deck-wgsl-front-facing-negative-scale` and
  `npm run qa -- --case deck-wgsl-front-facing-negative-scale-with-luma-front-face`.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source, with glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max. WebGPU runs on the Metal
  adapter, and WebGL2 on ANGLE's Metal backend.
