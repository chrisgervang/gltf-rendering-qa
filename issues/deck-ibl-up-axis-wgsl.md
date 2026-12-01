# ScenegraphLayer: image-based lighting is looked up with Z-up vectors in geospatial views (WGSL)

## Summary

The WebGPU half of [deck-ibl-up-axis.md](deck-ibl-up-axis.md): `ScenegraphLayer`'s WGSL PBR path
also looks up the Y-up environment with deck.gl's Z-up vectors, so in a `MapView` the sky lights
north-facing surfaces and the ground lights south-facing ones. The fix is the same conversion in
the WGSL source, with the same limit: it is wrong in a Y-up `OrbitView`.

## Reproduction

- Model, environment and view: as in [deck-ibl-up-axis.md](deck-ibl-up-axis.md) (`EnvironmentTest`,
  red-sky green-ground environment, `MapView` at zoom 11.5, pitch 60).
- Backend: WebGPU.
- "Before" is `qa/deck-ibl-up-axis` (GLSL converted, WGSL not), so before and after differ by the
  WGSL commit only. WebGL does not change between them.
- Commands, in this project: `npm run qa -- --case deck-ibl-up-axis-wgsl` and
  `npm run qa -- --case deck-ibl-up-axis-orbit-view` (whose "after" carries both commits).

## Actual

[Map view, WebGPU](../results/deck-ibl-up-axis-wgsl/webgpu-before.png): the camera-facing side of
every sphere is green and red appears only at the rims, as on WebGL master. WebGPU master draws the
same image ([deck-ibl-up-axis, WebGPU](../results/deck-ibl-up-axis/webgpu-before.png)).

## Expected

Red on top, green underneath ([after](../results/deck-ibl-up-axis-wgsl/webgpu-after.png);
[sheet](../results/deck-ibl-up-axis-wgsl/webgpu-sheet.png)), the same as WebGL with both commits
([WebGL and WebGPU after](../results/deck-ibl-up-axis-wgsl/backends-after-sheet.png)). In the Y-up
orbit view the fix turns master's correct result the wrong way on WebGPU too
([orbit view sheet, WebGPU](../results/deck-ibl-up-axis-orbit-view/webgpu-sheet.png)).

RMSE before against after: 0.0940 on WebGPU, 0 on WebGL. Between the backends (`rmseBackends`):
0.0957 before (GLSL converted, WGSL not), 0.0196 after; on deck.gl master they are 0.0200 apart.

## Cause

`modules/mesh-layers/src/scenegraph-layer/scenegraph-pbr-material.ts` rewrites luma.gl's WGSL
`pbrMaterial.source` for deck.gl's project module (positions, normals, camera) but leaves
`getIBLContribution` and the diffuse-transmission lookup as they are, so the environment is
sampled with Z-up common-space vectors (see the cause in [deck-ibl-up-axis.md](deck-ibl-up-axis.md)).

## Proposed fix

[`patches/deck.gl/deck-ibl-up-axis-wgsl.patch`](../patches/deck.gl/deck-ibl-up-axis-wgsl.patch)
(branch `qa/deck-ibl-up-axis-wgsl`, stacked on `qa/deck-ibl-up-axis`; 2 commits, the WGSL one
+19 −3): WGSL parameters cannot be assigned, so `getIBLContribution` takes the common-space vectors
under new names and declares the converted `n` and `reflection` the body uses; the diffuse-
transmission lookup converts its normal the same way. It applies only on top of the GLSL commit,
which adds the replacement helper it uses.

Known limits: the same as the GLSL commit. The conversion is unconditional (wrong for Y-up orbit
views), and it patches luma.gl's shader text by string search. One change for both shader languages,
deciding the up axis from the viewport or through a luma.gl IBL input, would replace both commits.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source; glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGPU on the Metal adapter, WebGL2 on
  ANGLE's Metal backend.
