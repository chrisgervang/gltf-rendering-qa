# core: a model's own depth bias is replaced by the layer's polygon offset on WebGPU

## Summary

On WebGPU, `Layer._drawLayer()` writes the layer's polygon offset into `depthBias` and
`depthBiasSlopeScale` of every model it draws, so a depth bias the model's owner set (for example
to keep a decal mesh in front of the surface it lies on) is replaced by the layer's (0 when
`getPolygonOffset` is off, otherwise the same value for every model of the layer). Coplanar
meshes of one layer z-fight even though the application gave one of them a bias.

## Reproduction

- Model: Khronos `TextureTransformTest` (glTF, `KHR_texture_transform` left to luma.gl), drawn
  twice by two `ScenegraphLayer`s. The second copy is turned 180 degrees in the model's plane (so
  its coloured row lies on the first copy's white row) and moved 0.01 units sideways in that
  plane. Both copies are exactly coplanar.
- The application sets `depthBias: -8, depthBiasSlopeScale: -1` on every model of the second copy
  in `getScene` (case option `modelParameters`).
- `getPolygonOffset: null` on both layers. Two meshes of one layer share the layer's offset, so a
  per-model bias is the only way to separate them; switching the layer offsets off reproduces that
  with two layers (with layer offsets on, the second layer's offset alone separates the copies).
- View: `OrbitView`, Y up, looking down at 25 degrees from 20 degrees to the side.
- Backend: WebGPU.
- In this project: `npm run qa -- --case deck-webgpu-depth-bias` (case file
  `cases/deck-webgpu-depth-bias.json`).

## Actual

The two copies z-fight across all six cells (WebGPU, deck.gl master):
`../results/deck-webgpu-depth-bias/webgpu-before.png`. The page's diagnostics in
`../results/deck-webgpu-depth-bias/result.json` show the second copy's models with `depthBias -8`
before the first draw (`extraLayers[0].modelsWithCaseParameters`) and `depthBias 0`,
`depthBiasSlopeScale 0` after it (`extraLayers[0].modelsAfterDraw`).

## Expected

The second copy covers the first everywhere: arrows on the top row, upside-down check marks on the
bottom row. With the proposed fix: `../results/deck-webgpu-depth-bias/webgpu-after.png`
(side by side: `../results/deck-webgpu-depth-bias/webgpu-sheet.png`; RMSE between before and after
0.141). The models keep `depthBias -8` after drawing. On WebGPU some small marker quads of the
model are missing in both images (meshes drawn from several nodes, a separate problem: the
`luma-webgpu-shared-mesh` case in this project); WebGL draws them.

WebGL loses the same bias on master for another reason (the WebGL branch of the same function
replaces all model parameters; see `deck-material-pipeline-parameters.md`), so the WebGL images of
this case are identical before and after (RMSE 0).

## Cause

`modules/core/src/lib/layer.ts`, `applyModelParameters()`, WebGPU branch, called from
`Layer._drawLayer()` before every draw:

```ts
model.setParameters({
  ...model.parameters,
  ...(model.topology.startsWith('triangle') && {
    depthBias: Math.round(polygonOffset[1]),
    depthBiasSlopeScale: polygonOffset[0]
  }),
  ...webGPUDrawParameters?.pipelineParameters
});
```

The layer's polygon offset is spread over whatever the model had, unconditionally. Because the
function composes from `model.parameters`, it also composes from what the previous draw (possibly
another pass) left on the model; the code carries `TODO(ibgreen): model.setParameters currently
wipes parameters. Semantics TBD.` That second effect is visible with deck.gl's `ShadowMapEffect`:
its caster pass sets `blend: false` and `cullMode: 'none'`, and the screen pass keeps them
(`npm run qa -- --case deck-webgpu-depth-bias-shadow-pass`: on master, `modelsAfterDraw` reads
`blend: false` and `cullMode: 'none'` for all nine models; with the proposed fix it matches
`modelsAtCreation`; the images differ little, RMSE 0.006). On WebGL, luma.gl applies a model's `depthBias` as
`polygonOffset` over the layer's, so the model's bias would win there, if the WebGL branch did not
replace the parameters first.

This is one of several places where deck.gl overwrites parameters a model's owner set; see
`model-parameter-ownership.md`.

## Proposed fix

`../patches/deck.gl/deck-webgpu-depth-bias.patch` (branch `qa/deck-webgpu-depth-bias`, 1 file,
+18 −6): record each model's parameters the first time a layer draws it (a module-level `WeakMap`
in `layer.ts`), compose from that record instead of from the previous draw, and apply the layer's
polygon offset only to models without their own `depthBias`/`depthBiasSlopeScale`. The layer's
pipeline parameters still go on top. As a side effect, parameters one pass sets no longer stay on
the model for the next pass.

Known limits:

- The record is taken at the first draw. A depth bias (or any parameter) the owner changes after
  that is not seen; the owner's later `setParameters` is overwritten by the record on the next draw.
- A model's own bias replaces the layer's offset rather than adding to it, as luma.gl does on
  WebGL. Whether layer offsets should add to model biases is open.
- It settles nothing for WebGL and leaves the ownership question to a broader change
  (`model-parameter-ownership.md`).

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` (all 2026-11-30), run from source.
- Chrome 158.0.8127.37, headless, macOS 26.3; WebGPU on the Apple M1 Max Metal adapter
  (`metal-3`), WebGL2 on ANGLE Metal.
