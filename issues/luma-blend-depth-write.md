# gltf: BLEND materials keep depth writes on, and nothing draws them after opaque ones

## Summary

luma.gl's glTF parser turns depth writes off for `KHR_materials_transmission` materials and for
`KHR_materials_variants` mappings of `BLEND` materials. A plain `alphaMode: "BLEND"` material keeps
`depthWriteEnabled: true`. The Khronos sample renderer and three.js both turn depth writes off for
`BLEND`. Both also draw blended primitives after opaque ones, sorted back to front. deck.gl's
`ScenegraphLayer` draws in scene order, and neither library has a blended-last order.

On Khronos AlphaBlendModeTest the draw order decides the result, not the depth writes. With
blended primitives drawn last, depth writes on or off give the same image on both backends. That
image matches the Khronos screenshot. In scene order, turning depth writes off makes the test model
worse on both backends. The "Blend" indicator becomes right, but the whole "Blend" panel disappears
under the wall drawn after it. A patch exists on branch `qa/luma-blend-depth-write` and adds 3
lines. It should not land before blended primitives are drawn last. Through deck.gl master the
patch changes nothing, because deck.gl overwrites the setting on both backends, as section 2A of
the tracker describes.

## Reproduction

The model is Khronos `AlphaBlendModeTest` as a glb file, seen from the front. A `ScenegraphLayer`
draws it in an `OrbitView` with Y up. The cases compare luma.gl master against
`qa/luma-blend-depth-write`. In scene order the layer first draws the green arrows. Next it draws
the `MatBlend` decal, an alpha-0 red X over the "Blend" label, and the `MatOpaque` decal, the green
check marks behind the X. Then it draws the three cutoff panels, the "Blend" panel with `MatBlend`,
the "Opaque" panel, and last the bed with the wall.

1. Run through deck.gl master on both backends with
   `npm run qa -- --case luma-blend-depth-write`.
2. Run with deck.gl's parameter branches under both variants, so that the material's depth writes
   reach the GPU. On WebGL the branch is `qa/deck-material-pipeline-parameters` and the command is
   `npm run qa -- --case luma-blend-depth-write-webgl`. On WebGPU the branch is
   `qa/deck-webgpu-model-depth-state` and the case is `luma-blend-depth-write-webgpu`.
3. Run as in step 2, with the two `MatBlend` models drawn after everything else. The cases are
   `luma-blend-depth-write-webgl-blended-last` and `luma-blend-depth-write-webgpu-blended-last`.
   They stand in for a blended-last order with two layers of the model at the same place. The
   first layer draws everything but `MatBlend`, and the second draws only `MatBlend`. Each layer
   hides the other models with `depthCompare: 'never'`.
4. Run as in step 3, with a second copy of the model moved 0.55 right and 0.25 back. The `MatBlend`
   models of the second copy are drawn after those of the first. This gives two overlapping blended
   panels with the farther one drawn last, which is how an unsorted blended list draws them when
   scene order puts the farther one later. The cases are
   `luma-blend-depth-write-webgl-blended-last-overlap` and `-webgpu-blended-last-overlap`.

## Actual

On luma.gl master, `modelsAtCreation` in each `result.json` reads `depthWriteEnabled: true` for all
nine models, the two `MatBlend` ones included. luma.gl logs "glTF BLEND alphaMode might not work
well because it requires mesh sorting".

In scene order, as in step 2, the X writes depth and hides the check drawn after it. The result is
a gray square next to "Blend". The panel hides the wall drawn after it, so its transparent top
shows the page background instead of the wall. The captures are
`../results/luma-blend-depth-write-webgl/webgl-before-crop.png` and
`../results/luma-blend-depth-write-webgpu/webgpu-before-crop.png`.

## Expected

The section "Alpha Coverage" of the glTF 2.0 specification, `specification/2.0/Specification.adoc`
at KhronosGroup/glTF `d6a5201`, says that a `BLEND` material is composited over the background
with the "over" operator. Its implementation note for real-time rasterizers leaves depth writes and
sorting open. It says "Whether a depth value is written or whether to sort is up to the
implementation". It suggests discarding pixels of zero or near-zero alpha to avoid sorting
problems.

