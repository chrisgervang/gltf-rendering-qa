# ScenegraphLayer: back faces of double-sided materials are lit as if facing away, on WebGPU

## Summary

On WebGPU, `ScenegraphLayer` never tells luma.gl's PBR module which side of a triangle is being
drawn, so the normal of a back face of a double-sided material is not flipped and the back face is
lit from the wrong side: dark under a light that faces it. WebGL is right, because the GLSL module
reads `gl_FrontFacing` itself.

## Reproduction

- Model: Khronos glTF-Sample-Assets `TwoSidedPlane` (`glTF/TwoSidedPlane.gltf`), one double-sided,
  normal-mapped plane facing +Y.
- View: `OrbitView` (orbitAxis Y) from below, `rotationX` -35, `rotationOrbit` 30, zoom 7.5; one
  directional light travelling [0, 1, -0.5] (from below), ambient 0.2, no environment.
- Backend: WebGPU (WebGL for reference).
- Command, in this project: `npm run qa -- --case deck-wgsl-front-facing`.

## Actual

[WebGPU](../results/deck-wgsl-front-facing/webgpu-before.png): the underside is nearly black.

## Expected

The underside lit, the wood grain as visible as on the top side, as WebGL draws it
([WebGL](../results/deck-wgsl-front-facing/webgl-before.png)). After the fix:
[WebGPU](../results/deck-wgsl-front-facing/webgpu-after.png),
[sheet](../results/deck-wgsl-front-facing/webgpu-sheet.png),
[WebGL and WebGPU after](../results/deck-wgsl-front-facing/backends-after-sheet.png).

RMSE before against after: 0.0903 on WebGPU, 0 on WebGL. Between the backends: 0.0908 before,
0.0066 after.

## Cause

- luma.gl's WGSL `pbrMaterial`
  (`modules/shaders/src/modules/lighting/pbr-material/pbr-material-wgsl.ts`) declares
  `var<private> pbr_frontFacing: bool = true;` and, under `DOUBLE_SIDED`, `getTBN` flips the basis
  when `pbr_frontFacing` is false. luma.gl's own glTF fragment entry point
  (`modules/engine/src/gltf/gltf/create-gltf-model.ts`) sets it from `@builtin(front_facing)`.
- deck.gl's `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.wgsl.ts`, `fragmentMain`,
  does not take `@builtin(front_facing)` and never sets `pbr_frontFacing`, so it stays true and
  back faces keep the front normal.

## Proposed fix

[`patches/deck.gl/deck-wgsl-front-facing.patch`](../patches/deck.gl/deck-wgsl-front-facing.patch)
(branch `qa/deck-wgsl-front-facing`, 1 file, +5 −1): `fragmentMain` takes
`@builtin(front_facing) frontFacing: bool` and sets `pbr_frontFacing = frontFacing` under
`DOUBLE_SIDED`, as luma.gl's glTF entry point does.

Known limits:

- Front faces do not change (checked from above with the light above: WebGPU before and after are
  identical).
- Under a mirrored node (negative determinant) the outside faces are wound clockwise. luma.gl master
  keeps counter-clockwise front faces, so after this change WebGPU flips the normals of those
  outside faces and a mirrored double-sided mesh is lit from the inside, as it already is on WebGL
  master. In `NegativeScaleTest` the mirrored white sphere goes from lit (by accident) to flat grey
  ([sheet](../results/deck-wgsl-front-facing-negative-scale/webgpu-sheet.png)). With luma.gl's
  clockwise-front-face fix for mirrored nodes (`qa/luma-mirrored-node-front-face`, see
  [luma-mirrored-node-front-face.md](luma-mirrored-node-front-face.md)) in place, both sphere
  columns are right with and without this change
  ([sheet](../results/deck-wgsl-front-facing-negative-scale-with-luma-front-face/webgpu-sheet.png)).
  The two should land together, or this one after the luma.gl fix.
- Commands for those two: `npm run qa -- --case deck-wgsl-front-facing-negative-scale` and
  `npm run qa -- --case deck-wgsl-front-facing-negative-scale-with-luma-front-face`.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source; glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGPU on the Metal adapter, WebGL2 on
  ANGLE's Metal backend.
