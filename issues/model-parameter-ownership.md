# Design note: who owns a model's pipeline parameters in deck.gl

## Summary

luma.gl models carry pipeline parameters that their owner sets. luma.gl's glTF path derives cull
mode, front face, depth state and blending from each material. Applications set more, such as a
depth bias for a decal or depth writes turned off for glass. deck.gl's `Layer` treats every model's
parameters as its own and overwrites them before each draw, differently on each backend. The cases
below are the same loss seen from different sides. This note lists where the loss happens on
current master and the shapes a single fix could take. It does not pick one.

| Case | Parameter lost | Backend | Where |
| --- | --- | --- | --- |
| [deck-material-pipeline-parameters](deck-material-pipeline-parameters.md) | `depthWriteEnabled` set by the application on a BLEND material | WebGL | 1 |
| [deck-material-pipeline-parameters-cull-mode](deck-material-pipeline-parameters.md) | `cullMode: 'back'` from single-sided glTF materials | WebGL | 1 |
| [deck-material-pipeline-parameters-depth-bias](deck-material-pipeline-parameters.md) | `depthBias` set by the application | WebGL | 1 |
| [deck-webgpu-depth-bias](deck-webgpu-depth-bias.md) | `depthBias` set by the application | WebGPU | 1 |
| [deck-webgpu-model-depth-state](deck-webgpu-model-depth-state.md) | `depthWriteEnabled` from the material or the application | WebGPU | 2, 3 |
| luma-mirrored-node-front-face (another case in this project) | `frontFace: 'cw'` that luma.gl would set under a mirrored node | WebGL | 1 |
| deck-webgpu-depth-bias-shadow-pass (see `deck-webgpu-depth-bias.md`) | `blend` and `cullMode` from the material, replaced by the shadow caster pass's for the next screen pass | WebGPU | 1, 4 |

The page's diagnostics show the loss directly. For each case, `result.json` records the models'
parameters at three points. `modelsAtCreation` holds them right after luma.gl built them,
`modelsWithCaseParameters` after the application's rules, and `modelsAfterDraw` after the frames
were drawn. On WebGL master, every parameter of every model reads `(default)` after the first draw.
On WebGPU master, `depthWriteEnabled` reads `true` and `depthBias` reads `0` for every model.

## Where a model's own parameters are overwritten

The places below are in deck.gl master 52a139b.

1. **`applyModelParameters()` in `modules/core/src/lib/layer.ts`.** `Layer._drawLayer()` calls it
   before every draw of every pass.
   - On WebGL, `model.setParameters(parameters)` replaces the model's parameters with the layer's
     draw parameters. They combine the pass defaults, `Deck.props.parameters`, and the view's and
     the layer's `parameters`. Everything the owner set is gone after the first draw. luma.gl then
     applies the replaced object around the draw call, inside deck.gl's `withParametersWebGL()`
     scope.
   - On WebGPU, the call is `model.setParameters({...model.parameters, depthBias, depthBiasSlopeScale,
     ...pipelineParameters})`. The model's parameters survive, but the function always stamps
     `depthBias` and `depthBiasSlopeScale` from the layer's polygon offset, and the pass's pipeline
     parameters go on top. Because the function composes from what the previous draw left on the
     model, parameters set for one pass stay on the model for the next. The section "Leaks between
     passes" below describes this. The function carries
     `TODO(ibgreen): model.setParameters currently wipes parameters. Semantics TBD.`
2. **`WEBGPU_DEFAULT_DRAW_PARAMETERS` in `modules/core/src/passes/layers-pass.ts`.**
   `LayersPass._getDrawLayerParams()` merges it first into every layer's draw parameters. It holds
   `depthWriteEnabled: true`, `depthCompare: 'less-equal'`, `colorMask` and premultiplied blend
   factors. Through place 1, these go over each model's own parameters on WebGPU, so every model
   writes depth.
3. **`_getModelOptions()` in `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`.** On
   WebGPU it passes `parameters: {depthWriteEnabled: true, depthCompare: 'less-equal'}` as a glTF
   model option. luma.gl's `createGLTFModel()` spreads model options last, as
   `{...defaults, ...material.parameters, ...modelOptions.parameters}`. The model option therefore
   overrides the material's depth state when luma.gl creates the model, before place 1 runs.
4. **Pass overrides.** `PickLayersPass.getLayerParameters()` in `passes/pick-layers-pass.ts`,
   `ShadowPass.getLayerParameters()` in `passes/shadow-pass.ts` and
   `CascadeCasterPass.getLayerParameters()` in `effects/lighting/shadow-map-effect.ts` set blending,
   depth state, depth bias and cull mode for their pass. Overriding a model for picking or a shadow
   map is intended. The only question is whether the override is per draw or written into the
   model.

## Leaks between passes on WebGPU

