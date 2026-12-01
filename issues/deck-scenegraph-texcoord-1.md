# ScenegraphLayer: textures on TEXCOORD_1 sample a single texel

## Summary

deck.gl's `ScenegraphLayer` never passes a glTF primitive's second texture coordinate set to luma.gl's
PBR shader. Its vertex shaders (GLSL and WGSL) set the second coordinate to zero. luma.gl binds a
texture whose `texCoord` is 1 and samples it at that coordinate, so the whole surface takes the
colour of one texel. On WebGL and WebGPU this blanks the "UV 1" column of TextureTransformMultiTest,
removes MultiUVTest's emissive logo, and samples CarConcept's occlusion atlas (25 of its 29
materials) at one nearly black texel. The fix declares the attribute luma.gl already provides and
passes it through.

## Reproduction

- Models: Khronos glTF-Sample-Assets `MultiUVTest` (`glTF-Binary/MultiUVTest.glb`: base colour on
  `TEXCOORD_0`, an emissive logo on `TEXCOORD_1`, no extensions), `TextureTransformMultiTest`
  (`glTF-Binary/TextureTransformMultiTest.glb`, the "UV 1" column) and `CarConcept`
  (`glTF-Binary/CarConcept.glb`: one occlusion atlas on `TEXCOORD_1`).
- View: `ScenegraphLayer`, one instance at the origin, `OrbitView`, PBR lighting with a uniform grey
  environment. The camera and lights are in the case files.
- Loader options: TextureTransformMultiTest and CarConcept with
  `{gltf: {excludeExtensions: ['KHR_texture_transform']}}`, so that luma.gl applies the transforms.
  For those two cases luma.gl runs with its rotation fix in both variants
  (`qa/luma-texture-transform-rotation`, [luma-texture-transform-rotation.md](luma-texture-transform-rotation.md)).
  Without it the transformed tiles show strokes instead of check marks. MultiUVTest loads with the
  defaults.
- Backends: WebGL2 and WebGPU.
- Commands, in this project:
  `npm run qa -- --case deck-scenegraph-texcoord-1-multi-uv --case deck-scenegraph-texcoord-1 --case deck-scenegraph-texcoord-1-car-concept`.

## Actual

- [MultiUVTest, WebGL](../results/deck-scenegraph-texcoord-1-multi-uv/webgl-before.png)
  ([WebGPU](../results/deck-scenegraph-texcoord-1-multi-uv/webgpu-before.png)): coloured faces with
  no logo.
- [TextureTransformMultiTest, WebGL](../results/deck-scenegraph-texcoord-1/webgl-before.png)
  ([WebGPU](../results/deck-scenegraph-texcoord-1/webgpu-before.png)): the "UV 1" column is blank in
  every row. The "UV 0" and "Sample" columns show their check marks.
- [CarConcept, WebGL](../results/deck-scenegraph-texcoord-1-car-concept/webgl-before.png)
  ([WebGPU](../results/deck-scenegraph-texcoord-1-car-concept/webgpu-before.png)): every material
  that uses the occlusion atlas (tyres, wheels, interior, trim, paint) takes the atlas's corner
  texel, 2 of 255, as its occlusion everywhere. Those materials keep only a small part of their
  environment light, and the tyres, wheels and interior come out darker than the atlas makes them.

## Expected

Each model's Khronos screenshot. After the fix, before | after | screenshot:

- MultiUVTest, [WebGL](../results/deck-scenegraph-texcoord-1-multi-uv/webgl-reference-sheet.png) and
  [WebGPU](../results/deck-scenegraph-texcoord-1-multi-uv/webgpu-reference-sheet.png): a logo on each
  visible face, as in the screenshot. RMSE before against after: 0.0392 on each backend.
- TextureTransformMultiTest,
  [WebGL](../results/deck-scenegraph-texcoord-1/webgl-reference-sheet.png) and
  [WebGPU](../results/deck-scenegraph-texcoord-1/webgpu-reference-sheet.png): the "UV 1" column
  matches "UV 0" and "Sample" in every row, as in the screenshot. RMSE 0.0592 on each backend.
- CarConcept, [WebGL](../results/deck-scenegraph-texcoord-1-car-concept/webgl-sheet.png),
  [WebGPU](../results/deck-scenegraph-texcoord-1-car-concept/webgpu-sheet.png), front wheel enlarged
  ([WebGL](../results/deck-scenegraph-texcoord-1-car-concept/webgl-sheet-crop.png)): the atlas
  applies per pixel. The change is largest on the tyres, wheels and interior, which come out
  lighter and keep the darkening the atlas bakes in, and small on the paint. RMSE 0.0102 (WebGL),
  0.0104 (WebGPU); 0.0265 and 0.0267 on the wheel crop. The screenshot
  ([sheet](../results/deck-scenegraph-texcoord-1-car-concept/webgl-reference-sheet.png)) has
  another camera and lighting, so this one is judged by the cause, not against the screenshot.

