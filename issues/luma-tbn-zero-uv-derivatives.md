# shaders: the derivative tangent frame is 0 / 0 when a normal map's texture coordinates do not vary

## Summary

Khronos `ClearCoatCarPaint` draws as a flat disc of one color in deck.gl's `ScenegraphLayer`, on
WebGL and WebGPU. The clearcoat is not the cause. The normal map is. With loaders.gl's default
options, loaders.gl bakes the model's `KHR_texture_transform` into a new `TEXCOORD_1`, and
`ScenegraphLayer` passes zero for that set, so the normal map's coordinates are the same on every
pixel. Those two pieces are known from [loaders-texture-transform.md](loaders-texture-transform.md),
and they explain why the paint's flake grain is missing. What makes the whole sphere flat is new and
is in luma.gl. Without a `TANGENT` attribute, the PBR shader builds the tangent from screen-space
derivatives of the normal map's coordinates and divides by their determinant. Constant coordinates
make that 0 / 0, so the normal is NaN, and every lighting term built on it comes out the same on
every pixel.

The bug hits any normal-mapped primitive whose normal-map coordinates do not vary over a pixel, with
or without clearcoat. One example is a normal or clearcoat normal map on `TEXCOORD_1` in
`ScenegraphLayer`, which the "UV 1" cells of `TextureTransformMultiTest` already show. Two more
examples are a normal-mapped primitive without `TEXCOORD_0` and collapsed UVs. Those two are read
from the source and not rendered.

## Reproduction

- Model: Khronos glTF-Sample-Assets `ClearCoatCarPaint`, file `glTF-Binary/ClearCoatCarPaint.glb`.
  It has one node and one primitive with `POSITION`, `NORMAL` and `TEXCOORD_0`, and no `TANGENT`.
  It has one material with base color factor (0.7, 0, 0), metallic 0.3 and roughness 0.4. The
  material's `normalTexture` is 128 × 128 noise with `scale` 0.2 and no `texCoord`, and it has
  `KHR_texture_transform` `scale` [3, 3]. The material has `KHR_materials_clearcoat` with
  `clearcoatFactor` 1, `clearcoatRoughnessFactor` 0 and no clearcoat textures. Both extensions are
  in `extensionsRequired`.
- View: deck.gl `ScenegraphLayer` with `_lighting: 'pbr'` and an `OrbitView` that looks at the
  sphere from +Z. The lights are this project's defaults, a white ambient light of intensity 1 and
  one white directional light of intensity 2. There is no environment. The loader options are this
  project's defaults, no worker and Draco decoder URLs, which leave `KHR_texture_transform` to
  loaders.gl.
- Backends: WebGL2 and WebGPU.
- Commands, in this project: `npm run qa -- --case luma-tbn-zero-uv-derivatives`, and the same
  command with the other cases named below.

## Actual

- The sphere draws as a flat dark red disc, sRGB (109, 32, 32) on every pixel of the sphere on
  both backends. See
  [WebGL, beside the Khronos screenshot](../results/luma-tbn-zero-uv-derivatives/webgl-reference-sheet.png)
  and [both backends](../results/luma-tbn-zero-uv-derivatives/backends-before-sheet.png). There is
  no diffuse falloff and no highlight. luma.gl logs no warning in the console.
- The case `-clearcoat-off` sets `clearcoatFactor` 0 through `materialProps`. The sphere is still a
  flat disc, so the clearcoat is not involved. See
  [the same with `clearcoatFactor` 0](../results/luma-tbn-zero-uv-derivatives-clearcoat-off/webgl-sheet.png).
  With the extension excluded from loaders.gl and the normal map then pointed at set 1 by hand with
  `normalUVSet: 1`, the disc is the same, pixel for pixel. With the normal map pointed back at set
  0 on the baked file with `normalUVSet: 0`, the sphere is lit. Those two were scratch cases and
  were not kept.
