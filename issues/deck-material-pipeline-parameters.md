# ScenegraphLayer: models' own pipeline parameters are replaced before every WebGL draw

## Summary

On WebGL, `Layer._drawLayer()` replaces each model's pipeline parameters with the layer's draw
parameters before every draw. Parameters that the model's owner sets therefore never reach the
GPU. This includes luma.gl's glTF material state, so single-sided materials lose back-face
culling. It also includes parameters that the application sets, such as depth writes turned off
for a blended material or a depth bias for a decal. WebGPU keeps the cull mode but loses depth
writes and depth bias for other reasons, which `deck-webgpu-model-depth-state.md` and
`deck-webgpu-depth-bias.md` describe.

## Reproduction

This project has three cases. All of them run on WebGL with `ScenegraphLayer` and an `OrbitView`
with Y up, and compare deck.gl master with the proposed branch.

1. Depth writes. The model is Khronos `AlphaBlendModeTest` as a glb, seen from the front. In the
   layer's `getScene`, the application sets `depthWriteEnabled: false` on the models of the
   `BLEND` material `MatBlend`. That material covers the "Blend" test panel and an alpha-0 red X
   drawn over a green check mark. Applications do this because neither library sorts blended
   primitives after opaque ones. The command is
   `npm run qa -- --case deck-material-pipeline-parameters`.
2. Cull mode. The model is Khronos `NegativeScaleTest` as a glb, seen from the front. The
   application sets no parameters. The command is
   `npm run qa -- --case deck-material-pipeline-parameters-cull-mode`.
3. Depth bias. The scene has two coplanar copies of Khronos `TextureTransformTest`. The second copy
   is turned 180 degrees in the plane and moved 0.01 sideways in it. The layer's polygon offsets
   are off. The application sets `depthBias: -8, depthBiasSlopeScale: -1` on the second copy's
   models. The command is `npm run qa -- --case deck-material-pipeline-parameters-depth-bias`.

The page's diagnostics in each `result.json` list the models' parameters at three points.
`modelsAtCreation` holds them after luma.gl built them, `modelsWithCaseParameters` after the
application set its own, and `modelsAfterDraw` after the frames were drawn. On WebGL master, every
parameter of every model reads `(default)` after drawing. These parameters are `cullMode`,
`frontFace`, `depthWriteEnabled`, `depthCompare`, `depthBias` and `blend`.

## Actual

1. The alpha-0 X keeps writing depth and hides the check mark drawn after it, so a gray square
   shows next to "Blend". The panel also writes depth and hides the wall behind it, which is drawn
   after it. The render is `../results/deck-material-pipeline-parameters/webgl-before.png`, and the
   enlarged crop is `../results/deck-material-pipeline-parameters/webgl-before-crop.png`.
2. Back faces are drawn, so red X marks show in the "back" column of both rows. This is the
   README's "No Back-Face Culling" failure, which `screenshot/no-backface-culling.jpg` in the model
   folder shows. The render is
   `../results/deck-material-pipeline-parameters-cull-mode/webgl-before.png`.
3. The copies z-fight. The render is
   `../results/deck-material-pipeline-parameters-depth-bias/webgl-before.png`.

## Expected

The proposed branch gives the results below. The side-by-side sheets are `webgl-sheet.png` and
`webgl-sheet-crop.png` in each results folder.

1. The check mark shows next to "Blend", as in the Khronos screenshot
   `screenshot/screenshot_large.jpg`. `modelsAfterDraw` shows `depthWriteEnabled: false` for
   `MatBlend`. The crop is `../results/deck-material-pipeline-parameters/webgl-after-crop.png`.
   RMSE is the normalized root-mean-square error between two images. The RMSE of before against
   after is 0.0570, and 0.130 for the crop. The panel itself disappears. The bed is drawn after the
   panel in scene order and now covers it, because without depth writes nothing stops a surface
   drawn later behind it. That is the missing sort, not this change. The red X on the "Opaque"
   panel is a separate problem that the branch does not change. Blending is on for all layers, so
   alpha is applied to an `OPAQUE` material.
