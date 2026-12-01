# ScenegraphLayer: PBR view vector is wrong on WebGL whenever deck.gl uses an offset origin

## Summary

On WebGL, `ScenegraphLayer` gives the PBR shader the absolute camera position while the surface
positions it compares it with are relative to deck.gl's projection origin, so specular highlights
and environment reflections are computed for the wrong viewing direction and do not follow the
camera. This happens in a `MapView` at zoom 12 and above and in an `OrbitView` whose target is not
the origin; WebGPU is not affected.

## Reproduction

- Model: Khronos glTF-Sample-Assets `MetalRoughSpheres` (`glTF-Binary/MetalRoughSpheres.glb`).
- View: `MapView` at longitude -122.375, latitude 37.75, zoom 20, pitch 0; one `ScenegraphLayer`
  instance at the same point, lying flat (`getOrientation` [0, 0, 0]), `sizeScale` 3, `_lighting:
  'pbr'`; one directional light travelling [1, -1, -1] (from west, north and above), ambient 1, a
  uniform grey image-based-lighting environment.
- Second view, no geospatial setup: `EnvironmentTest` in an `OrbitView` (orbitAxis Y) with target
  [-8.3, 3.78, -1.1], lit only by an environment that is red above the horizon and green below.
- Backend: WebGL2 (WebGPU rendered for comparison).
- Commands, in this project: `npm run qa -- --case deck-pbr-view-vector` and
  `npm run qa -- --case deck-pbr-view-vector-orbit-target`.

## Actual

- [Map view, WebGL](../results/deck-pbr-view-vector/webgl-before.png): the highlights on the
  spheres are smeared into diagonal streaks, the same on every sphere.
- [Orbit view, WebGL](../results/deck-pbr-view-vector-orbit-target/webgl-before.png): the reflected
  horizon on the mirror spheres is tilted and broken, and the white spheres have a bright crescent
  on one side.

## Expected

One small highlight toward the upper left of each sphere in the map view, and a level horizon
through the middle of each mirror sphere in the orbit view, as WebGPU draws on master:
[map view](../results/deck-pbr-view-vector/webgpu-before.png),
[orbit view](../results/deck-pbr-view-vector-orbit-target/webgpu-before.png). After the fix, WebGL:
[map view](../results/deck-pbr-view-vector/webgl-after.png),
[orbit view](../results/deck-pbr-view-vector-orbit-target/webgl-after.png). Side by side:
[before and after](../results/deck-pbr-view-vector/webgl-sheet.png),
[WebGL and WebGPU after](../results/deck-pbr-view-vector/backends-after-sheet.png).

RMSE between the WebGL and WebGPU renders (`rmseBackends`): map view 0.0188 before, 0.0050 after;
orbit view 0.0840 before, 0.0163 after. WebGL before against after: 0.0180 (map), 0.0824 (orbit).
WebGPU before against after: 0 in both.

## Cause

- `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`, `draw()`: the PBR camera is set
  with `pbrProjection: {camera: viewport.cameraPosition}`, the camera in absolute common space.
- `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer-vertex.glsl.ts`: `pbr_vPosition =
  geometry.position.xyz`, the project module's common-space position. When deck.gl is in an offset
  mode this position is relative to the projection origin (`getOffsetOrigin` and
  `calculateViewportUniforms` in `modules/core/src/shaderlib/project/viewport-uniforms.ts`): in
  `WEB_MERCATOR_AUTO_OFFSET` (a geospatial viewport at zoom 12 and above) and in `IDENTITY` (non-
  geospatial views), where the origin is `viewport.position`, the orbit target. The same function
  subtracts that origin from the camera for `project.cameraPosition`.
- luma.gl's GLSL `pbrMaterial` then computes `v = normalize(pbrProjection.camera - pbr_vPosition)`,
  which in those modes is close to a constant direction from deck.gl's world origin, so the view
  vector, the half vector, Fresnel and the reflection vector do not depend on where the camera is.
- The WGSL path is right: `scenegraph-pbr-material.ts` replaces `pbrProjection.camera` with
  `project.cameraPosition` in the WGSL source. The GLSL path uses the stock `pbrMaterial` and its
  `pbrProjection.camera` uniform.

## Proposed fix

[`patches/deck.gl/deck-pbr-view-vector.patch`](../patches/deck.gl/deck-pbr-view-vector.patch)
(branch `qa/deck-pbr-view-vector`, 1 file, +7 −2): `draw()` takes `shaderModuleProps` and passes
`project.getUniforms(shaderModuleProps.project).cameraPosition`, the origin-relative camera the
WGSL path already reads, falling back to `viewport.cameraPosition` when the project props are
missing. GLSL then matches WGSL.

Known limits:

- Tested in a `MapView` at zoom 20 and an `OrbitView`; not in a `GlobeView`, below zoom 12, or
  with a `coordinateSystem` other than the default.
- `project.getUniforms` runs once per layer draw; deck.gl memoizes the viewport uniforms, so it
  should be cheap, but it was not measured.
- An alternative is to give the GLSL path the same wrapper as WGSL (replace `pbrProjection.camera`
  with `project.cameraPosition` in the GLSL source too) and drop the `pbrProjection` prop.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source; glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGL2 on ANGLE's Metal backend, WebGPU
  on the Metal adapter.
