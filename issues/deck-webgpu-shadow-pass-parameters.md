# core: on WebGPU with ShadowMapEffect, one pass's pipeline parameters stay on the models for the next pass

## Summary

On WebGPU, `Layer._drawLayer()` composes each model's pipeline parameters from whatever the
previous draw left on the model. So a pass that overrides parameters for its own draws changes
every model for the passes after it. With deck.gl's `ShadowMapEffect`, the shadow caster pass draws
every layer with `blend: false` and `cullMode: 'none'`, and the screen pass that follows keeps both.
As a result, single-sided glTF materials draw their back faces, and `BLEND` materials draw
unblended. The proposed fix composes each draw from the parameters the model had before deck.gl's
last draw. What wins over what is unchanged, so the fix does not depend on the open decision about
who owns a model's parameters, which `model-parameter-ownership.md` describes.

## Reproduction

All scenes run on WebGPU with `ScenegraphLayer` in an `OrbitView` with Y up, and with
`ShadowMapEffect` at direction `[0.4, -1, -0.6]`. Both variants use luma.gl's
`qa/luma-pipeline-depth-format`, so that the shadow passes validate, as
`luma-pipeline-depth-format.md` describes. Each case compares deck.gl master against the proposed
branch.

1. Culling. The scene is Khronos `NegativeScaleTest`, as glb, seen from the front. Run
   `npm run qa -- --case deck-webgpu-shadow-pass-parameters`. For the same scene without the
   effect, run `npm run qa -- --case deck-webgpu-shadow-pass-parameters-no-effect`.
2. Blending. The scene is Khronos `AlphaBlendModeTest`, as glb, seen from the front, with Khronos
   `Box` flattened into a red slab a little larger than the "Blend" test panel. The slab is drawn
   first, in its own layer, between that panel and the wall. Nothing in AlphaBlendModeTest itself
   is drawn before its `BLEND` panel and behind it. The wall is drawn after the panel. So without
   the slab, blending on or off writes the same pixels there. This scene runs on both backends.
   WebGL draws without the effect, which requires WebGPU. Run
   `npm run qa -- --case deck-webgpu-shadow-pass-parameters-blend`.

The page's diagnostics in each `result.json` count the models' parameters at two points.
`modelsAtCreation` counts them right after luma.gl built the models, and `modelsAfterDraw` counts
them after the frames were drawn.

## Actual

1. A red X shows in the "back" column of the "scale 1.0" row. Back faces are drawn, which is the
   README's "No Back-Face Culling" failure, `screenshot/no-backface-culling.jpg` in the model
   folder. The image is `../results/deck-webgpu-shadow-pass-parameters/webgpu-before.png`, and
   `../results/deck-webgpu-shadow-pass-parameters/webgpu-before-crop.png` enlarges it. In
   `result.json`, `modelsAtCreation` has `cullMode: 'back'` for 5 of the 8 models.
   `modelsAfterDraw` has `cullMode: 'none'`, `blend: false` and `frontFace: 'ccw'` for all 8. The
   front cell of the "scale -1.0" row passes only because nothing is culled.
2. The "Blend" panel overwrites the slab instead of blending over it. Red shows only around the
   panel, and the panel's transparent parts cut holes through the slab to the page background. The
   image is `../results/deck-webgpu-shadow-pass-parameters-blend/webgpu-before-crop.png`.
   `modelsAfterDraw` reads `blend: false` for every model of both layers, including the two
   `MatBlend` models, which have `blend: true` at creation.

## Expected

Each scene should draw as it does without the effect. The proposed branch gives these results:

1. The "scale 1.0" row passes, with checks in all three columns. The image is
   `../results/deck-webgpu-shadow-pass-parameters/webgpu-after.png`, and
   `../results/deck-webgpu-shadow-pass-parameters/webgpu-sheet.png` and `webgpu-sheet-crop.png` show
   before and after side by side. RMSE is the normalized root-mean-square error between two images.
   The RMSE from before to after is 0.0383, and 0.0881 on the crop. `modelsAfterDraw` equals
   `modelsAtCreation`. It has `cullMode: 'back'` for 5 models, and `blend` and `frontFace` are the
   model's own. The grid of checks is the same as without the effect, with a crop RMSE of 0.0002
   against `../results/deck-webgpu-shadow-pass-parameters-no-effect/webgpu-before.png`. The whole
   image differs from that image by 0.013, because the effect draws dark streaks at the bottom right
   in this orbit view, before and after alike. Without the effect, the branch changes nothing, with
   an RMSE of 0.0001, which is noise. The "scale -1.0" row is wrong in both for another reason,
   which `luma-mirrored-node-front-face.md` describes. The left sphere column is missing on WebGPU
   in all of these images, as `luma-webgpu-shared-mesh.md` describes.
2. The slab shows through the panel and fades out toward the panel's opaque bottom. The image is
   `../results/deck-webgpu-shadow-pass-parameters-blend/webgpu-after-crop.png`, and
   `../results/deck-webgpu-shadow-pass-parameters-blend/webgpu-sheet-crop.png` shows before and
   after side by side. The RMSE is 0.0787, and 0.224 on the crop.
   `extraLayers[0].modelsAfterDraw` reads `blend: true` for the two `MatBlend` models. WebGL draws
   the same slab through the panel, as
   `../results/deck-webgpu-shadow-pass-parameters-blend/backends-after-sheet.png` shows. The
   difference between the backends falls from 0.094 to 0.040. That is about what the two backends
   differ by on this model without the slab or the effect, which is 0.039 between the WebGL and
   WebGPU before images of `deck-material-pipeline-parameters`. The branch leaves WebGL unchanged,
   with RMSE 0.

## Cause

The cause is `applyModelParameters()` in `modules/core/src/lib/layer.ts`, at line 1981 on master
`52a139b`. `Layer._drawLayer()` calls it at line 1640 before every draw of every pass. Its WebGPU
branch is

```ts
// TODO(ibgreen): model.setParameters currently wipes parameters. Semantics TBD.
model.setParameters({
  ...model.parameters,
  ...(model.topology.startsWith('triangle') && {
    depthBias: Math.round(polygonOffset[1]),
    depthBiasSlopeScale: polygonOffset[0]
  }),
  ...webGPUDrawParameters?.pipelineParameters
});
```

`model.parameters` is what the previous draw set, so a key that one pass sets and the next pass
does not set again stays:

- In the caster pass of `ShadowMapEffect`, `CascadeCasterPass.getLayerParameters()` returns
  `{...layer.props.parameters, ...this.rasterParameters, blend: false, cullMode: 'none'}`. It is at
  line 220 of `modules/core/src/effects/lighting/shadow-map-effect.ts`. The raster parameters come
  from luma.gl's `ShadowMapRenderer`, at line 331 of
  `modules/engine/src/lighting/shadow-map-renderer.ts`. They are depth write and compare, the
  light's depth bias, `cullMode: 'back'` and `frontFace`.
- The screen pass's parameters set `colorMask`, depth write and compare and the blend factors. They
  are `WEBGPU_DEFAULT_DRAW_PARAMETERS`, at line 30 of `modules/core/src/passes/layers-pass.ts`,
  then the `Deck`, view and layer `parameters`. `applyModelParameters()` restamps the polygon
  offset. Nothing sets `blend`, `cullMode` or `frontFace` again, so the caster's values stay for
  the screen pass and for every frame after.

The defaults already carry one workaround for this. `colorMask: 0xf` is there because "Models
retain pipeline state across mask and screen passes", as `layers-pass.ts` says at line 31. The
picking pass sets `blend` too, in `getLayerParameters()` at line 143 of
`modules/core/src/passes/pick-layers-pass.ts`. So a picking pass between two frames leaves its
`blend` on the models in the same way. That was read from the code, not rendered.

WebGL is not affected. There, `applyModelParameters()` replaces the model's parameters with the
layer's on every draw, and `ShadowMapEffect` requires WebGPU. That replacement loses the model's own
parameters, which is a separate problem that `deck-material-pipeline-parameters.md` describes.

## Proposed fix