2. The "scale 1.0" row passes, with check marks in all three columns. The render is
   `../results/deck-material-pipeline-parameters-cull-mode/webgl-after.png`, with RMSE 0.0382. In
   the "scale -1.0" row the front face is now culled instead, and a red X shows under "front".
   This is the README's "Negative Scale with Back-Face Culling" failure. That cell passed on master
   only because nothing was culled. luma.gl master does not reverse the winding under a mirrored
   node. With luma.gl's `luma-mirrored-node-front-face` as well, every cell passes. Another case in
   this project, `luma-mirrored-node-front-face-with-deck-parameters`, shows this.
3. The second copy wins everywhere, with no z-fighting. The render is
   `../results/deck-material-pipeline-parameters-depth-bias/webgl-after.png`, with RMSE 0.130.

The branch changes nothing on WebGPU in any of the three cases. The WebGPU RMSE is 0, 0.0002 and
0. A value below 0.001 is run-to-run noise.

## Cause

`applyModelParameters()` in `modules/core/src/lib/layer.ts` causes this. `Layer._drawLayer()`
calls it before every draw of every pass. Its WebGL branch is the following:

```ts
model.setParameters(parameters);
```

Here `parameters` are the layer's draw parameters. They combine the pass defaults,
`Deck.props.parameters`, and the view's and the layer's `parameters`. `Model.setParameters()`
replaces the model's parameters. After the first draw, the parameters that luma.gl derived from
the glTF material are gone, and so are the ones that the application set. The parameters from
luma.gl are `cullMode`, `frontFace`, `depthCompare`, blending, and `depthWriteEnabled` for
transmission materials. luma.gl applies a model's parameters around each WebGL draw call, inside
deck.gl's `withParametersWebGL()` scope. It would therefore honor them if they were still there.

This is one of several places where deck.gl overwrites parameters that a model's owner set.
`model-parameter-ownership.md` describes them.

## Proposed fix

The proposed fix is now in `Layer`, in `../patches/deck.gl/deck-webgl-model-parameters.patch` on
branch `chr/webgl-model-parameters`. It is written on deck.gl master of 2026-12-03 and stacked on
deck.gl#11436. The cases `deck-material-pipeline-parameters-core-slab`, `-core-cull-mode`,
`-core-cull-mode-mirrored` and `-core-depth-bias` render it, and `model-parameter-ownership.md`
describes the design. The workaround in `ScenegraphLayer` below came first and is kept for
comparison.

The patch is `../patches/deck.gl/deck-material-pipeline-parameters.patch`, on branch
`qa/deck-material-pipeline-parameters`. It changes 1 file, +7. With the fix, ScenegraphLayer
records each model's parameters when it creates the scenegraph. In `draw()`, after `Layer` has
replaced them, it sets `{...own, ...model.parameters}`. The layer's parameters still win on keys
that both set, and the model's other keys come back.

Known limits:

- It is a workaround in one layer, not a fix in `Layer`. Other layers whose models carry their own
  state would need the same workaround, and the ownership rule stays implicit.
  `model-parameter-ownership.md` lists the options.
- The layer takes the record when it creates the scenegraph. The next draw replaces parameters
  that the application sets later, after `getScene` returns.
- The fix makes two `setParameters` calls per model per draw. On WebGL, `Model.setParameters()`
  marks the model for redraw, but `Layer._getNeedsRedraw()` does not read model redraw flags. This
  should therefore not keep Deck redrawing while idle. This comes from reading the code, not from a
  measurement.
- It exposes luma.gl's mirrored-node winding problem on WebGL, as item 2 under Expected shows.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source. All three are from 2026-11-30.
- Headless Chrome 158.0.8127.37 runs on macOS 26.3. WebGL2 runs on ANGLE's Metal backend on an
  Apple M1 Max, and WebGPU runs on the Metal adapter, `metal-3`.
