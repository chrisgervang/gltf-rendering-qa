# core: a model's own depth bias is replaced by the layer's polygon offset on WebGPU

## Summary

On WebGPU, `Layer._drawLayer()` writes the layer's polygon offset into `depthBias` and
`depthBiasSlopeScale` of every model it draws. The layer's value therefore replaces a depth bias
that the model's owner set, for example to keep a decal mesh in front of the surface it lies on.
The layer's value is 0 when `getPolygonOffset` is off, and otherwise the same value for every model
of the layer. Coplanar meshes of one layer z-fight even though the application gave one of them a
bias.

## Reproduction

- Model: Khronos `TextureTransformTest` as glTF, with `KHR_texture_transform` left to luma.gl. Two
  `ScenegraphLayer`s draw it twice. The second copy is turned 180 degrees in the model's plane, so
  that its colored row lies on the first copy's white row. It is also moved 0.01 units sideways in
  that plane. Both copies are exactly coplanar.
- In `getScene`, the application sets `depthBias: -8, depthBiasSlopeScale: -1` on every model of
  the second copy. The case option for this is `modelParameters`.
- Both layers have `getPolygonOffset: null`. Two meshes of one layer share the layer's offset, so a
  per-model bias is the only way to separate them. Switching the layer offsets off reproduces that
  with two layers. With layer offsets on, the second layer's offset alone separates the copies.
- View: an `OrbitView` with Y up looks down at 25 degrees from 20 degrees to the side.
- Backend: WebGPU.
- In this project: `npm run qa -- --case deck-webgpu-depth-bias`. The case file is
  `cases/deck-webgpu-depth-bias.json`.

## Actual

On WebGPU and deck.gl master, the two copies z-fight across all six cells, as
`../results/deck-webgpu-depth-bias/webgpu-before.png` shows. The page's diagnostics in
`../results/deck-webgpu-depth-bias/result.json` show the second copy's models with `depthBias -8`
before the first draw, in `extraLayers[0].modelsWithCaseParameters`. After the draw they show
`depthBias 0` and `depthBiasSlopeScale 0`, in `extraLayers[0].modelsAfterDraw`.

## Expected

The second copy covers the first everywhere. Arrows show on the top row and upside-down check marks
on the bottom row. The render with the proposed fix is
`../results/deck-webgpu-depth-bias/webgpu-after.png`, and the side-by-side sheet is
`../results/deck-webgpu-depth-bias/webgpu-sheet.png`. RMSE is the normalized root-mean-square error
between two images. The RMSE between before and after is 0.141. The models keep `depthBias -8`
after drawing. On WebGPU some small marker quads of the model are missing in both images. Those
meshes are drawn from several nodes, which is a separate problem that the `luma-webgpu-shared-mesh`
case in this project covers. WebGL draws them.

WebGL loses the same bias on master for another reason. The WebGL branch of the same function
replaces all model parameters, as `deck-material-pipeline-parameters.md` describes. The WebGL
images of this case are therefore identical before and after, with RMSE 0.

## Cause

The WebGPU branch of `applyModelParameters()` in `modules/core/src/lib/layer.ts` causes this.
`Layer._drawLayer()` calls it before every draw. The branch is the following:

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

The function spreads the layer's polygon offset over whatever the model had, without a condition.
Because the function composes from `model.parameters`, it also composes from what the previous draw
left on the model, which may be another pass. The code carries
`TODO(ibgreen): model.setParameters currently wipes parameters. Semantics TBD.` deck.gl's
`ShadowMapEffect` shows that second effect. Its caster pass sets `blend: false` and
`cullMode: 'none'`, and the screen pass keeps them. The case is
`npm run qa -- --case deck-webgpu-depth-bias-shadow-pass`. On master, `modelsAfterDraw` reads
`blend: false` and `cullMode: 'none'` for all nine models. With the proposed fix it matches
`modelsAtCreation`. The images differ little, with RMSE 0.006. On WebGL, luma.gl applies a model's
`depthBias` as `polygonOffset` over the layer's. The model's bias would therefore win there if the
WebGL branch did not replace the parameters first.

This is one of several places where deck.gl overwrites parameters that a model's owner set.
`model-parameter-ownership.md` describes them.

## Proposed fix

The proposed fix is now `../patches/deck.gl/deck-webgpu-model-depth-parameters.patch`, on branch
`chr/webgpu-model-depth-parameters`. It is written on deck.gl master of 2026-12-03, stacked on
deck.gl#11436, and also fixes `deck-webgpu-model-depth-state.md`. The case
`deck-webgpu-depth-bias-core` renders it, and `model-parameter-ownership.md` describes the design.
It takes the depth-bias rule of the patch below and drops that patch's snapshot, because
deck.gl#11436 keeps a record that does not go stale. The patch below came first and is kept for
comparison.

The patch is `../patches/deck.gl/deck-webgpu-depth-bias.patch`, on branch
`qa/deck-webgpu-depth-bias`. It changes 1 file, +18 −6. The fix records each model's parameters the
first time a layer draws it, in a module-level `WeakMap` in `layer.ts`. It composes from that record
instead of from the previous draw. It applies the layer's polygon offset only to models without
their own `depthBias`/`depthBiasSlopeScale`. The layer's pipeline parameters still go on top. As a
side effect, parameters that one pass sets no longer stay on the model for the next pass.

Known limits:

- The fix takes the record at the first draw. It does not see a depth bias or any other parameter
  that the owner changes after that. On the next draw, the record overwrites the owner's later
  `setParameters`.
- A model's own bias replaces the layer's offset rather than adding to it, as luma.gl does on
  WebGL. Whether layer offsets should add to model biases is open.
- It settles nothing for WebGL and leaves the ownership question to a broader change, which
  `model-parameter-ownership.md` describes.

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source. All three are from 2026-11-30.
- Headless Chrome 158.0.8127.37 runs on macOS 26.3. WebGPU runs on the Apple M1 Max Metal adapter,
  `metal-3`, and WebGL2 on ANGLE's Metal backend.
