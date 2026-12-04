# core: models' own depth writes are forced on under WebGPU

## Summary

On WebGPU, every model that deck.gl draws writes depth, whatever its owner set. `LayersPass`
merges `depthWriteEnabled: true` over each model's parameters before every draw. `ScenegraphLayer`
also passes `depthWriteEnabled: true` as a glTF model option, which luma.gl spreads over the
material's own setting. The application, or luma.gl for `KHR_materials_transmission`, may set a
blended material to not write depth. That material still hides what is drawn after it behind it.

## Reproduction

- Model: Khronos `AlphaBlendModeTest` as a glb, seen from the front in an `OrbitView` with Y up.
- In the layer's `getScene`, the application sets `depthWriteEnabled: false` on the models of the
  `BLEND` material `MatBlend`. The case option for this is `modelParameters`. That material covers
  the "Blend" test panel and an alpha-0 red X drawn over a green check mark. Applications do this
  because neither library sorts blended primitives after opaque ones. luma.gl's glTF path itself
  leaves `depthWriteEnabled: true` for `BLEND`.
- Backend: WebGPU.
- The branch is stacked on `qa/deck-webgpu-depth-bias`, because it composes with the per-model
  parameter record that branch adds. The case uses that branch as "before", so only this commit
  differs.
- In this project: `npm run qa -- --case deck-webgpu-model-depth-state`. The case file is
  `cases/deck-webgpu-model-depth-state.json`.

## Actual

The alpha-0 X writes depth and hides the check mark drawn after it, so a gray square shows next to
"Blend". The panel hides the wall drawn after it. The render is
`../results/deck-webgpu-model-depth-state/webgpu-before.png`, and the enlarged crop is
`../results/deck-webgpu-model-depth-state/webgpu-before-crop.png`. In `result.json` the `MatBlend`
models read `depthWriteEnabled: true` at creation, from the layer's model option. They read
`false` after the application's rule, in `modelsWithCaseParameters`, and `true` again after
drawing, in `modelsAfterDraw`.

## Expected

The check mark shows next to "Blend", as in the Khronos screenshot
`screenshot/screenshot_large.jpg` in the model folder. The crop with the proposed fix is
`../results/deck-webgpu-model-depth-state/webgpu-after-crop.png`. The side-by-side sheets are
`../results/deck-webgpu-model-depth-state/webgpu-sheet.png` and `webgpu-sheet-crop.png`. RMSE is
the normalized root-mean-square error between two images. The RMSE of before against after is
0.0519, and 0.117 for the crop. `modelsAfterDraw` reads `depthWriteEnabled: false` for `MatBlend`.

The panel itself disappears in the after image. The bed is drawn after the panel in scene order
and now covers it, because without depth writes nothing stops a surface drawn later behind it.
That is the missing sort, not this change. The red X on the "Opaque" panel is a separate problem
that this fix does not change. The WebGL images are identical before and after, with RMSE 0.
WebGL loses the same setting for another reason, which `deck-material-pipeline-parameters.md`
describes.

## Cause

deck.gl master forces depth writes in two places:

- In `modules/core/src/passes/layers-pass.ts`, `LayersPass._getDrawLayerParams()` merges
  `WEBGPU_DEFAULT_DRAW_PARAMETERS` into every layer's draw parameters. These are
  `depthWriteEnabled: true`, `depthCompare: 'less-equal'`, `colorMask` and premultiplied blend
  factors. Before every draw, `applyModelParameters()` in `modules/core/src/lib/layer.ts` spreads
  those pipeline parameters over each model's own.
- In `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`, `_getModelOptions()` passes
  `parameters: {depthWriteEnabled: true, depthCompare: 'less-equal'}` as a model option on WebGPU.
  luma.gl's `createGLTFModel()` builds a model's parameters as
  `{...defaults, ...material.parameters, ...modelOptions.parameters}`. The model option therefore
  overrides the material's depth writes when luma.gl creates the model.

The pass default exists so that every pipeline matches the render pass's depth attachment.
`depthWriteEnabled` and `depthCompare` only need to be present, not to win.
`model-parameter-ownership.md` lists the other places where deck.gl overwrites a model's own
parameters.

## Proposed fix

The proposed fix is now `../patches/deck.gl/deck-webgpu-model-depth-parameters.patch`, on branch
`chr/webgpu-model-depth-parameters`. It is written on deck.gl master of 2026-12-03, stacked on
deck.gl#11436, and also fixes `deck-webgpu-depth-bias.md`. The case
`deck-webgpu-model-depth-state-core-slab` renders it, and `model-parameter-ownership.md` describes
the design. It makes the two changes of the patch below on top of the record of deck.gl#11436
instead of the snapshot. The patch below came first and is kept for comparison.

The patch is `../patches/deck.gl/deck-webgpu-model-depth-state.patch`, on branch
`qa/deck-webgpu-model-depth-state`. The fix is the second of the branch's two commits and changes 3
files, +14 −7. The first commit is `deck-webgpu-depth-bias`. The fix makes two changes:

- The default depth state moves from `WEBGPU_DEFAULT_DRAW_PARAMETERS` into
  `applyModelParameters()`, where it goes under the model's own parameters.
- `ScenegraphLayer` passes only `depthCompare: 'less-equal'` as a model option.

Known limits:

- Blend factors stay over the model's own, because the WebGPU layer shaders write premultiplied
  color. The fix still replaces a glTF material's own blend factors, which are `src-alpha` and not
  premultiplied.
- The model option still forces `depthCompare` over the material's `less`.
- The fix depends on the per-model record of `deck-webgpu-depth-bias` and shares that record's
  staleness. It does not see a depth setting that the owner changes after the first draw.
- It does not change WebGL and does not settle the ownership question, which
  `model-parameter-ownership.md` describes.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source. All three are from 2026-11-30.
- Headless Chrome 158.0.8127.37 runs on macOS 26.3. WebGPU runs on the Apple M1 Max Metal adapter,
  `metal-3`, and WebGL2 on ANGLE's Metal backend.
