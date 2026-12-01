# shaders: the derivative tangent frame is 0 / 0 when a normal map's texture coordinates do not vary

## Summary

Khronos `ClearCoatCarPaint` draws as a flat disc of one colour in deck.gl's `ScenegraphLayer`, on
WebGL and WebGPU. The clearcoat is not the cause; the normal map is. With loaders.gl's default
options its `KHR_texture_transform` is baked into a new `TEXCOORD_1`, and `ScenegraphLayer` passes
zero for that set, so the normal map's coordinates are the same on every pixel. Those two pieces are
known ([loaders-texture-transform.md](loaders-texture-transform.md)) and explain why the paint's
flake grain is missing. What makes the whole sphere flat is new and in luma.gl: without a `TANGENT`
attribute the PBR shader builds the tangent from screen-space derivatives of the normal map's
coordinates and divides by their determinant. Constant coordinates make that 0 / 0, the normal is
NaN, and every lighting term built on it comes out the same on every pixel.

Any normal-mapped primitive whose normal-map coordinates do not vary over a pixel is hit, with or
without clearcoat: a normal or clearcoat normal map on `TEXCOORD_1` in `ScenegraphLayer` (the
"UV 1" cells of `TextureTransformMultiTest` already show it), and, read from the source but not
rendered, a normal-mapped primitive without `TEXCOORD_0`, or collapsed UVs.

## Reproduction

- Model: Khronos glTF-Sample-Assets `ClearCoatCarPaint` (`glTF-Binary/ClearCoatCarPaint.glb`).
  One node, one primitive with `POSITION`, `NORMAL` and `TEXCOORD_0`, no `TANGENT`. One material:
  base colour factor (0.7, 0, 0), metallic 0.3, roughness 0.4; `normalTexture` (128 × 128 noise,
  `scale` 0.2, no `texCoord`) with `KHR_texture_transform` `scale` [3, 3];
  `KHR_materials_clearcoat` with `clearcoatFactor` 1, `clearcoatRoughnessFactor` 0 and no
  clearcoat textures. Both extensions are in `extensionsRequired`.
- View: deck.gl `ScenegraphLayer` with `_lighting: 'pbr'`, `OrbitView` looking at the sphere from
  +Z, this project's default lights (white ambient of intensity 1, one white directional light of
  intensity 2), no environment. Loader options: this project's defaults (no worker, Draco decoder
  URLs), which leave `KHR_texture_transform` to loaders.gl.
- Backends: WebGL2 and WebGPU.
- Commands, in this project: `npm run qa -- --case luma-tbn-zero-uv-derivatives` (and the other
  cases named below).

## Actual

- [WebGL, beside the Khronos screenshot](../results/luma-tbn-zero-uv-derivatives/webgl-reference-sheet.png),
  [both backends](../results/luma-tbn-zero-uv-derivatives/backends-before-sheet.png): a flat dark
  red disc, sRGB (109, 32, 32) on every pixel of the sphere on both backends. No diffuse falloff, no
  highlight. No luma.gl warning in the console.
- [The same with `clearcoatFactor` 0](../results/luma-tbn-zero-uv-derivatives-clearcoat-off/webgl-sheet.png)
  (`-clearcoat-off`, set through `materialProps`): still a flat disc, so the clearcoat is not
  involved. With the extension excluded from loaders.gl and the normal map then pointed at set 1
  by hand (`normalUVSet: 1`), the disc is the same, pixel for pixel; pointed back at set 0 on the
  baked file (`normalUVSet: 0`), the sphere is lit (scratch cases, not kept).
- [CompareNormal, normal map pointed at set 1](../results/luma-tbn-zero-uv-derivatives-compare-normal/webgl-sheet.png)
  (`-compare-normal`): no clearcoat and no texture transform; the right sphere is a flat disc, the
  left one (no normal map) is lit.
- [TextureTransformMultiTest](../results/luma-tbn-zero-uv-derivatives-texture-transform-multi/webgl-sheet-crop.png)
  (`-texture-transform-multi`, the scene of `loaders-texture-transform-multi-excluded`): the
  model authors `TEXCOORD_1`; its Normal / UV 1 cell is a flat mid grey and its Clearcoat Normal /
  UV 1 cell a flat lighter tone, unlike the other cells of their rows.

## Expected

- What the model should look like: the Khronos screenshot
  (`ClearCoatCarPaint/screenshot/screenshot_large.jpg`, the right-hand panel of each reference
  sheet), in the Sample Viewer's street environment: a red sphere with a fine, sparkling flake grain
  from the normal map, under a smooth clearcoat that shows sharp reflections of the street.
