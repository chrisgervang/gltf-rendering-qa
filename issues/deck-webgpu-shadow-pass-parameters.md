# core: on WebGPU, one pass's pipeline parameters stay on the models for the next (ShadowMapEffect)

## Summary

On WebGPU, `Layer._drawLayer()` composes each model's pipeline parameters from whatever the
previous draw left on the model. A pass that overrides parameters for its own draws therefore
changes every model for the passes after it. With deck.gl's `ShadowMapEffect`, the shadow caster
pass draws every layer with `blend: false` and `cullMode: 'none'`, and the screen pass that follows
keeps both: single-sided glTF materials draw their back faces and `BLEND` materials draw
unblended. The proposed fix composes each draw from the parameters the model had before deck.gl's
last draw; what wins over what is unchanged, so it does not depend on the open decision about who
owns a model's parameters (`model-parameter-ownership.md`).

## Reproduction

All on WebGPU with `ScenegraphLayer` in an `OrbitView` (Y up), `ShadowMapEffect` with direction
`[0.4, -1, -0.6]`, and luma.gl's `qa/luma-pipeline-depth-format` under both variants so that the
shadow passes validate (`luma-pipeline-depth-format.md`). deck.gl master against the proposed
branch.

1. Culling. Khronos `NegativeScaleTest` (glb), from the front.
   `npm run qa -- --case deck-webgpu-shadow-pass-parameters`. The same scene without the effect:
   `npm run qa -- --case deck-webgpu-shadow-pass-parameters-no-effect`.
2. Blending. Khronos `AlphaBlendModeTest` (glb), from the front, with Khronos `Box`, flattened
   into a red slab a little larger than the "Blend" test panel, drawn first in its own layer
   between that panel and the wall. Nothing in AlphaBlendModeTest itself is drawn before its
   `BLEND` panel and behind it (the wall is drawn after the panel), so without the slab blending on
   or off writes the same pixels there. Both backends; WebGL draws without the effect, which
   requires WebGPU. `npm run qa -- --case deck-webgpu-shadow-pass-parameters-blend`.

The page's diagnostics in each `result.json` count the models' parameters right after luma.gl
built them (`modelsAtCreation`) and after the frames were drawn (`modelsAfterDraw`).

## Actual

1. A red X in the "back" column of the "scale 1.0" row: back faces are drawn, the README's
   "No Back-Face Culling" failure (`screenshot/no-backface-culling.jpg` in the model folder).
   `../results/deck-webgpu-shadow-pass-parameters/webgpu-before.png`, enlarged:
   `../results/deck-webgpu-shadow-pass-parameters/webgpu-before-crop.png`. In `result.json`,
   `modelsAtCreation` has `cullMode: 'back'` for 5 of the 8 models; `modelsAfterDraw` has
   `cullMode: 'none'`, `blend: false` and `frontFace: 'ccw'` for all 8. The front cell of the
   "scale -1.0" row passes only because nothing is culled.
2. The "Blend" panel overwrites the slab instead of blending over it: red shows only around the
   panel, and the panel's transparent parts cut holes through the slab to the page background.
   `../results/deck-webgpu-shadow-pass-parameters-blend/webgpu-before-crop.png`.
   `modelsAfterDraw` reads `blend: false` for every model of both layers, the two `MatBlend`
   models included (`blend: true` at creation).

## Expected

As without the effect. With the proposed branch:

1. The "scale 1.0" row passes (checks in all three columns):
   `../results/deck-webgpu-shadow-pass-parameters/webgpu-after.png` (side by side:
   `../results/deck-webgpu-shadow-pass-parameters/webgpu-sheet.png`, `webgpu-sheet-crop.png`).
   RMSE before to after 0.0383 (crop 0.0881). `modelsAfterDraw` equals `modelsAtCreation`
   (`cullMode: 'back'` for 5 models, `blend` and `frontFace` the model's own). The grid of checks
   is the same as without the effect (crop RMSE 0.0002 against
   `../results/deck-webgpu-shadow-pass-parameters-no-effect/webgpu-before.png`); the whole image
   differs by 0.013 from it because the effect draws dark streaks at the bottom right in this
   orbit view, before and after alike. Without the effect the branch changes nothing (RMSE 0.0001,
   noise). The "scale -1.0" row is wrong in both, for another reason
   (`luma-mirrored-node-front-face.md`), and the left sphere column is missing on WebGPU in all of
   them (`luma-webgpu-shared-mesh.md`).
2. The slab shows through the panel, fading out towards the panel's opaque bottom:
   `../results/deck-webgpu-shadow-pass-parameters-blend/webgpu-after-crop.png` (side by side:
   `../results/deck-webgpu-shadow-pass-parameters-blend/webgpu-sheet-crop.png`). RMSE 0.0787
   (crop 0.224). `extraLayers[0].modelsAfterDraw` reads `blend: true` for the two `MatBlend`
   models. WebGL draws the same slab through the panel
   (`../results/deck-webgpu-shadow-pass-parameters-blend/backends-after-sheet.png`); the
   difference between the backends falls from 0.094 to 0.040, about what the two backends differ
   by on this model without the slab or the effect (0.039 between the WebGL and WebGPU before
   images of `deck-material-pipeline-parameters`). WebGL is unchanged by the branch (RMSE 0).

## Cause

`modules/core/src/lib/layer.ts`, `applyModelParameters()` (line 1981 on master `52a139b`), called
from `Layer._drawLayer()` (line 1640) before every draw of every pass. Its WebGPU branch is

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

- The caster pass of `ShadowMapEffect`, `CascadeCasterPass.getLayerParameters()`
  (`modules/core/src/effects/lighting/shadow-map-effect.ts`, line 220), returns
  `{...layer.props.parameters, ...this.rasterParameters, blend: false, cullMode: 'none'}`. The
  raster parameters come from luma.gl's `ShadowMapRenderer`
  (`modules/engine/src/lighting/shadow-map-renderer.ts`, line 331): depth write and compare, the
  light's depth bias, `cullMode: 'back'` and `frontFace`.
- The screen pass's parameters (`WEBGPU_DEFAULT_DRAW_PARAMETERS` in
  `modules/core/src/passes/layers-pass.ts`, line 30, then `Deck`, view and layer `parameters`)
  set `colorMask`, depth write and compare and the blend factors, and `applyModelParameters()`
  restamps the polygon offset. Nothing sets `blend`, `cullMode` or `frontFace` again, so the
  caster's values stay for the screen pass and for every frame after.

