# engine: Model.draw() re-packs every shader module's uniforms on every draw

## Summary

On both backends, every `Model.draw()` flattens and compares the uniforms of every shader module of
the model and of its material, whether or not any value changed since the last draw. For a glTF PBR
model, that includes the large `pbrMaterial` block twice per draw. Uploading only the modules whose
values were replaced halves the main-thread time of a deck.gl `ScenegraphLayer` frame on public
models, with the same picture.

## Reproduction

- Models: the cases use these Khronos glTF-Sample-Assets models:
  - `CarConcept` as `glTF-Binary`, with 109 primitives and no animation.
  - The same model as nine `ScenegraphLayer`s, with 981 draws.
  - `NodePerformanceTest`, with 10,000 draws, on WebGL only.
  - `NegativeScaleTest`, with a mesh drawn from two nodes and values changed after the first
    frames.
- View: a deck.gl `ScenegraphLayer` is seen in an `OrbitView`, with PBR lighting and a uniform gray
  environment. The case files hold the camera and the lights. For `CarConcept`,
  `KHR_texture_transform` is left to luma.gl so that all its textures are bound.
- Backends: WebGL2 and WebGPU.
- Timing: once the scene has settled, the page forces redraws. Each frame waits for the GPU to
  finish the previous one, starts in a new task and times `deck.redraw()` alone, as the README
  section "Timing" describes. Before and after are interleaved in five rounds of master followed by
  the fix, each in a fresh page.
- Commands, in this project:
  `npm run qa -- --case luma-upload-changed-uniforms --case luma-upload-changed-uniforms-many-draws --case luma-upload-changed-uniforms-node-performance --measure`
  and, for the pictures with values that change,
  `npm run qa -- --case luma-upload-changed-uniforms-shared-mesh --case luma-upload-changed-uniforms-shared-mesh-control`.

## Actual and expected

The table gives main-thread milliseconds per frame. Each cell shows the median of the five round
medians. In parentheses it shows the range of the round medians, then the pooled quartiles.

| Scene | Draws per frame | Backend | master | fix | fix / master |
| --- | ---: | --- | --- | --- | ---: |
| `CarConcept` | 109 | WebGL2 | 11.2 ms (11.1–11.4; 10.9–11.5) | 5.3 ms (5.3–5.4; 5.2–5.5) | 0.47 |
| `CarConcept` | 109 | WebGPU | 11.9 ms (11.6–12.1; 11.6–12.2) | 6.1 ms (5.9–6.2; 5.8–6.3) | 0.51 |
| `CarConcept` ×9 | 981 | WebGL2 | 100.7 ms (99.7–101.8; 99.7–101.7) | 45.7 ms (45.4–46.6; 45.4–46.5) | 0.45 |
| `CarConcept` ×9 | 981 | WebGPU | 108.1 ms (107.3–108.7; 107.3–109.1) | 55.4 ms (54.3–56.6; 54.4–56.4) | 0.51 |
| `NodePerformanceTest` | 10,000 | WebGL2 | 1091 ms (1069–1095; 1082–1094) | 500.5 ms (498.6–504.4; 496.5–508.3) | 0.46 |
| `NodePerformanceTest` | 10,000 | WebGPU | not measured: neither variant reported ready within 120 s | | |

Each row has five rounds. For the three scenes, each round and variant has 100, 60 and 20 timed
frames, after 20, 10 and 3 untimed ones. The round medians of the two variants do not overlap in
any row. deck.gl did no redraw of its own during any measurement, so `otherRedraws` is 0. The cost
per draw is 0.10 to 0.11 ms before and 0.05 to 0.06 ms after, on both backends and at all three
sizes. The raw numbers are in these files:
[`CarConcept`](../results/luma-upload-changed-uniforms/timing.json),
[nine layers](../results/luma-upload-changed-uniforms-many-draws/timing.json),
[`NodePerformanceTest`](../results/luma-upload-changed-uniforms-node-performance/timing.json).

The picture is the same before and after. RMSE is the normalized root-mean-square error between
two images.