This is what the two reference implementations do in their source at the commits given:

- Khronos glTF-Sample-Renderer `bcc5296` is the renderer of glTF-Sample-Viewer `900c918`. In
  `source/Renderer/renderer.js`, primitives with `BLEND` materials go into a separate transparent
  list at lines 749 to 802. Each frame, the renderer sorts that list back to front by primitive
  centroid at line 1338, which calls `sortPrimitivesByDepth()` in `source/gltf/camera.js`. It
  draws the list after the opaque and transmission lists. Per draw, at lines 2291 to 2302, `BLEND`
  enables blending with `SRC_ALPHA`, `ONE_MINUS_SRC_ALPHA` and sets `depthMask(false)`. Every other
  alpha mode disables blending and writes depth.
- In three.js `fef4201`, lines 3751 to 3769 of `examples/jsm/loaders/GLTFLoader.js` give `BLEND`
  materials `transparent: true` and `depthWrite: false`, and cite three.js#17706. Other modes give
  `transparent: false`. `WebGLRenderLists.js` puts transparent materials in their own list and
  sorts it back to front at line 170. `WebGLRenderer.js` draws opaque, then transmissive, then
  transparent objects, at lines 2004 to 2006.

Both turn depth writes off for `BLEND` and draw blended primitives last in sorted order. luma.gl's
own variant path already sets `depthWriteEnabled: alphaMode !== 'BLEND'`.

RMSE is the normalized root-mean-square error between two images. The table lists what changes on
AlphaBlendModeTest with depth writes off.

| Order | Backend | Before (depth writes on) | After (off) | RMSE | Distance to blended-last, before / after |
| --- | --- | --- | --- | ---: | --- |
| Through deck.gl master | both | | no change | 0, 0 | |
| Scene order | WebGL | grey square next to "Blend"; page background through the panel | check shows; panel gone | 0.0570 (crop 0.130) | 0.016 / 0.053 (crop 0.035 / 0.120) |
| Scene order | WebGPU | the same | the same | 0.0519 (crop 0.117) | 0.016 / 0.048 (crop 0.036 / 0.109) |
| Blended last | WebGL, WebGPU | check shows; wall through the panel | the same image | 0, 0 | |
| Blended last, two overlapping panels | WebGL, WebGPU | far panel cut away under the near panel's transparent top | far panel shows through the top, but is also drawn over the near panel's opaque bottom | 0.0332, 0.0351 | |

- Through deck.gl master, the captures are `../results/luma-blend-depth-write/webgl-sheet.png` and
  `webgpu-sheet.png`. On WebGL, `modelsAtCreation` shows the change, with
  `depthWriteEnabled: false` for the two `MatBlend` models. `modelsAfterDraw` reads `(default)` for
  every parameter, because `Layer` replaces each model's parameters before the draw, as
  `deck-material-pipeline-parameters.md` describes. On WebGPU, `ScenegraphLayer` creates every
  model with `depthWriteEnabled: true` and the pass default sets it again, as
  `deck-webgpu-model-depth-state.md` describes. So `modelsAtCreation` already reads `true` for all
  nine.
- In scene order, the captures are `../results/luma-blend-depth-write-webgl/webgl-sheet-crop.png`
  and `../results/luma-blend-depth-write-webgpu/webgpu-sheet-crop.png`. The check now shows next
  to "Blend", as in the Khronos screenshot. The wall is drawn after the panel and covers the whole
  panel. Measured against the blended-last render of the same backend, the image is about three
  times further off than before. It is worse on both backends.
- With blended primitives drawn last, the captures are
  `../results/luma-blend-depth-write-webgl-blended-last/webgl-sheet-crop.png` and
  `../results/luma-blend-depth-write-webgpu-blended-last/webgpu-sheet-crop.png`. The check is drawn
  before the X and the wall before the panel, so both are right whether or not the blended
  surfaces write depth. On this model no blended surface overlaps another blended surface.