The defaults already carry one workaround for this: `colorMask: 0xf` is there because "Models
retain pipeline state across mask and screen passes" (`layers-pass.ts`, line 31). The picking
pass (`modules/core/src/passes/pick-layers-pass.ts`, `getLayerParameters()`, line 143) sets
`blend` too, so a picking pass between two frames leaves its `blend` on the models in the same
way (read from the code, not rendered).

WebGL is not affected: there `applyModelParameters()` replaces the model's parameters with the
layer's on every draw (which loses the model's own parameters for another reason,
`deck-material-pipeline-parameters.md`), and `ShadowMapEffect` requires WebGPU.

## Proposed fix

`../patches/deck.gl/deck-webgpu-shadow-pass-parameters.patch` (branch
`qa/deck-webgpu-shadow-pass-parameters`, 1 file, +16 −1). `applyModelParameters()` keeps, per
WebGPU model (a module-level `WeakMap`), the parameters a draw composed from and the parameters it
set. The next draw composes from the former, unless the model's parameters are no longer the
object deck.gl set; then the owner has replaced them, and they are the new base. What wins over
what is as on master: the model's parameters, then the layer's polygon offset, then the pass and
layer parameters. `modelsAfterDraw` still shows what the last draw used.

Known limits:

- An owner that sets new parameters by spreading `model.parameters` after a draw spreads what
  deck.gl composed for that draw into its new base, as on master. After a screen pass that is
  harmless (the next screen pass sets the same keys again); after a picking pass, the picking
  `blend` would be kept. Not tested.
- One `WeakMap` lookup and write per model per draw; `setParameters` calls and pipeline switches
  are as on master (not measured).

How it combines with the three parameter branches of section 2A (tested on a temporary local
branch, since deleted; the existing `qa/*` branches are unchanged):

- `deck-material-pipeline-parameters` (ScenegraphLayer, WebGL): another file; applies cleanly in
  either order. Its restore in `ScenegraphLayer.draw()` also runs on WebGPU, where it sets a value
  equal to what this change just set, so luma.gl keeps the object and the record stays valid.
- `deck-webgpu-depth-bias`: conflicts, in the same lines of `applyModelParameters()`. That branch
  already stops the leak as a side effect, by composing from a snapshot taken at each model's
  first draw. Rebased onto this change it keeps only its own rule (a model's own depth bias wins
  over the layer's polygon offset), reading the bias from this change's base; the snapshot goes,
  and with it its staleness (an owner's later `setParameters` is seen). One new caveat: if an
  owner spreads `model.parameters` after a draw, the base then contains the `depthBias: 0` deck.gl
  wrote, and the rebased check would treat it as the model's own bias.
- `deck-webgpu-model-depth-state` (stacked on `deck-webgpu-depth-bias`): its `layer.ts` hunk
  conflicts only in context; resolved by spreading its default depth state under this change's
  base.

With all four in that order (this change, `deck-material-pipeline-parameters`, then the two
rebased), the after images of `deck-webgpu-depth-bias`, `deck-webgpu-model-depth-state`,
`deck-webgpu-depth-bias-shadow-pass` and `deck-material-pipeline-parameters` (WebGL) were identical
to the committed ones (RMSE 0), and `deck-webgpu-shadow-pass-parameters` matched this branch
(0.00008). The other order (this change on top of the depth-bias stack) conflicts and adds
nothing: the snapshot already composes from the model's own parameters. This change on its own as
the after of `deck-webgpu-depth-bias-shadow-pass` gives the same image as `qa/deck-webgpu-depth-bias`
(RMSE 0 between the two) and the same `modelsAfterDraw`.

## Not verified

- The picking, mask, collision-filter and terrain passes, which override parameters the same way;
  only the shadow caster pass was rendered.
- A map view, where the shadow itself is drawn (`luma-pipeline-depth-format`); the cases here use
  an orbit view so that the comparison with the no-effect scene is not dominated by the shadow.
  `luma-pipeline-depth-format` rerun with this branch under both variants: its images change by
  0.006 in each variant (the alpha-0 check next to "Opaque" is blended again instead of written as
  a hole), its before-to-after RMSE stays 0.055, and its `modelsAfterDraw` match
  `modelsAtCreation`.
- deck.gl's unit tests, lint and type check were not run (partial clones without the test
  folders). Frame time was not measured.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` with `qa/luma-pipeline-depth-format`
  (`bfeddbccb`), loaders.gl master `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source.
- Chrome 158.0.8127.37, headless, macOS 26.3; WebGPU on the Apple M1 Max Metal adapter
  (`metal-3`), WebGL2 on ANGLE Metal.
