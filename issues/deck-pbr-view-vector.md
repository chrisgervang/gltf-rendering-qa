# ScenegraphLayer: PBR view vector is wrong on WebGL whenever deck.gl uses an offset origin

## Summary

On WebGL, `ScenegraphLayer` gives the PBR shader the absolute camera position. The surface
positions that the shader compares it with are relative to deck.gl's projection origin. The shader
therefore computes specular highlights and environment reflections for the wrong viewing
direction, and they do not follow the camera. This happens in a `MapView` at zoom 12 and above,
and in an `OrbitView` whose target is not the origin. WebGPU is not affected.

## Reproduction

- Model: Khronos glTF-Sample-Assets `MetalRoughSpheres`, `glTF-Binary/MetalRoughSpheres.glb`.
- View: a `MapView` looks at longitude -122.375, latitude 37.75, with zoom 20 and pitch 0. One
  `ScenegraphLayer` instance is at the same point, lying flat with `getOrientation` [0, 0, 0],
  `sizeScale` 3 and `_lighting: 'pbr'`. One directional light travels [1, -1, -1], from west,
  north and above. The ambient light is 1, and the image-based-lighting environment is a uniform
  gray.
- Second view: an `OrbitView` with orbitAxis Y and target [-8.3, 3.78, -1.1] shows
  `EnvironmentTest`, with no geospatial setup. Only an environment that is red above the horizon
  and green below lights the model.
- Backend: WebGL2, with WebGPU rendered for comparison.
- Commands, in this project: `npm run qa -- --case deck-pbr-view-vector` and
  `npm run qa -- --case deck-pbr-view-vector-orbit-target`.

## Actual

- [Map view, WebGL](../results/deck-pbr-view-vector/webgl-before.png): the highlights on the
  spheres are smeared into diagonal streaks, and the streaks are the same on every sphere.
- [Orbit view, WebGL](../results/deck-pbr-view-vector-orbit-target/webgl-before.png): the reflected
  horizon on the mirror spheres is tilted and broken, and the white spheres have a bright crescent
  on one side.

## Expected

Each sphere in the map view has one small highlight toward its upper left. Each mirror sphere in
the orbit view has a level horizon through its middle. WebGPU draws both on master, in the
[map view](../results/deck-pbr-view-vector/webgpu-before.png) and the
[orbit view](../results/deck-pbr-view-vector-orbit-target/webgpu-before.png). The WebGL renders
after the fix are the [map view](../results/deck-pbr-view-vector/webgl-after.png) and the
[orbit view](../results/deck-pbr-view-vector-orbit-target/webgl-after.png). The side-by-side
sheets are [before and after](../results/deck-pbr-view-vector/webgl-sheet.png) and
[WebGL and WebGPU after](../results/deck-pbr-view-vector/backends-after-sheet.png).

RMSE is the normalized root-mean-square error between two images. The RMSE between the WebGL and
WebGPU renders, `rmseBackends`, is 0.0188 before and 0.0050 after in the map view. In the orbit
view it is 0.0840 before and 0.0163 after. The RMSE of WebGL before against after is 0.0180 in the
map view and 0.0824 in the orbit view. The RMSE of WebGPU before against after is 0 in both.

## Cause

- `draw()` in `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts` sets the PBR camera
  with `pbrProjection: {camera: viewport.cameraPosition}`, which is the camera in absolute common
  space.
- `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer-vertex.glsl.ts` sets
  `pbr_vPosition = geometry.position.xyz`, the project module's common-space position. When
  deck.gl is in an offset mode, this position is relative to the projection origin, as
  `getOffsetOrigin` and `calculateViewportUniforms` in
  `modules/core/src/shaderlib/project/viewport-uniforms.ts` set it up. This happens in
  `WEB_MERCATOR_AUTO_OFFSET`, which a geospatial viewport at zoom 12 and above uses, and in
  `IDENTITY`, which non-geospatial views use. In `IDENTITY` the origin is `viewport.position`,
  the orbit target. The same function subtracts that origin from the camera for
  `project.cameraPosition`.
- luma.gl's GLSL `pbrMaterial` then computes `v = normalize(pbrProjection.camera - pbr_vPosition)`.
  In those modes `v` is close to a constant direction from deck.gl's world origin. The view vector,
  the half vector, Fresnel and the reflection vector therefore do not depend on where the camera
  is.
- The WGSL path is right. `scenegraph-pbr-material.ts` replaces `pbrProjection.camera` with
  `project.cameraPosition` in the WGSL source. The GLSL path uses the stock `pbrMaterial` and its
  `pbrProjection.camera` uniform.

## Proposed fix

The patch is
[`patches/deck.gl/deck-pbr-view-vector.patch`](../patches/deck.gl/deck-pbr-view-vector.patch), on
branch `qa/deck-pbr-view-vector`. It changes 1 file, +7 −2. With the fix, `draw()` takes
`shaderModuleProps` and passes `project.getUniforms(shaderModuleProps.project).cameraPosition`.
That is the origin-relative camera that the WGSL path already reads. When the project props are
missing, `draw()` falls back to `viewport.cameraPosition`. GLSL then matches WGSL.

Known limits:

- The fix was tested in a `MapView` at zoom 20 and in an `OrbitView`. It was not tested in a
  `GlobeView`, below zoom 12, or with a `coordinateSystem` other than the default.
- `project.getUniforms` runs once per layer draw. deck.gl memoizes the viewport uniforms, so the
  call should be cheap, but its cost was not measured.
- An alternative is to give the GLSL path the same wrapper as WGSL and drop the `pbrProjection`
  prop. The wrapper would replace `pbrProjection.camera` with `project.cameraPosition` in the GLSL
  source too.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source, with glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max. WebGL2 runs on ANGLE's Metal
  backend, and WebGPU on the Metal adapter.