| Case | WebGL RMSE | WebGPU RMSE |
| --- | --- | --- |
| `CarConcept` (`luma-upload-changed-uniforms`) | 0 | 0.00017 |
| `CarConcept` ×9 (`luma-upload-changed-uniforms-many-draws`) | 0 | 0.00019 |
| `NodePerformanceTest` (`luma-upload-changed-uniforms-node-performance`) | 0 | not drawn |
| `NegativeScaleTest`, values changed after settling (`luma-upload-changed-uniforms-shared-mesh`) | 0 | 0.00008 |

WebGPU images differ between any two runs by about 0.0001, as the README section "Noise"
describes. WebGL images are byte-identical. The sheets are these:
[CarConcept WebGL](../results/luma-upload-changed-uniforms/webgl-sheet.png),
[CarConcept WebGPU](../results/luma-upload-changed-uniforms/webgpu-sheet.png),
[nine layers WebGPU](../results/luma-upload-changed-uniforms-many-draws/webgpu-sheet.png),
[NegativeScaleTest WebGL](../results/luma-upload-changed-uniforms-shared-mesh/webgl-sheet.png),
[NodePerformanceTest WebGL](../results/luma-upload-changed-uniforms-node-performance/webgl-sheet.png).

The case `luma-upload-changed-uniforms-shared-mesh` looks for a skipped upload. After eight frames
have been drawn, it changes the background material's `baseColorFactor` and the lights. The
`baseColorFactor` belongs to the material-owned `pbrMaterial`, and deck.gl sets the lights in
`lighting` each frame. On WebGL each sphere model is drawn twice per frame with a different
`scenegraph.sceneModelMatrix`. With the fix the background turns red, the highlights move and both
sphere columns are drawn. The image equals the control case that sets the same values from the
start, with RMSE 0 on WebGL and 0.00013 on WebGPU. On WebGPU the left sphere column is missing in
both variants and in the control. That is the separate shared-mesh defect,
`luma-webgpu-shared-mesh`.

## Cause

- `_draw()` in `modules/engine/src/model/gpu-vector-model.ts` calls `updateShaderInputs()` for
  every draw. It calls it directly on WebGPU and through `predraw()` on WebGL.
  `updateShaderInputs()` passes `this.shaderInputs.getUniformValues()`, which holds every module's
  values, to `UniformStore.setUniforms()`.
- In `setUniforms()` in `modules/core/src/api/portable/uniform-store.ts`,
  `ShaderBlockWriter.getFlatUniformValues()` flattens the values of each block, and
  `UniformBlock.setUniforms()` compares each leaf with `arrayEqual`. Only then can it tell that
  nothing changed and skip the GPU write.
- `updateShaderInputs()` in `modules/engine/src/model/model.ts` then calls
  `Material.updateShaderInputs()`, in `modules/engine/src/material/material.ts`, which does the
  same for the material's store. luma.gl creates the model's store for all of its modules. These
  include the material-owned `pbrMaterial`, which the model keeps no buffer for. The `pbrMaterial`
  block has about 100 uniforms, 22 of them 3×3 texture transforms. It is therefore flattened and
  compared twice per draw. This comes from reading the source.
- Profiles with the same scene and method as `luma-draw-cost` give these shares of the time inside
  `Deck.redraw`. On master, `UniformStore.setUniforms` is 66 % on WebGL2 and 61 % on WebGPU. Of
  that, the material's `Material.updateShaderInputs` is 30 % on each backend. With the fix,
  `UniformStore.setUniforms` is 38 % and 33 %, and `Material.updateShaderInputs` is about 1 %. The
  master figures come from one profiled page of 300 frames per backend. They were taken once with a
  temporary copy of the `luma-draw-cost` case whose `before` is `master`. That profile is not
  committed.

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

The first commit of #3421, `3cafbab9f` from 2026-10-11, had revision tracking. Applied onto the
same luma.gl commit, it takes 40 to 46 % off the frame time against master:

