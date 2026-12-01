# gltf: KHR_texture_transform is baked into texture coordinate sets that luma.gl cannot bind

## Summary

With loaders.gl's default options, `GLTFLoader` writes each distinct `KHR_texture_transform` into a
new texture coordinate set, such as `TEXCOORD_1` or `TEXCOORD_2`. luma.gl's glTF material parser
binds only `TEXCOORD_0` and `TEXCOORD_1`. Most transformed textures are therefore dropped, and the
panels of the Khronos test models draw blank. When the extension is excluded from loaders.gl,
luma.gl applies it itself and the textures appear, but the rotation comes out in the opposite
direction.

## Reproduction

- Models: Khronos glTF-Sample-Assets `TextureTransformTest`, `glTF/TextureTransformTest.gltf`, and
  `TextureTransformMultiTest`, `glTF-Binary/TextureTransformMultiTest.glb`.
- View: one deck.gl `ScenegraphLayer` instance is at the origin, and an `OrbitView` looks at the
  front of the model. PBR lighting uses a uniform gray environment. The case files hold the camera
  and the lights.
- Loader options: the cases run with this project's defaults, `core.worker: false` and Draco
  decoder URLs, which leave `KHR_texture_transform` to loaders.gl. They also run with the same
  options plus `{gltf: {excludeExtensions: ['KHR_texture_transform']}}`, which leaves it to luma.gl.
- Backends: WebGL2 and WebGPU, with the same results on both. `TextureTransformTest` reuses its
  marker meshes across nodes. Its cases therefore run luma.gl with `qa/luma-webgpu-shared-mesh` to
  draw every marker on WebGPU. That branch does not touch materials.
- Commands, in this project:
  `npm run qa -- --case loaders-texture-transform --case loaders-texture-transform-excluded`
  and `npm run qa -- --case loaders-texture-transform-multi --case loaders-texture-transform-multi-excluded`.

## Actual

These are the results with loaders.gl's defaults, beside each model's Khronos screenshot:

- [TextureTransformTest, WebGL](../results/loaders-texture-transform/webgl-reference-sheet.png)
  and [WebGPU](../results/loaders-texture-transform/webgpu-reference-sheet.png). All six panels are
  plain white or light gray, and only the markers show. For sets 2 to 6, luma.gl logs
  `Skipping pbr_baseColorSampler because 2 is not supported; only TEXCOORD_0 and TEXCOORD_1
  are currently available`.
- [TextureTransformMultiTest, WebGL](../results/loaders-texture-transform-multi/webgl-reference-sheet.png)
  and [WebGPU](../results/loaders-texture-transform-multi/webgpu-reference-sheet.png). The "UV 0"
  and "UV 1" columns are blank in every row. The rows are base color, emission, normal,
  metal/rough, occlusion, unlit and the three clearcoat inputs. Only the untransformed "Sample"
  column shows its check marks. luma.gl skips sets 2 to 19 with 18 warnings.

These are the results with the extension left to luma.gl:

- [TextureTransformTest, WebGL](../results/loaders-texture-transform-excluded/webgl-reference-sheet.png)
  and [both backends](../results/loaders-texture-transform-excluded/backends-before-sheet.png). The
  offset row and the scale panel match the screenshot. In the rotation panel the arrow points at
  the red marker. The model's README defines that as "the rotation was applied in the opposite
  direction". In the combined panel the arrow misses the green marker.
- [TextureTransformMultiTest, WebGL](../results/loaders-texture-transform-multi-excluded/webgl-reference-sheet.png).
  The "UV 0" column shows a diagonal stroke instead of a check mark in every row. The model's
  README says "If an X or other improper shape appears, it likely indicates that the
  KHR_texture_transform math has not been correctly applied". The "UV 1" column is blank.

WebGL and WebGPU show the same thing in every case. RMSE is the normalized root-mean-square error
between two images. `rmseBackends` is 0.0066 and 0.0073 for `TextureTransformTest`, and 0.0233 and
0.0234 for `TextureTransformMultiTest`.

## Expected

Each model should match its screenshot. `TextureTransformTest/screenshot/screenshot.jpg` shows U,
V and UV check marks on green, blue and cyan, with each arrow pointing at its green marker.
`TextureTransformMultiTest/screenshot/screenshot_large.jpg` shows a check mark in all three columns
of every row.

## Cause

Three separate pieces cause this, all read on current master:

