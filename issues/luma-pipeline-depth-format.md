# core: glTF pipelines keep depth24plus in a depth32float pass (deck.gl ShadowMapEffect fails on WebGPU)

## Summary

With a glTF model in the scene, every pass of deck.gl's `ShadowMapEffect` on WebGPU fails
validation: the shadow map is `depth32float`, but the glTF model's pipeline is built for
`depth24plus`, because the pipeline takes `parameters.depthFormat` (which luma.gl's glTF path sets)
before the format of the depth attachment it draws into. No shadow is drawn.

## Reproduction

- Model: Khronos `AlphaBlendModeTest` (glb), drawn by deck.gl's `ScenegraphLayer`, standing upright
  in a `MapView` (zoom 22.4, pitch 60).
- Effects: deck.gl's `LightingEffect` (ambient and one directional light) and
  `new ShadowMapEffect({direction: [0.4, 0.6, -1], quality: 'balanced', shadowColor: [0, 0, 0, 0.6]})`
  (case option `shadowMap`).
- Backend: WebGPU (`ShadowMapEffect` throws on WebGL).
- In this project: `npm run qa -- --case luma-pipeline-depth-format` (case file
  `cases/luma-pipeline-depth-format.json`).

## Actual

No shadow (`../results/luma-pipeline-depth-format/webgpu-before.png`), and 36 WebGPU
validation errors in the first few frames, each followed by an invalid command buffer
(`backends.webgpu.before.errors` in `../results/luma-pipeline-depth-format/result.json`):

```text
Attachment state of [RenderPipeline "model-cached"] is not compatible with [RenderPassEncoder "directional-shadow-pass-57"].
[RenderPassEncoder "directional-shadow-pass-57"] expects an attachment state of { colorTargets: [], depthStencilFormat: TextureFormat::Depth32Float, sampleCount: 1 }.
[RenderPipeline "model-cached"] has an attachment state of { colorTargets: [], depthStencilFormat: TextureFormat::Depth24Plus, sampleCount: 1 }.
 - While encoding [RenderPassEncoder "directional-shadow-pass-57"].SetPipeline([RenderPipeline "model-cached"]).
```

## Expected

No validation errors, and the test panels cast shadows. With the proposed change: no WebGPU errors
(`backends.webgpu.after.errors` holds only luma.gl's usual BLEND warning), and the panels cast
shadows on the wall behind them: `../results/luma-pipeline-depth-format/webgpu-after.png` (side by
side: `../results/luma-pipeline-depth-format/webgpu-sheet.png`; RMSE before to after 0.0547).

In an `OrbitView` (cartesian coordinates) the same change removes the errors too, but no shadow is
drawn before or after: `npm run qa -- --case luma-pipeline-depth-format-orbit-view`,
`../results/luma-pipeline-depth-format-orbit-view/webgpu-sheet.png` (RMSE 0.0082). After the change, the only
difference is a faint speckled band across the right of the wall, not a shadow shaped like the
panels. That looks like a separate limit of `ShadowMapEffect` outside geospatial views (not
investigated; its shadow camera is built from the viewport's distance scales and centre), not of
this change.

Once the shadow passes run, deck.gl master leaves the caster pass's `blend: false` and
`cullMode: 'none'` on the models for the screen pass (`modelsAfterDraw` in `result.json`); that is
a deck.gl problem, shown in the case `deck-webgpu-depth-bias-shadow-pass` and described in
`deck-webgpu-depth-bias.md`.

## Cause

`modules/core/src/api/adapter/resources/render-pipeline.ts`, `getPipelineDepthStencilFormat()`:

```ts
const format = usesStencil
  ? (props.depthStencilAttachmentFormat ?? parameters.depthFormat ?? 'depth24plus-stencil8')
  : (parameters.depthFormat ?? props.depthStencilAttachmentFormat);
```

Without stencil, `parameters.depthFormat` wins over `props.depthStencilAttachmentFormat`, the format
`GPUVectorModel` syncs from each render pass's depth attachment. luma.gl's `createGLTFModel()`
(`modules/engine/src/gltf/gltf/create-gltf-model.ts`) gives every glTF model
`depthFormat: 'depth24plus'` in its default parameters, so in any pass whose depth attachment has
another format, such as the `depth32float` maps of luma.gl's `ShadowMapRenderer` used by deck.gl's
`ShadowMapEffect`, the glTF pipeline is incompatible and WebGPU rejects `SetPipeline` and the
command buffer.

## Proposed fix

`../patches/luma.gl/luma-pipeline-depth-format.patch` (branch `qa/luma-pipeline-depth-format`,
1 file, +2 −1): take the attachment format first, `parameters.depthFormat` as the fallback before
an attachment is known, as the stencil branch already does.

Known limits:

- It changes the meaning of `parameters.depthFormat` for pipelines that set it on purpose and then
  draw into a pass with another format: they now follow the pass instead of failing. That seems to
  be the intent of syncing attachment formats, but it is a behaviour change.
- Whether `createGLTFModel()` should set `depthFormat` at all is a separate question; the change
  does not touch it.
- The shadow then draws in a `MapView` only (above). Shadow rendering cost was not measured here.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064`, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` (all 2026-11-30), run from source.
- Chrome 158.0.8127.37, headless, macOS 26.3; WebGPU on the Apple M1 Max Metal adapter
  (`metal-3`).