| Scene | Draws per frame | Backend | master | first version of #3421 | first version / master |
| --- | ---: | --- | ---: | ---: | ---: |
| `CarConcept` | 109 | WebGL2 | 11.0 ms | 6.3 ms | 0.57 |
| `CarConcept` | 109 | WebGPU | 11.8 ms | 7.1 ms | 0.60 |
| `CarConcept` ×9 | 981 | WebGL2 | 100.3 ms | 54.4 ms | 0.54 |
| `CarConcept` ×9 | 981 | WebGPU | 108.0 ms | 63.3 ms | 0.59 |

- The picture is the same before and after. RMSE is 0 on WebGL and at most 0.0003 on WebGPU.
- Two files conflicted. The upgrade guide keeps master's text. `Model` has since moved its uniform
  store into `GPUVectorModel`, so the three lines the commit added to `model.ts` are in
  `gpu-vector-model.ts` in
  [`luma-upload-changed-uniforms-pr-3421-first-version.patch`](../patches/luma.gl/luma-upload-changed-uniforms-pr-3421-first-version.patch).
- That version compares values in `setProps`, so a module that deck.gl sets to the same values
  every frame keeps its revision. It does not skip the blocks that a `Material` owns. The patch
  here does the reverse on both points.
- Its unit tests were not run here.
- The cases are `luma-upload-changed-uniforms-pr-3421-first-version` and its `-many-draws` variant.

The review of #3421 on 2026-10-12 removed revision tracking from it, because a value changed in
place in the object that `getUniformValues()` returns would no longer reach the GPU. The patch here
has that same limit, on top of #3421 as on master.

To reproduce, run
`npm run qa -- --case luma-upload-changed-uniforms-pr-3421 --case luma-upload-changed-uniforms-on-pr-3421 --case luma-upload-changed-uniforms-pr-3421-many-draws --case luma-upload-changed-uniforms-on-pr-3421-many-draws --measure`.
[`luma-upload-changed-uniforms-pr-3421.patch`](../patches/luma.gl/luma-upload-changed-uniforms-pr-3421.patch)
is #3421 squashed into one commit, credited to its author.
[`luma-upload-changed-uniforms-on-pr-3421.patch`](../patches/luma.gl/luma-upload-changed-uniforms-on-pr-3421.patch)
holds that commit and the fix. Raw numbers are in the `timing.json` of each case under `results/`.

### The prototype with `trackUniformChanges`

The author of #3421 asked for a test of a prototype built on top of it. It is the luma.gl branch
`perf/skip-unchanged-uniform-uploads` at `b43cec628`, from 2026-12-01. It adds an opt-in
`trackUniformChanges` prop on `Model` and option on `ShaderInputs`. With the opt-in, `setProps()`
compares the new values with the stored ones and bumps a module's revision only when a value
changed. The model then passes only the changed modules to its uniform store. `Material` is not
changed, so the `pbrMaterial` block that a material owns is still flattened and compared at every
draw. The prototype's author wrote that deck.gl has to pass `trackUniformChanges: true` when it
creates models.

- [`luma-upload-changed-uniforms-pr-3421-track-changes.patch`](../patches/luma.gl/luma-upload-changed-uniforms-pr-3421-track-changes.patch)
  holds the squashed #3421 commit and the prototype's commit, both credited to their author. Only
  `docs/whats-new.md` conflicted. It keeps master's text, with the prototype's entry added at the
  top of the Version 10.0 list. The code applies without conflicts.
- [`deck-track-uniform-changes.patch`](../patches/deck.gl/deck-track-uniform-changes.patch) opts
  deck.gl in. It adds `trackUniformChanges: true` to the model options that `ScenegraphLayer`
  passes to `createScenegraphsFromGLTF`, and luma.gl spreads those options into the props of every
  glTF model. luma.gl without the prototype ignores the prop, so the master variant draws as
  master does.
- A temporary check in the page confirmed the opt-in. With the deck.gl patch, all 109 models of
  `CarConcept` had the option set on their `ShaderInputs`. On a redraw that changed nothing, none
  of them passed a module to its uniform store. Without the deck.gl patch, no model had the
  option.

The table gives the ratio of main-thread milliseconds per frame, as medians of five round medians.
Each ratio comes from its own pair of variants, interleaved over five rounds. All pairs ran in one
session on 2026-12-01.

