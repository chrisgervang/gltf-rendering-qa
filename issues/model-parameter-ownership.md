# Design note: who owns a model's pipeline parameters in deck.gl

## Summary

luma.gl models carry pipeline parameters that their owner sets: luma.gl's glTF path derives cull
mode, front face, depth state and blending from each material, and applications set more (depth
bias for a decal, depth writes off for glass). deck.gl's `Layer` treats every model's parameters as
its own and overwrites them before each draw, differently on each backend. The cases below are the
same loss seen from different sides; this note lists where it happens on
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

The page's diagnostics show the loss directly: `result.json` records, for each case, the models'
parameters right after luma.gl built them (`modelsAtCreation`), after the application's rules
(`modelsWithCaseParameters`) and after the frames were drawn (`modelsAfterDraw`). On WebGL master,
every parameter of every model reads `(default)` after the first draw; on WebGPU master,
`depthWriteEnabled` reads `true` and `depthBias` reads `0` for every model.

## Where a model's own parameters are overwritten (deck.gl master 52a139b)

1. **`modules/core/src/lib/layer.ts`, `applyModelParameters()`, called from `Layer._drawLayer()`
   before every draw of every pass.**
   - WebGL: `model.setParameters(parameters)` replaces the model's parameters with the layer's draw
     parameters (pass defaults, `Deck.props.parameters`, the view's and the layer's `parameters`).
     Everything the owner set is gone after the first draw; luma.gl then applies the replaced
     object around the draw call, inside deck.gl's `withParametersWebGL()` scope.
   - WebGPU: `model.setParameters({...model.parameters, depthBias, depthBiasSlopeScale,
     ...pipelineParameters})`. The model's parameters survive, but `depthBias` and
     `depthBiasSlopeScale` are always stamped from the layer's polygon offset, and the pass's
     pipeline parameters go on top. Because it composes from what the previous draw left on the
     model, parameters set for one pass stay on the model for the next (see "Leaks between passes"
     below). The function carries `TODO(ibgreen): model.setParameters currently wipes parameters.
     Semantics TBD.`
2. **`modules/core/src/passes/layers-pass.ts`, `WEBGPU_DEFAULT_DRAW_PARAMETERS`, merged first into
   every layer's draw parameters in `LayersPass._getDrawLayerParams()`.** It holds
   `depthWriteEnabled: true`, `depthCompare: 'less-equal'`, `colorMask` and premultiplied blend
   factors. Through (1) these go over each model's own parameters on WebGPU, so every model writes
   depth.
3. **`modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`, `_getModelOptions()`.** On
   WebGPU it passes `parameters: {depthWriteEnabled: true, depthCompare: 'less-equal'}` as a glTF
   model option. luma.gl's `createGLTFModel()` spreads model options last
   (`{...defaults, ...material.parameters, ...modelOptions.parameters}`), so the material's depth
   state is overridden when the model is created, before (1) runs.
4. **Pass overrides.** `PickLayersPass.getLayerParameters()` (`passes/pick-layers-pass.ts`),
   `ShadowPass.getLayerParameters()` (`passes/shadow-pass.ts`) and
   `CascadeCasterPass.getLayerParameters()` (`effects/lighting/shadow-map-effect.ts`) set blending,
   depth state, depth bias and cull mode for their pass. Overriding a model for picking or a shadow
   map is intended; the question is only whether the override is per draw or written into the
   model.

## Leaks between passes on WebGPU

Because (1) composes from `model.parameters` on WebGPU, whatever a pass sets stays on the model
until something sets it again. With deck.gl's `ShadowMapEffect` on, its caster pass draws every
layer with `blend: false` and `cullMode: 'none'`, and the screen pass that follows keeps both: in
the case `deck-webgpu-depth-bias-shadow-pass` (luma.gl's depth-format fix under both variants so
the shadow passes validate), `modelsAfterDraw` on master reads `blend: false` and
`cullMode: 'none'` for all nine models of `AlphaBlendModeTest`, so the screen pass draws the BLEND
materials unblended and the single-sided bed without culling. With `qa/deck-webgpu-depth-bias`,
which composes from a record of each model's own parameters, `modelsAfterDraw` matches
`modelsAtCreation`. The images differ only a little in that scene (RMSE 0.006); the diagnostics
are the evidence. The same applies to the picking pass (`blend` and blend constants) whenever a
picking pass runs between two screen frames; not tested here.

