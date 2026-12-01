# engine: where a ScenegraphLayer frame's CPU time goes once unchanged uniform blocks are skipped

## Summary

With the uniform upload fix from `luma-upload-changed-uniforms` applied, a deck.gl
`ScenegraphLayer` frame of `CarConcept` still costs 5.3 ms of main-thread time on WebGL2 and 6.1 ms
on WebGPU. The frame has 109 draws, so this is about 0.05 ms per draw. A CPU profile of forced
redraws shows that most of the time is still in uniform handling. deck.gl sets the same layer-wide
shader props on every model every frame. luma.gl merges, flattens and compares them per model
before it can tell that they did not change. This is an observation with numbers, not a fix.

## Reproduction

- Model: Khronos glTF-Sample-Assets `CarConcept` as `glTF-Binary`, with 109 primitives and no
  animation. It is the scene of `luma-upload-changed-uniforms`.
- luma.gl is at `qa/luma-upload-changed-uniforms`, and deck.gl and loaders.gl are at master.
- After the scene settles, each page runs 20 untimed and 300 timed forced redraws. Each redraw
  starts after the GPU has finished the previous frame. Each backend runs three fresh pages. The
  V8 sampling profiler, through the DevTools Profiler domain at a 100 µs interval, runs around each
  page's redraws. Only samples inside deck.gl's `Deck.redraw` count, summed over the three pages.
- Backends: WebGL2 and WebGPU.
- Command, in this project: `npm run qa -- --case luma-draw-cost --measure`. The summary is in
  `results/luma-draw-cost/timing.json`, under `backends.<backend>.profile.before`. The last page's
  raw profile is in `results/luma-draw-cost/<backend>-before.cpuprofile`, which the Performance
  panel of Chrome DevTools opens.

## Actual

While profiled, the main-thread time per frame is 5.7 ms on WebGL2 and 6.5 ms on WebGPU. The round
medians are 5.6 to 6.0 on WebGL2 and 6.5 in all three rounds on WebGPU. Unprofiled, the same scene
takes 5.3 and 6.1 ms, as `luma-upload-changed-uniforms` reports. The samples inside `Deck.redraw`
add up to 5.5 s on WebGL2 and 6.2 s on WebGPU over 960 frames each. Of that time, luma.gl code is
88 % of the self time on WebGL2 and 78 % on WebGPU. deck.gl is 5 %. Browser functions are 5 % and
14 %, and on WebGPU they are mostly `createBindGroup`.

The first table gives the self time of the top deck.gl and luma.gl functions on either backend, as
a share of the time inside `Deck.redraw`. An en dash in a cell means that the function is not on
that backend's list. The WebGL and WebGPU adapters differ.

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

The second table gives the inclusive time of the functions that group the work. It leaves out the
call chain from `Deck.redraw` down to `ScenegraphLayer.draw` and `Model.draw`, which is 70 to 100 %.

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

`Material.updateShaderInputs` is about 1 % on both backends, because the fix removed the material's
share. The function names are those of the scripts that Vite serves after its transforms. V8
inlining moves some time between a caller and its callee, so read neighboring rows together.

## Expected

There is no specific target. For a static scene, the part that could go is the per-draw work that
does not depend on what changed. That work is merging unchanged props and flattening and comparing
unchanged blocks.

## Cause

This was read in the source on current master, with luma.gl carrying the fix:

- deck.gl's `Layer._drawLayer`, in `modules/core/src/lib/layer.ts`, calls `setShaderModuleProps`.
  That function calls `model.shaderInputs.setProps(props)` on every model of the layer, every
  frame, with the layer-wide props. These are `project`, `picking`, `lighting` and the others that
  deck.gl passes. For `CarConcept` that is 109 calls per frame, with the same values while nothing
  moves. `ScenegraphLayer.draw`, in `modules/mesh-layers/src/scenegraph-layer/scenegraph-layer.ts`,
  adds a `setProps` per draw with `pbrProjection` and `scenegraph`.
- luma.gl's `ShaderInputs.setProps`, in `modules/engine/src/shader-inputs.ts`, runs the module's
  `getUniforms`, `splitUniformsAndBindings` and `mergeModuleUniforms`. `mergeModuleUniforms`
  copies every value into a new object through `cloneModuleUniformValue`, whether or not anything
  changed. With the fix it also bumps the module's version, so the next draw re-packs it.
- luma.gl's `UniformStore.setUniforms`, in `modules/core/src/api/portable/uniform-store.ts`, then
  flattens those blocks with `ShaderBlockWriter.getFlatUniformValues` and
  `_flattenCompositeValue`. It compares every leaf with the stored value through
  `UniformBlock.setUniforms` and `arrayEqual` before it finds that there is nothing to upload.
- On WebGPU only, `GPUVectorModel._getBindGroupCacheKeys()` in
  `modules/engine/src/model/gpu-vector-model.ts` returns no keys. `Model`, in
  `modules/engine/src/model/model.ts`, adds a key only for the material's group 3.
  `BindGroupFactory.getBindGroups`, in `modules/core/src/api/factories/bind-group-factory.ts`,
  therefore creates new bind groups for the other groups on every draw, through
  `device._createBindGroupWebGPU` and `GPUDevice.createBindGroup`.
- On WebGL only, `WebGLRenderPass.draw` applies uniforms, bindings and the GL state per draw, at
  17.5 %. This is the part closest to the GL calls themselves.

## Open question

The question is where to cut the remaining work. Each option below comes with what it would save
according to the profile:

- Make `ShaderInputs.setProps` a no-op for a module whose props are the same object as in the last
  call, or equal to them, without bumping its version. In a frame where the camera and lights did
  not move, that would skip most of `setProps`, about 20 %. It would also skip the re-packing of
  those modules in `UniformStore.setUniforms`, which is most of the 33 to 38 %. Comparing props has
  its own cost.
- Give the models of one layer a shared uniform buffer, or shared `ShaderInputs`, for the
  layer-wide modules. The layer would pack them once per frame rather than once per model.
- On WebGPU, cache the bind groups of groups 0 to 2 the way luma.gl caches the material group,
  keyed on the identity of the bound buffers and textures. This would save up to about 20 % of a
  WebGPU frame.
- Merge static meshes that share a material. This is a step for the application or the loader, not
  a library fix.

## Environment

- luma.gl `qa/luma-upload-changed-uniforms`, which is master
  `aa7dd814892f9bd2f1128e128e12defa290cb064` plus the fix, deck.gl master
  `52a139b494f200326dc125b179d5fc006ea8dd2c` and loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source with Vite 7 and its development
  transforms, with glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max with 10 cores. WebGL2 runs on
  ANGLE's Metal backend, and WebGPU on the Metal adapter.
- The 1-minute load averages were 8.8 to 10.2 on the 10 cores during the profiled runs. No other
  run of this project was active. A Vite dev server of another project used about one core.
