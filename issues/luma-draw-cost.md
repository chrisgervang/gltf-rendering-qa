# engine: where a ScenegraphLayer frame's CPU time goes once unchanged uniform blocks are skipped

## Summary

With the uniform upload fix (`luma-upload-changed-uniforms`) applied, a deck.gl `ScenegraphLayer`
frame of `CarConcept` (109 draws) still costs 5.3 ms of main-thread time on WebGL2 and 6.1 ms on
WebGPU, about 0.05 ms per draw. A CPU profile of forced redraws shows most of it still in uniform handling: deck.gl sets the same
layer-wide shader props on every model every frame, and luma.gl merges, flattens and compares them
per model before it can tell they did not change. This is an observation with numbers, not a fix.

## Reproduction

- Model: Khronos glTF-Sample-Assets `CarConcept` (`glTF-Binary`, 109 primitives, static), the scene of
  `luma-upload-changed-uniforms`.
- luma.gl at `qa/luma-upload-changed-uniforms`; deck.gl and loaders.gl at master.
- After the scene settles, 20 untimed and 300 timed forced redraws, each starting after the GPU has
  finished the previous frame, in three fresh pages per backend. The V8 sampling profiler (DevTools
  Profiler domain, 100 µs interval) runs around each page's redraws; only samples inside deck.gl's
  `Deck.redraw` are counted, summed over the three pages.
- Backends: WebGL2 and WebGPU.
- Command, in this project: `npm run qa -- --case luma-draw-cost --measure`. The summary is in
  `results/luma-draw-cost/timing.json` (`backends.<backend>.profile.before`), the last page's raw
  profile in `results/luma-draw-cost/<backend>-before.cpuprofile` (Chrome DevTools, Performance
  panel).

## Actual

Main-thread time per frame while profiled: 5.7 ms on WebGL2 (round medians 5.6 to 6.0) and 6.5 ms
on WebGPU (6.5 in all three); unprofiled, the same scene takes 5.3 and 6.1 ms
(`luma-upload-changed-uniforms`). Samples inside `Deck.redraw`: 5.5 s on WebGL2 and 6.2 s on WebGPU
over 960 frames each. Of that time, luma.gl code is 88 % (WebGL2) and 78 % (WebGPU) of the self
time, deck.gl 5 %, and browser functions 5 % and 14 % (on WebGPU mostly `createBindGroup`).