- At least: a lit sphere. With the fix
  ([sheet, WebGL](../results/luma-tbn-zero-uv-derivatives/webgl-reference-sheet.png),
  [WebGPU](../results/luma-tbn-zero-uv-derivatives/webgpu-sheet.png)) it has diffuse falloff, the
  base layer's broad highlight and the clearcoat's sharp one. The grain is still missing, because
  the normal map still samples a single texel. RMSE before against after: 0.0725 (WebGL),
  0.0726 (WebGPU); `-clearcoat-off` 0.0679 and 0.0679; `-compare-normal` 0.0458 and 0.0458;
  `-texture-transform-multi` 0.0062 and 0.0062, exactly the two cells above.
- With varying coordinates on the normal map the grain appears:
  [`-excluded`](../results/luma-tbn-zero-uv-derivatives-excluded/webgl-reference-sheet.png)
  (extension left to luma.gl; the luma.gl fix changes nothing there, RMSE 0 on both backends) and
  [`-deck-texcoord-1`](../results/luma-tbn-zero-uv-derivatives-deck-texcoord-1/webgl-reference-sheet.png)
  (luma.gl master in both variants, after on deck.gl `qa/deck-scenegraph-texcoord-1`, which passes
  `TEXCOORD_1`; RMSE against deck.gl master 0.0746 (WebGL) and 0.0747 (WebGPU); its after image
  matches `-excluded` to RMSE 0.00003). That is as close as `ScenegraphLayer` gets to the
  screenshot today; the rest of the difference is the street environment, the missing tone mapping
  and the clearcoat note below.

## Cause

`modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts`, `getTBN()`, and the same
function in `pbr-material-wgsl.ts`. Without `HAS_TANGENTS` the tangent is

```glsl
vec3 t = (tex_dy.t * pos_dx - tex_dx.t * pos_dy) / (tex_dx.s * tex_dy.t - tex_dy.s * tex_dx.t);
```

with `tex_dx`, `tex_dy` the screen-space derivatives of the normal map's coordinates. When the
coordinates are the same over the 2 × 2 pixel quad both derivatives are zero, so numerator and
denominator are zero and `t` is NaN; `normalize`, the bitangent and the mapped normal
(`getMappedNormal`, `tbn * ...`) are NaN too, and so is every dot product in the lighting. On this
GPU `clamp()` turns the NaN dot products into their lower bounds, which is why the disc has one
colour rather than black or noise (inferred from the constant colour, not traced). Without a normal
map `getNormal` uses only `tbn[2]`, the interpolated normal, so a NaN tangent there is computed and
unused.

Why the coordinates are constant here (both known, [loaders-texture-transform.md](loaders-texture-transform.md)):

- loaders.gl, `modules/scene/src/gltf/lib/extensions/KHR_texture_transform.ts`: by default it
  writes the transformed coordinates into `TEXCOORD_<n>` with `n` one past the highest set in the
  file, here `TEXCOORD_1`, and points the normal texture at set 1. luma.gl binds sets 0 and 1, so
  the map is bound on set 1 (for `CarConcept`, which already has `TEXCOORD_1`, the baked sets are 2
  and up and luma.gl skips them with a warning instead, so nothing goes flat there).
- deck.gl, `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer-vertex.glsl.ts` and
  `scenegraph-layer.wgsl.ts`: `pbr_vUV1` is set to zero. `scenegraph-layer.ts` also builds every
  model with `useTangents: false`, so the derivative path above is always the one taken in
  `ScenegraphLayer`, even for models that provide `TANGENT`.

Zero determinants are not rare. A probe build that discarded every fragment with a zero determinant
removed about 29,000 pixels of `CarConcept` (the windshield, headlight strips, parts of the rims);
those materials have no normal map, so the NaN tangent is unused there and nothing is drawn wrong
(scratch branch, removed).

## Proposed fix

[`patches/luma.gl/luma-tbn-zero-uv-derivatives.patch`](../patches/luma.gl/luma-tbn-zero-uv-derivatives.patch)
(branch `qa/luma-tbn-zero-uv-derivatives`, 2 files, +16 −2): in both shader languages, compute the
determinant first; when it is zero, use the screen-space x derivative of the position as the
tangent instead of dividing. That is the tangent the Khronos glTF Sample Renderer ends up with when
the UV derivatives vanish (`getNormalInfo` in its `material_info.glsl` replaces them with (1, 0) and
(0, 1)). The Gram-Schmidt step that follows is unchanged, and a pixel with a non-zero determinant
runs the same arithmetic as before.

