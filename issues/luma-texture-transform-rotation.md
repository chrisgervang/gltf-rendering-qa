# gltf: KHR_texture_transform rotation is applied in the opposite direction

## Summary

luma.gl builds the `KHR_texture_transform` rotation from the GLSL sample in the extension's README,
and that sample has its two sine terms swapped. The error has been open since 2019 as
[KhronosGroup/glTF#1563](https://github.com/KhronosGroup/glTF/issues/1563). The extension's own
text and example, the Khronos sample viewer, three.js and both Khronos test models turn the UVs the
other way. So luma.gl turns every rotated texture the wrong way, on WebGL and WebGPU alike. In
TextureTransformTest the rotation arrow points at the red "opposite direction" marker. In
TextureTransformMultiTest the transformed tiles show a stroke instead of a check mark. The uniform
upload, the shaders and the order of offset, rotation and scale are right, so offsets and scales
already match. The fix swaps the signs of the two sines. loaders.gl's baker uses the same matrix and
is wrong in the same way. That was checked in numbers, not rendered. The loaders.gl fix is the same
one-line change, on its own branch.

## Reproduction

- Models: Khronos glTF-Sample-Assets `TextureTransformTest` at `glTF/TextureTransformTest.gltf` and
  `TextureTransformMultiTest` at `glTF-Binary/TextureTransformMultiTest.glb`.
- Loader options: `{gltf: {excludeExtensions: ['KHR_texture_transform']}}`, which leaves the
  extension to luma.gl. With loaders.gl's defaults the transform is baked into coordinate sets that
  luma.gl skips. See [loaders-texture-transform.md](loaders-texture-transform.md).
- View: deck.gl `ScenegraphLayer` with one instance at the origin, an `OrbitView` looking at the
  front of the model, and PBR lighting with a uniform gray environment. The case files hold the
  camera and lights.
- Backends: WebGL2 and WebGPU.
- TextureTransformTest draws its marker meshes from several nodes. On WebGPU master, luma.gl draws
  only the last node's copy of each marker. See
  [luma-webgpu-shared-mesh.md](luma-webgpu-shared-mesh.md). The TextureTransformTest case therefore
  runs on top of `qa/luma-webgpu-shared-mesh`. Its before is that branch. Its after is that branch
  plus this fix, which is branch `qa/luma-texture-transform-rotation-shared-mesh`. The
  TextureTransformMultiTest case runs on master.
- Commands, in this project:
  `npm run qa -- --case luma-texture-transform-rotation --case luma-texture-transform-rotation-multi`.
  The loaders.gl check is
  `node issues/luma-texture-transform-rotation-check/baked-uv-check.mjs`. Its output is in
  [luma-texture-transform-rotation-check/output.txt](luma-texture-transform-rotation-check/output.txt).

## Actual

- [TextureTransformTest, WebGL](../results/luma-texture-transform-rotation/webgl-before.png) and
  [WebGPU](../results/luma-texture-transform-rotation/webgpu-before.png). In the bottom-left panel,
  which shows rotation, the arrow points at the red marker. The model's README describes that marker
  as "the rotation was applied in the opposite direction". In the bottom-right panel, which combines
  offset, rotation and scale, the arrow misses the green marker. The offset row and the scale panel
  are right.
- [TextureTransformMultiTest, WebGL](../results/luma-texture-transform-rotation-multi/webgl-before.png)
  and [WebGPU](../results/luma-texture-transform-rotation-multi/webgpu-before.png). Every tile in the
  "UV 0" column shows a diagonal stroke instead of a check mark. That column combines offset, a 90
  degree rotation and scale. The model's README says that an X or another wrong shape means the
  transform math is wrong. The "UV 1" column is blank for a separate reason, which
  [deck-scenegraph-texcoord-1.md](deck-scenegraph-texcoord-1.md) describes.

## Expected

Each model should match its Khronos screenshot. Each sheet below shows before, after the fix, and
the screenshot, in the order before | after | screenshot:

- TextureTransformTest, [WebGL](../results/luma-texture-transform-rotation/webgl-reference-sheet.png)
  and [WebGPU](../results/luma-texture-transform-rotation/webgpu-reference-sheet.png). Both arrows
  point at their green markers. RMSE is the normalized root-mean-square error between two images.
  RMSE before against after is 0.0912 on each backend. Crop measurements show the offset row and the
  scale panel unchanged, with RMSE 0 on both backends. The rotation panel changes by 0.247, and the
  combined panel changes by 0.166.
- TextureTransformMultiTest,
  [WebGL](../results/luma-texture-transform-rotation-multi/webgl-reference-sheet.png) and
  [WebGPU](../results/luma-texture-transform-rotation-multi/webgpu-reference-sheet.png). Every
  "UV 0" tile shows a check mark, like the untransformed "Sample" column beside it. RMSE is 0.0856
  on WebGL and 0.0859 on WebGPU.

WebGL and WebGPU agree before and after the fix. For
[TextureTransformTest](../results/luma-texture-transform-rotation/backends-after-sheet.png),
`rmseBackends` is 0.0066 before and 0.0067 after. For
[TextureTransformMultiTest](../results/luma-texture-transform-rotation-multi/backends-after-sheet.png),
it is 0.0233 before and 0.0234 after.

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
u' = cos·u − sin·v, v' = sin·u + cos·v. That matrix is the README's GLSL sample
`mat3(cos, sin, 0, -sin, cos, 0, 0, 0, 1)`, copied exactly. The sample is also column-major. The
sample is what is wrong, for these reasons:

- The extension's text defines `rotation` as a counter-clockwise turn of the UVs about the origin,
  the same as turning the image clockwise. Its example JSON sets `offset [0, 1]`, `rotation` π/2 and
  `scale [0.5, 0.5]`. The text says that this example shows the lower-left quadrant of the image
  turned 90° clockwise. With the sample's matrix the surface's UVs map to
  u' = −0.5·v in [−0.5, 0] and v' = 1 + 0.5·u in [1, 1.5], outside the image. With the other sign,
  u' = 0.5·v in [0, 0.5] and v' = 1 − 0.5·u in [0.5, 1]. That range is the lower-left quadrant, with
  its left edge along the top of the surface, which is the image turned 90° clockwise. glTF's V axis
  points down, so a counter-clockwise turn in UV space is u' = cos·u + sin·v, v' = −sin·u + cos·v.
- TextureTransformTest places its three markers where the arrow's tip lands. The positions give the
  answer in numbers. The tip is at UV (0.778, 0.778) in the arrow texture, which is where the
  yellow "not applied" marker sits. The green marker is at (0.421, 1.016), which is where the tip
  ends up when the texture is sampled through u' = cos·u + sin·v, v' = −sin·u + cos·v at 22.5°. The
  red marker is at (1.016, 0.421), which is where the tip ends up through luma.gl's matrix. Marker
  positions are the node translations relative to the 1 × 1 quad.
- The Khronos sample viewer is KhronosGroup/glTF-Sample-Renderer. Its `updateTextureTransforms` in
  `source/gltf/material.js` builds `jsToGl([c, -s, 0, s, c, 0, 0, 0, 1])`, a column-major gl-matrix
  array. That array gives u' = cos·u + sin·v. The viewer multiplies translation · rotation · scale,
  as the extension does. three.js turns the same way in `Matrix3.setUvTransform`, which `GLTFLoader`
  uses through `texture.rotation`. three.js applies the scale after the rotation. That order differs
  from the extension only for a non-uniform scale combined with a rotation. Neither model has that
  combination.
- [KhronosGroup/glTF#1563](https://github.com/KhronosGroup/glTF/issues/1563), titled
  "KHR_texture_transform has the wrong rotation matrix", reports this same sample. A spec editor
  confirmed it on 2026-11-09, writing that the overview "shows a negative sign in the wrong location
  in the matrix". The wording fix, [KhronosGroup/glTF#1624](https://github.com/KhronosGroup/glTF/pull/1624),
  has been open since 2019. According to that thread, Babylon.js, three.js, CesiumJS and Blender
  agree with the test model, not with the sample.

These causes were checked and ruled out:

- Upload. luma.gl writes the nine numbers column by column and pads each column of a `mat3x3` to
  four floats. It does this under both `std140` on WebGL and WGSL uniform layout on WebGPU. The code
  is `_writeLeafValue` in `modules/core/src/api/portable/shader-block-writer.ts`, with the stride
  from `getMatrixColumnStride` in `modules/shaders/src/types/shader-block-layout.ts`. Both backends
  get the same matrix, which is why both are wrong the same way. A transposed upload would also move
  the offset into the third row and lose it, but the offset row is right.
- Shader. `getMaterialUV` computes `uvTransform * vec3(uv, 1.0)` in both
  `modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts` and `pbr-material-wgsl.ts`.
- Order. luma.gl multiplies translation · rotation · scale, as the extension does.
- V flip. luma.gl uploads textures as decoded and uses UVs as authored. The untransformed "Sample"
  column and the V offset panel are right. A flip would reverse the V offset as well as the
  rotation.

The same function also supplies the matrices for `KHR_animation_pointer` animation, through
`getTextureTransformDeltaMatrix` in `modules/engine/src/animation/property-animation-binding.ts`.
It also supplies lightmap transforms in `modules/engine/src/gltf/gltf/gltf-lightmap.ts` and the
ANARI module in `modules/anari/src/gltf.ts`. Those paths rotate the wrong way too, and the fix
covers them.

### loaders.gl's baked coordinates

loaders.gl, `modules/scene/src/gltf/lib/extensions/KHR_texture_transform.ts`,
`makeTransformationMatrix()`, builds the same matrix:
`scratchRotationMatrix.set(cos, sin, 0, -sin, cos, 0, 0, 0, 1)`. It applies the matrix with
`Vector3.transformByMatrix3`, which is also column-major. luma.gl cannot bind the coordinate sets
that loaders.gl writes, which are `TEXCOORD_2` and up. So this was checked in numbers. The check
script loads both models with `GLTFLoader` from source at its default options. It compares every
baked coordinate with the source coordinate put through each matrix. These figures come from its
[output](luma-texture-transform-rotation-check/output.txt):

| Model, texture | Vertices | Baked against the README sample | Baked against the expected rotation |
| --- | ---: | ---: | ---: |
| TextureTransformTest, Rotation (22.5°) | 4 | 5.5e-8 | 0.765 |
| TextureTransformTest, All (0.3 rad with offset and scale) | 4 | 4.5e-8 | 0.887 |
| TextureTransformMultiTest, every rotated texture (18) | 1500 | 3.0e-8 | 0.568 |
| TextureTransformTest, the four without rotation | 16 | 0 | 0 |

The figures are the largest absolute difference in UV units. For example, loaders.gl bakes the
Rotation quad's UV (1, 0) to (0.9239, 0.3827). The expected value is (0.9239, −0.3827). So
loaders.gl's baked coordinates would show the same reversed rotation if a renderer drew them. With
the loaders.gl fix below, the baked coordinates match the expected rotation to 6e-8 on every
texture.

## Proposed fix

- luma.gl:
  [`patches/luma.gl/luma-texture-transform-rotation.patch`](../patches/luma.gl/luma-texture-transform-rotation.patch).
  The patch is on branch `qa/luma-texture-transform-rotation`, cut from master, and changes 3 files,
  +8 −4. The fix changes the rotation to `set(cos, -sin, 0, sin, cos, 0, 0, 0, 1)` and adds a
  comment that cites #1563. Two unit tests had captured the old matrix. The patch changes their
  expected values to the new matrix. The first test is "configures runtime UV selectors and baked
  transforms" in `modules/engine/test/gltf/parsers/parse-pbr-material.spec.ts`. The second is
  "updates texture-transform animation channels with delta matrices" in
  `modules/engine/test/gltf/gltf/gltf-animator.spec.ts`. The old matrix reproduces their old
  expected values to six decimals. The new values were computed the same way. The shaders do not
  change. `qa/luma-texture-transform-rotation-shared-mesh` is the same commit on top of
  `qa/luma-webgpu-shared-mesh`, for the TextureTransformTest case only. That branch has its own
  [patch](../patches/luma.gl/luma-texture-transform-rotation-shared-mesh.patch).
- loaders.gl:
  [`patches/loaders.gl/loaders-texture-transform-rotation.patch`](../patches/loaders.gl/loaders-texture-transform-rotation.patch).
  The patch is on branch `qa/loaders-texture-transform-rotation` and changes 1 file, +4 −2. The fix
  is the same sign change in `makeTransformationMatrix`. loaders.gl's tests for the extension, in
  `modules/scene/test/gltf/lib/extensions/KHR_texture_transform.spec.ts`, use offsets and scales
  only. None of them changes.

When the luma.gl fix lands, it also changes every case here that draws TextureTransformTest or
TextureTransformMultiTest with the extension left to luma.gl. The committed images of those cases
come from master and keep the reversed rotation.

- `deck-webgpu-depth-bias` was run again with this branch as `base`, from a temporary copy of the
  case that was not kept. Its images change in the rotation and combined panels, compared by eye.
  RMSE against the committed images is 0.066 on WebGL. On WebGPU it is 0.069 for before and 0.076
  for after. The case's own finding holds. Before against after is 0 on WebGL, as committed. On
  WebGPU it is 0.137, against 0.141 committed. The after image still has no z-fighting.
- `luma-webgpu-shared-mesh-texture-transform-test` has the same scene as
  `luma-texture-transform-rotation` above, whose before is that case's after. The markers do not move.
- `luma-webgpu-msaa` and `deck-material-pipeline-parameters-depth-bias` were not run with the fix.
  They draw the same model, so the same two panels would change in both variants.
- CarConcept has one rotated transform, on a normal map tiled 30 times. Its cases were not run with
  this branch alone. [deck-scenegraph-texcoord-1.md](deck-scenegraph-texcoord-1.md) runs CarConcept
  with this branch as `base`.

## Not verified

- The libraries' unit tests, lint and type checks were not run. The two luma.gl test files were
  edited without running them.
- loaders.gl's baked coordinates were checked in numbers only, not drawn, because luma.gl skips
  coordinate sets 2 and up.
- Animated rotations, lightmap transforms and the ANARI path were not rendered. Animated rotations
  use `KHR_animation_pointer`, as in the Khronos `AnimationPointerUVs` model. All three use the same
  function, so the direction they get from this fix is inferred.
- A non-uniform scale together with a rotation was not verified. Neither test model has one.
- The runs used one machine, with Chrome 158 headless on an Apple M1 Max.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source. The TextureTransformTest case used
  `qa/luma-webgpu-shared-mesh` for luma.gl. The models come from glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37, headless, on macOS on an Apple M1 Max. WebGL2 runs on ANGLE's Metal
  backend, and WebGPU runs on the Metal adapter.
