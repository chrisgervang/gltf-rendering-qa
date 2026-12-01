# ScenegraphLayer: textures on TEXCOORD_1 sample a single texel

## Summary

deck.gl's `ScenegraphLayer` never passes a glTF primitive's second texture coordinate set to luma.gl's
PBR shader. Its GLSL and WGSL vertex shaders set the second coordinate to zero. luma.gl binds a
texture whose `texCoord` is 1 and samples it at that coordinate, so the whole surface takes the
color of one texel. On WebGL and WebGPU, this blanks the "UV 1" column of TextureTransformMultiTest
and removes MultiUVTest's emissive logo. It also samples CarConcept's occlusion atlas, which 25 of
its 29 materials use, at one nearly black texel. The fix declares the attribute luma.gl already
provides and passes it through.

## Reproduction

- Models: Khronos glTF-Sample-Assets `MultiUVTest`, `TextureTransformMultiTest` and `CarConcept`.
  `glTF-Binary/MultiUVTest.glb` has base color on `TEXCOORD_0`, an emissive logo on `TEXCOORD_1`
  and no extensions. In `glTF-Binary/TextureTransformMultiTest.glb`, the "UV 1" column is the one
  under test. `glTF-Binary/CarConcept.glb` has one occlusion atlas on `TEXCOORD_1`.
- View: one `ScenegraphLayer` instance at the origin in an `OrbitView`, with PBR lighting and a
  uniform gray environment. The camera and lights are in the case files.
- Loader options: TextureTransformMultiTest and CarConcept load with
  `{gltf: {excludeExtensions: ['KHR_texture_transform']}}`, so that luma.gl applies the transforms.
  For those two cases, luma.gl runs with its rotation fix, `qa/luma-texture-transform-rotation`, in
  both variants. [luma-texture-transform-rotation.md](luma-texture-transform-rotation.md) describes
  that fix. Without it, the transformed tiles show strokes instead of check marks. MultiUVTest loads
  with the defaults.
- Backends: WebGL2 and WebGPU.
- Commands, in this project:
  `npm run qa -- --case deck-scenegraph-texcoord-1-multi-uv --case deck-scenegraph-texcoord-1 --case deck-scenegraph-texcoord-1-car-concept`.

## Actual

- On [MultiUVTest, WebGL](../results/deck-scenegraph-texcoord-1-multi-uv/webgl-before.png) and
  [WebGPU](../results/deck-scenegraph-texcoord-1-multi-uv/webgpu-before.png), the faces are colored
  and have no logo.
- On [TextureTransformMultiTest, WebGL](../results/deck-scenegraph-texcoord-1/webgl-before.png) and
  [WebGPU](../results/deck-scenegraph-texcoord-1/webgpu-before.png), the "UV 1" column is blank in
  every row. The "UV 0" and "Sample" columns show their check marks.
- On [CarConcept, WebGL](../results/deck-scenegraph-texcoord-1-car-concept/webgl-before.png) and
  [WebGPU](../results/deck-scenegraph-texcoord-1-car-concept/webgpu-before.png), every material
  that uses the occlusion atlas takes the atlas's corner texel, 2 of 255, as its occlusion
  everywhere. Those materials are the tires, wheels, interior, trim and paint. They keep only a
  small part of their environment light, and the tires, wheels and interior come out darker than
  the atlas makes them.

## Expected

Each model should match its Khronos screenshot. After the fix, each sheet shows before, after and
the screenshot side by side:

- MultiUVTest on [WebGL](../results/deck-scenegraph-texcoord-1-multi-uv/webgl-reference-sheet.png)
  and [WebGPU](../results/deck-scenegraph-texcoord-1-multi-uv/webgpu-reference-sheet.png) shows a
  logo on each visible face, as in the screenshot. RMSE is the normalized root-mean-square error
  between two images. The RMSE of before against after is 0.0392 on each backend.
- In TextureTransformMultiTest on
  [WebGL](../results/deck-scenegraph-texcoord-1/webgl-reference-sheet.png) and
  [WebGPU](../results/deck-scenegraph-texcoord-1/webgpu-reference-sheet.png), the "UV 1" column
  matches "UV 0" and "Sample" in every row, as in the screenshot. The RMSE is 0.0592 on each
  backend.
- On CarConcept, the atlas applies per pixel on
  [WebGL](../results/deck-scenegraph-texcoord-1-car-concept/webgl-sheet.png) and
  [WebGPU](../results/deck-scenegraph-texcoord-1-car-concept/webgpu-sheet.png). A
  [WebGL](../results/deck-scenegraph-texcoord-1-car-concept/webgl-sheet-crop.png) crop enlarges the
  front wheel. The change is largest on the tires, wheels and interior, which come out lighter and
  keep the darkening the atlas bakes in, and small on the paint. The RMSE is 0.0102 on WebGL and
  0.0104 on WebGPU, and 0.0265 and 0.0267 on the wheel crop. The screenshot on this
  [sheet](../results/deck-scenegraph-texcoord-1-car-concept/webgl-reference-sheet.png) has another
  camera and lighting, so this model is judged by the cause, not against the screenshot.