WebGL and WebGPU agree before and after
([MultiUVTest](../results/deck-scenegraph-texcoord-1-multi-uv/backends-after-sheet.png),
`rmseBackends` 0.0056 both;
[TextureTransformMultiTest](../results/deck-scenegraph-texcoord-1/backends-after-sheet.png), 0.0234).

## Cause

- luma.gl provides the attribute. Its `Geometry` names `TEXCOORD_1` `texCoords1`
  (`modules/engine/src/geometry/geometry.ts`). `parsePBRMaterial`
  (`modules/engine/src/gltf/parsers/parse-pbr-material.ts`) defines `HAS_UV_1` when the primitive
  has it and sets each texture slot's `*UVSet` uniform from `texCoord`. The PBR fragment code's
  `getMaterialUV` (`modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts` and
  `pbr-material-wgsl.ts`) reads `pbr_vUV1` for set 1. luma.gl's own glTF shaders read `texCoords1`
  at `@location(4)` and pass it on (`modules/engine/src/gltf/gltf/create-gltf-model.ts`).
- deck.gl, `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer-vertex.glsl.ts`: declares only
  `in vec2 texCoords` and ends the PBR block with `pbr_vUV1 = vec2(0., 0.);`.
- deck.gl, `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.wgsl.ts`: `VertexInputs` has
  no second coordinate set, `FragmentInputs` carries only the first, and `fragmentMain` sets
  `fragmentInputs.pbr_vUV1 = vec2<f32>(0.0);`.

So in both backends every set-1 texture is sampled at `uvTransform * (0, 0, 1)`, a single point. On
TextureTransformMultiTest that point is the transform's offset, UV (0.705, 0.285), and each "UV 1"
tile takes that one texel's value. On CarConcept the point is the corner of the occlusion atlas.
This is independent of `KHR_texture_transform`: MultiUVTest uses no extension. It also explains why
the first set that loaders.gl bakes (`TEXCOORD_1`) draws flat
([loaders-texture-transform.md](loaders-texture-transform.md)).

## Proposed fix

[`patches/deck.gl/deck-scenegraph-texcoord-1.patch`](../patches/deck.gl/deck-scenegraph-texcoord-1.patch)
(branch `qa/deck-scenegraph-texcoord-1`, 2 files, +18 −2):

- GLSL: `in vec2 texCoords1;` under `HAS_UV_1`, and `pbr_vUV1 = texCoords1;` under `HAS_UV_1` (zero
  otherwise, as before).
- WGSL: `@location(4) texCoords1` in `VertexInputs` under `HAS_UV_1`, the location luma.gl's glTF
  shader uses. A `pbrUV1` varying at `@location(6)` carries it to `fragmentMain`, which sets
  `fragmentInputs.pbr_vUV1` from it. Without `TEXCOORD_1` the varying is zero.

What else this changes: nothing in scenes without `TEXCOORD_1`. These existing cases were run
again with the branch as `base` (temporary copies of the cases, not kept). Before and after, they
gave the same images as their committed results: RMSE 0, except 0.00003 on one WebGPU image, which
is run-to-run noise.

- `luma-pbr-map-enabled-flags` (DamagedHelmet)
- `luma-webgpu-msaa` (TextureTransformTest, MSAA on WebGPU)
- `luma-webgpu-shared-mesh-texture-transform-test`

Cases on CarConcept (`luma-upload-changed-uniforms*`, `luma-draw-cost`) and on
TextureTransformMultiTest would change as above once the fix lands. Their committed results were
made on master.

[deck.gl#11403](https://github.com/visgl/deck.gl/pull/11403) (open: normals under non-uniform
scaling) rewrites the normal transform in the same two vertex shaders, so whichever lands second
needs a rebase. Its hunks in these two files still apply on top of this branch (`git apply --check`
of the pull request's diff), so the rebase should be mechanical. The two were not built or rendered
together.

## Not verified

- deck.gl's unit and render tests were not run. The render test's PBR golden image
  (`scenegraph-layer-duck-pbr.png`) uses Khronos `Duck`, which has no `TEXCOORD_1` (read from its
  glTF on GitHub), and the other scenegraph golden images use `BoxAnimated` (not checked), so they
  should not change.
- The flat path (`_lighting: 'flat'`) samples only the base-colour texture, at `TEXCOORD_0` and
  without a transform. A base-colour texture on set 1 is still wrong there. This branch does not
  change it.
- `KHR_texture_transform`'s own `texCoord` override was not exercised: no transform in these models
  uses it.
- WebGPU's inter-stage limit: the fragment inputs go from six to seven locations (the guaranteed
  minimum is 16), with any `DECKGL_FILTER` injections from extensions on top. Not checked with
  extensions.
- One machine: Chrome 158 headless, Apple M1 Max.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` (with `qa/luma-texture-transform-rotation` for
  TextureTransformMultiTest and CarConcept), loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source; glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGL2 on ANGLE's Metal backend, WebGPU
  on the Metal adapter.
