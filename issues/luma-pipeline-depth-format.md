# core: glTF pipelines keep depth24plus in a depth32float pass, so deck.gl ShadowMapEffect fails on WebGPU

## Summary

With a glTF model in the scene, every pass of deck.gl's `ShadowMapEffect` on WebGPU fails
validation. The shadow map is `depth32float`, but the glTF model's pipeline is built for
`depth24plus`. The pipeline takes `parameters.depthFormat`, which luma.gl's glTF path sets, before
the format of the depth attachment it draws into. No shadow is drawn.

## Reproduction

- Model: Khronos `AlphaBlendModeTest` as a glb. deck.gl's `ScenegraphLayer` draws it standing
  upright in a `MapView` at zoom 22.4 and pitch 60.
- Effects: deck.gl's `LightingEffect` with an ambient light and one directional light, and
  `new ShadowMapEffect({direction: [0.4, 0.6, -1], quality: 'balanced', shadowColor: [0, 0, 0, 0.6]})`.
  The case option `shadowMap` adds that effect.
- Backend: WebGPU. `ShadowMapEffect` throws on WebGL.
- Command, in this project: `npm run qa -- --case luma-pipeline-depth-format`. The case file is
  `cases/luma-pipeline-depth-format.json`.

## Actual

The before image `../results/luma-pipeline-depth-format/webgpu-before.png` shows no shadow. WebGPU
reports 36 validation errors in the first few frames, each followed by an invalid command buffer.
The errors are in `backends.webgpu.before.errors` in
`../results/luma-pipeline-depth-format/result.json`. One error reads as follows:

```text
Attachment state of [RenderPipeline "model-cached"] is not compatible with [RenderPassEncoder "directional-shadow-pass-57"].
[RenderPassEncoder "directional-shadow-pass-57"] expects an attachment state of { colorTargets: [], depthStencilFormat: TextureFormat::Depth32Float, sampleCount: 1 }.
[RenderPipeline "model-cached"] has an attachment state of { colorTargets: [], depthStencilFormat: TextureFormat::Depth24Plus, sampleCount: 1 }.
 - While encoding [RenderPassEncoder "directional-shadow-pass-57"].SetPipeline([RenderPipeline "model-cached"]).
```

## Expected

There should be no validation errors, and the test panels should cast shadows. With the proposed
fix, WebGPU reports no errors. `backends.webgpu.after.errors` holds only luma.gl's usual BLEND
warning. The panels cast shadows on the wall behind them, as
`../results/luma-pipeline-depth-format/webgpu-after.png` shows.
`../results/luma-pipeline-depth-format/webgpu-sheet.png` shows before and after side by side. RMSE
is the normalized root-mean-square error between two images. RMSE before to after is 0.0547.

In an `OrbitView`, which uses cartesian coordinates, the same fix removes the errors too. No shadow
is drawn before or after the fix. The command is
`npm run qa -- --case luma-pipeline-depth-format-orbit-view`. The sheet is
`../results/luma-pipeline-depth-format-orbit-view/webgpu-sheet.png`, with RMSE 0.0082. After the
fix, the only difference is a faint speckled band across the right of the wall, not a shadow shaped
like the panels. That band looks like a separate limit of `ShadowMapEffect` outside geospatial
views, not a limit of this fix. The shadow camera of `ShadowMapEffect` is built from the viewport's
distance scales and center. That limit was not investigated.

Once the shadow passes run, deck.gl master leaves the caster pass's `blend: false` and
`cullMode: 'none'` on the models for the screen pass. `modelsAfterDraw` in `result.json` records
this. That is a deck.gl problem. The case `deck-webgpu-depth-bias-shadow-pass` shows it, and
`deck-webgpu-depth-bias.md` describes it.

## Cause

`modules/core/src/api/adapter/resources/render-pipeline.ts`, `getPipelineDepthStencilFormat()`:

```ts
const format = usesStencil
  ? (props.depthStencilAttachmentFormat ?? parameters.depthFormat ?? 'depth24plus-stencil8')
  : (parameters.depthFormat ?? props.depthStencilAttachmentFormat);
```

Without stencil, `parameters.depthFormat` wins over `props.depthStencilAttachmentFormat`, the format
`GPUVectorModel` syncs from each render pass's depth attachment. luma.gl's `createGLTFModel()` in
`modules/engine/src/gltf/gltf/create-gltf-model.ts` gives every glTF model
`depthFormat: 'depth24plus'` in its default parameters. So the glTF pipeline is incompatible with
any pass whose depth attachment has another format. One example is a pass into the `depth32float`
maps of luma.gl's `ShadowMapRenderer`, which deck.gl's `ShadowMapEffect` uses. WebGPU then rejects
`SetPipeline` and the command buffer.

## Proposed fix

`../patches/luma.gl/luma-pipeline-depth-format.patch` is on branch `qa/luma-pipeline-depth-format`
and changes 1 file, +2 −1. The fix takes the attachment format first and uses
`parameters.depthFormat` as the fallback before an attachment is known. The stencil branch already
does this.

Known limits:

- The fix changes the meaning of `parameters.depthFormat` for pipelines that set it on purpose and
  then draw into a pass with another format. Those pipelines now follow the pass instead of failing.
  That seems to be the intent of syncing attachment formats, but it is a change in behavior.
- Whether `createGLTFModel()` should set `depthFormat` at all is a separate question. The fix does
  not touch it.
- With the fix, the shadow draws in a `MapView` only, as described above. Shadow rendering cost was
  not measured here.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, all from 2026-11-30, run from source.
- Chrome 158.0.8127.37, headless, on macOS 26.3. WebGPU runs on the Apple M1 Max Metal adapter,
  `metal-3`.
