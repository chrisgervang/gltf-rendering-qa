# engine: Model.draw() re-packs every shader module's uniforms on every draw

## Summary

On both backends, every `Model.draw()` flattens and compares the uniforms of every shader module of
the model and of its material, whether or not any value changed since the last draw; for a glTF PBR
model that includes the large `pbrMaterial` block twice per draw. Uploading only the modules whose
values were replaced halves the main-thread time of a deck.gl `ScenegraphLayer` frame on public
models, with the same picture.

## Reproduction

- Models: Khronos glTF-Sample-Assets `CarConcept` (`glTF-Binary`, 109 primitives, static), the same
  model as nine `ScenegraphLayer`s (981 draws), `NodePerformanceTest` (10,000 draws, WebGL only) and
  `NegativeScaleTest` (a mesh drawn from two nodes, and values changed after the first frames).
- View: deck.gl `ScenegraphLayer`, `OrbitView`, PBR lighting with a uniform grey environment;
  camera and lights in the case files. `KHR_texture_transform` is left to luma.gl for `CarConcept`
  so all its textures are bound.
- Backends: WebGL2 and WebGPU.
- Timing: once the scene has settled, the page forces redraws; each frame waits for the GPU to
  finish the previous one, starts in a new task and times `deck.redraw()` alone (README, "Timing").
  Before and after are interleaved: five rounds of master then the fix, each in a fresh page.
- Commands, in this project:
  `npm run qa -- --case luma-upload-changed-uniforms --case luma-upload-changed-uniforms-many-draws --case luma-upload-changed-uniforms-node-performance --measure`
  and, for the pictures with values that change,
  `npm run qa -- --case luma-upload-changed-uniforms-shared-mesh --case luma-upload-changed-uniforms-shared-mesh-control`.

## Actual and expected

Main-thread milliseconds per frame, median of the five round medians (range of the round medians;
pooled quartiles):

| Scene | Draws per frame | Backend | master | fix | fix / master |
| --- | ---: | --- | --- | --- | ---: |
| `CarConcept` | 109 | WebGL2 | 11.2 ms (11.1–11.4; 10.9–11.5) | 5.3 ms (5.3–5.4; 5.2–5.5) | 0.47 |
| `CarConcept` | 109 | WebGPU | 11.9 ms (11.6–12.1; 11.6–12.2) | 6.1 ms (5.9–6.2; 5.8–6.3) | 0.51 |
| `CarConcept` ×9 | 981 | WebGL2 | 100.7 ms (99.7–101.8; 99.7–101.7) | 45.7 ms (45.4–46.6; 45.4–46.5) | 0.45 |
| `CarConcept` ×9 | 981 | WebGPU | 108.1 ms (107.3–108.7; 107.3–109.1) | 55.4 ms (54.3–56.6; 54.4–56.4) | 0.51 |
| `NodePerformanceTest` | 10,000 | WebGL2 | 1091 ms (1069–1095; 1082–1094) | 500.5 ms (498.6–504.4; 496.5–508.3) | 0.46 |
| `NodePerformanceTest` | 10,000 | WebGPU | not measured: neither variant reported ready within 120 s | | |

Five rounds per row; per round and variant 100, 60 and 20 timed frames (after 20, 10 and 3
untimed ones) for the three scenes. The round medians of the two variants do not overlap in any
row. deck.gl did no redraw of its own during any measurement (`otherRedraws` 0). The cost per draw
is 0.10 to 0.11 ms before and 0.05 to 0.06 ms after, on both backends and at all three sizes. Raw numbers:
[`CarConcept`](../results/luma-upload-changed-uniforms/timing.json),
[nine layers](../results/luma-upload-changed-uniforms-many-draws/timing.json),
[`NodePerformanceTest`](../results/luma-upload-changed-uniforms-node-performance/timing.json).

Same picture before and after:

