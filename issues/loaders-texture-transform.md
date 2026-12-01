# gltf: KHR_texture_transform is baked into texture coordinate sets that luma.gl cannot bind

## Summary

With loaders.gl's default options, `GLTFLoader` writes each distinct `KHR_texture_transform` into a
new texture coordinate set (`TEXCOORD_1`, `TEXCOORD_2`, ...), and luma.gl's glTF material parser
binds only `TEXCOORD_0` and `TEXCOORD_1`, so most transformed textures are dropped and the panels of
the Khronos test models draw blank. When the extension is excluded from loaders.gl, luma.gl applies
it itself and the textures appear, but the rotation comes out in the opposite direction.

## Reproduction

- Models: Khronos glTF-Sample-Assets `TextureTransformTest` (`glTF/TextureTransformTest.gltf`) and
  `TextureTransformMultiTest` (`glTF-Binary/TextureTransformMultiTest.glb`).
- View: deck.gl `ScenegraphLayer`, one instance at the origin, `OrbitView` looking at the front of
  the model, PBR lighting with a uniform grey environment. Camera and lights are in the case files.
- Loader options: this project's defaults (`core.worker: false`, Draco decoder URLs), which leave
  `KHR_texture_transform` to loaders.gl; and the same with
  `{gltf: {excludeExtensions: ['KHR_texture_transform']}}`, which leaves it to luma.gl.
- Backends: WebGL2 and WebGPU (the same on both). `TextureTransformTest` reuses its marker meshes
  across nodes, so its cases run luma.gl with `qa/luma-webgpu-shared-mesh` to draw every marker on
  WebGPU; that branch does not touch materials.
- Commands, in this project:
  `npm run qa -- --case loaders-texture-transform --case loaders-texture-transform-excluded`
  and `npm run qa -- --case loaders-texture-transform-multi --case loaders-texture-transform-multi-excluded`.

## Actual

loaders.gl's defaults, beside each model's Khronos screenshot:

- [TextureTransformTest, WebGL](../results/loaders-texture-transform/webgl-reference-sheet.png)
  ([WebGPU](../results/loaders-texture-transform/webgpu-reference-sheet.png)): all six panels are
  plain white or light grey; only the markers show. luma.gl logs `Skipping pbr_baseColorSampler
  because 2 is not supported; only TEXCOORD_0 and TEXCOORD_1 are currently available` for sets 2
  to 6.
- [TextureTransformMultiTest, WebGL](../results/loaders-texture-transform-multi/webgl-reference-sheet.png)
  ([WebGPU](../results/loaders-texture-transform-multi/webgpu-reference-sheet.png)): the "UV 0" and
  "UV 1" columns are blank in every row (base colour, emission, normal, metal/rough, occlusion,
  unlit, the three clearcoat inputs); only the untransformed "Sample" column shows its check marks.
  luma.gl skips sets 2 to 19 (18 warnings).

Extension left to luma.gl:

- [TextureTransformTest, WebGL](../results/loaders-texture-transform-excluded/webgl-reference-sheet.png)
  ([both backends](../results/loaders-texture-transform-excluded/backends-before-sheet.png)): the
  offset row and the scale panel match the screenshot. In the rotation panel the arrow points at
  the red marker, which the model's README defines as "the rotation was applied in the opposite
  direction"; in the combined panel the arrow misses the green marker.
- [TextureTransformMultiTest, WebGL](../results/loaders-texture-transform-multi-excluded/webgl-reference-sheet.png):
  the "UV 0" column shows a diagonal stroke instead of a check mark in every row (the model's README:
  "If an X or other improper shape appears, it likely indicates that the KHR_texture_transform math
  has not been correctly applied"); the "UV 1" column is blank.

WebGL and WebGPU show the same thing in every case (`rmseBackends` 0.0066 and 0.0073 for
`TextureTransformTest`, 0.0233 and 0.0234 for `TextureTransformMultiTest`).

## Expected

Each model's screenshot: `TextureTransformTest/screenshot/screenshot.jpg` (U, V and UV check marks
on green, blue and cyan; each arrow pointing at its green marker) and
`TextureTransformMultiTest/screenshot/screenshot_large.jpg` (a check mark in all three columns of
every row).

## Cause

Three separate pieces, all read on current master:

- loaders.gl, `modules/scene/src/gltf/lib/extensions/KHR_texture_transform.ts`, `decode()`: runs by
  default (`useExtension` in `modules/scene/src/gltf/lib/api/gltf-extensions.ts` skips only
  extensions listed in `gltf.excludeExtensions`). For each material, `transformTexCoords` takes
  `getNextTexCoord()`, one past the highest `TEXCOORD_n` of any primitive, writes the transformed
  coordinates into that new attribute, points the texture info at it and removes the extension.
  The index is recomputed after each material, so it grows across the file: 1 to 6 for
  `TextureTransformTest`, 2 to 19 for `TextureTransformMultiTest` (which already has `TEXCOORD_1`).
- luma.gl, `modules/engine/src/gltf/parsers/parse-pbr-material.ts`, `addTexture()`: a texture whose
  set is above 1 is skipped with the warning above. luma.gl does implement the extension: when it is
  still present, `resolveTextureTransform` and `getTextureTransformMatrix`
  (`modules/engine/src/animation/texture-transform.ts`) give each texture slot a `*UVTransform`
  matrix uniform, and `parse-gltf-animations.ts` animates offset, rotation and scale through
  `KHR_animation_pointer`.
- deck.gl, `ScenegraphLayer`: the vertex shaders set `pbr_vUV1` to zero
  (`modules/mesh-layers/src/scenegraph-layer/scenegraph-layer-vertex.glsl.ts` and
  `scenegraph-layer.wgsl.ts`), so in deck.gl a texture on `TEXCOORD_1` samples one texel whichever
  library owns the transform. This is why the first baked panel (set 1) is flat and why the "UV 1"
  column stays blank with the extension left to luma.gl.

The rotation direction: luma.gl's matrix, and loaders.gl's `makeTransformationMatrix`, are the GLSL
sample in the extension's README read as GLSL (column-major `mat3(cos, sin, 0, -sin, cos, 0, ...)`).
The test model and its screenshot expect the other direction. The sample code is at fault
([KhronosGroup/glTF#1563](https://github.com/KhronosGroup/glTF/issues/1563)); both libraries copied
it. loaders.gl's baked coordinates were checked in numbers, not rendered: they follow the reversed
matrix. Cause, numbers and fixes are in
[luma-texture-transform-rotation.md](luma-texture-transform-rotation.md).

## Open question: which library owns the extension

For loaders.gl owning it (baking):

- Any renderer gets transformed textures without shader support, up to the number of coordinate
  sets it binds.
- It already exists and is on by default.

Against: each distinct transform costs a new vertex attribute; the set index grows across the file
(19 sets for one test model), beyond what luma.gl (2) or deck.gl's `ScenegraphLayer` (1) bind; the
transform can no longer be animated; and the baked file no longer says that a transform was used.

For luma.gl owning it (uniforms):

- Every texture slot keeps its own matrix with no extra vertex data, the original `texCoord` stays
  0 or 1, and `KHR_animation_pointer` can animate it.
- With the extension excluded, both test models show their transformed textures on `TEXCOORD_0`.

Against: today every deck.gl or luma.gl user has to know to pass
`gltf: {excludeExtensions: ['KHR_texture_transform']}` (deck.gl's `ScenegraphLayer` loads with
`GLTFLoader` and no options); the rotation direction needs luma.gl's fix
([luma-texture-transform-rotation.md](luma-texture-transform-rotation.md)); and `TEXCOORD_1`
still needs deck.gl's shaders to pass it
([deck-scenegraph-texcoord-1.md](deck-scenegraph-texcoord-1.md)).

A middle way to discuss: loaders.gl keeps the extension in the parsed glTF by default when the
consumer declares it applies it (an option luma.gl's `postProcessGLTF` or deck.gl's
`ScenegraphLayer` could set), and bakes only for consumers that do not.

Note for this project: the page's default loader options do not exclude the extension, so the
problem is visible by default. The four existing cases on `TextureTransformTest`
(`luma-webgpu-shared-mesh-texture-transform-test`, `deck-material-pipeline-parameters-depth-bias`,
`deck-webgpu-depth-bias`, `luma-webgpu-msaa`) exclude it explicitly, as do the CarConcept cases,
whose normal maps are otherwise skipped (`Skipping pbr_normalSampler because 2 is not supported`).

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` (with `qa/luma-webgpu-shared-mesh` for
  `TextureTransformTest`), loaders.gl master `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from
  source; glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGL2 on ANGLE's Metal backend, WebGPU
  on the Metal adapter.