- loaders.gl runs `decode()` in `modules/scene/src/gltf/lib/extensions/KHR_texture_transform.ts` by
  default. `useExtension` in `modules/scene/src/gltf/lib/api/gltf-extensions.ts` skips only
  extensions listed in `gltf.excludeExtensions`. For each material, `transformTexCoords` takes
  `getNextTexCoord()`, which is one past the highest `TEXCOORD_n` of any primitive. It writes the
  transformed coordinates into that new attribute, points the texture info at it and removes the
  extension. The index is recomputed after each material, so it grows across the file. It runs
  from 1 to 6 for `TextureTransformTest`, and from 2 to 19 for `TextureTransformMultiTest`, which
  already has `TEXCOORD_1`.
- In luma.gl, `addTexture()` in `modules/engine/src/gltf/parsers/parse-pbr-material.ts` skips a
  texture whose set is above 1, with the warning above. luma.gl does implement the extension. When
  the extension is still present, `resolveTextureTransform` and `getTextureTransformMatrix` in
  `modules/engine/src/animation/texture-transform.ts` give each texture slot a `*UVTransform`
  matrix uniform. `parse-gltf-animations.ts` animates offset, rotation and scale through
  `KHR_animation_pointer`.
- In deck.gl's `ScenegraphLayer`, the vertex shaders set `pbr_vUV1` to zero. They are
  `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer-vertex.glsl.ts` and
  `scenegraph-layer.wgsl.ts`. In deck.gl a texture on `TEXCOORD_1` therefore samples one texel,
  whichever library owns the transform. This is why the first baked panel, set 1, is flat, and why
  the "UV 1" column stays blank with the extension left to luma.gl.

The rotation direction has its own cause. luma.gl's matrix and loaders.gl's
`makeTransformationMatrix` are the GLSL sample in the extension's README, read as GLSL. That
sample is the column-major `mat3(cos, sin, 0, -sin, cos, 0, ...)`. The test model and its
screenshot expect the other direction. The sample code is at fault, as
[KhronosGroup/glTF#1563](https://github.com/KhronosGroup/glTF/issues/1563) describes, and both
libraries copied it. loaders.gl's baked coordinates were checked in numbers, not rendered, and they
follow the reversed matrix.
[luma-texture-transform-rotation.md](luma-texture-transform-rotation.md) has the cause, the
numbers and the fixes.

## Open question: which library owns the extension

These points favor loaders.gl owning it by baking:

- Any renderer gets transformed textures without shader support, up to the number of coordinate
  sets it binds.
- It already exists and is on by default.

These points count against it. Each distinct transform costs a new vertex attribute. The set index
grows across the file, to 19 sets for one test model. That is beyond the 2 sets that luma.gl binds
and the 1 that deck.gl's `ScenegraphLayer` binds. The transform can no longer be animated. The
baked file no longer says that a transform was used.

These points favor luma.gl owning it through uniforms:

- Every texture slot keeps its own matrix with no extra vertex data. The original `texCoord` stays
  0 or 1, and `KHR_animation_pointer` can animate it.
- With the extension excluded, both test models show their transformed textures on `TEXCOORD_0`.

These points count against it. Today every deck.gl or luma.gl user has to know to pass
`gltf: {excludeExtensions: ['KHR_texture_transform']}`, because deck.gl's `ScenegraphLayer` loads
with `GLTFLoader` and no options. The rotation direction needs luma.gl's fix, which
[luma-texture-transform-rotation.md](luma-texture-transform-rotation.md) describes. `TEXCOORD_1`
still needs deck.gl's shaders to pass it, as
[deck-scenegraph-texcoord-1.md](deck-scenegraph-texcoord-1.md) describes.

A middle way to discuss is this. loaders.gl keeps the extension in the parsed glTF by default when
the consumer declares that it applies the extension. luma.gl's `postProcessGLTF` or deck.gl's
`ScenegraphLayer` could set that option. loaders.gl bakes only for consumers that do not declare
it.

A note for this project follows. The page's default loader options do not exclude the extension, so
the problem is visible by default. The four existing cases on `TextureTransformTest` exclude it
explicitly. They are `luma-webgpu-shared-mesh-texture-transform-test`,
`deck-material-pipeline-parameters-depth-bias`, `deck-webgpu-depth-bias` and `luma-webgpu-msaa`.
The CarConcept cases exclude it too, because otherwise their normal maps are skipped with
`Skipping pbr_normalSampler because 2 is not supported`.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source, with glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`. For `TextureTransformTest`, luma.gl runs with
  `qa/luma-webgpu-shared-mesh`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max. WebGL2 runs on ANGLE's Metal
  backend, and WebGPU on the Metal adapter.