| Case | WebGL RMSE | WebGPU RMSE |
| --- | --- | --- |
| `CarConcept` (`luma-upload-changed-uniforms`) | 0 | 0.00017 |
| `CarConcept` ×9 (`luma-upload-changed-uniforms-many-draws`) | 0 | 0.00019 |
| `NodePerformanceTest` (`luma-upload-changed-uniforms-node-performance`) | 0 | not drawn |
| `NegativeScaleTest`, values changed after settling (`luma-upload-changed-uniforms-shared-mesh`) | 0 | 0.00008 |

WebGPU images differ between any two runs by about 0.0001 (README, "Noise"); WebGL images are
byte-identical. Sheets: [CarConcept WebGL](../results/luma-upload-changed-uniforms/webgl-sheet.png),
[CarConcept WebGPU](../results/luma-upload-changed-uniforms/webgpu-sheet.png),
[nine layers WebGPU](../results/luma-upload-changed-uniforms-many-draws/webgpu-sheet.png),
[NegativeScaleTest WebGL](../results/luma-upload-changed-uniforms-shared-mesh/webgl-sheet.png),
[NodePerformanceTest WebGL](../results/luma-upload-changed-uniforms-node-performance/webgl-sheet.png).

Looking for a skipped upload: in `luma-upload-changed-uniforms-shared-mesh` the background
material's `baseColorFactor` (material-owned `pbrMaterial`) and the lights (`lighting`, set by
deck.gl each frame) change after eight frames have been drawn, and on WebGL each sphere model is
drawn twice per frame with a different `scenegraph.sceneModelMatrix`. With the fix the background
turns red, the highlights move and both sphere columns are drawn, and the image equals the control
case that sets the same values from the start: RMSE 0 on WebGL, 0.00013 on WebGPU. (On WebGPU the
left sphere column is missing in both variants and in the control: the separate shared-mesh defect,
`luma-webgpu-shared-mesh`.)

## Cause

- `modules/engine/src/model/gpu-vector-model.ts`, `_draw()`: calls `updateShaderInputs()` for every
  draw, directly on WebGPU and through `predraw()` on WebGL. `updateShaderInputs()` passes
  `this.shaderInputs.getUniformValues()`, every module's values, to `UniformStore.setUniforms()`.
- `modules/core/src/api/portable/uniform-store.ts`, `setUniforms()`: for each block,
  `ShaderBlockWriter.getFlatUniformValues()` flattens the values and `UniformBlock.setUniforms()`
  compares each leaf with `arrayEqual`; only then can it tell that nothing changed and skip the GPU
  write.
- `modules/engine/src/model/model.ts`, `updateShaderInputs()`: then calls
  `Material.updateShaderInputs()` (`modules/engine/src/material/material.ts`), which does the same
  for the material's store. The model's store is created for all of its modules, including the
  material-owned `pbrMaterial` it keeps no buffer for, so the `pbrMaterial` block (about 100
  uniforms, 22 of them 3×3 texture transforms) is flattened and compared twice per draw (read in the
  source).
- Profiles, same scene and method as `luma-draw-cost`, share of the time inside `Deck.redraw`
  (WebGL2 / WebGPU): on master `UniformStore.setUniforms` is 66 % / 61 %, of which the material's
  `Material.updateShaderInputs` is 30 % / 30 %; with the fix they are 38 % / 33 % and about 1 %. The
  master figures come from one profiled page per backend (300 frames), taken once with a temporary
  copy of the `luma-draw-cost` case whose `before` is `master`; that profile is not committed.

## With luma.gl#3421

[luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421) is an open pull request that reduces
allocations when luma.gl writes shader module uniforms. It changes `shader-inputs.ts` too. Its head
`601faafa3`, squashed onto the luma.gl commit in Environment, applies without conflicts. The patch
here then applies on top of it without conflicts.

The table gives main-thread milliseconds per frame, as the median of five round medians. Each ratio
comes from its own pair of variants, interleaved over five rounds.

| Scene | Draws per frame | Backend | master | #3421 | #3421 / master | #3421 with the fix | with the fix / #3421 |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| `CarConcept` | 109 | WebGL2 | 11.2 ms | 10.3 ms | 0.92 | 4.6 ms | 0.45 |
| `CarConcept` | 109 | WebGPU | 12.1 ms | 11.2 ms | 0.93 | 5.3 ms | 0.47 |
| `CarConcept` ×9 | 981 | WebGL2 | 101.9 ms | 92.8 ms | 0.91 | 38.1 ms | 0.42 |
| `CarConcept` ×9 | 981 | WebGPU | 110.4 ms | 100.9 ms | 0.91 | 46.3 ms | 0.46 |