Because place 1 composes from `model.parameters` on WebGPU, whatever a pass sets stays on the model
until something sets it again. With deck.gl's `ShadowMapEffect` on, its caster pass draws every
layer with `blend: false` and `cullMode: 'none'`, and the screen pass that follows keeps both. The
case `deck-webgpu-depth-bias-shadow-pass` shows this. It runs luma.gl's depth-format fix under both
variants so that the shadow passes validate. On master, `modelsAfterDraw` reads `blend: false` and
`cullMode: 'none'` for all nine models of `AlphaBlendModeTest`. The screen pass therefore draws the
BLEND materials unblended and the single-sided bed without culling. With
`qa/deck-webgpu-depth-bias`, which composes from a record of each model's own parameters,
`modelsAfterDraw` matches `modelsAtCreation`. RMSE is the normalized root-mean-square error between
two images. The images differ only a little in that scene, with RMSE 0.006, so the diagnostics are
the evidence. The same applies to the picking pass, for `blend` and the blend constants, whenever a
picking pass runs between two screen frames. That was not tested here.

## What the current fixes do

The three deck.gl branches work around the loss per backend and do not settle ownership:

- `deck-material-pipeline-parameters` is for WebGL. ScenegraphLayer records each model's parameters
  when it creates the scenegraph. In `draw()`, after `Layer` replaced them, it sets
  `{...own, ...model.parameters}`. Layer-level parameters still win on keys that both set, and the
  model's other keys come back. The fix covers only ScenegraphLayer, and it does not see a change
  that the owner makes after creation.
- `deck-webgpu-depth-bias` is for WebGPU. `applyModelParameters()` records each model's parameters
  at its first draw, in a `WeakMap` in `layer.ts`. It composes from that record instead of from
  the previous draw. A model's own `depthBias` wins over the layer's polygon offset. This fix has
  the same staleness.
- `deck-webgpu-model-depth-state` is for WebGPU and sits on top of the previous one. The pass's
  default depth state goes under the model's own parameters, and ScenegraphLayer no longer passes
  `depthWriteEnabled` as a model option. Blend factors stay over the model's own, because the
  WebGPU layer shaders write premultiplied color.

## Options for one fix

Each option needs a precedence rule for three sources:

- The pass defaults, which are the WebGPU attachment state and premultiplied blending.
- The explicit layer parameters. These are `Deck.props.parameters`, the view and layer
  `parameters` props, and pass overrides such as picking.
- The model's own parameters.

1. **Model's own parameters win over pass defaults, and explicit layer parameters win over the
   model.** Compose `{...passDefaults, ...own, ...explicitLayerParameters}` on both backends. This
   needs `own` kept apart from what deck.gl writes. That can be a snapshot, as the branches take,
   which goes stale if the owner changes the model later. It can also be option 4. This option
   keeps `layer.props.parameters` as a way to force state on all of a layer's models.
2. **Model's own parameters win over everything except pass overrides.** Compose
   `{...passDefaults, ...explicitLayerParameters, ...own, ...passOverrides}`. This matches what
   WebGL already does for state set with `withParametersWebGL()`, because luma.gl applies model
   parameters inside it. An application can then no longer force `depthTest: false`, for example,
   on a ScenegraphLayer through the layer's `parameters`.
3. **Stop writing layer parameters into models on WebGL.** deck.gl already applies the layer's
   parameters as WebGL state with `withParametersWebGL()` around `draw()`. Without
   `model.setParameters(parameters)`, the model's own parameters would apply on top, with option
   2's precedence and no snapshot. WebGPU has no global state, so it still needs one of the other
   options. The two backends would follow the same rule only if WebGPU implements option 2.
4. **Separate base and per-draw parameters in luma.gl.** For example, a model keeps the parameters
   that its owner set. The draw call, or a separate override setter, takes per-draw parameters that
   luma.gl merges for the pipeline without replacing the base. deck.gl would pass the layer's and
   the pass's parameters per draw and never call `setParameters`. luma.gl's
   `Model.draw(renderPass, {parameters})` already scopes render-pass state to one draw in this way.
   That state is the viewport, the scissor and the blend constant. This option would extend it to
   pipeline parameters. It addresses the `TODO` in `applyModelParameters()` at its source and
   removes the snapshots. The cost is an API change in luma.gl and, on WebGPU, a pipeline lookup
   keyed by the merged parameters on each draw.
5. **Leave core alone and let layers that own model state restore it**, as the WebGL branch does
   for ScenegraphLayer. This is the smallest change. Every such layer has to repeat it, and it
   re-applies parameters on every draw.

These points hold whichever option is chosen:

- ScenegraphLayer's WebGPU model option, place 3, overrides material state at creation. It is worth
  removing in any case, because it duplicates the pass default.
- luma.gl's glTF path turns depth writes off only for `KHR_materials_transmission` materials and
  for `KHR_materials_variants` mappings, not for plain `BLEND` materials. The code is
  `applyAlphaBlendParameters()` in `modules/engine/src/gltf/parsers/parse-pbr-material.ts`. Neither
  library sorts blended primitives after opaque ones. On public glTF models, the depth-write loss is
  therefore visible only when the application sets the parameter, which is what the cases here do.