Self time, the top deck.gl and luma.gl functions on either backend, as a share of the time inside
`Deck.redraw` ("–": not on that backend's list; the WebGL and WebGPU adapters differ):

| Function | File (under `modules/`) | Self % WebGL2 | Self % WebGPU |
| --- | --- | ---: | ---: |
| `_flattenCompositeValue` | luma.gl `core/src/api/portable/shader-block-writer.ts` | 13.8 | 11.8 |
| `UniformBlock.setUniforms` | luma.gl `core/src/api/portable/uniform-block.ts` | 12.2 | 11.0 |
| `mergeModuleUniformValue` | luma.gl `engine/src/shader-inputs.ts` | 6.8 | 5.8 |
| `mergeModuleUniforms` | luma.gl `engine/src/shader-inputs.ts` | 4.5 | 4.0 |
| `WebGLRenderPass.draw` | luma.gl `core/src/webgl/adapter/resources/webgl-render-pass.ts` | 3.6 | – |
| `UniformStore.setUniforms` | luma.gl `core/src/api/portable/uniform-store.ts` | 3.5 | 2.6 |
| `getFlatUniformValues` | luma.gl `core/src/api/portable/shader-block-writer.ts` | 3.4 | 3.1 |
| `arrayEqual` | luma.gl `core/src/api/utils/array-equal.ts` | 3.3 | 2.8 |
| `cloneModuleUniformValue` | luma.gl `engine/src/shader-inputs.ts` | 3.2 | 2.9 |
| `Layer.setShaderModuleProps` | deck.gl `core/src/lib/layer.ts` | 2.8 | 2.0 |
| `_applyUniforms` | luma.gl `core/src/webgl/adapter/resources/webgl-render-pipeline.ts` | 1.9 | – |
| `splitUniformsAndBindings` (anonymous callback) | luma.gl `engine/src/model/split-uniforms-and-bindings.ts` | 1.8 | 1.5 |
| `getBindGroup` | luma.gl `core/src/webgpu/adapter/helpers/get-bind-group.ts` | – | 3.8 |
| `getBindGroupEntries` | luma.gl `core/src/webgpu/adapter/helpers/get-bind-group.ts` | – | 2.1 |
| `createBindGroup` (browser, WebGPU API) | | – | 10.4 |

Inclusive time of the functions that group the work (the call chain from `Deck.redraw` down to
`ScenegraphLayer.draw` and `Model.draw`, 70 to 100 %, is left out):

| Function | File (under `modules/`) | Inclusive % WebGL2 | Inclusive % WebGPU |
| --- | --- | ---: | ---: |
| `UniformStore.setUniforms` | luma.gl `core/src/api/portable/uniform-store.ts` | 38.2 | 33.1 |
| `ShaderInputs.setProps` | luma.gl `engine/src/shader-inputs.ts` | 22.2 | 19.5 |
| `Layer.setShaderModuleProps` | deck.gl `core/src/lib/layer.ts` | 20.2 | 17.1 |
| `getFlatUniformValues` | luma.gl `core/src/api/portable/shader-block-writer.ts` | 17.4 | 15.0 |
| `UniformBlock.setUniforms` | luma.gl `core/src/api/portable/uniform-block.ts` | 16.7 | 14.9 |
| `mergeModuleUniforms` | luma.gl `engine/src/shader-inputs.ts` | 14.9 | 13.2 |
| `WebGLRenderPass.draw` | luma.gl `core/src/webgl/adapter/resources/webgl-render-pass.ts` | 17.5 | – |
| `BindGroupFactory.getBindGroups` | luma.gl `core/src/api/factories/bind-group-factory.ts` | – | 20.5 |
| `_createBindGroupWebGPU` | luma.gl `core/src/webgpu/adapter/webgpu-device.ts` | – | 14.6 |

`Material.updateShaderInputs` is about 1 % on both backends: the fix removed the material's share.
Function names are those of the served (Vite-transformed) scripts; V8 inlining moves some time
between a caller and its callee, so read neighbouring rows together.

## Expected

No specific target. For a static scene the per-draw work that does not depend on what changed
(merging unchanged props, flattening and comparing unchanged blocks) is the part that could go.

## Cause

Read in the source on current master (luma.gl with the fix):

- deck.gl `Layer._drawLayer` (`modules/core/src/lib/layer.ts`) calls `setShaderModuleProps`, which
  calls `model.shaderInputs.setProps(props)` on every model of the layer, every frame, with the
  layer-wide props (`project`, `picking`, `lighting` and the others deck.gl passes). For
  `CarConcept` that is 109 calls per frame, with the same values while nothing moves. `ScenegraphLayer.draw`
  (`modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`) adds a `setProps` per draw with
  `pbrProjection` and `scenegraph`.
- luma.gl `ShaderInputs.setProps` (`modules/engine/src/shader-inputs.ts`) runs the module's
  `getUniforms`, `splitUniformsAndBindings`, and `mergeModuleUniforms`, which copies every value
  into a new object (`cloneModuleUniformValue`), whether or not anything changed. With the fix it
  also bumps the module's version, so the next draw re-packs it.
- luma.gl `UniformStore.setUniforms` (`modules/core/src/api/portable/uniform-store.ts`) then
  flattens those blocks (`ShaderBlockWriter.getFlatUniformValues`, `_flattenCompositeValue`) and
  compares every leaf with the stored value (`UniformBlock.setUniforms`, `arrayEqual`) before it
  finds there is nothing to upload.
- WebGPU only: `GPUVectorModel._getBindGroupCacheKeys()` (`modules/engine/src/model/gpu-vector-model.ts`)
  returns no keys and `Model` adds one only for the material's group 3
  (`modules/engine/src/model/model.ts`), so `BindGroupFactory.getBindGroups`
  (`modules/core/src/api/factories/bind-group-factory.ts`) creates new bind groups for the other
  groups on every draw (`device._createBindGroupWebGPU`, `GPUDevice.createBindGroup`).
- WebGL only: `WebGLRenderPass.draw` applies uniforms and bindings and the GL state per draw
  (17.5 %); this is the part closest to the GL calls themselves.

## Open question

Where the remaining work should be cut, with what each would save according to the profile:

- Make `ShaderInputs.setProps` a no-op for a module whose props are the same object, or equal, to
  the last call, without bumping its version. In a frame where the camera and lights did not move,
  that would skip most of `setProps` (about 20 %) and the re-packing of those modules in
  `UniformStore.setUniforms` (most of the 33 to 38 %). Comparing props has its own cost.
- Give the models of one layer a shared uniform buffer (or shared `ShaderInputs`) for the
  layer-wide modules, packed once per frame rather than once per model.
- On WebGPU, cache the bind groups of groups 0 to 2 the way the material group is cached, keyed on
  the identity of the bound buffers and textures: up to about 20 % of a WebGPU frame.
- Merge static meshes that share a material (an application or loader step, not a library fix).

## Environment

- luma.gl `qa/luma-upload-changed-uniforms` (master `aa7dd814892f9bd2f1128e128e12defa290cb064` plus
  the fix), deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source with Vite 7 (development transforms);
  glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max (10 cores): WebGL2 on ANGLE's Metal
  backend, WebGPU on the Metal adapter.
- 1-minute load averages of 8.8 to 10.2 on the 10 cores during the profiled runs; no other run of
  this project; a Vite dev server of another project used about one core.
