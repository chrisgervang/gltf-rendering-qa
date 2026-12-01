# glTF rendering: correctness, WebGPU parity and performance

Draft of a tracker issue for deck.gl and luma.gl before v10. The ten fixes in section 1 and the
decision in section 2G are filed as issues; nothing else here is filed yet. Three comments on existing upstream trackers were posted on 2026-11-30; they are in
[comments/upstream-trackers.md](comments/upstream-trackers.md).

Every item below was reproduced with `ScenegraphLayer` on a Khronos glTF test model, on current
master of deck.gl, luma.gl and loaders.gl run from source (the commits are in
[`versions.json`](../versions.json)). Each item links to an issue draft with the reproduction, the
before and after images and the cause in the source. To rerun one:
`npm run qa -- --case <case id>`. The images are in `results/<case id>/`.

"RMSE" is the difference between the before and after images (0 to 1) on the backend the fix
targets. Run to run, WebGL images are identical and WebGPU images differ by about 0.0001.

Existing upstream issues and pull requests were checked on 2026-11-30; what overlaps is listed in
[section 6](#6-existing-upstream-issues-and-pull-requests) and noted on each item.

## 1. Fixes with evidence and no open design question

In suggested order. "Depends on" means the evidence, or the fix itself, needs the other change.

| # | Repo | Issue draft | Backend | Evidence case and model | RMSE | Depends on |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | luma.gl | [A mesh drawn from several nodes is drawn only at its last node on WebGPU](luma-webgpu-shared-mesh.md) | WebGPU | `luma-webgpu-shared-mesh` (NegativeScaleTest), `luma-webgpu-shared-mesh-texture-transform-test` | 0.048, 0.032 | none |
| 2 | luma.gl | [Front faces under mirrored nodes](luma-mirrored-node-front-face.md) | Both | `luma-mirrored-node-front-face-with-deck-parameters` (WebGL), `luma-mirrored-node-front-face-with-deck-wgsl-front-facing` (WebGPU), NegativeScaleTest | 0.039, 0.039 | 1 (same lines); section 2A to show on WebGL; 3 to show on the WebGPU spheres |
| 3 | deck.gl | [Back faces of double-sided materials are lit as if facing away in WGSL](deck-wgsl-front-facing.md) | WebGPU | `deck-wgsl-front-facing` (TwoSidedPlane) | 0.090 | land with or after 2 |
| 4 | deck.gl | [PBR view vector is wrong on WebGL when the view is offset](deck-pbr-view-vector.md) | WebGL | `deck-pbr-view-vector` (MetalRoughSpheres, map view), `deck-pbr-view-vector-orbit-target` (EnvironmentTest) | 0.018, 0.082 | none |
| 5 | luma.gl | [PBR shaders ignore the map-enabled flags](luma-pbr-map-enabled-flags.md) | Both | `luma-pbr-map-enabled-flags` (DamagedHelmet), `luma-pbr-map-enabled-flags-normal-map` (CompareNormal) | 0.118, 0.018 | none |
| 6 | luma.gl | [A pipeline's depth format should follow the attachment](luma-pipeline-depth-format.md) | WebGPU | `luma-pipeline-depth-format` (AlphaBlendModeTest with `ShadowMapEffect`) | 0.055 | none |
| 7 | luma.gl, loaders.gl | [`KHR_texture_transform` rotation turns the wrong way](luma-texture-transform-rotation.md) | Both | `luma-texture-transform-rotation` (TextureTransformTest), `-multi` (TextureTransformMultiTest) | 0.091, 0.086 | 1, to draw every marker on WebGPU |
| 8 | deck.gl | [`ScenegraphLayer` never passes `TEXCOORD_1`](deck-scenegraph-texcoord-1.md) | Both | `deck-scenegraph-texcoord-1-multi-uv` (MultiUVTest), `deck-scenegraph-texcoord-1` (TextureTransformMultiTest), `-car-concept` | 0.039, 0.059, 0.010 | 7 for the TextureTransformMultiTest evidence |
| 9 | luma.gl | [Normal mapping divides by zero when texture coordinates do not vary](luma-tbn-zero-uv-derivatives.md) | Both | `luma-tbn-zero-uv-derivatives` (ClearCoatCarPaint), `-compare-normal` | 0.073, 0.046 | none |
| 10 | deck.gl | [One pass's pipeline parameters stay on the models for the next pass on WebGPU](deck-webgpu-shadow-pass-parameters.md) | WebGPU | `deck-webgpu-shadow-pass-parameters` (NegativeScaleTest with `ShadowMapEffect`), `-blend` (AlphaBlendModeTest) | 0.038, 0.079 | 6, so the shadow passes run at all |

Filed upstream on 2026-11-30 (also in [filed.json](filed.json)): 1: [visgl/luma.gl#4137](https://github.com/visgl/luma.gl/issues/4137), 2: [visgl/luma.gl#4138](https://github.com/visgl/luma.gl/issues/4138), 3: [visgl/deck.gl#11412](https://github.com/visgl/deck.gl/issues/11412), 4: [visgl/deck.gl#11413](https://github.com/visgl/deck.gl/issues/11413), 5: [visgl/luma.gl#4139](https://github.com/visgl/luma.gl/issues/4139), 6: [visgl/luma.gl#4140](https://github.com/visgl/luma.gl/issues/4140).

I opened these pull requests on 2026-11-30, and [pulls.json](pulls.json) lists them too. Each adds tests to the library's own suite.

- 1: [visgl/luma.gl#4144](https://github.com/visgl/luma.gl/pull/4144)
- 2: [visgl/luma.gl#4147](https://github.com/visgl/luma.gl/pull/4147), stacked on [visgl/luma.gl#4144](https://github.com/visgl/luma.gl/pull/4144)
- 3: [visgl/deck.gl#11418](https://github.com/visgl/deck.gl/pull/11418)
- 4: [visgl/deck.gl#11419](https://github.com/visgl/deck.gl/pull/11419)
- 5: [visgl/luma.gl#4145](https://github.com/visgl/luma.gl/pull/4145). It also gates the same lookup in `@luma.gl/anari`, which review found.
- 6: [visgl/luma.gl#4146](https://github.com/visgl/luma.gl/pull/4146)

Notes a reviewer should have before opening these:

- **1** gives every extra node its own copy of the mesh on WebGPU. Each copy uploads its vertex
  buffers and textures again. The larger alternative is a uniform slot per draw inside `Model`.
- **2** decides windings once, at load. It does not follow animated changes of scale sign,
  negative determinants inside `EXT_mesh_gpu_instancing` transforms, skinned meshes, or a negative
  scale applied by the renderer. It needs a spec; a parse-level check exists in
  `luma-mirrored-node-front-face-check/`.
- **3** on its own makes the mirrored double-sided sphere in NegativeScaleTest as wrong on WebGPU
  as it already is on WebGL (`deck-wgsl-front-facing-negative-scale`). With 2 it is right.
- **3** changes `scenegraph-layer.wgsl.ts`, which the open
  [deck.gl#11403](https://github.com/visgl/deck.gl/pull/11403) (normals under non-uniform scale)
  also rewrites. Whichever lands second needs a rebase, and the mirrored-node cases should be run
  again after #11403.
- **4** affects any view whose target is away from the origin, not only map views.
- **5** changes behaviour: the flags default to off, so code that binds a texture without setting
  the flag loses the map. The glTF parser and luma's `pbr-material.ts` both set it.
- **7** to **10** came from the second pass (2026-11-30). Filed: 7: [visgl/luma.gl#4141](https://github.com/visgl/luma.gl/issues/4141), 8: [visgl/deck.gl#11415](https://github.com/visgl/deck.gl/issues/11415), 9: [visgl/luma.gl#4142](https://github.com/visgl/luma.gl/issues/4142), 10: [visgl/deck.gl#11416](https://github.com/visgl/deck.gl/issues/11416). The loaders.gl half of 7 is not filed.
- **7**: luma.gl and loaders.gl both copy the GLSL sample in the extension's README, and that
  sample has its sines swapped ([KhronosGroup/glTF#1563](https://github.com/KhronosGroup/glTF/issues/1563),
  open since 2019). The spec's own example, the Khronos sample renderer, three.js and the test
  model turn the other way. The luma.gl fix also updates two unit tests that held the old matrix;
  they were not run. The loaders.gl fix (`loaders-texture-transform-rotation`) is checked in
  numbers only: its baked coordinates cannot be drawn until luma.gl binds more coordinate sets.
- **8** changes CarConcept: 25 of its 29 materials read occlusion through `TEXCOORD_1` and sample
  one near-black texel on master. The open deck.gl#11403 still applies on top of it.
- **9** is why ClearCoatCarPaint draws as a flat disc: loaders.gl bakes its texture transform
  into `TEXCOORD_1`, deck.gl zeroes that set (item 8), and luma.gl's `getTBN()` then divides
  0 by 0. The fix falls back to a screen-space tangent, which leaves faint per-triangle bands
  where coordinates really are constant. Item 8 alone draws this model correctly. Clearcoat
  itself works (ClearCoatTest, ClearcoatWicker).
- **10** does not depend on the decision in section 2A, but it edits the same lines as
  `deck-webgpu-depth-bias`. Land it first; rebased onto it, the three 2A patches give the same
  images as before.
- **6** is not fixed by the open [luma.gl#3302](https://github.com/visgl/luma.gl/pull/3302) (a
  pipeline cache per attachment format). The case run against that branch gives the same 36
  validation errors per run and the same image as master.
## 2. Needs a decision before a fix can be reviewed

### A. Who owns a model's pipeline parameters (deck.gl)

Design note: [model-parameter-ownership.md](model-parameter-ownership.md). `Layer` and the passes
overwrite parameters that a model owns: depth write, cull mode, front face, depth bias. Three
working patches exist, one per symptom; each is a workaround, not the design.

| Issue draft | Backend | Evidence case | RMSE |
| --- | --- | --- | --- |
| [Material pipeline parameters are lost on WebGL](deck-material-pipeline-parameters.md) | WebGL | `deck-material-pipeline-parameters` (AlphaBlendModeTest), `-cull-mode` (NegativeScaleTest), `-depth-bias` | 0.057, 0.038, 0.130 |
| [A model's own depth bias is overwritten on WebGPU](deck-webgpu-depth-bias.md) | WebGPU | `deck-webgpu-depth-bias` (two coplanar copies of TextureTransformTest) | 0.141 |
| [A model's own depth state is overwritten on WebGPU](deck-webgpu-model-depth-state.md) | WebGPU | `deck-webgpu-model-depth-state` (AlphaBlendModeTest) | 0.052 |

This blocks item 2 above on WebGL: deck.gl drops the clockwise front face before each draw, so
the luma.gl fix alone changes nothing there (`luma-mirrored-node-front-face`, WebGL RMSE 0). The
reverse also holds: on NegativeScaleTest the WebGL parameter fix alone turns one passing cell into
a failing one, because it exposes the winding bug.

### B. Where the environment's up axis is decided (deck.gl or luma.gl)

Issue drafts: [GLSL](deck-ibl-up-axis.md), [WGSL](deck-ibl-up-axis-wgsl.md). In a map view
(Z up) image-based lighting is sampled as if Y were up, and the patches fix that (RMSE 0.094 on
each backend). In a Y-up orbit view master is already right and the same patches turn the
environment the wrong way (`deck-ibl-up-axis-orbit-view`, RMSE 0.092). The up axis has to come
from the view, or be an input to luma's lighting module. The open
[deck.gl#11367](https://github.com/visgl/deck.gl/pull/11367) gives `ScenegraphLayer` a
`PBRLightingEnvironment` with a `rotation`, in the same file as these patches; decide the up axis
together with it.

### C. Antialiasing for WebGPU canvases (luma.gl)

Issue draft: [luma-webgpu-msaa.md](luma-webgpu-msaa.md). A WebGPU canvas context has no
multisampling. The patch adds an opt-in `samples` to the canvas context props; with `samples: 4`
the difference from WebGL at an edge falls from 0.031 to 0.010. Open question: per-canvas
`samples`, or a device-level antialias option like WebGL's.

### D. Exposure and tone mapping in ScenegraphLayer (deck.gl)

Issue draft: [deck-scenegraph-tone-mapping.md](deck-scenegraph-tone-mapping.md). There is no
exposure or tone curve, so bright light clips (`deck-scenegraph-tone-mapping-bright-light`). No
patch. Any default changes how existing scenes look. This belongs under
[deck.gl#11146](https://github.com/visgl/deck.gl/issues/11146) (Tracker: HDR color support),
which already lists a final scene-to-output pass with exposure and a tone mapper, and an audit of
PBR lighting.

### E. Which library applies `KHR_texture_transform` (loaders.gl or luma.gl)

Issue draft: [loaders-texture-transform.md](loaders-texture-transform.md). Both libraries implement
the extension and neither result matches the Khronos screenshots, on either backend:

- loaders.gl's default bakes each transform into a new texture coordinate set (`TEXCOORD_2` and
  up). luma.gl binds only sets 0 and 1 and skips the rest with a warning, so the panels of
  TextureTransformTest and TextureTransformMultiTest draw blank (`loaders-texture-transform`,
  `loaders-texture-transform-multi`).
- With `excludeExtensions: ['KHR_texture_transform']` luma.gl applies the transform in the shader.
  Offset and scale match the screenshot; rotation is drawn in the opposite direction
  (`loaders-texture-transform-excluded`, `-multi-excluded`). The cause is now known and fixed:
  item 7 in section 1.
- deck.gl's `ScenegraphLayer` shaders set the second texture coordinate to zero, so `TEXCOORD_1`
  never works whichever library owns the extension. Fixed: item 8 in section 1.

Upstream has already stated the direction: luma.gl's glTF tracker
([luma.gl#3621](https://github.com/visgl/luma.gl/issues/3621)) says per-slot transforms are
applied at runtime and to "avoid duplicate legacy loader-side baking". The baking is recent:
[loaders.gl#3611](https://github.com/visgl/loaders.gl/pull/3611) (merged 2026-08-20, fixing
[loaders.gl#2929](https://github.com/visgl/loaders.gl/issues/2929)) made it one coordinate set per
distinct transform. What is left to decide is the default in loaders.gl.

### F. Skipping uniform uploads that did not change (luma.gl)

Issue draft: [luma-upload-changed-uniforms.md](luma-upload-changed-uniforms.md). Every
`Model.draw()` flattens and compares every shader module's uniforms. The patch uploads only the
modules whose values were replaced with `setProps`. Cases: `luma-upload-changed-uniforms`
(CarConcept, 109 draws), `-many-draws` (981 draws), `-node-performance` (NodePerformanceTest,
10,000 draws, WebGL), `-shared-mesh` (NegativeScaleTest, values changed after settling). The
picture is the same (difference 0 on WebGL, at most 0.0002 on WebGPU). Main-thread time per
frame, master and fix interleaved over five rounds:

| Scene | Draws | Backend | master | fix | fix / master |
| --- | ---: | --- | ---: | ---: | ---: |
| CarConcept | 109 | WebGL | 11.2 ms | 5.3 ms | 0.47 |
| CarConcept | 109 | WebGPU | 11.9 ms | 6.1 ms | 0.51 |
| CarConcept, nine layers | 981 | WebGL | 100.7 ms | 45.7 ms | 0.45 |
| CarConcept, nine layers | 981 | WebGPU | 108.1 ms | 55.4 ms | 0.51 |
| NodePerformanceTest | 10,000 | WebGL | 1091 ms | 500.5 ms | 0.46 |

The round medians of master and fix do not overlap in any row. The machine was loaded during the
rounds (1-minute load average 6 to 13 on 10 cores), so read the ratios, not the absolute times.
NodePerformanceTest did not finish loading on WebGPU within 120 s on either branch.

This is a decision, not a ready fix, because the same idea was already turned down once.
[luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421) (open) first added per-module revision
tracking. In review on 2026-10-12 it was cut back to an allocation-only change, because a value
changed in place in the object `getUniformValues()` returns would no longer reach the GPU. The
review left revision tracking to be judged separately "if the remaining gain warrants the extra
state and a changed mutation contract". The patch here changes that same contract: values written
straight into `moduleUniforms` without `setProps` are not picked up. #3421 measures 3 to 17 % less
frame time on its scenes; the figures above are what the skipped uploads add on glTF scenes.

I measured the patch on top of #3421 on 2026-11-30. #3421 at `601faafa3` applies onto the pinned commit without
conflicts, and the patch applies on top of it without conflicts. Each ratio comes from its own
interleaved pair of five rounds:

| Scene | Draws | Backend | #3421 / master | #3421 with the fix / #3421 |
| --- | ---: | --- | ---: | ---: |
| CarConcept | 109 | WebGL | 0.92 | 0.45 |
| CarConcept | 109 | WebGPU | 0.93 | 0.47 |
| CarConcept, nine layers | 981 | WebGL | 0.91 | 0.42 |
| CarConcept, nine layers | 981 | WebGPU | 0.91 | 0.46 |

#3421 alone takes 7 to 9 % off the frame time on these scenes, and the fix then removes 53 to 58 %
of what remains. The picture is the same in every pair. The cases are
`luma-upload-changed-uniforms-pr-3421`, `-on-pr-3421` and their `-many-draws` variants. The gain
left after #3421 is the case for raising revision tracking there again. Nothing is posted on #3421
yet. If the fix goes ahead it needs a unit test that a module changed with `setProps` uploads on
the next draw. The branch's commit message says "on
WebGPU" but the change applies to both backends.

### G. Depth writes and draw order for `BLEND` materials (luma.gl and deck.gl)

Issue draft: [luma-blend-depth-write.md](luma-blend-depth-write.md), filed as [visgl/luma.gl#4143](https://github.com/visgl/luma.gl/issues/4143). luma.gl leaves depth writes
on for plain `BLEND` materials, and `ScenegraphLayer` draws in scene order. The glTF
specification leaves both to the implementation. The Khronos sample renderer and three.js turn
depth writes off for `BLEND` and draw blended primitives after opaque ones, sorted back to front.

A three-line luma.gl patch turns depth writes off, but on AlphaBlendModeTest it is worse on its
own: in scene order the whole Blend panel disappears under the wall drawn after it (RMSE 0.057 on
WebGL, 0.052 on WebGPU, with deck.gl's 2A patches underneath; without them it changes nothing).
With blended primitives drawn last the result matches the Khronos screenshot with or without the
patch. With two overlapping blended panels each setting is wrong in a different place, and only a
back-to-front sort gets both right (`luma-blend-depth-write-*-blended-last-overlap`). The decision
is where the ordering lives: in `ScenegraphLayer`, in luma.gl (its `traverseDepthSorted()` exists
and nothing calls it), or not at all, with near-zero alpha discarded instead.

## 3. Reproduced with an issue draft, no fix yet

- luma.gl: [where a frame's CPU time goes after the fix in section 2F](luma-draw-cost.md). On CarConcept a frame
  still costs 5.3 ms on WebGL and 6.1 ms on WebGPU, about 0.05 ms per draw. In a CPU profile,
  `UniformStore.setUniforms` is 38 % (WebGL) and 33 % (WebGPU) of the time inside `Deck.redraw`,
  and `ShaderInputs.setProps` 22 % and 20 %: deck.gl sets the same layer-wide props on all 109
  models every frame, and luma.gl merges, flattens and compares them per model. On WebGPU,
  `getBindGroups` is 20.5 %: bind groups 0 to 2 are created again on every draw; only the
  material's group has a cache key.
- luma.gl: [diffuse environment light is blotchy when the environment has small bright
  lights](luma-prefilter-sample-count.md). At the default 64 samples rough white spheres come out
  near black with saturated speckles; at the maximum of 1024 they are still mottled. Difference
  from the same power spread over large lights: 0.149 at 64 samples, 0.033 at 1024. The specular
  term is smooth.
- loaders.gl: [from a source checkout, Draco decoding reaches for CDNs by
  default](loaders-draco-from-source.md). With no build to inject a version, the worker URL is
  `unpkg.com/@loaders.gl/scene@beta/dist/draco-worker.js`; with workers off the decoder comes from
  gstatic. The runner blocks both requests, so whether they would succeed was not tested. With the
  worker request blocked, the load sometimes never settles (2 of 5 WebGL runs).

## 4. Found while building the cases, not yet investigated

Three earlier entries moved after the second pass: `BLEND` depth writes and draw order to 2G,
the shadow-pass state to item 10, ClearCoatCarPaint to item 9.


- deck.gl: `ShadowMapEffect` draws no proper shadow in an `OrbitView`, even without the validation
  errors (`luma-pipeline-depth-format-orbit-view`).
- The `OPAQUE` material in AlphaBlendModeTest is blended on both backends. Cause read in the
  source, no fix: luma.gl's PBR shaders output the base colour's alpha in every alpha mode, and
  deck.gl blends every draw. Turning blending off is not enough; the shader has to write alpha 1
  for `OPAQUE` (details in [luma-blend-depth-write.md](luma-blend-depth-write.md)).
- deck.gl, WebGPU: in a map view at coordinates that are not exact in 32-bit floats, the render
  sits a few pixels away from the WebGL render.
- luma.gl: `parsePBRMaterial` uploads a material's textures again for every primitive that uses it.
- luma.gl: a clearcoat material without a `clearcoatNormalTexture` gives the coat the base
  layer's mapped normal. The extension says the coat gets no normal mapping then
  (ClearCoatCarPaint: the coat's sharp highlight is broken up by the flake grain).
- luma.gl, WebGPU: building the scene for NodePerformanceTest (10,000 meshes) takes more than
  120 s with the main thread busy. WebGL takes about a minute.
- A WebGL debug message, "uniform block reflection failed for projectUniforms ... wrapLongitude".

## 5. Not verified

- The libraries' own unit tests, lint and type checks were not run for any patch. The project
  uses partial clones without the test folders.
- One machine: Chrome 158 headless, Apple M1 Max, Metal for both WebGL (ANGLE) and WebGPU.
- `GlobeView`, and the up-axis fixes combined with the view-vector fix at zoom 12 and above.
- Memory cost of the per-node mesh copies in item 1.
- Section 2F's timings on an idle machine, and on WebGPU at 10,000 draws.
- Items 7 to 10: no library unit tests, lint or type checks. loaders.gl's baked rotation was
  checked in numbers, not rendered. Item 9's 0 / 0 is read from the source, not read back from
  the GPU. Item 10's leak into picking, mask and terrain passes is read from the code only.

## 6. Existing upstream issues and pull requests

Checked on 2026-11-30 in visgl/deck.gl, visgl/luma.gl and visgl/loaders.gl: the titles of every
open issue and open pull request, the 150 most recently merged pull requests per repository, and
keyword searches over open and closed items. Bodies were read only for the items below, so an
issue that describes one of these bugs under an unrelated title could have been missed.

No open issue or pull request was found for: the shared mesh on WebGPU (1), front faces under
mirrored nodes (2), back faces in WGSL (3), the PBR view vector (4), the map-enabled flags (5),
model parameter ownership (2A), WebGPU canvas antialiasing (2C), the prefilter sample count, bind
groups created per draw, `TEXCOORD_1` in `ScenegraphLayer`, or anything in section 4.

| Upstream item | State | Relation |
| --- | --- | --- |
| [luma.gl#3621](https://github.com/visgl/luma.gl/issues/3621) Tracker: glTF extension completeness, glTF 2.1 and conformance | open | An existing glTF tracker. It covers extension coverage, not the bugs here, but it has an unchecked item for WebGL2 and WebGPU screenshot tests, which is what this project does, and it states the `KHR_texture_transform` direction (2E). Link the two, or file the luma.gl items under it. |
| [luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421) reduce allocations when writing shader module uniforms | open PR | Same code as 2F; revision tracking was removed from it in review. |
| [luma.gl#3990](https://github.com/visgl/luma.gl/pull/3990) skip unchanged uniform block binding assignments | draft PR | Next to 2F and the draw-cost finding; WebGL only, 1 to 2 % of frame time. |
| [luma.gl#3638](https://github.com/visgl/luma.gl/issues/3638) coalesce shader module uniform blocks | open | A design proposal that would change the per-module upload path 2F and the draw-cost finding measure. |
| [luma.gl#3302](https://github.com/visgl/luma.gl/pull/3302) cache one render pipeline per attachment-format variant | open PR | Same area as item 6; tested, does not fix it. |
| [luma.gl#3627](https://github.com/visgl/luma.gl/issues/3627) share depth convention across projections, passes and depth consumers | open | Related to 2A: it also asks that explicit render-state overrides be preserved. |
| [deck.gl#11367](https://github.com/visgl/deck.gl/pull/11367) ScenegraphLayer accepts a `PBRLightingEnvironment` (closes [#11118](https://github.com/visgl/deck.gl/issues/11118)) | open PR | Same file as the 2B patches; adds environment rotation. |
| [deck.gl#11403](https://github.com/visgl/deck.gl/pull/11403) correct normals under non-uniform scaling (closes [#10982](https://github.com/visgl/deck.gl/issues/10982)) | open PR | A different bug from items 2 and 3, in the same shaders. |
| [deck.gl#11146](https://github.com/visgl/deck.gl/issues/11146) Tracker: HDR color support | open | Home for 2D. |
| [deck.gl#9504](https://github.com/visgl/deck.gl/issues/9504) Tracker: WebGPU | open | Says meshes render on WebGPU; lists none of the WebGPU items here. A place to link them. |
| [deck.gl#10404](https://github.com/visgl/deck.gl/issues/10404) PostProcessEffects do not have MSAA (WebGL) | open | Related to 2C, other backend and other cause. |
| [loaders.gl#2929](https://github.com/visgl/loaders.gl/issues/2929), [loaders.gl#3611](https://github.com/visgl/loaders.gl/pull/3611) per-texture UV transforms | closed, merged | The origin of the baking in 2E. |
| [loaders.gl#2014](https://github.com/visgl/loaders.gl/issues/2014), [loaders.gl#2464](https://github.com/visgl/loaders.gl/issues/2464), [deck.gl#8039](https://github.com/visgl/deck.gl/issues/8039) | closed | Earlier reports about worker and Draco files coming from a CDN; none open now. |
| [luma.gl#3414](https://github.com/visgl/luma.gl/issues/3414), [luma.gl#3790](https://github.com/visgl/luma.gl/pull/3790) binding lookup by name on every draw | closed, merged | A different per-draw cost, already fixed on the master measured here. |

Upstream master since the commits in `versions.json`: deck.gl 3 commits, luma.gl 9, loaders.gl 0.
None touches the files these patches change.