## What the current fixes do

The three deck.gl branches work around the loss per backend and do not settle ownership:

- `deck-material-pipeline-parameters` (WebGL): ScenegraphLayer records each model's parameters when
  the scenegraph is created and, in `draw()`, sets `{...own, ...model.parameters}` after `Layer`
  replaced them. Layer-level parameters still win on keys both set; the model's other keys come
  back. Only ScenegraphLayer is covered; a change the owner makes after creation is not seen.
- `deck-webgpu-depth-bias` (WebGPU): `applyModelParameters()` records each model's parameters at
  its first draw (a `WeakMap` in `layer.ts`) and composes from that record instead of from the
  previous draw; a model's own `depthBias` wins over the layer's polygon offset. Same staleness.
- `deck-webgpu-model-depth-state` (WebGPU, on top of the previous one): the pass's default depth
  state goes under the model's own parameters, and ScenegraphLayer no longer passes
  `depthWriteEnabled` as a model option. Blend factors stay over the model's own, because the
  WebGPU layer shaders write premultiplied colour.

## Options for one fix

Each needs a precedence rule for the three sources: pass defaults (WebGPU attachment state,
premultiplied blending), explicit layer parameters (`Deck.props.parameters`, view and layer
`parameters` props, pass overrides such as picking), and the model's own parameters.

1. **Model's own parameters win over pass defaults, explicit layer parameters win over the model.**
   Compose `{...passDefaults, ...own, ...explicitLayerParameters}` on both backends. Needs `own`
   kept apart from what deck.gl writes: either a snapshot (as the branches do, stale if the owner
   changes the model later) or option 4. Keeps `layer.props.parameters` as a way to force state
   on all of a layer's models.
2. **Model's own parameters win over everything except pass overrides.** Compose
   `{...passDefaults, ...explicitLayerParameters, ...own, ...passOverrides}`. Matches what WebGL
   already does for state set with `withParametersWebGL()` (luma.gl applies model parameters
   inside it), but an application can no longer force, for example, `depthTest: false` on a
   ScenegraphLayer through the layer's `parameters`.
3. **Stop writing layer parameters into models on WebGL.** deck.gl already applies the layer's
   parameters as WebGL state with `withParametersWebGL()` around `draw()`; without
   `model.setParameters(parameters)` the model's own parameters would apply on top (option 2's
   precedence) with no snapshot. WebGPU has no global state, so it still needs one of the other
   options, and the two backends would follow the same rule only if WebGPU implements option 2.
4. **Separate base and per-draw parameters in luma.gl.** For example, a model keeps the
   parameters its owner set, and the draw call (or a separate override setter) takes per-draw
   parameters that are merged for the pipeline without replacing the base. deck.gl would pass the
   layer's and the pass's parameters per draw and never call `setParameters`. luma.gl's
   `Model.draw(renderPass, {parameters})` already scopes render-pass state (viewport, scissor,
   blend constant) to one draw in this way; this would extend it to pipeline parameters. It
   addresses the `TODO` in `applyModelParameters()` at its source and removes the snapshots, at the
   cost of an API change in luma.gl and, on WebGPU, a pipeline lookup keyed by the merged
   parameters on each draw.
5. **Leave core alone and let layers that own model state restore it**, as the WebGL branch does
   for ScenegraphLayer. Smallest change; every such layer has to repeat it, and it re-applies
   parameters on every draw.

Independent of the option chosen:

- ScenegraphLayer's WebGPU model option (place 3) overrides material state at creation and is
  worth removing in any case; it duplicates the pass default.
- luma.gl's glTF path turns depth writes off only for `KHR_materials_transmission` materials and
  for `KHR_materials_variants` mappings, not for plain `BLEND` materials
  (`modules/engine/src/gltf/parsers/parse-pbr-material.ts`, `applyAlphaBlendParameters()`), and
  neither library sorts blended primitives after opaque ones. On public glTF models the depth-write
  loss is therefore visible only when the application sets the parameter, which is what the cases
  here do.
