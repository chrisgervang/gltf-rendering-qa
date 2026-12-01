# ScenegraphLayer: models' own pipeline parameters are replaced before every WebGL draw

## Summary

On WebGL, `Layer._drawLayer()` replaces each model's pipeline parameters with the layer's draw
parameters before every draw, so parameters set by the model's owner never reach the GPU: luma.gl's
glTF material state (single-sided materials lose back-face culling) and parameters the application
sets (depth writes off for a blended material, a depth bias for a decal). WebGPU keeps cull mode
but loses depth writes and depth bias for other reasons (`deck-webgpu-model-depth-state.md`,
`deck-webgpu-depth-bias.md`).

## Reproduction

Three cases in this project, all on WebGL with `ScenegraphLayer`, `OrbitView` (Y up), deck.gl
master against the proposed branch:

1. Depth writes. Khronos `AlphaBlendModeTest` (glb), seen from the front. The application sets
   `depthWriteEnabled: false` on the models of the `BLEND` material `MatBlend` (the "Blend" test
   panel and an alpha-0 red X drawn over a green check mark) in the layer's `getScene`, as
   applications do because neither library sorts blended primitives after opaque ones.
   `npm run qa -- --case deck-material-pipeline-parameters`.
2. Cull mode. Khronos `NegativeScaleTest` (glb), from the front; no application parameters.
   `npm run qa -- --case deck-material-pipeline-parameters-cull-mode`.
3. Depth bias. Two coplanar copies of Khronos `TextureTransformTest` (the second turned 180 degrees
   in the plane and moved 0.01 sideways in it), layer polygon offsets off, `depthBias: -8,
   depthBiasSlopeScale: -1` set by the application on the second copy's models.
   `npm run qa -- --case deck-material-pipeline-parameters-depth-bias`.

The page's diagnostics in each `result.json` list the models' parameters after luma.gl built them
(`modelsAtCreation`), after the application set its own (`modelsWithCaseParameters`) and after the
frames were drawn (`modelsAfterDraw`). On WebGL master every parameter of every model reads
`(default)` after drawing: `cullMode`, `frontFace`, `depthWriteEnabled`, `depthCompare`,
`depthBias` and `blend`.

## Actual

1. The alpha-0 X keeps writing depth and hides the check mark drawn after it: a grey square next to
   "Blend". The panel also writes depth and hides the wall behind it, which is drawn after it.
   `../results/deck-material-pipeline-parameters/webgl-before.png`, enlarged:
   `../results/deck-material-pipeline-parameters/webgl-before-crop.png`.
2. Back faces are drawn: red X marks in the "back" column of both rows, the README's "No Back-Face
   Culling" failure (`screenshot/no-backface-culling.jpg` in the model folder).
   `../results/deck-material-pipeline-parameters-cull-mode/webgl-before.png`.
3. The copies z-fight. `../results/deck-material-pipeline-parameters-depth-bias/webgl-before.png`.

## Expected

With the proposed branch (side by side: `webgl-sheet.png` and `webgl-sheet-crop.png` in each
results folder):

1. The check mark shows next to "Blend", as in the Khronos screenshot
   (`screenshot/screenshot_large.jpg`); `modelsAfterDraw` shows `depthWriteEnabled: false` for
   `MatBlend`. `../results/deck-material-pipeline-parameters/webgl-after-crop.png`. RMSE before to
   after: 0.0570 (crop 0.130). The panel itself disappears: the bed, drawn after it in scene
   order, now covers it, because without depth writes nothing stops a surface drawn later behind
   it. That is the missing sort, not this change; the "Opaque" panel's red X is a separate,
   unchanged problem (alpha applied to an `OPAQUE` material because blending is on for all layers).
2. The "scale 1.0" row passes (check marks in all three columns).
   `../results/deck-material-pipeline-parameters-cull-mode/webgl-after.png`, RMSE 0.0382. In the
   "scale -1.0" row the front face is now culled instead (a red X under "front"), the README's
   "Negative Scale with Back-Face Culling" failure. That cell passed on master only because nothing
   was culled; luma.gl master does not reverse the winding under a mirrored node. With luma.gl's
   `luma-mirrored-node-front-face` as well, every cell passes (another case in this project,
   `luma-mirrored-node-front-face-with-deck-parameters`).
3. The second copy wins cleanly everywhere.
   `../results/deck-material-pipeline-parameters-depth-bias/webgl-after.png`, RMSE 0.130.

The branch changes nothing on WebGPU in any of the three (WebGPU RMSE 0, 0.0002 and 0; below 0.001
is run-to-run noise).

## Cause

`modules/core/src/lib/layer.ts`, `applyModelParameters()`, called from `Layer._drawLayer()` before
every draw of every pass. Its WebGL branch is

```ts
model.setParameters(parameters);
```

where `parameters` are the layer's draw parameters (pass defaults, `Deck.props.parameters`, the
view's and the layer's `parameters`). `Model.setParameters()` replaces the model's parameters, so
what luma.gl derived from the glTF material (`cullMode`, `frontFace`, `depthCompare`, blending,
`depthWriteEnabled` for transmission materials) and what the application set are gone after the
first draw. luma.gl applies a model's parameters around each WebGL draw call, inside deck.gl's
`withParametersWebGL()` scope, so it would honour them if they were still there.

This is one of several places where deck.gl overwrites parameters a model's owner set; see
`model-parameter-ownership.md`.

## Proposed fix

`../patches/deck.gl/deck-material-pipeline-parameters.patch` (branch
`qa/deck-material-pipeline-parameters`, 1 file, +7): ScenegraphLayer records each model's
parameters when its scenegraph is created and, in `draw()`, sets `{...own, ...model.parameters}`
after `Layer` has replaced them. The layer's parameters still win on keys both set; the model's
other keys come back.

Known limits:

- It is a workaround in one layer, not a fix in `Layer`: other layers whose models carry their own
  state would need the same, and the ownership rule stays implicit
  (`model-parameter-ownership.md` lists the options).
- The record is taken when the scenegraph is created. Parameters the application sets later (after
  `getScene` returns) are replaced on the next draw.
- Two `setParameters` calls per model per draw. On WebGL, `Model.setParameters()` marks the model
  for redraw, but `Layer._getNeedsRedraw()` does not read model redraw flags, so this should not
  keep Deck redrawing while idle (read from the code, not measured).
- It exposes luma.gl's mirrored-node winding problem on WebGL (Expected, item 2).

## Environment

- deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, luma.gl master
  `aa7dd814892f9bd2f1128e128e12defa290cb064`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` (all 2026-11-30), run from source.
- Chrome 158.0.8127.37, headless, macOS 26.3; WebGL2 on ANGLE Metal (Apple M1 Max), WebGPU on the
  Metal adapter (`metal-3`).
