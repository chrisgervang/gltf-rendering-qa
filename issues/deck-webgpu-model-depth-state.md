# core: models' own depth writes are forced on under WebGPU

## Summary

On WebGPU every model deck.gl draws writes depth, whatever its owner set: `LayersPass` merges
`depthWriteEnabled: true` over each model's parameters before every draw, and `ScenegraphLayer`
passes `depthWriteEnabled: true` as a glTF model option, which luma.gl spreads over the material's
own setting. A blended material that the application (or luma.gl, for
`KHR_materials_transmission`) set to not write depth hides what is drawn after it behind it.

## Reproduction

- Model: Khronos `AlphaBlendModeTest` (glb), from the front, `OrbitView` (Y up).
- The application sets `depthWriteEnabled: false` on the models of the `BLEND` material `MatBlend`
  (the "Blend" test panel, and an alpha-0 red X drawn over a green check mark) in the layer's
  `getScene` (case option `modelParameters`), as applications do because neither library sorts
  blended primitives after opaque ones. luma.gl's glTF path itself leaves `depthWriteEnabled: true`
  for `BLEND`.
- Backend: WebGPU.
- The branch is stacked on `qa/deck-webgpu-depth-bias` (it composes with the per-model parameter
  record that branch adds), and the case uses that branch as "before", so only this commit
  differs.
- In this project: `npm run qa -- --case deck-webgpu-model-depth-state` (case file
  `cases/deck-webgpu-model-depth-state.json`).

## Actual

The alpha-0 X writes depth and hides the check mark drawn after it (a grey square next to "Blend"),
and the panel hides the wall drawn after it:
`../results/deck-webgpu-model-depth-state/webgpu-before.png`, enlarged:
`../results/deck-webgpu-model-depth-state/webgpu-before-crop.png`. In `result.json` the `MatBlend`
models read `depthWriteEnabled: true` at creation (the layer's model option), `false` after the
application's rule (`modelsWithCaseParameters`) and `true` again after drawing
(`modelsAfterDraw`).

## Expected

The check mark shows next to "Blend", as in the Khronos screenshot
(`screenshot/screenshot_large.jpg` in the model folder). With the proposed change:
`../results/deck-webgpu-model-depth-state/webgpu-after-crop.png` (side by side:
`../results/deck-webgpu-model-depth-state/webgpu-sheet.png` and `webgpu-sheet-crop.png`; RMSE
before to after 0.0519, crop 0.117). `modelsAfterDraw` reads `depthWriteEnabled: false` for
`MatBlend`.

The panel itself disappears in the after image: the bed, drawn after it in scene order, now covers
it, because without depth writes nothing stops a surface drawn later behind it. That is the missing
sort, not this change. The "Opaque" red X is a separate, unchanged problem. The WebGL images are
identical before and after (RMSE 0); WebGL loses the same setting for another reason
(`deck-material-pipeline-parameters.md`).

## Cause

Two places in deck.gl master:

- `modules/core/src/passes/layers-pass.ts`: `WEBGPU_DEFAULT_DRAW_PARAMETERS` (`depthWriteEnabled:
  true`, `depthCompare: 'less-equal'`, `colorMask`, premultiplied blend factors) is merged into
  every layer's draw parameters in `LayersPass._getDrawLayerParams()`, and
  `applyModelParameters()` in `modules/core/src/lib/layer.ts` spreads those pipeline parameters
  over each model's own before every draw.
- `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`, `_getModelOptions()`: on WebGPU
  it passes `parameters: {depthWriteEnabled: true, depthCompare: 'less-equal'}` as a model option.
  luma.gl's `createGLTFModel()` builds a model's parameters as
  `{...defaults, ...material.parameters, ...modelOptions.parameters}`, so the material's depth
  writes are overridden when the model is created.

The pass default exists so that every pipeline matches the render pass's depth attachment; only
`depthWriteEnabled` and `depthCompare` need to be present, not to win. See
`model-parameter-ownership.md` for the other places where deck.gl overwrites a model's own
parameters.

## Proposed fix

`../patches/deck.gl/deck-webgpu-model-depth-state.patch` (branch `qa/deck-webgpu-model-depth-state`;
the second of its two commits, 3 files, +14 −7; the first is `deck-webgpu-depth-bias`):

- The default depth state moves from `WEBGPU_DEFAULT_DRAW_PARAMETERS` into
  `applyModelParameters()`, where it goes under the model's own parameters.
- `ScenegraphLayer` passes only `depthCompare: 'less-equal'` as a model option.

Known limits:

- Blend factors stay over the model's own, because the WebGPU layer shaders write premultiplied
  colour; a glTF material's own blend factors (`src-alpha`, not premultiplied) are still replaced.
- `depthCompare` is still forced by the model option, over the material's `less`.
- It depends on the per-model record of `deck-webgpu-depth-bias`, with that change's staleness: a
  depth setting the owner changes after the first draw is not seen.
- It does not change WebGL and does not settle the ownership question
  (`model-parameter-ownership.md`).

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` (all 2026-11-30), run from source.
- Chrome 158.0.8127.37, headless, macOS 26.3; WebGPU on the Apple M1 Max Metal adapter
  (`metal-3`), WebGL2 on ANGLE Metal.