- The case `-compare-normal` points the normal map of CompareNormal at set 1. That model has no
  clearcoat and no texture transform. The right sphere is a flat disc. The left sphere has no
  normal map and is lit. See
  [CompareNormal, normal map pointed at set 1](../results/luma-tbn-zero-uv-derivatives-compare-normal/webgl-sheet.png).
- The case `-texture-transform-multi` renders the scene of
  `loaders-texture-transform-multi-excluded`. The model
  [TextureTransformMultiTest](../results/luma-tbn-zero-uv-derivatives-texture-transform-multi/webgl-sheet-crop.png)
  authors `TEXCOORD_1`. Its Normal / UV 1 cell is a flat mid gray, and its Clearcoat Normal / UV 1
  cell is a flat lighter tone, unlike the other cells of their rows.

## Expected

- The model should look like the Khronos screenshot,
  `ClearCoatCarPaint/screenshot/screenshot_large.jpg`, which is the right-hand panel of each
  reference sheet. In the Sample Viewer's street environment, the screenshot shows a red sphere with
  a fine, sparkling flake grain from the normal map, under a smooth clearcoat that shows sharp
  reflections of the street.
- At the least, the sphere should be lit. With the fix, it has diffuse falloff, the base layer's
  broad highlight and the clearcoat's sharp one, as the
  [sheet, WebGL](../results/luma-tbn-zero-uv-derivatives/webgl-reference-sheet.png) and
  [WebGPU](../results/luma-tbn-zero-uv-derivatives/webgpu-sheet.png) images show. The grain is
  still missing, because the normal map still samples a single texel. RMSE is the normalized
  root-mean-square error between two images. The RMSE of before against after is 0.0725 on WebGL
  and 0.0726 on WebGPU. It is 0.0679 and 0.0679 for `-clearcoat-off`, 0.0458 and 0.0458 for
  `-compare-normal`, and 0.0062 and 0.0062 for `-texture-transform-multi`, which is exactly the two
  cells above.
- With varying coordinates on the normal map, the grain appears in two cases.
  [`-excluded`](../results/luma-tbn-zero-uv-derivatives-excluded/webgl-reference-sheet.png) leaves
  the extension to luma.gl. The luma.gl fix changes nothing there, with RMSE 0 on both backends.
  [`-deck-texcoord-1`](../results/luma-tbn-zero-uv-derivatives-deck-texcoord-1/webgl-reference-sheet.png)
  uses luma.gl master in both variants, and its after variant runs on deck.gl
  `qa/deck-scenegraph-texcoord-1`, which passes `TEXCOORD_1`. Its RMSE against deck.gl master is
  0.0746 on WebGL and 0.0747 on WebGPU, and its after image matches `-excluded` to RMSE 0.00003.
  That is as close as `ScenegraphLayer` gets to the screenshot today. The rest of the difference is
  the street environment, the missing tone mapping and the clearcoat note below.

## Cause

The cause is in `getTBN()` in
`modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts`, and in the same function
in `pbr-material-wgsl.ts`. Without `HAS_TANGENTS`, the tangent is

```glsl
vec3 t = (tex_dy.t * pos_dx - tex_dx.t * pos_dy) / (tex_dx.s * tex_dy.t - tex_dy.s * tex_dx.t);
```

Here `tex_dx` and `tex_dy` are the screen-space derivatives of the normal map's coordinates. When
the coordinates are the same over the 2 × 2 pixel quad, both derivatives are zero. Then the
numerator and the denominator are zero, and `t` is NaN. The result of `normalize`, the bitangent and
the mapped normal that `getMappedNormal` builds with `tbn * ...` are NaN too, and so is every dot
product in the lighting. On this GPU, `clamp()` turns the NaN dot products into their lower bounds,
which is why the disc has one color rather than black or noise. That is inferred from the constant
color, not traced. Without a normal map, `getNormal` uses only `tbn[2]`, the interpolated normal, so
the shader computes a NaN tangent there and does not use it.

