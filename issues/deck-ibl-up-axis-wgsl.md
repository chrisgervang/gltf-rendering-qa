# ScenegraphLayer: image-based lighting is looked up with Z-up vectors in geospatial views (WGSL)

## Summary

This issue draft is the WebGPU half of [deck-ibl-up-axis.md](deck-ibl-up-axis.md).
`ScenegraphLayer`'s WGSL PBR path also looks up the Y-up environment with deck.gl's Z-up vectors.
In a `MapView` the sky therefore lights north-facing surfaces, and the ground lights south-facing
ones. The fix is the same conversion in the WGSL source, and it has the same limit. It is wrong in
a Y-up `OrbitView`.

## Reproduction

- Model, environment and view: the same as in [deck-ibl-up-axis.md](deck-ibl-up-axis.md), with
  `EnvironmentTest`, the red-sky, green-ground environment and a `MapView` at zoom 11.5 and pitch
  60.
- Backend: WebGPU.
- "Before" is `qa/deck-ibl-up-axis`, which converts GLSL but not WGSL. Before and after therefore
  differ by the WGSL commit only. WebGL does not change between them.
- Commands, in this project: `npm run qa -- --case deck-ibl-up-axis-wgsl` and
  `npm run qa -- --case deck-ibl-up-axis-orbit-view`. The "after" of the orbit-view case carries
  both commits.

## Actual

[Map view, WebGPU](../results/deck-ibl-up-axis-wgsl/webgpu-before.png): the camera-facing side of
every sphere is green and red appears only at the rims, as on WebGL master. WebGPU master draws the
same image, as [deck-ibl-up-axis, WebGPU](../results/deck-ibl-up-axis/webgpu-before.png) shows.

## Expected

Every sphere is red on top and green underneath, as the
[after](../results/deck-ibl-up-axis-wgsl/webgpu-after.png) render and its
[sheet](../results/deck-ibl-up-axis-wgsl/webgpu-sheet.png) show. WebGL with both commits draws the
same, as the [WebGL and WebGPU after](../results/deck-ibl-up-axis-wgsl/backends-after-sheet.png)
sheet shows. In the Y-up orbit view the fix turns master's correct result the wrong way on WebGPU
too, as the [orbit view sheet, WebGPU](../results/deck-ibl-up-axis-orbit-view/webgpu-sheet.png)
shows.

RMSE is the normalized root-mean-square error between two images. The RMSE of before against after
is 0.0940 on WebGPU and 0 on WebGL. The RMSE between the backends, `rmseBackends`, is 0.0957
before, with GLSL converted and WGSL not, and 0.0196 after. On deck.gl master the backends are
0.0200 apart.

## Cause

`modules/mesh-layers/src/scenegraph-layer/scenegraph-pbr-material.ts` rewrites the positions,
normals and camera in luma.gl's WGSL `pbrMaterial.source` for deck.gl's project module. It leaves
`getIBLContribution` and the diffuse-transmission lookup as they are. The shader therefore samples
the environment with Z-up common-space vectors. The cause section of
[deck-ibl-up-axis.md](deck-ibl-up-axis.md) has the details.

## Proposed fix

The patch is
[`patches/deck.gl/deck-ibl-up-axis-wgsl.patch`](../patches/deck.gl/deck-ibl-up-axis-wgsl.patch),
on branch `qa/deck-ibl-up-axis-wgsl`, stacked on `qa/deck-ibl-up-axis`. It has 2 commits, and the
WGSL one is +19 −3. WGSL parameters cannot be assigned. `getIBLContribution` therefore takes the
common-space vectors under new names and declares the converted `n` and `reflection` that the body
uses. The diffuse-transmission lookup converts its normal the same way. The patch applies only on
top of the GLSL commit, which adds the replacement helper that the patch uses.

The known limits are the same as for the GLSL commit. The conversion is unconditional, so it is
wrong for Y-up orbit views. It also patches luma.gl's shader text by string search. One change for
both shader languages would replace both commits. That change would decide the up axis from the
viewport or through a luma.gl image-based-lighting input.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source, with glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max. WebGPU runs on the Metal
  adapter, and WebGL2 on ANGLE's Metal backend.