WebGL and WebGPU agree before and after. On
[MultiUVTest](../results/deck-scenegraph-texcoord-1-multi-uv/backends-after-sheet.png),
`rmseBackends` is 0.0056 for both. On
[TextureTransformMultiTest](../results/deck-scenegraph-texcoord-1/backends-after-sheet.png), it is
0.0234.

## Cause

- luma.gl provides the attribute. Its `Geometry` in `modules/engine/src/geometry/geometry.ts` names
  `TEXCOORD_1` `texCoords1`. `parsePBRMaterial` in
  `modules/engine/src/gltf/parsers/parse-pbr-material.ts` defines `HAS_UV_1` when the primitive has
  it, and it sets each texture slot's `*UVSet` uniform from `texCoord`. The PBR fragment code's
  `getMaterialUV`, in `modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts` and
  `pbr-material-wgsl.ts`, reads `pbr_vUV1` for set 1. luma.gl's own glTF shaders in
  `modules/engine/src/gltf/gltf/create-gltf-model.ts` read `texCoords1` at `@location(4)` and pass
  it on.
- deck.gl's `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer-vertex.glsl.ts` declares only
  `in vec2 texCoords` and ends the PBR block with `pbr_vUV1 = vec2(0., 0.);`.
- In deck.gl's `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.wgsl.ts`, `VertexInputs`
  has no second coordinate set, `FragmentInputs` carries only the first, and `fragmentMain` sets
  `fragmentInputs.pbr_vUV1 = vec2<f32>(0.0);`.

So in both backends, the shader samples every set-1 texture at `uvTransform * (0, 0, 1)`, a single
point. On TextureTransformMultiTest that point is the transform's offset, UV (0.705, 0.285), and
each "UV 1" tile takes that one texel's value. On CarConcept the point is the corner of the
occlusion atlas. This is independent of `KHR_texture_transform`, because MultiUVTest uses no
extension. It also explains why the first set that loaders.gl bakes, `TEXCOORD_1`, draws flat, as
[loaders-texture-transform.md](loaders-texture-transform.md) describes.

## Proposed fix

The patch is
[`patches/deck.gl/deck-scenegraph-texcoord-1.patch`](../patches/deck.gl/deck-scenegraph-texcoord-1.patch),
on branch `qa/deck-scenegraph-texcoord-1`. It changes 2 files, +18 −2:

- GLSL: the fix adds `in vec2 texCoords1;` under `HAS_UV_1`, and `pbr_vUV1 = texCoords1;` under
  `HAS_UV_1`. Otherwise `pbr_vUV1` stays zero, as before.
- WGSL: the fix adds `@location(4) texCoords1` to `VertexInputs` under `HAS_UV_1`. That is the
  location luma.gl's glTF shader uses. A `pbrUV1` varying at `@location(6)` carries it to
  `fragmentMain`, which sets `fragmentInputs.pbr_vUV1` from it. Without `TEXCOORD_1` the varying is
  zero.

The fix changes nothing in scenes without `TEXCOORD_1`. Before and after, the existing cases below
gave the same images as their committed results. The RMSE is 0, except 0.00003 on one WebGPU image,
which is run-to-run noise. The cases were run again with the branch as `base`, in temporary copies
that were not kept:

- `luma-pbr-map-enabled-flags`, with DamagedHelmet
- `luma-webgpu-msaa`, with TextureTransformTest and MSAA on WebGPU
- `luma-webgpu-shared-mesh-texture-transform-test`

The cases on CarConcept, `luma-upload-changed-uniforms*` and `luma-draw-cost`, and the cases on
TextureTransformMultiTest would change as above once the fix lands. Their committed results were
made on master.

The open pull request [deck.gl#11403](https://github.com/visgl/deck.gl/pull/11403) is about normals
under non-uniform scaling. It rewrites the normal transform in the same two vertex shaders, so
whichever lands second needs a rebase. `git apply --check` of the pull request's diff shows that its
hunks in these two files still apply on top of this branch, so the rebase should be mechanical. The
two were not built or rendered together.

## Not verified

- deck.gl's unit and render tests were not run. The render test's PBR golden image,
  `scenegraph-layer-duck-pbr.png`, uses Khronos `Duck`. Its glTF on GitHub shows that `Duck` has no
  `TEXCOORD_1`. The other scenegraph golden images use `BoxAnimated`, which was not checked. So
  these golden images should not change.
- The flat path, `_lighting: 'flat'`, samples only the base-color texture, at `TEXCOORD_0` and
  without a transform. A base-color texture on set 1 is still wrong there. This branch does not
  change it.
- `KHR_texture_transform`'s own `texCoord` override was not exercised, because no transform in these
  models uses it.
- WebGPU's inter-stage limit was not checked with extensions. The fragment inputs go from six to
  seven locations, against a guaranteed minimum of 16, with any `DECKGL_FILTER` injections from
  extensions on top.
- Only one machine was used, with Chrome 158 headless on an Apple M1 Max.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` ran from source. For TextureTransformMultiTest and
  CarConcept, luma.gl also had `qa/luma-texture-transform-rotation`. The models come from
  glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 ran headless on macOS on an Apple M1 Max. WebGL2 ran on ANGLE's Metal
  backend, and WebGPU ran on the Metal adapter.