| Scene | Draws per frame | Backend | with the opt-in / master | with the opt-in / #3421 | without the opt-in / #3421 | #3421 with the fix / #3421 |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| `CarConcept` | 109 | WebGL2 | 0.57 | 0.62 | 1.00 | 0.43 |
| `CarConcept` | 109 | WebGPU | 0.61 | 0.64 | 1.01 | 0.47 |
| `CarConcept` ×9 | 981 | WebGL2 | 0.52 | 0.57 | 1.01 | 0.42 |
| `CarConcept` ×9 | 981 | WebGPU | 0.58 | 0.63 | 1.00 | 0.47 |

- With the opt-in, the prototype takes 39 to 48 % off the frame time against master, and 36 to
  43 % against #3421. Against master, that is close to the first version of #3421 above.
- Without the opt-in, the prototype times within 1.4 % of #3421, and within 1 % on three of the
  four rows.
- The fix here, timed again on top of #3421 in the same session, takes 53 to 58 % off. The
  prototype stays 15 to 19 % of the #3421 frame behind it. The prototype skips the modules that
  deck.gl sets to the same values every frame, which the fix still re-packs. It does not skip the
  blocks that a `Material` owns, which the fix skips. The profiles in Cause put
  `Material.updateShaderInputs` at 30 % of the time inside `Deck.redraw` on master. No profile was
  taken in this session, so how the gap splits between these two differences was not measured.
- The picture is the same in every pair. RMSE is 0 on WebGL and at most 0.00031 on WebGPU.
- Other test suites loaded the machine, with a 1-minute load average of 54 to 182 on 10 cores.
  The round ratios within each pair agree within 10 %. The pair for nine layers against master was
  rerun because its WebGPU rounds disagreed by 10 % at first. The rerun gave the same ratio within
  0.01. Read the ratios and not the absolute times.
- The two `-on-pr-3421` cases were rerun for this table, so their `timing.json` files now hold this
  session's run. The table above comes from the earlier run.
- The prototype's unit tests were not run here.

To reproduce, run
`npm run qa -- --case luma-upload-changed-uniforms-pr-3421-track-changes --case luma-upload-changed-uniforms-pr-3421-track-changes-against-pr-3421 --case luma-upload-changed-uniforms-pr-3421-track-changes-no-opt-in --case luma-upload-changed-uniforms-on-pr-3421 --case luma-upload-changed-uniforms-pr-3421-track-changes-many-draws --case luma-upload-changed-uniforms-pr-3421-track-changes-against-pr-3421-many-draws --case luma-upload-changed-uniforms-pr-3421-track-changes-no-opt-in-many-draws --case luma-upload-changed-uniforms-on-pr-3421-many-draws --measure`.
The cases `luma-upload-changed-uniforms-pr-3421-track-changes` and
`luma-upload-changed-uniforms-pr-3421-track-changes-against-pr-3421` use the deck.gl patch in both
variants, and so do their `-many-draws` variants. The other cases use deck.gl master.

### The prototype extended to `Material`

One more commit puts `Material` under the same opt-in, so that one flag covers a model and its
material. It changes 3 files, +32 −6.

- `Material` takes a `trackUniformChanges` prop and passes it to the `ShaderInputs` that it
  creates. Its `updateShaderInputs()` then calls `getChangedUniformValues()`, as the model does in
  the prototype. `clone()` keeps the option.
- The glTF loader passes `modelOptions.trackUniformChanges` to the materials that it creates, in
  `parse-gltf.ts` and `create-gltf-model.ts`.

[`luma-upload-changed-uniforms-pr-3421-track-changes-material.patch`](../patches/luma.gl/luma-upload-changed-uniforms-pr-3421-track-changes-material.patch)
holds the squashed #3421 commit, the prototype's commit, this commit and a fourth commit with its
unit tests. The fourth commit adds only a test file, so the timings below hold for the whole patch.
deck.gl uses the same patch as above.

| Scene | Draws per frame | Backend | whole opt-in / master | whole opt-in / #3421 |
| --- | ---: | --- | ---: | ---: |
| `CarConcept` | 109 | WebGL2 | 0.27 | 0.31 |
| `CarConcept` | 109 | WebGPU | 0.31 | 0.34 |
| `CarConcept` ×9 | 981 | WebGL2 | 0.24 | 0.27 |
| `CarConcept` ×9 | 981 | WebGPU | 0.30 | 0.34 |

