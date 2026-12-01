# gltf: BLEND materials keep depth writes on, and nothing draws them after opaque ones

## Summary

luma.gl's glTF parser turns depth writes off for `KHR_materials_transmission` materials and for
`KHR_materials_variants` mappings of `BLEND` materials, but a plain `alphaMode: "BLEND"` material
keeps `depthWriteEnabled: true`. The Khronos sample renderer and three.js both turn depth writes
off for `BLEND`, and both also draw blended primitives after opaque ones, sorted back to front.
deck.gl's `ScenegraphLayer` draws in scene order, and neither library has a blended-last order.

On Khronos AlphaBlendModeTest the draw order decides the result, not the depth writes. With
blended primitives drawn last, depth writes on or off give the same image on both backends, and it
matches the Khronos screenshot. In scene order, turning depth writes off makes the test model worse
on both backends: the "Blend" indicator becomes right, but the whole "Blend" panel disappears under
the wall drawn after it. A patch exists (`qa/luma-blend-depth-write`, +3 lines), but it should not
land before blended primitives are drawn last. Through deck.gl master it changes nothing at all,
because deck.gl overwrites the setting on both backends (section 2A of the tracker).

## Reproduction

Khronos `AlphaBlendModeTest` (glb), from the front, `ScenegraphLayer` in an `OrbitView` (Y up),
luma.gl master against `qa/luma-blend-depth-write`. In scene order the layer draws the green
arrows, the `MatBlend` decal (an alpha-0 red X over the "Blend" label), the `MatOpaque` decal (the
green check marks, behind the X), the three cutoff panels, the "Blend" panel (`MatBlend`), the
"Opaque" panel, and last the bed with the wall.

1. Through deck.gl master, both backends: `npm run qa -- --case luma-blend-depth-write`.
2. With deck.gl's parameter branches under both variants, so that the material's depth writes
   reach the GPU: `qa/deck-material-pipeline-parameters` on WebGL
   (`npm run qa -- --case luma-blend-depth-write-webgl`), `qa/deck-webgpu-model-depth-state` on
   WebGPU (`luma-blend-depth-write-webgpu`).
3. As 2, with the two `MatBlend` models drawn after everything else
   (`luma-blend-depth-write-webgl-blended-last`, `luma-blend-depth-write-webgpu-blended-last`).
   The cases stand in for a blended-last order with two layers of the model at the same place: the
   first draws everything but `MatBlend`, the second only `MatBlend` (each hides the other models
   with `depthCompare: 'never'`).
4. As 3, with the `MatBlend` models of a second copy, moved 0.55 right and 0.25 back, drawn after
   those of the first: two overlapping blended panels, the farther drawn last, as an unsorted
   blended list draws them when scene order puts the farther one later
   (`luma-blend-depth-write-webgl-blended-last-overlap`, `-webgpu-blended-last-overlap`).

## Actual

On luma.gl master `modelsAtCreation` in each `result.json` reads `depthWriteEnabled: true` for all
nine models, the two `MatBlend` ones included, and luma.gl logs "glTF BLEND alphaMode might not
work well because it requires mesh sorting".

In scene order (2), the X writes depth and hides the check drawn after it, a grey square next to
"Blend"; the panel hides the wall drawn after it, so its transparent top shows the page background
instead of the wall: `../results/luma-blend-depth-write-webgl/webgl-before-crop.png`,
`../results/luma-blend-depth-write-webgpu/webgpu-before-crop.png`.

## Expected

The glTF 2.0 specification (section "Alpha Coverage", `specification/2.0/Specification.adoc` at
KhronosGroup/glTF `d6a5201`) says a `BLEND` material is composited over the background with the
"over" operator. Its implementation note for real-time rasterizers leaves depth writes and sorting
open: "Whether a depth value is written or whether to sort is up to the implementation". It
suggests discarding pixels of zero or near-zero alpha to avoid sorting problems.

What the two reference implementations do (source read at the commits given):

- Khronos glTF-Sample-Renderer (`bcc5296`, the renderer of glTF-Sample-Viewer `900c918`),
  `source/Renderer/renderer.js`: primitives with `BLEND` materials go into a separate transparent
  list (lines 749 to 802); each frame that list is sorted back to front by primitive centroid
  (line 1338, calling `sortPrimitivesByDepth()` in `source/gltf/camera.js`) and drawn after the
  opaque and transmission lists. Per draw (lines 2291 to 2302), `BLEND` enables blending with `SRC_ALPHA`,
  `ONE_MINUS_SRC_ALPHA` and sets `depthMask(false)`; every other alpha mode disables blending and
  writes depth.