The two reasons why the coordinates are constant here are known, and
[loaders-texture-transform.md](loaders-texture-transform.md) describes them:

- By default, loaders.gl's `modules/scene/src/gltf/lib/extensions/KHR_texture_transform.ts` writes
  the transformed coordinates into `TEXCOORD_<n>`, with `n` one past the highest set in the file,
  here `TEXCOORD_1`. It points the normal texture at set 1. luma.gl binds sets 0 and 1, so luma.gl
  binds the map on set 1. `CarConcept` already has `TEXCOORD_1`, so its baked sets are 2 and up.
  luma.gl skips those with a warning instead, so nothing goes flat there.
- deck.gl's `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer-vertex.glsl.ts` and
  `scenegraph-layer.wgsl.ts` set `pbr_vUV1` to zero. `scenegraph-layer.ts` also builds every model
  with `useTangents: false`, so `ScenegraphLayer` always takes the derivative path above, even for
  models that provide `TANGENT`.

Zero determinants are not rare. A probe build on a scratch branch, since removed, discarded every
fragment with a zero determinant. It removed about 29,000 pixels of `CarConcept`, in the windshield,
the headlight strips and parts of the rims. Those materials have no normal map, so the shader does
not use the NaN tangent there and nothing is drawn wrong.

## Proposed fix

The patch is
[`patches/luma.gl/luma-tbn-zero-uv-derivatives.patch`](../patches/luma.gl/luma-tbn-zero-uv-derivatives.patch),
on branch `qa/luma-tbn-zero-uv-derivatives`. It changes 2 files, +16 −2. In both shader languages,
the fix computes the determinant first. When the determinant is zero, the fix uses the screen-space
x derivative of the position as the tangent instead of dividing. The Khronos glTF Sample Renderer
ends up with that tangent when the UV derivatives vanish, because `getNormalInfo` in its
`material_info.glsl` replaces them with (1, 0) and (0, 1). The Gram-Schmidt step that follows is
unchanged, and a pixel with a non-zero determinant runs the same arithmetic as before.

The renders below used temporary copies of the cases and left their committed results untouched.
Existing scenes, rendered again with master as before and this branch as after, gave these values:

| Scene (existing case) | WebGL RMSE | WebGPU RMSE |
| --- | --- | --- |
| DamagedHelmet (`luma-pbr-map-enabled-flags`) | 0 | 0.00005 |
| CompareNormal (`luma-pbr-map-enabled-flags-normal-map`) | 0 | 0 |
| TextureTransformMultiTest, baked (`loaders-texture-transform-multi`) | 0 | 0 |
| TextureTransformMultiTest, excluded (`loaders-texture-transform-multi-excluded`) | 0.0062 | 0.0062 |
| CarConcept (`luma-upload-changed-uniforms`) | 0.00006 | 0.0002 |
| TwoSidedPlane (`deck-wgsl-front-facing`) | 0 | 0 |
| AlphaBlendModeTest (`deck-material-pipeline-parameters`) | 0 | 0 |

The only change above noise is the two UV 1 cells of TextureTransformMultiTest, which this draft
keeps as `-texture-transform-multi`. CarConcept differs in 4 pixels on WebGL, within a dark 4 × 4
spot by the left side window. Each of those pixels is darker by 4 to 8 levels of 255. The probe
build shows a zero-determinant fragment at 3 of the 4. The fourth is not explained. The three
clearcoat controls, `-excluded`, `-clearcoat-test` and `-clearcoat-wicker`, are unchanged, with RMSE
0 on both backends.

Known limits:

- The fallback tangent is arbitrary, since constant coordinates carry no orientation. The choice
  shows with a strongly tilted texel. On `-compare-normal`, the right sphere's highlight sits higher
  than the left one's, and faint vertical bands follow the triangles, because the screen-space
  position derivative is constant per triangle. Dropping the normal-map perturbation when the
  determinant is zero, by using `tbn[2]`, would avoid the bands, but would differ from the Khronos
  renderer.