Existing scenes re-rendered with master as before and this branch as after (temporary copies of
the cases; their committed results untouched):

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
spot by the left side window, each darker by 4 to 8 levels of 255; the probe build shows a
zero-determinant fragment at 3 of the 4. The fourth is not explained. The three clearcoat controls
(`-excluded`, `-clearcoat-test`, `-clearcoat-wicker`) are unchanged (RMSE 0 on both backends).

Known limits:

- The fallback tangent is arbitrary, since constant coordinates carry no orientation. With a
  strongly tilted texel it shows: on `-compare-normal` the right sphere's highlight sits higher than
  the left one's and faint vertical bands follow the triangles, because the screen-space position
  derivative is constant per triangle. Dropping the normal-map perturbation when the determinant is
  zero (use `tbn[2]`) would avoid the bands, but would differ from the Khronos renderer.
- Only exact zero is caught. The Khronos renderer replaces each UV derivative whose length is at
  most 0.01, which also changes pixels with slowly varying coordinates; that threshold was not
  adopted, so that no well-defined pixel changes. A tiny non-zero determinant still divides.
- It does not give ClearCoatCarPaint its grain. That needs the normal map on varying coordinates:
  deck.gl passing `TEXCOORD_1` (`qa/deck-scenegraph-texcoord-1`, shown above), or the extension
  left to luma.gl (see the open question in [loaders-texture-transform.md](loaders-texture-transform.md)).
  Either fix alone draws this model right; this fix is for coordinates that really are constant.

## Clearcoat in general

Two more Khronos clearcoat models draw plausibly under the same lights and the same before and
after:

- [ClearCoatTest](../results/luma-tbn-zero-uv-derivatives-clearcoat-test/webgl-reference-sheet.png)
  (`-clearcoat-test`; `TANGENT` provided but unused by `ScenegraphLayer`, every texture on
  `TEXCOORD_0`, no transform): every panel is lit, the coated column carries clearcoat
  highlights, and the partial-coating bands, roughness stripes and coat normal map show.
- [ClearcoatWicker](../results/luma-tbn-zero-uv-derivatives-clearcoat-wicker/webgl-reference-sheet.png)
  (`-clearcoat-wicker`; base, ORM, normal and clearcoat normal maps on `TEXCOORD_0`, no tangents,
  no transform): the weave in relief under a wrinkled clear coat.

So the flat disc is this model's texture transform on a file with only `TEXCOORD_0`, not clearcoat.
`CarConcept` uses clearcoat and the same extension and does not go flat because its baked sets are
skipped, not bound.

Seen on the way, not part of this fix: `getClearcoatNormal()` (`pbr-material-glsl.ts`,
`pbr-material-wgsl.ts`) returns the base layer's mapped normal when there is no
`clearcoatNormalTexture`. The extension says "If `clearcoatNormalTexture` is not given, no normal
mapping is applied to the clear coat layer, even if normal mapping is applied to the base
material." On ClearCoatCarPaint with real coordinates (`-excluded`) the coat's sharp highlight is
broken up into the base layer's grain; with `normalScale` 0 the sharp highlight is there (scratch
case). The fix would return the interpolated normal (`tbn[2]`) there; not written or rendered here.
The clearcoat normal map is also read with a fixed scale of 1 instead of its `scale`; no model
here sets one.

## Not verified

- The NaN itself: inferred from the 0 / 0 in the source, the constant colour and the fix's effect;
  no shader value was read back.
- A normal-mapped primitive without `TEXCOORD_0`, and collapsed UVs on a normal-mapped material:
  read from the source (`pbr_vUV0` is zero without `HAS_UV`), not rendered.
- luma.gl alone (its own glTF models, without deck.gl): not rendered. Whether luma.gl's own
  vertex path fills `TEXCOORD_1` was not checked, so whether ClearCoatCarPaint goes flat there is
  unknown.
- luma.gl's own tests were not run (the clone here has no test data); both shader languages
  compile and draw in the renders above.
- The fourth changed CarConcept pixel (see the table).
- Other GPUs: only an Apple M1 Max. Another GPU may turn the NaN into black or noise instead of a
  flat colour.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c` (and `qa/deck-scenegraph-texcoord-1` at `3f4f16b`
  for `-deck-texcoord-1`), loaders.gl master `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from
  source; glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max: WebGL2 on ANGLE's Metal backend, WebGPU
  on the Metal adapter.