The patch is `../patches/deck.gl/deck-webgpu-shadow-pass-parameters.patch`, on branch
`qa/deck-webgpu-shadow-pass-parameters`. It changes 1 file, +16 −1. For each WebGPU model,
`applyModelParameters()` keeps the parameters a draw composed from and the parameters it set, in a
module-level `WeakMap`. The next draw composes from the former, unless the model's parameters are
no longer the object deck.gl set. In that case the owner has replaced them, and they are the new
base. What wins over what is as on master, in this order: the model's parameters, then the layer's
polygon offset, then the pass and layer parameters. `modelsAfterDraw` still shows what the last
draw used.

Known limits:

- An owner that sets new parameters by spreading `model.parameters` after a draw spreads what
  deck.gl composed for that draw into its new base, as on master. After a screen pass that is
  harmless, because the next screen pass sets the same keys again. After a picking pass, the
  picking `blend` would be kept. This was not tested.
- The fix adds one `WeakMap` lookup and write per model per draw. `setParameters` calls and pipeline
  switches are as on master. This was not measured.

The fix was combined with the three parameter branches of section 2A on a temporary local branch,
since deleted. The existing `qa/*` branches are unchanged. The combinations behave as follows:

- `deck-material-pipeline-parameters`, for ScenegraphLayer on WebGL, changes another file and
  applies cleanly in either order. Its restore in `ScenegraphLayer.draw()` also runs on WebGPU,
  where it sets a value equal to what this fix just set. So luma.gl keeps the object, and the
  record stays valid.
- `deck-webgpu-depth-bias` conflicts in the same lines of `applyModelParameters()`. That branch
  already stops the leak as a side effect, by composing from a snapshot taken at each model's first
  draw. Rebased onto this fix, it keeps only its own rule, that a model's own depth bias wins over
  the layer's polygon offset. It reads the bias from this fix's base. The snapshot goes, and with it
  the snapshot's staleness, so an owner's later `setParameters` is seen. One new caveat comes with
  the rebase. If an owner spreads `model.parameters` after a draw, the base then contains the
  `depthBias: 0` that deck.gl wrote, and the rebased check would treat it as the model's own bias.
- `deck-webgpu-model-depth-state` is stacked on `deck-webgpu-depth-bias`. Its `layer.ts` hunk
  conflicts only in context. Spreading its default depth state under this fix's base resolves the
  conflict.

All four were applied in that order: this fix, `deck-material-pipeline-parameters`, then the two
rebased branches. With them, the after images of `deck-webgpu-depth-bias`,
`deck-webgpu-model-depth-state`, `deck-webgpu-depth-bias-shadow-pass` and
`deck-material-pipeline-parameters` on WebGL were identical to the committed ones, with RMSE 0.
`deck-webgpu-shadow-pass-parameters` matched this branch, at 0.00008. The other order, with this
fix on top of the depth-bias stack, conflicts and adds nothing, because the snapshot already
composes from the model's own parameters. This fix on its own as the after of
`deck-webgpu-depth-bias-shadow-pass` gives the same image as `qa/deck-webgpu-depth-bias`, with RMSE
0 between the two, and the same `modelsAfterDraw`.

## Not verified

- The picking, mask, collision-filter and terrain passes override parameters the same way. Only the
  shadow caster pass was rendered.
- A map view, where the shadow itself is drawn as in `luma-pipeline-depth-format`, was not used
  here. The cases here use an orbit view, so that the shadow does not dominate the comparison with
  the no-effect scene. `luma-pipeline-depth-format` was run again with this branch under both
  variants. Its images change by 0.006 in each variant, because the alpha-0 check next to "Opaque"
  is blended again instead of written as a hole. Its before-to-after RMSE stays 0.055, and its
  `modelsAfterDraw` match `modelsAtCreation`.
- deck.gl's unit tests, lint and type check were not run, because the clones are partial and have
  no test folders. Frame time was not measured.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` with `qa/luma-pipeline-depth-format` at `bfeddbccb`,
  and loaders.gl master `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` ran from source.
- Chrome 158.0.8127.37 ran headless on macOS 26.3. WebGPU ran on the Apple M1 Max Metal adapter,
  `metal-3`, and WebGL2 ran on ANGLE Metal.
