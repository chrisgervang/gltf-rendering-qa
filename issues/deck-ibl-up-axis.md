# ScenegraphLayer: image-based lighting is looked up with Z-up vectors in geospatial views

## Summary

In a `MapView`, `ScenegraphLayer` looks up the image-based-lighting environment with deck.gl's
common-space normals and reflection vectors, which are Z up, while prefiltered environments (and
luma.gl's `environmentRotation`) are Y up; the sky then lights north-facing surfaces and the ground
lights south-facing ones. In a Y-up `OrbitView` the lookup is already right, so the proposed
conversion fixes geospatial views and breaks Y-up ones, and the question is where the up axis
should be decided.

## Reproduction

- Model: Khronos glTF-Sample-Assets `EnvironmentTest` (`glTF/EnvironmentTest.gltf`): a row of
  white metal spheres, a row of white dielectric spheres and a row of black dielectric spheres,
  roughness increasing to the right.
- Environment: a synthetic equirectangular image, red above the horizon and green below
  (linear (1, 0, 0) and (0, 1, 0)), prefiltered with luma.gl's `createPrefilteredEnvironment` and
  passed as `_imageBasedLightingEnvironment`; no other light.
- View: `MapView` at longitude -122.375, latitude 37.75, zoom 11.5, pitch 60, bearing 0; the
  model stood upright facing south (`getOrientation` [0, 0, 90]), `sizeScale` 700.
- Backend: WebGL2. The WGSL source has the same defect; see
  [deck-ibl-up-axis-wgsl.md](deck-ibl-up-axis-wgsl.md).
- Commands, in this project: `npm run qa -- --case deck-ibl-up-axis` (map view) and
  `npm run qa -- --case deck-ibl-up-axis-orbit-view` (Y-up orbit view, both backends).
- Zoom 11.5 keeps deck.gl out of its offset projection mode. At zoom 12 and above WebGL master's
  PBR view vector is wrong as well ([deck-pbr-view-vector.md](deck-pbr-view-vector.md)), which
  scrambles the reflections in both images.

## Actual

[Map view, WebGL](../results/deck-ibl-up-axis/webgl-before.png): the camera-facing (south) side of
every sphere is green, and red appears only at the rims; the white dielectric spheres are green in
the middle.

## Expected

Red (sky) on top of every sphere and green (ground) underneath; on the mirror spheres a red sky
over green ground with the horizon a little below the middle, since the camera looks down. That is
what master draws for the same model and environment in a Y-up `OrbitView` with the camera 30
degrees above ([orbit view, master](../results/deck-ibl-up-axis-orbit-view/webgl-before.png)),
and what the map view draws after the fix
([map view, after](../results/deck-ibl-up-axis/webgl-after.png);
[sheet](../results/deck-ibl-up-axis/webgl-sheet.png)).

In the Y-up orbit view the fix is wrong: it turns the environment so that the camera-facing side
(+Z) is red and the rims are green
([orbit view, after](../results/deck-ibl-up-axis-orbit-view/webgl-after.png);
[sheet](../results/deck-ibl-up-axis-orbit-view/webgl-sheet.png)). The map view after the fix and
the orbit view before it look alike, and so do the map view before and the orbit view after.

RMSE before against after: map view 0.0935 on WebGL, 0 on WebGPU (unchanged by this commit);
orbit view (both commits) 0.0917 on WebGL, 0.0920 on WebGPU.

## Cause

- deck.gl's common space is Z up in geospatial views. `scenegraph-layer-vertex.glsl.ts` and
  `scenegraph-layer.wgsl.ts` pass `project_normal(...)` and the common-space position to the PBR
  module, so the normal and the reflection vector built from them are Z up.
- luma.gl's `pbrMaterial` (`modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts`,
  `getIBLContribution`, and the same function in `pbr-material-wgsl.ts`) samples the diffuse and
  specular environment cubemaps with those vectors as they are, and applies `environmentRotation`
  about Y. The prefiltered cubemaps follow the glTF convention, +Y up.
- In a non-geospatial `OrbitView` with `orbitAxis: 'Y'` the common space is the glTF frame, Y up,
  so the lookup is right there; with `orbitAxis: 'Z'` it would be Z up again (not tested).

## Proposed fix

[`patches/deck.gl/deck-ibl-up-axis.patch`](../patches/deck.gl/deck-ibl-up-axis.patch) (branch
`qa/deck-ibl-up-axis`, 2 files, +30 −7): `scenegraphPbrMaterial` patches the GLSL `pbrMaterial.fs`
to convert `(x, y, z)` to `(x, z, -y)` at the top of `getIBLContribution` and in the diffuse-
transmission lookup, and `ScenegraphLayer` uses that module on WebGL as well as WebGPU.

Known limits:

- The conversion is unconditional. It is right for Z-up frames (geospatial views) and wrong for a
  Y-up `OrbitView`, as the orbit-view case shows. It should be applied only when the view's up axis
  is Z, or the up axis should be an input of luma.gl's IBL lookup (for example an
  `environmentUpAxis` next to `environmentRotation`), which the layer sets from the viewport.
- It patches luma.gl's shader source by string search and throws if the text changes.
- Switching WebGL to `scenegraphPbrMaterial` changes nothing else on WebGL: that module's other
  changes are in its WGSL source.
- `GlobeView`, `orbitAxis: 'Z'` and zoom 12 and above together with the view-vector fix were not
  tested.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source; glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGL2 on ANGLE's Metal backend, WebGPU
  on the Metal adapter.