- With models and materials under the opt-in, 66 to 73 % of the #3421 frame time goes away. The
  prototype alone took 36 to 43 % off, and the fix here 53 to 58 %.
- The whole opt-in beats the fix here because it skips both kinds of work. It skips the material
  blocks, as the fix does. It also skips the modules that deck.gl sets to the same values every
  frame, which the fix re-packs.
- The picture is the same in every pair. RMSE is 0 on WebGL and at most 0.00027 on WebGPU.
- The scenes are static, so no module changes between frames. The next subsection times a moving
  camera.
- The ratios were measured on 2026-12-01 in a later session than the table above, as medians of
  five interleaved rounds. The round medians within each variant agree within 7 %.
- The fourth commit adds `material-uniform-change-tracking.node.spec.ts`, with 7 tests on a null
  device. A material with the opt-in writes a module changed through `setProps()` on the next
  `updateShaderInputs()` and passes nothing to its store when no value changed. A material shared
  by two models reaches both. `clone()` keeps the option. Without the option, every module still
  reaches the store and a value changed in place is still written. The glTF loader passes the
  option to the shared materials, to the private material of a primitive with a `KHR_lightmap`
  override and to private variant materials.
- These tests pass, and so do the prototype's 5 tests and luma.gl's whole node suite, with 5,528
  tests passed and 16 skipped. The build type check of all 9 luma.gl modules and the type tests
  pass. They ran on 2026-12-01 with luma.gl's own commands, in a full luma.gl worktree of the four
  commits that uses the dependencies of another clone at the same lockfile. Of the browser tests,
  only `material.spec.ts` and `model.spec.ts` ran, in headless Chrome, and they pass.

To reproduce, run
`npm run qa -- --case luma-upload-changed-uniforms-pr-3421-track-changes-material --case luma-upload-changed-uniforms-pr-3421-track-changes-material-many-draws --case luma-upload-changed-uniforms-pr-3421-track-changes-material-against-pr-3421 --case luma-upload-changed-uniforms-pr-3421-track-changes-material-against-pr-3421-many-draws --measure`.

### The whole opt-in with a moving camera

Four more cases repeat the four above with a moving camera. The case option `cameraStep` turns the
orbit view by 0.5 degrees before every forced redraw, in both variants. Each timed frame therefore
draws a new view state. The table puts the ratios next to the static ones above. Each ratio is the
median of five round medians, from its own pair of variants interleaved over five rounds.

| Scene | Draws per frame | Backend | opt-in / master, static | opt-in / master, moving | opt-in / #3421, static | opt-in / #3421, moving |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| `CarConcept` | 109 | WebGL2 | 0.27 | 0.32 | 0.31 | 0.36 |
| `CarConcept` | 109 | WebGPU | 0.31 | 0.34 | 0.34 | 0.38 |
| `CarConcept` ×9 | 981 | WebGL2 | 0.24 | 0.29 | 0.27 | 0.33 |
| `CarConcept` ×9 | 981 | WebGPU | 0.30 | 0.34 | 0.34 | 0.38 |

- With a moving camera, the whole opt-in takes 66 to 71 % off the frame time against master, and
  62 to 67 % against #3421. On the static scenes it took 69 to 76 % and 66 to 73 % off.
- A temporary check in the page showed what reaches the uniform stores. It counted the modules
  passed to each store and the buffers written, over five redraws with the camera still and five
  with it moving, and it was removed afterward. With the opt-in and a moving camera, each model
  passed 2 modules to its store per frame, `project` and `pbrProjection`, and wrote both. The
  materials passed and wrote nothing. With the camera still, nothing was passed.
- On master and on #3421, which have no opt-in, each draw passed all 14 modules of the model and
  all 6 modules of its material to the stores. The material's 6 are `pbrMaterial` and the 5 modules
  it depends on. With the camera moving, the same 2 blocks per model were written, and nothing else.
  The buffer writes are therefore the same in both variants. What the opt-in removes is the flatten
  and compare work of 18 of the 20 module blocks of each draw.
