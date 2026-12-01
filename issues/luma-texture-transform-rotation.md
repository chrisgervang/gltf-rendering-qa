# gltf: KHR_texture_transform rotation is applied in the opposite direction

## Summary

luma.gl builds the `KHR_texture_transform` rotation from the GLSL sample in the extension's README,
and that sample has its two sine terms swapped (open since 2019 as
[KhronosGroup/glTF#1563](https://github.com/KhronosGroup/glTF/issues/1563)). The extension's own
text and example, the Khronos sample viewer, three.js and both Khronos test models turn the UVs the
other way. So every rotated texture is turned the wrong way, on WebGL and WebGPU alike: in
TextureTransformTest the rotation arrow points at the red "opposite direction" marker, and in
TextureTransformMultiTest the transformed tiles show a stroke instead of a check mark. The uniform
upload, the shaders and the order of offset, rotation and scale are right, so offsets and scales
already match. The fix swaps the signs of the two sines. loaders.gl's baker uses the same matrix and
is wrong in the same way (checked in numbers, not rendered). Its fix is the same one-line change, on
its own branch.

## Reproduction

- Models: Khronos glTF-Sample-Assets `TextureTransformTest` (`glTF/TextureTransformTest.gltf`) and
  `TextureTransformMultiTest` (`glTF-Binary/TextureTransformMultiTest.glb`).
- Loader options: `{gltf: {excludeExtensions: ['KHR_texture_transform']}}`, which leaves the
  extension to luma.gl. With loaders.gl's defaults the transform is baked into coordinate sets that
  luma.gl skips ([loaders-texture-transform.md](loaders-texture-transform.md)).
- View: deck.gl `ScenegraphLayer`, one instance at the origin, `OrbitView` looking at the front of
  the model, PBR lighting with a uniform grey environment. The camera and lights are in the case
  files.
- Backends: WebGL2 and WebGPU.
- TextureTransformTest draws its marker meshes from several nodes, and on WebGPU master only the last
  node's copy of each marker is drawn ([luma-webgpu-shared-mesh.md](luma-webgpu-shared-mesh.md)).
  That case therefore runs on top of `qa/luma-webgpu-shared-mesh`: before is that branch, after is
  that branch plus this fix (`qa/luma-texture-transform-rotation-shared-mesh`). The
  TextureTransformMultiTest case runs on master.
- Commands, in this project:
  `npm run qa -- --case luma-texture-transform-rotation --case luma-texture-transform-rotation-multi`.
  The loaders.gl check:
  `node issues/luma-texture-transform-rotation-check/baked-uv-check.mjs` (output in
  [luma-texture-transform-rotation-check/output.txt](luma-texture-transform-rotation-check/output.txt)).

## Actual

- [TextureTransformTest, WebGL](../results/luma-texture-transform-rotation/webgl-before.png)
  ([WebGPU](../results/luma-texture-transform-rotation/webgpu-before.png)): in the bottom-left
  (rotation) panel the arrow points at the red marker, which the model's README describes as "the
  rotation was applied in the opposite direction". In the bottom-right panel (offset, rotation and
  scale together) the arrow misses the green marker. The offset row and the scale panel are right.
- [TextureTransformMultiTest, WebGL](../results/luma-texture-transform-rotation-multi/webgl-before.png)
  ([WebGPU](../results/luma-texture-transform-rotation-multi/webgpu-before.png)): every tile in the
  "UV 0" column (offset, a 90 degree rotation and scale together) shows a diagonal stroke instead of
  a check mark. The model's README says that an X or another wrong shape means the transform math
  is wrong. The "UV 1" column is blank for a separate reason
  ([deck-scenegraph-texcoord-1.md](deck-scenegraph-texcoord-1.md)).

## Expected

Each model's Khronos screenshot. After the fix, before | after | screenshot:

- TextureTransformTest, [WebGL](../results/luma-texture-transform-rotation/webgl-reference-sheet.png)
  and [WebGPU](../results/luma-texture-transform-rotation/webgpu-reference-sheet.png): both arrows
  point at their green markers. RMSE before against after: 0.0912 on each backend. Measured on
  crops, the offset row and the scale panel are unchanged (RMSE 0 on both backends); the rotation
  panel changes by 0.247 and the combined panel by 0.166.
- TextureTransformMultiTest,
  [WebGL](../results/luma-texture-transform-rotation-multi/webgl-reference-sheet.png) and
  [WebGPU](../results/luma-texture-transform-rotation-multi/webgpu-reference-sheet.png): a check
  mark in every "UV 0" tile, like the untransformed "Sample" column beside it. RMSE 0.0856 (WebGL),
  0.0859 (WebGPU).

WebGL and WebGPU agree before and after:
[TextureTransformTest](../results/luma-texture-transform-rotation/backends-after-sheet.png)
(`rmseBackends` 0.0066 before, 0.0067 after),
[TextureTransformMultiTest](../results/luma-texture-transform-rotation-multi/backends-after-sheet.png)
(0.0233 and 0.0234).

## Cause

luma.gl, `modules/engine/src/animation/texture-transform.ts`, `getTextureTransformMatrix()`:

```ts
const rotationMatrix = new Matrix3().set(
  Math.cos(transform.rotation), Math.sin(transform.rotation), 0,
  -Math.sin(transform.rotation), Math.cos(transform.rotation), 0,
  0, 0, 1
);
```

math.gl's `Matrix3.set` takes its arguments in column-major order, so this is
u' = cos·u − sin·v, v' = sin·u + cos·v. That is the README's GLSL sample
(`mat3(cos, sin, 0, -sin, cos, 0, 0, 0, 1)`, also column-major), copied exactly. The sample is what
is wrong:

- The extension's text defines `rotation` as a counter-clockwise turn of the UVs about the origin,
  the same as turning the image clockwise. Its example JSON (`offset [0, 1]`, `rotation` π/2,
  `scale [0.5, 0.5]`) is described as showing the lower-left quadrant of the image turned 90°
  clockwise. With the sample's matrix the surface's UVs map to
  u' = −0.5·v in [−0.5, 0] and v' = 1 + 0.5·u in [1, 1.5], outside the image. With the other sign,
  u' = 0.5·v in [0, 0.5] and v' = 1 − 0.5·u in [0.5, 1]: the lower-left quadrant, with its left edge
  along the top of the surface, which is the image turned 90° clockwise. glTF's V axis points down,
  so a counter-clockwise turn in UV space is u' = cos·u + sin·v, v' = −sin·u + cos·v.
- TextureTransformTest places its three markers where the arrow's tip lands, and the positions give
  the answer in numbers. The tip is at UV (0.778, 0.778) in the arrow texture, which is where the
  yellow "not applied" marker sits. The green marker is at (0.421, 1.016), which is where the tip
  ends up when the texture is sampled through u' = cos·u + sin·v, v' = −sin·u + cos·v at 22.5°. The
  red marker is at (1.016, 0.421), which is where the tip ends up through luma.gl's matrix. Marker
  positions are the node translations relative to the 1 × 1 quad.
- The Khronos sample viewer (KhronosGroup/glTF-Sample-Renderer, `source/gltf/material.js`,
  `updateTextureTransforms`) builds `jsToGl([c, -s, 0, s, c, 0, 0, 0, 1])`, a column-major gl-matrix
  array: u' = cos·u + sin·v. It multiplies translation · rotation · scale, as the extension does.
  three.js (`Matrix3.setUvTransform`, used by `GLTFLoader` through `texture.rotation`) turns the same
  way. It applies the scale after the rotation, which differs from the extension only for a
  non-uniform scale combined with a rotation, and neither model has that.
- [KhronosGroup/glTF#1563](https://github.com/KhronosGroup/glTF/issues/1563) ("KHR_texture_transform
  has the wrong rotation matrix") reports exactly this sample. A spec editor confirmed it on
  2026-11-09: the overview "shows a negative sign in the wrong location in the matrix". The wording
  fix, [KhronosGroup/glTF#1624](https://github.com/KhronosGroup/glTF/pull/1624), has been open since
  2019. According to that thread, Babylon.js, three.js, CesiumJS and Blender agree with the test
  model, not with the sample.

Checked and ruled out:

- Upload. The nine numbers are written column by column, with each column of a `mat3x3` padded to
  four floats under both `std140` (WebGL) and WGSL uniform layout (WebGPU):
  `modules/core/src/api/portable/shader-block-writer.ts`, `_writeLeafValue`, with the stride from
  `getMatrixColumnStride` in `modules/shaders/src/types/shader-block-layout.ts`. Both backends get the
  same matrix, which is why both are wrong the same way. A transposed upload would also move the
  offset into the third row and lose it, but the offset row is right.
- Shader. `getMaterialUV` computes `uvTransform * vec3(uv, 1.0)` in both
  `modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts` and `pbr-material-wgsl.ts`.
- Order: translation · rotation · scale, as in the extension.
- V flip. Textures are uploaded as decoded and UVs are used as authored. The untransformed "Sample"
  column and the V offset panel are right, and a flip would reverse the V offset as well as the
  rotation.

The same function also supplies the matrices for `KHR_animation_pointer` animation
(`getTextureTransformDeltaMatrix`, `modules/engine/src/animation/property-animation-binding.ts`),
lightmap transforms (`modules/engine/src/gltf/gltf/gltf-lightmap.ts`) and the ANARI module
(`modules/anari/src/gltf.ts`), so those rotate the wrong way too, and the fix covers them.

### loaders.gl's baked coordinates

loaders.gl, `modules/scene/src/gltf/lib/extensions/KHR_texture_transform.ts`,
`makeTransformationMatrix()`, builds the same matrix:
`scratchRotationMatrix.set(cos, sin, 0, -sin, cos, 0, 0, 0, 1)`. It applies it with
`Vector3.transformByMatrix3`, also column-major. luma.gl cannot bind the coordinate sets it writes
(`TEXCOORD_2` and up), so this was checked in numbers. The check script loads both models with
`GLTFLoader` from source at its default options and compares every baked coordinate with the source
coordinate put through each matrix
([output](luma-texture-transform-rotation-check/output.txt)):

| Model, texture | Vertices | Baked against the README sample | Baked against the expected rotation |
| --- | ---: | ---: | ---: |
| TextureTransformTest, Rotation (22.5°) | 4 | 5.5e-8 | 0.765 |
| TextureTransformTest, All (0.3 rad with offset and scale) | 4 | 4.5e-8 | 0.887 |
| TextureTransformMultiTest, every rotated texture (18) | 1500 | 3.0e-8 | 0.568 |
| TextureTransformTest, the four without rotation | 16 | 0 | 0 |

The figures are the largest absolute difference in UV units. For example, the Rotation quad's UV
(1, 0) is baked to (0.9239, 0.3827), and the expected value is (0.9239, −0.3827). So loaders.gl's
baked coordinates would show the same reversed rotation if a renderer drew them. With the loaders.gl
fix below, the baked coordinates match the expected rotation to 6e-8 on every texture.

## Proposed fix

- luma.gl:
  [`patches/luma.gl/luma-texture-transform-rotation.patch`](../patches/luma.gl/luma-texture-transform-rotation.patch)
  (branch `qa/luma-texture-transform-rotation`, cut from master, 3 files, +8 −4). The rotation
  becomes `set(cos, -sin, 0, sin, cos, 0, 0, 0, 1)`, with a comment that cites #1563. Two unit tests
  had captured the old matrix, and their expected values change to the new one:
  `modules/engine/test/gltf/parsers/parse-pbr-material.spec.ts` ("configures runtime UV selectors and
  baked transforms") and `modules/engine/test/gltf/gltf/gltf-animator.spec.ts` ("updates
  texture-transform animation channels with delta matrices"). The old matrix reproduces their old
  expected values to six decimals, and the new values were computed the same way. The shaders do not
  change. `qa/luma-texture-transform-rotation-shared-mesh`
  ([patch](../patches/luma.gl/luma-texture-transform-rotation-shared-mesh.patch)) is the same commit
  on top of `qa/luma-webgpu-shared-mesh`, for the TextureTransformTest case only.
- loaders.gl:
  [`patches/loaders.gl/loaders-texture-transform-rotation.patch`](../patches/loaders.gl/loaders-texture-transform-rotation.patch)
  (branch `qa/loaders-texture-transform-rotation`, 1 file, +4 −2): the same sign change in
  `makeTransformationMatrix`. loaders.gl's tests for the extension
  (`modules/scene/test/gltf/lib/extensions/KHR_texture_transform.spec.ts`) use offsets and scales
  only, so none changes.

What else changes when the luma.gl fix lands: every case here that draws TextureTransformTest or
TextureTransformMultiTest with the extension left to luma.gl. Their committed images were made on
master and keep the reversed rotation.

- `deck-webgpu-depth-bias`, run again with this branch as `base` (a temporary copy of the case, not
  kept). Its images change in the rotation and combined panels (compared by eye): RMSE against the
  committed images 0.066 on WebGL, 0.069 (before) and 0.076 (after) on WebGPU. The case's own finding holds: before against after is 0 on WebGL as
  committed, and 0.137 on WebGPU against 0.141 committed. The after image still has no z-fighting.
- `luma-webgpu-shared-mesh-texture-transform-test` has the same scene as
  `luma-texture-transform-rotation` above, whose before is that case's after. The markers do not move.
- `luma-webgpu-msaa` and `deck-material-pipeline-parameters-depth-bias` were not run with the fix.
  They draw the same model, so the same two panels would change in both variants.
- CarConcept has one rotated transform, on a normal map tiled 30 times. Its cases were not run with
  this branch alone. [deck-scenegraph-texcoord-1.md](deck-scenegraph-texcoord-1.md) runs CarConcept
  with it as `base`.

## Not verified

- The libraries' unit tests, lint and type checks were not run. The two luma.gl test files were edited
  without running them.
- loaders.gl's baked coordinates were checked in numbers only, not drawn: luma.gl skips coordinate
  sets 2 and up.
- Animated rotations (`KHR_animation_pointer`, for example the Khronos `AnimationPointerUVs` model),
  lightmap transforms and the ANARI path were not rendered. They use the same function, so the
  direction they get from this fix is inferred.
- A non-uniform scale together with a rotation (neither test model has one).
- One machine: Chrome 158 headless, Apple M1 Max.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` (and `qa/luma-webgpu-shared-mesh` under
  TextureTransformTest), loaders.gl master `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from
  source; glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGL2 on ANGLE's Metal backend, WebGPU
  on the Metal adapter.