- three.js (`fef4201`), `examples/jsm/loaders/GLTFLoader.js`, lines 3751 to 3769: `BLEND` gives
  `transparent: true` and `depthWrite: false` (citing three.js#17706); other modes give
  `transparent: false`. `WebGLRenderLists.js` puts transparent materials in their own list and
  sorts it back to front (line 170); `WebGLRenderer.js` draws opaque, then transmissive, then
  transparent objects (lines 2004 to 2006).

Both turn depth writes off for `BLEND` and draw blended primitives last, sorted. luma.gl's own
variant path already sets `depthWriteEnabled: alphaMode !== 'BLEND'`.

What changes on AlphaBlendModeTest with depth writes off:

| Order | Backend | Before (depth writes on) | After (off) | RMSE | Distance to blended-last, before / after |
| --- | --- | --- | --- | ---: | --- |
| Through deck.gl master | both | | no change | 0, 0 | |
| Scene order | WebGL | grey square next to "Blend"; page background through the panel | check shows; panel gone | 0.0570 (crop 0.130) | 0.016 / 0.053 (crop 0.035 / 0.120) |
| Scene order | WebGPU | the same | the same | 0.0519 (crop 0.117) | 0.016 / 0.048 (crop 0.036 / 0.109) |
| Blended last | WebGL, WebGPU | check shows; wall through the panel | the same image | 0, 0 | |
| Blended last, two overlapping panels | WebGL, WebGPU | far panel cut away under the near panel's transparent top | far panel shows through the top, but is also drawn over the near panel's opaque bottom | 0.0332, 0.0351 | |

- Through deck.gl master
  (`../results/luma-blend-depth-write/webgl-sheet.png`, `webgpu-sheet.png`): on WebGL
  `modelsAtCreation` shows the change (`depthWriteEnabled: false` for the two `MatBlend` models)
  and `modelsAfterDraw` reads `(default)` for every parameter, because `Layer` replaces each
  model's parameters before the draw (`deck-material-pipeline-parameters.md`). On WebGPU
  `ScenegraphLayer` creates every model with `depthWriteEnabled: true` and the pass default sets it
  again (`deck-webgpu-model-depth-state.md`), so `modelsAtCreation` already reads `true` for all
  nine.
- Scene order (`../results/luma-blend-depth-write-webgl/webgl-sheet-crop.png`,
  `../results/luma-blend-depth-write-webgpu/webgpu-sheet-crop.png`): the check now shows next to
  "Blend", as in the Khronos screenshot, but the wall, drawn after the panel, covers the whole
  panel. Measured against the blended-last render of the same backend, the image is about three
  times further off than before: worse, on both backends.
- Blended last (`../results/luma-blend-depth-write-webgl-blended-last/webgl-sheet-crop.png`,
  `../results/luma-blend-depth-write-webgpu-blended-last/webgpu-sheet-crop.png`): the check is
  drawn before the X and the wall before the panel, so both are right whether or not the blended
  surfaces write depth. On this model nothing blended overlaps anything blended.
- Two overlapping blended panels
  (`../results/luma-blend-depth-write-webgl-blended-last-overlap/webgl-sheet-crop.png`,
  `../results/luma-blend-depth-write-webgpu-blended-last-overlap/webgpu-sheet-crop.png`): here the
  depth writes matter, and neither setting is right without a back-to-front sort. With depth
  writes the far panel is cut away even where the near one is transparent; without them the far
  panel's opaque label column is drawn over the near panel.

So turning depth writes off without a blended-last order is a net loss on the test model on both
backends; with a blended-last order it changes nothing there; and only a back-to-front sort makes
overlapping blended surfaces right. Depth writes off then still helps where the sort is wrong,
for example intersecting or self-overlapping blended primitives (not rendered here).

## Cause

luma.gl master `aa7dd81`, `modules/engine/src/gltf/parsers/parse-pbr-material.ts`:

- `parseMaterial()`, the `alphaMode` switch (line 521): `BLEND` logs the warning and calls
  `applyAlphaBlendParameters()` (line 539), which sets `blend` and the blend factors but not
  `depthWriteEnabled`. `OPAQUE` sets nothing (line 522).
- `applyTransmissionBlendApproximation()` (line 558) sets `depthWriteEnabled = false` (line 560)
  for transmission materials, and `modules/engine/src/gltf/parsers/parse-gltf.ts` sets
  `depthWriteEnabled: sourceMaterial.alphaMode !== 'BLEND'` for variant mappings (line 540).
- `createGLTFModel()` (`modules/engine/src/gltf/gltf/create-gltf-model.ts`) starts from
  `depthWriteEnabled: true` (line 615) and composes
  `{...defaults, ...material.parameters, ...modelOptions.parameters}` (line 805), so a `BLEND`
  model writes depth.

Draw order, deck.gl master `52a139b`: `ScenegraphLayer.draw()`
(`modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`, line 526) draws the models in
`scenegraph.traverse()` order. luma.gl has `GroupNode.traverseDepthSorted()`
(`modules/engine/src/scenegraph/group-node.ts`, line 173), which visits leaves back to front by
the camera-space centre of their bounds; nothing in deck.gl uses it.

What keeps a luma.gl change from reaching the GPU through deck.gl is section 2A of the tracker:
`applyModelParameters()` in `modules/core/src/lib/layer.ts` on WebGL; the `depthWriteEnabled: true`
model option in `ScenegraphLayer._getModelOptions()` (line 490) and `WEBGPU_DEFAULT_DRAW_PARAMETERS`
in `modules/core/src/passes/layers-pass.ts` (line 33) on WebGPU.

### The `OPAQUE` material is blended (found while reading the above)

The "Opaque" cell of AlphaBlendModeTest shows a red X on both backends, the README's "Alpha Values
Used in Opaque Mode" failure: the alpha-0 check is blended away. Two things combine:

- luma.gl's PBR shaders write the base colour's alpha whatever the alpha mode
  (`modules/shaders/src/modules/lighting/pbr-material/pbr-material-glsl.ts`, line 1321;
  `pbr-material-wgsl.ts`, line 1552), and the parser sets nothing for `OPAQUE`.
- deck.gl blends every draw. On WebGL, `Deck` sets `blend: true` with `SRC_ALPHA`,
  `ONE_MINUS_SRC_ALPHA` as global state when the device is initialised
  (`modules/core/src/lib/deck.ts`, line 1743). On WebGPU, `WEBGPU_DEFAULT_DRAW_PARAMETERS`
  (`layers-pass.ts`, line 30) gives every layer blend factors, and luma.gl's WebGPU parameter
  conversion creates a blend state for any blend factor unless `blend` is explicitly `false`
  (`modules/core/src/webgpu/adapter/helpers/webgpu-parameters.ts`, lines 259 and 301).

Turning blending off alone is not enough: when the shadow caster pass's `blend: false` leaks into
the screen pass on WebGPU (`deck-webgpu-shadow-pass-parameters.md`), the alpha-0 check is written
with alpha 0 and shows as a hole to the page background instead of the red X
(`../results/deck-webgpu-shadow-pass-parameters-blend/webgpu-before.png`). The shader has to write
alpha 1 for `OPAQUE`. Not investigated further.

## Proposed fix and options

`../patches/luma.gl/luma-blend-depth-write.patch` (branch `qa/luma-blend-depth-write`, 1 file,
+3): `applyAlphaBlendParameters()` also sets `depthWriteEnabled: false` (and `depthMask: false` in
the legacy `glParameters`), as the transmission path does. It depends on two things that are not
in luma.gl:

- deck.gl keeping a model's own depth writes (section 2A: `deck-material-pipeline-parameters` on
  WebGL, `deck-webgpu-model-depth-state` on WebGPU, or the ownership decision). Without it the
  change is invisible through `ScenegraphLayer`.
