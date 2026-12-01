# ScenegraphLayer: image-based lighting is looked up with Z-up vectors in geospatial views

## Summary

In a `MapView`, `ScenegraphLayer` looks up the image-based-lighting environment with deck.gl's
common-space normals and reflection vectors, which are Z up. Prefiltered environments are Y up, and
so is luma.gl's `environmentRotation`. The sky then lights north-facing surfaces, and the ground
lights south-facing ones. In a Y-up `OrbitView` the lookup is already right. The proposed
conversion therefore fixes geospatial views and breaks Y-up ones. The question is where the up axis
should be decided.

## Reproduction

- Model: Khronos glTF-Sample-Assets `EnvironmentTest`, `glTF/EnvironmentTest.gltf`. It has a row
  of white metal spheres, a row of white dielectric spheres and a row of black dielectric spheres,
  with roughness increasing to the right.
- Environment: a synthetic equirectangular image, red above the horizon and green below, with the
  linear values (1, 0, 0) and (0, 1, 0). luma.gl's `createPrefilteredEnvironment` prefilters it,
  and the layer receives it as `_imageBasedLightingEnvironment`. No other light is present.
- View: a `MapView` at longitude -122.375, latitude 37.75, with zoom 11.5, pitch 60 and bearing 0.
  The model stands upright facing south, with `getOrientation` [0, 0, 90] and `sizeScale` 700.
- Backend: WebGL2. The WGSL source has the same defect, which
  [deck-ibl-up-axis-wgsl.md](deck-ibl-up-axis-wgsl.md) describes.
- Commands, in this project: `npm run qa -- --case deck-ibl-up-axis` for the map view and
  `npm run qa -- --case deck-ibl-up-axis-orbit-view` for the Y-up orbit view on both backends.
- Zoom 11.5 keeps deck.gl out of its offset projection mode. At zoom 12 and above the PBR view
  vector on WebGL master is wrong as well, as [deck-pbr-view-vector.md](deck-pbr-view-vector.md)
  describes. That bug scrambles the reflections in both images.

## Actual

[Map view, WebGL](../results/deck-ibl-up-axis/webgl-before.png): the south side of every sphere,
which faces the camera, is green, and red appears only at the rims. The white dielectric spheres
are green in the middle.

## Expected

Every sphere is red on top, from the sky, and green underneath, from the ground. The mirror spheres
show a red sky over green ground, with the horizon a little below the middle because the camera
looks down. Master draws this for the same model and environment in a Y-up `OrbitView` with the
camera 30 degrees above, as the
[orbit view, master](../results/deck-ibl-up-axis-orbit-view/webgl-before.png) render shows. The
map view draws it after the fix, as the [map view, after](../results/deck-ibl-up-axis/webgl-after.png)
render and its [sheet](../results/deck-ibl-up-axis/webgl-sheet.png) show.

In the Y-up orbit view the fix is wrong. It turns the environment so that the camera-facing side,
+Z, is red and the rims are green, as the
[orbit view, after](../results/deck-ibl-up-axis-orbit-view/webgl-after.png) render and its
[sheet](../results/deck-ibl-up-axis-orbit-view/webgl-sheet.png) show. The map view after the fix and
the orbit view before it look alike, and so do the map view before and the orbit view after.

RMSE is the normalized root-mean-square error between two images. The RMSE of before against after
in the map view is 0.0935 on WebGL and 0 on WebGPU, which this commit does not change. In the orbit
view, with both commits, it is 0.0917 on WebGL and 0.0920 on WebGPU.

## Cause

- deck.gl's common space is Z up in geospatial views. `scenegraph-layer-vertex.glsl.ts` and
  `scenegraph-layer.wgsl.ts` pass `project_normal(...)` and the common-space position to the PBR
  module. The normal and the reflection vector built from them are therefore Z up.
- luma.gl's `pbrMaterial` samples the diffuse and specular environment cubemaps with those vectors
  as they are, and applies `environmentRotation` about Y. The code is `getIBLContribution` in
  `modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts` and the same function in
  `pbr-material-wgsl.ts`. The prefiltered cubemaps follow the glTF convention, +Y up.
- In a non-geospatial `OrbitView` with `orbitAxis: 'Y'` the common space is the glTF frame, which
  is Y up, so the lookup is right there. With `orbitAxis: 'Z'` the common space would be Z up
  again. That setup was not tested.

## Proposed fix

The patch is
[`patches/deck.gl/deck-ibl-up-axis.patch`](../patches/deck.gl/deck-ibl-up-axis.patch), on branch
`qa/deck-ibl-up-axis`. It changes 2 files, +30 −7. `scenegraphPbrMaterial` patches the GLSL
`pbrMaterial.fs` to convert `(x, y, z)` to `(x, z, -y)` at the top of `getIBLContribution` and in
the diffuse-transmission lookup. `ScenegraphLayer` uses that module on WebGL as well as WebGPU.

Known limits:

- The conversion is unconditional. It is right for Z-up frames, which geospatial views use, and
  wrong for a Y-up `OrbitView`, as the orbit-view case shows. Either the conversion should apply
  only when the view's up axis is Z, or the up axis should be an input of luma.gl's
  image-based-lighting lookup that the layer sets from the viewport. An example is an
  `environmentUpAxis` next to `environmentRotation`.
- It patches luma.gl's shader source by string search and throws if the text changes.
- Switching WebGL to `scenegraphPbrMaterial` changes nothing else on WebGL, because that module's
  other changes are in its WGSL source.
- The fix was not tested in a `GlobeView`, with `orbitAxis: 'Z'`, or at zoom 12 and above together
  with the view-vector fix.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source, with glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max. WebGL2 runs on ANGLE's Metal
  backend, and WebGPU on the Metal adapter.