- With two overlapping blended panels, the captures are
  `../results/luma-blend-depth-write-webgl-blended-last-overlap/webgl-sheet-crop.png` and
  `../results/luma-blend-depth-write-webgpu-blended-last-overlap/webgpu-sheet-crop.png`. Here the
  depth writes matter, and neither setting is right without a back-to-front sort. With depth
  writes on, the far panel is cut away even where the near one is transparent. With depth writes
  off, the far panel's opaque label column is drawn over the near panel.

Without a blended-last order, turning depth writes off is a net loss on the test model on both
backends. With a blended-last order, it changes nothing on the test model. Only a back-to-front
sort makes overlapping blended surfaces right. With a sort, depth writes off still helps where the
sort is wrong, for example on intersecting or self-overlapping blended primitives. These were not
rendered here.

## Cause

The code below is luma.gl master `aa7dd81`. The first file is
`modules/engine/src/gltf/parsers/parse-pbr-material.ts`.

- In the `alphaMode` switch of `parseMaterial()` at line 521, `BLEND` logs the warning and calls
  `applyAlphaBlendParameters()` at line 539. That function sets `blend` and the blend factors but
  not `depthWriteEnabled`. `OPAQUE` sets nothing, at line 522.
- `applyTransmissionBlendApproximation()` at line 558 sets `depthWriteEnabled = false` for
  transmission materials, at line 560. `modules/engine/src/gltf/parsers/parse-gltf.ts` sets
  `depthWriteEnabled: sourceMaterial.alphaMode !== 'BLEND'` for variant mappings, at line 540.
- `createGLTFModel()` in `modules/engine/src/gltf/gltf/create-gltf-model.ts` starts from
  `depthWriteEnabled: true` at line 615. It composes
  `{...defaults, ...material.parameters, ...modelOptions.parameters}` at line 805, so a `BLEND`
  model writes depth.

The draw order is from deck.gl master `52a139b`. `ScenegraphLayer.draw()`, at line 526 of
`modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`, draws the models in
`scenegraph.traverse()` order. luma.gl has `GroupNode.traverseDepthSorted()` at line 173 of
`modules/engine/src/scenegraph/group-node.ts`. It visits leaves back to front by the camera-space
center of their bounds. Nothing in deck.gl uses it.

Section 2A of the tracker describes what keeps a luma.gl change from reaching the GPU through
deck.gl. On WebGL it is `applyModelParameters()` in `modules/core/src/lib/layer.ts`. On WebGPU it
is the `depthWriteEnabled: true` model option in `ScenegraphLayer._getModelOptions()` at line 490,
and `WEBGPU_DEFAULT_DRAW_PARAMETERS` at line 33 of `modules/core/src/passes/layers-pass.ts`.

### The `OPAQUE` material is blended, found while reading the above

The "Opaque" cell of AlphaBlendModeTest shows a red X on both backends. This is the failure that
the README calls "Alpha Values Used in Opaque Mode". The alpha-0 check is blended away. Two things
combine:

- luma.gl's PBR shaders write the base color's alpha whatever the alpha mode, at line 1321 of
  `modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts` and at line 1552 of
  `pbr-material-wgsl.ts`. The parser sets nothing for `OPAQUE`.
- deck.gl blends every draw. On WebGL, `Deck` sets `blend: true` with `SRC_ALPHA`,
  `ONE_MINUS_SRC_ALPHA` as global state when it initializes the device, at line 1743 of
  `modules/core/src/lib/deck.ts`. On WebGPU, `WEBGPU_DEFAULT_DRAW_PARAMETERS` at line 30 of
  `layers-pass.ts` gives every layer blend factors. luma.gl's WebGPU parameter conversion creates
  a blend state for any blend factor unless `blend` is explicitly `false`, at lines 259 and 301 of
  `modules/core/src/webgpu/adapter/helpers/webgpu-parameters.ts`.