- The fix catches only an exact zero. The Khronos renderer replaces each UV derivative whose length
  is at most 0.01, which also changes pixels with slowly varying coordinates. The fix does not adopt
  that threshold, so that no well-defined pixel changes. A tiny non-zero determinant still divides.
- The fix does not give ClearCoatCarPaint its grain. That needs the normal map on varying
  coordinates. One way is deck.gl passing `TEXCOORD_1`, which `qa/deck-scenegraph-texcoord-1` does,
  as shown above. The other way is leaving the extension to luma.gl, which is an open question in
  [loaders-texture-transform.md](loaders-texture-transform.md). Either fix alone draws this model
  right. This fix is for coordinates that really are constant.

## Clearcoat in general

Two more Khronos clearcoat models draw plausibly under the same lights and the same before and
after:

- [ClearCoatTest](../results/luma-tbn-zero-uv-derivatives-clearcoat-test/webgl-reference-sheet.png),
  in `-clearcoat-test`, provides `TANGENT`, which `ScenegraphLayer` does not use. It has every
  texture on `TEXCOORD_0` and no transform. Every panel is lit, the coated column carries clearcoat
  highlights, and the partial-coating bands, roughness stripes and coat normal map show.
- [ClearcoatWicker](../results/luma-tbn-zero-uv-derivatives-clearcoat-wicker/webgl-reference-sheet.png),
  in `-clearcoat-wicker`, has base, ORM, normal and clearcoat normal maps on `TEXCOORD_0`, no
  tangents and no transform. It shows the weave in relief under a wrinkled clear coat.

So the flat disc comes from this model's texture transform on a file with only `TEXCOORD_0`, not
from clearcoat. `CarConcept` uses clearcoat and the same extension, and it does not go flat because
luma.gl skips its baked sets instead of binding them.

Something else showed up on the way, and it is not part of this fix. `getClearcoatNormal()` in
`pbr-material-glsl.ts` and `pbr-material-wgsl.ts` returns the base layer's mapped normal when there
is no `clearcoatNormalTexture`. The extension says "If `clearcoatNormalTexture` is not given, no
normal mapping is applied to the clear coat layer, even if normal mapping is applied to the base
material." On ClearCoatCarPaint with real coordinates, in `-excluded`, the base layer's grain breaks
up the coat's sharp highlight. With `normalScale` 0, the sharp highlight is there, in a scratch
case. A fix for this would return the interpolated normal, `tbn[2]`, there. That fix was not
written or rendered here. The shader also reads the clearcoat normal map with a fixed scale of 1
instead of its `scale`. No model here sets one.

## Not verified

- The NaN itself was inferred from the 0 / 0 in the source, the constant color and the fix's
  effect. No shader value was read back.
- A normal-mapped primitive without `TEXCOORD_0` and collapsed UVs on a normal-mapped material were
  read from the source, not rendered. In the source, `pbr_vUV0` is zero without `HAS_UV`.
- luma.gl alone, with its own glTF models and without deck.gl, was not rendered. Whether luma.gl's
  own vertex path fills `TEXCOORD_1` was not checked, so whether ClearCoatCarPaint goes flat there
  is unknown.
- luma.gl's own tests were not run, because the clone here has no test data. Both shader languages
  compile and draw in the renders above.
- The fourth changed CarConcept pixel was not explained. The text under the table describes it.
- Other GPUs were not tested, only an Apple M1 Max. Another GPU may turn the NaN into black or
  noise instead of a flat color.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` ran from source. `-deck-texcoord-1` also uses
  `qa/deck-scenegraph-texcoord-1` at `3f4f16b`. The models come from glTF-Sample-Assets
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 ran headless on macOS on an Apple M1 Max. WebGL2 ran on ANGLE's Metal
  backend, and WebGPU ran on the Metal adapter.