- A blended-last draw order. Without it the change makes AlphaBlendModeTest worse.

Options for the order, and how the patch fits each:

1. **`ScenegraphLayer` draws models without blending first, then blended ones** (two traversals,
   or one traversal into two lists), optionally back to front with `traverseDepthSorted()` in the
   scene's own frame. One order serves all instances of a layer, since each model is one
   instanced draw; instances of one layer are not sorted against each other. The luma.gl patch
   lands with or after it.
2. **The order lives in luma.gl** (for example a scenegraph draw helper that splits by the
   model's blend state and sorts the blended part), so that luma.gl applications and deck.gl share
   it. Same pairing with the patch.
3. **Order only, depth writes stay on.** The spec allows it, and AlphaBlendModeTest is then right
   (the blended-last cases, before). Overlapping blended surfaces cut each other away where the
   farther one is drawn later (the overlap cases, before), and without a sort that is the common
   case. Drop the patch.
4. **Discard near-zero alpha in `BLEND` mode** in the PBR shaders, the spec's own suggestion.
   It fixes alpha-0 decals like the X in scene order, with depth writes on and no order; partly
   transparent regions, like the panel's ramp, stay as they are now. Independent of the patch.

Applications today set `depthWriteEnabled: false` on their `BLEND` models themselves, as the
cases `deck-material-pipeline-parameters` and `deck-webgpu-model-depth-state` do. With the patch
under both variants those two cases give identical images (RMSE 0, both variants): the patch
does the same thing as their workaround.

## Not verified

- A real blended-last order or back-to-front sort: the cases emulate a blended-last order with one
  layer per group of materials. What a sort would do on the overlap cases is inferred.
- Other models: AlphaBlendModeTest is the only model with `BLEND` materials among those this
  project checks out. Intersecting or self-overlapping blended primitives, where depth writes off
  should help even with a sort, were not rendered.
- `glParameters.depthMask`: set for symmetry with the transmission path; nothing in luma.gl's
  engine reads `glParameters` at draw time on master, so it is not exercised.
- luma.gl's own applications and examples that draw a glTF scenegraph without deck.gl.
- luma.gl's unit tests, lint and type check were not run (partial clones without the test
  folders).

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c` with `qa/deck-material-pipeline-parameters`
  (`f75f01a`, WebGL) or `qa/deck-webgpu-model-depth-state` (`7674577`, WebGPU), loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source.
- References read on 2026-11-30: KhronosGroup/glTF `d6a5201`, KhronosGroup/glTF-Sample-Viewer
  `900c918` with glTF-Sample-Renderer `bcc5296`, mrdoob/three.js `fef4201` (dev).
- Chrome 158.0.8127.37, headless, macOS 26.3; WebGL2 on ANGLE Metal (Apple M1 Max), WebGPU on the
  Metal adapter (`metal-3`).