Turning blending off alone is not enough. `deck-webgpu-shadow-pass-parameters.md` describes how
the shadow caster pass's `blend: false` leaks into the screen pass on WebGPU. When it does, the
alpha-0 check is written with alpha 0 and shows as a hole to the page background instead of the
red X, in `../results/deck-webgpu-shadow-pass-parameters-blend/webgpu-before.png`. The shader has
to write alpha 1 for `OPAQUE`. This was not investigated further.

## Proposed fix and options

The patch is `../patches/luma.gl/luma-blend-depth-write.patch`, on branch
`qa/luma-blend-depth-write`. It changes 1 file by +3 lines. With the fix,
`applyAlphaBlendParameters()` also sets `depthWriteEnabled: false`, as the transmission path does.
It also sets `depthMask: false` in the legacy `glParameters`. The fix depends on two things that
are not in luma.gl:

- deck.gl has to keep a model's own depth writes. Section 2A covers this with
  `deck-material-pipeline-parameters` on WebGL, `deck-webgpu-model-depth-state` on WebGPU, or the
  ownership decision. Without it the fix is invisible through `ScenegraphLayer`.
- The renderer has to draw in a blended-last order. Without it the fix makes AlphaBlendModeTest
  worse.

These are the options for the order, and how the patch fits each:

1. **`ScenegraphLayer` draws models without blending first, then blended ones.** It can do this
   with two traversals, or with one traversal into two lists. It can optionally sort back to front
   with `traverseDepthSorted()` in the scene's own frame. One order serves all instances of a
   layer, since each model is one instanced draw. Instances of one layer are not sorted against
   each other. The luma.gl patch lands with or after it.
2. **The order lives in luma.gl.** luma.gl applications and deck.gl then share it. An example is a
   scenegraph draw helper that splits by the model's blend state and sorts the blended part. The
   patch pairs with it in the same way.
3. **Only the order changes, and depth writes stay on.** The spec allows it, and AlphaBlendModeTest
   is then right, as the blended-last cases show before the patch. Overlapping blended surfaces cut
   each other away where the farther one is drawn later, as the overlap cases show before the
   patch. Without a sort that is the common case. Drop the patch.
4. **The PBR shaders discard near-zero alpha in `BLEND` mode.** This is the spec's own suggestion.
   It fixes alpha-0 decals like the X in scene order, with depth writes on and no order. Partly
   transparent regions, like the panel's ramp, stay as they are now. This option is independent of
   the patch.

Applications today set `depthWriteEnabled: false` on their `BLEND` models themselves, as the cases
`deck-material-pipeline-parameters` and `deck-webgpu-model-depth-state` do. With the patch under
both variants, those two cases give identical images, with RMSE 0 on both variants. The fix does
the same thing as their workaround.

## Not verified

- A real blended-last order or back-to-front sort was not tested. The cases emulate a blended-last
  order with one layer per group of materials. What a sort would do on the overlap cases is
  inferred.
- Other models with `BLEND` materials were not tested. AlphaBlendModeTest is the only model with
  `BLEND` materials among those this project checks out. Intersecting or self-overlapping blended
  primitives, where depth writes off should help even with a sort, were not rendered.
- The fix sets `glParameters.depthMask` for symmetry with the transmission path. Nothing in
  luma.gl's engine reads `glParameters` at draw time on master, so the setting is not exercised.
- luma.gl's own applications and examples that draw a glTF scenegraph without deck.gl were not
  checked.
- luma.gl's unit tests, lint and type check were not run, because the clones are partial and have
  no test folders.

## Environment

- The libraries run from source: luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`,
  deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c` with
  `qa/deck-material-pipeline-parameters` at `f75f01a` on WebGL or
  `qa/deck-webgpu-model-depth-state` at `7674577` on WebGPU, and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`.
- The references were read on 2026-11-30: KhronosGroup/glTF `d6a5201`,
  KhronosGroup/glTF-Sample-Viewer `900c918` with glTF-Sample-Renderer `bcc5296`, and
  mrdoob/three.js `fef4201` on dev.
- The browser is headless Chrome 158.0.8127.37 on macOS 26.3 and an Apple M1 Max. WebGL2 runs on
  ANGLE Metal, and WebGPU runs on the Metal adapter `metal-3`.