The #3421 column is from the pair that compares it with master. In the pair that adds the fix,
#3421 measured 10.3, 11.2, 91.6 and 99.9 ms in the same row order.

- #3421 alone takes 7 to 9 % off the frame time on these scenes.
- The fix then removes 53 to 58 % of what remains.
- The round medians of the two variants do not overlap in any pair.
- The picture is the same in every pair. RMSE is 0 on WebGL and at most 0.0003 on WebGPU, under the
  0.001 that this project treats as unchanged.
- The machine was loaded during the rounds, with a 1-minute load average of 16 on 10 cores. Read
  the ratios and not the absolute times.

The review of #3421 on 2026-10-12 removed revision tracking from it, because a value changed in
place in the object that `getUniformValues()` returns would no longer reach the GPU. The patch here
has that same limit, on top of #3421 as on master.

To reproduce, run
`npm run qa -- --case luma-upload-changed-uniforms-pr-3421 --case luma-upload-changed-uniforms-on-pr-3421 --case luma-upload-changed-uniforms-pr-3421-many-draws --case luma-upload-changed-uniforms-on-pr-3421-many-draws --measure`.
[`luma-upload-changed-uniforms-pr-3421.patch`](../patches/luma.gl/luma-upload-changed-uniforms-pr-3421.patch)
is #3421 squashed into one commit, credited to its author.
[`luma-upload-changed-uniforms-on-pr-3421.patch`](../patches/luma.gl/luma-upload-changed-uniforms-on-pr-3421.patch)
holds that commit and the fix. Raw numbers are in the `timing.json` of each case under `results/`.

## Proposed fix

[`patches/luma.gl/luma-upload-changed-uniforms.patch`](../patches/luma.gl/luma-upload-changed-uniforms.patch)
(branch `qa/luma-upload-changed-uniforms`, 3 files, +45 −3): `ShaderInputs` keeps a version per
module, bumped whenever `setProps` replaces that module's values (and when a module is added);
`GPUVectorModel` and `Material` remember the versions they last packed and pass only the changed
modules to `UniformStore.setUniforms()`. A new store (`setShaderInputs`) starts from an empty
version map, so it gets everything once.

Before review:

- It needs a unit test that a module changed through `setProps` after a draw is uploaded on the
  next draw, for a model and for a shared material.
- Behaviour change: values written into `shaderInputs.moduleUniforms` directly, without `setProps`,
  are no longer picked up. Nothing in luma.gl or deck.gl was seen doing that; not searched
  exhaustively.
- The commit message says the per-draw call happens on WebGPU; it happens on both backends, and the
  measured gain is the same on both.
- `shader-inputs.ts`: the old `/** Get all uniform values for all modules */` comment now sits
  above the new method's own comment and should move back to `getUniformValues()`.
- Modules deck.gl sets on every model every frame (`project`, `lighting`, `picking`, and per draw
  `scenegraph` and `pbrProjection`) still bump their versions each time, unchanged or not, so they
  are still re-packed; `luma-draw-cost` shows what that leaves.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064` and `qa/luma-upload-changed-uniforms`
  (one commit on it), deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c`, loaders.gl master
  `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4`, run from source with Vite 7 (development transforms,
  not a production build); glTF-Sample-Assets `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Chrome 158.0.8127.37 (headless) on macOS, Apple M1 Max (10 cores, 64 GB): WebGL2 on ANGLE's Metal
  backend, WebGPU on the Metal adapter.
- Machine load during the timing runs: 1-minute load averages of 5.7 to 13.0 on the 10 cores during the rounds
  (recorded per round in `timing.json`). No other run of this project was going; a Vite dev server
  of another project used about one core throughout, plus ordinary desktop applications.
  `performance.now()` is coarsened to 0.1 ms in these pages.