- The picture is the same in every pair, at the same moved camera. Both variants take their
  picture after the 8 settle frames, at `rotationOrbit` 39, as `info.cameraAtCapture` in
  `result.json` records. RMSE is 0 on WebGL and at most 0.00021 on WebGPU.
- The timer covers `deck.redraw()` alone, as above. The page moves the camera just before it, as
  deck.gl's own frame does: `deck.setProps()` sets the view state and the layer manager applies the
  new viewports. That deck.gl work is not timed. It is the same in both variants, so timing it
  would move every ratio toward 1. deck.gl did no redraw of its own during any measurement.
- The 1-minute load average was 6.9 to 14.9 on 10 cores during these rounds, lower than for the
  static pairs. No headless test run of another project was going when each case started, but the
  machine was not watched during the runs. The round ratios within each pair agree within 6 %. Read
  the ratios and not the absolute times, and compare static with moving through the ratios only.
- Only an orbit view turning around one axis was tried. A map view, lights that change, animation
  and picking were not timed. No CPU profile was taken.

To reproduce, run
`npm run qa -- --case luma-upload-changed-uniforms-pr-3421-track-changes-material-moving-camera --case luma-upload-changed-uniforms-pr-3421-track-changes-material-moving-camera-many-draws --case luma-upload-changed-uniforms-pr-3421-track-changes-material-against-pr-3421-moving-camera --case luma-upload-changed-uniforms-pr-3421-track-changes-material-against-pr-3421-moving-camera-many-draws --measure`.

## Proposed fix

The patch is
[`patches/luma.gl/luma-upload-changed-uniforms.patch`](../patches/luma.gl/luma-upload-changed-uniforms.patch),
on branch `qa/luma-upload-changed-uniforms`. It changes 3 files, +45 −3. With the fix,
`ShaderInputs` keeps a version per module. It bumps the version whenever `setProps` replaces that
module's values, and when a module is added. `GPUVectorModel` and `Material` remember the versions
they last packed and pass only the changed modules to `UniformStore.setUniforms()`. A new store
from `setShaderInputs` starts from an empty version map, so it gets everything once.

Before review:

- It needs a unit test that a module changed through `setProps` after a draw is uploaded on the
  next draw, for a model and for a shared material.
- The fix changes behavior. Values written into `shaderInputs.moduleUniforms` directly, without
  `setProps`, are no longer picked up. Nothing in luma.gl or deck.gl was seen doing that, but the
  search was not exhaustive.
- The commit message says that the per-draw call happens on WebGPU. It happens on both backends,
  and the measured gain is the same on both.
- In `shader-inputs.ts`, the old `/** Get all uniform values for all modules */` comment now sits
  above the new method's own comment. It should move back to `getUniformValues()`.
- deck.gl sets some modules on every model every frame. These are `project`, `lighting` and
  `picking`, and per draw `scenegraph` and `pbrProjection`. They still bump their versions each
  time, changed or not, so they are still re-packed. `luma-draw-cost` shows what that leaves.

## Environment

- luma.gl master `aa7dd814892f9bd2f1128e128e12defa290cb064` and `qa/luma-upload-changed-uniforms`,
  which has one commit on it, deck.gl master `52a139b494f200326dc125b179d5fc006ea8dd2c` and
  loaders.gl master `e21cb590f5deaa4d64d31e767f659aa09ba8e3b4` run from source with Vite 7. Vite
  uses its development transforms, not a production build. glTF-Sample-Assets is at
  `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`.
- Headless Chrome 158.0.8127.37 runs on macOS and an Apple M1 Max with 10 cores and 64 GB. WebGL2
  runs on ANGLE's Metal backend, and WebGPU on the Metal adapter.
- During the timing rounds, the 1-minute load averages were 5.7 to 13.0 on the 10 cores.
  `timing.json` records them per round. No other run of this project was going. A Vite dev server
  of another project used about one core throughout, and ordinary desktop applications also ran.
  `performance.now()` is coarsened to 0.1 ms in these pages.
