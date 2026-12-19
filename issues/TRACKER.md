# glTF rendering: correctness, WebGPU parity and performance

This is a draft of a tracker issue for deck.gl and luma.gl before v10. The ten fixes in section 1
and the decision in section 2G are filed as issues. Nothing else here is filed yet. I posted three
comments on existing upstream trackers on 2026-11-30, and they are in
[comments/upstream-trackers.md](comments/upstream-trackers.md).

Every item below was reproduced with `ScenegraphLayer` on a Khronos glTF test model, on current
master of deck.gl, luma.gl and loaders.gl run from source. The commits are in
[`versions.json`](../versions.json). Each item links to an issue draft with the reproduction, the
before and after images and the cause in the source. The command
`npm run qa -- --case <case id>` reruns one. The images are in `results/<case id>/`.

RMSE is the normalized root-mean-square error between two images, from 0 to 1. In the tables it
compares the before and after images on the backend that the fix targets. From run to run, WebGL
images are identical and WebGPU images differ by about 0.0001.

[UPSTREAM.md](UPSTREAM.md) records the state of each item on deck.gl v10.0.0-rc.1, luma.gl 10.0.6
and loaders.gl 5.0.11, rendered on 2026-12-19.

Existing upstream issues and pull requests were checked on 2026-11-30.
[Section 6](#6-existing-upstream-issues-and-pull-requests) lists what overlaps, and each item notes
it too.

## 1. Fixes with evidence and no open design question

The items are in suggested order. "Depends on" means that the evidence, or the fix itself, needs
the other change.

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

I filed these upstream on 2026-11-30, and [filed.json](filed.json) lists them too: 1: [visgl/luma.gl#4137](https://github.com/visgl/luma.gl/issues/4137), 2: [visgl/luma.gl#4138](https://github.com/visgl/luma.gl/issues/4138), 3: [visgl/deck.gl#11412](https://github.com/visgl/deck.gl/issues/11412), 4: [visgl/deck.gl#11413](https://github.com/visgl/deck.gl/issues/11413), 5: [visgl/luma.gl#4139](https://github.com/visgl/luma.gl/issues/4139), 6: [visgl/luma.gl#4140](https://github.com/visgl/luma.gl/issues/4140).

I opened these pull requests on 2026-11-30, and [pulls.json](pulls.json) lists them too. Each adds tests to the library's own suite.

- 1: [visgl/luma.gl#4144](https://github.com/visgl/luma.gl/pull/4144)
- 2: [visgl/luma.gl#4147](https://github.com/visgl/luma.gl/pull/4147), stacked on [visgl/luma.gl#4144](https://github.com/visgl/luma.gl/pull/4144)
- 3: [visgl/deck.gl#11418](https://github.com/visgl/deck.gl/pull/11418)
- 4: [visgl/deck.gl#11419](https://github.com/visgl/deck.gl/pull/11419)
- 5: [visgl/luma.gl#4145](https://github.com/visgl/luma.gl/pull/4145). It also gates the same lookup in `@luma.gl/anari`, which review found.
- 6: [visgl/luma.gl#4146](https://github.com/visgl/luma.gl/pull/4146)

The review of the four luma.gl pull requests on 2026-12-01 asked for five changes, and all five are pushed. Two larger points from that review are filed as follow-ups. [visgl/luma.gl#4153](https://github.com/visgl/luma.gl/issues/4153) covers sharing geometry and textures between the per-node models of fix 1. [visgl/luma.gl#4154](https://github.com/visgl/luma.gl/issues/4154) covers a node scale that changes sign at run time, which fix 2 does not follow. The I3S writer in loaders.gl had the same rotation, and its fix is [visgl/loaders.gl#4695](https://github.com/visgl/loaders.gl/pull/4695). Both loaders.gl pull requests merged on 2026-12-01. The review of 2026-12-03 found that a `ScenegraphAsset` placed several times still draws a shared mesh only at its last node on WebGL, and that is filed as [visgl/luma.gl#4191](https://github.com/visgl/luma.gl/issues/4191) with a failing test. [visgl/luma.gl#4145](https://github.com/visgl/luma.gl/pull/4145), [visgl/luma.gl#4156](https://github.com/visgl/luma.gl/pull/4156) and [visgl/luma.gl#4157](https://github.com/visgl/luma.gl/pull/4157) merged on 2026-12-04. On [visgl/luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421), the opt-in `trackUniformChanges` prototype extended to `Material` takes 66 to 73 % off the frame time on CarConcept. The numbers are in [this comment](https://github.com/visgl/luma.gl/pull/3421#issuecomment-7327461153). With the camera moving it takes 62 to 67 %, as [this follow-up](https://github.com/visgl/luma.gl/pull/3421#issuecomment-7356352405) shows. The two deck.gl findings of the second pass have pull requests too: [visgl/deck.gl#11435](https://github.com/visgl/deck.gl/pull/11435) for `TEXCOORD_1` and [visgl/deck.gl#11436](https://github.com/visgl/deck.gl/pull/11436) for the pass parameters on WebGPU.

Notes a reviewer should have before opening these:

- **1** gives every extra node its own copy of the mesh on WebGPU. Each copy uploads its vertex
  buffers and textures again. The larger alternative is a uniform slot per draw inside `Model`.
- **2** decides windings once, at load. It does not follow animated changes of scale sign,
  negative determinants inside `EXT_mesh_gpu_instancing` transforms, skinned meshes, or a negative
  scale applied by the renderer. It needs a spec. A parse-level check exists in
  `luma-mirrored-node-front-face-check/`.
- **3** on its own makes the mirrored double-sided sphere in NegativeScaleTest as wrong on WebGPU
  as it already is on WebGL, as the case `deck-wgsl-front-facing-negative-scale` shows. With 2 it
  is right.
- **3** changes `scenegraph-layer.wgsl.ts`, which the open pull request
  [deck.gl#11403](https://github.com/visgl/deck.gl/pull/11403) also rewrites. That pull request
  corrects normals under non-uniform scale. Whichever lands second needs a rebase, and the
  mirrored-node cases should be run again after #11403.
- **4** affects any view whose target is away from the origin, not only map views.
- **5** changes behavior. The flags default to off, so code that binds a texture without setting
  the flag loses the map. The glTF parser and luma.gl's `pbr-material.ts` both set the flag.
- **7** to **10** came from the second pass on 2026-11-30. I filed them as follows: 7: [visgl/luma.gl#4141](https://github.com/visgl/luma.gl/issues/4141), 8: [visgl/deck.gl#11415](https://github.com/visgl/deck.gl/issues/11415), 9: [visgl/luma.gl#4142](https://github.com/visgl/luma.gl/issues/4142), 10: [visgl/deck.gl#11416](https://github.com/visgl/deck.gl/issues/11416). The loaders.gl half of 7 is [visgl/loaders.gl#4693](https://github.com/visgl/loaders.gl/issues/4693). On 2026-12-01 I opened pull requests for three of these: [visgl/luma.gl#4156](https://github.com/visgl/luma.gl/pull/4156) for 7, [visgl/loaders.gl#4694](https://github.com/visgl/loaders.gl/pull/4694) for its loaders.gl half, and [visgl/luma.gl#4157](https://github.com/visgl/luma.gl/pull/4157) for 9.
- For **7**, luma.gl and loaders.gl both copy the GLSL sample in the extension's README. That
  sample has its sines swapped, as
  [KhronosGroup/glTF#1563](https://github.com/KhronosGroup/glTF/issues/1563) reports, and that
  issue has been open since 2019. The spec's own example, the Khronos sample renderer, three.js and
  the test model turn the other way. The luma.gl fix also updates two unit tests that held the old
  matrix, and those tests were not run. The loaders.gl fix, `loaders-texture-transform-rotation`,
  is checked in numbers only. Its baked coordinates cannot be drawn until luma.gl binds more
  coordinate sets.
- **8** changes CarConcept. Of its 29 materials, 25 read occlusion through `TEXCOORD_1` and
  sample one near-black texel on master. The open pull request deck.gl#11403 still applies on top
  of it.
- **9** is why ClearCoatCarPaint draws as a flat disc. loaders.gl bakes its texture transform
  into `TEXCOORD_1`, and deck.gl zeroes that set, which is item 8. luma.gl's `getTBN()` then
  divides 0 by 0. The fix falls back to a screen-space tangent, which leaves faint per-triangle
  bands where coordinates really are constant. Item 8 alone draws this model correctly. Clearcoat
  itself works in ClearCoatTest and ClearcoatWicker.
- **10** does not depend on the decision in section 2A, but it edits the same lines as
  `deck-webgpu-depth-bias`. Land it first. Rebased onto it, the three 2A patches give the same
  images as before.
- **6** is not fixed by the open pull request
  [luma.gl#3302](https://github.com/visgl/luma.gl/pull/3302), which adds a pipeline cache per
  attachment format. The case run against that branch gives the same 36 validation errors per run
  and the same image as master.
## 2. Needs a decision before a fix can be reviewed

On 2026-12-04, sections A and B were filed with proposed fixes. A is [visgl/deck.gl#11452](https://github.com/visgl/deck.gl/issues/11452), [#11453](https://github.com/visgl/deck.gl/issues/11453) and [#11454](https://github.com/visgl/deck.gl/issues/11454), with the fixes in [#11455](https://github.com/visgl/deck.gl/pull/11455) and [#11456](https://github.com/visgl/deck.gl/pull/11456), both stacked on #11436. B is [visgl/deck.gl#11450](https://github.com/visgl/deck.gl/issues/11450), with the fix in [#11451](https://github.com/visgl/deck.gl/pull/11451). Each pull request states its open design question.

The fix of B was then rendered in the other views. A first-person view is fixed. A globe view is wrong before and after, filed as [visgl/deck.gl#11457](https://github.com/visgl/deck.gl/issues/11457): the local up is the radial direction at the model. An orthographic view cannot be judged, because the PBR view vector comes from a camera point next to the target plane, filed as [visgl/deck.gl#11458](https://github.com/visgl/deck.gl/issues/11458). Neither has a fix yet. The cases are `deck-ibl-up-axis-from-view-globe`, `-globe-equator`, `-first-person` and `-orthographic`.

### A. Who owns a model's pipeline parameters (deck.gl)

The design note is [model-parameter-ownership.md](model-parameter-ownership.md). `Layer` and the
passes overwrite parameters that a model owns: depth write, cull mode, front face and depth bias.
Three working patches exist, one per symptom. Each is a workaround, not the design.
A proposed design now exists as two branches stacked on deck.gl#11436, `chr/webgl-model-parameters`
for WebGL and `chr/webgpu-model-depth-parameters` for WebGPU. The section "The proposed fix" of the
design note describes it, and the cases `*-core-*` and `model-parameter-ownership-*` render it.

| Issue draft | Backend | Evidence case | RMSE |
| --- | --- | --- | --- |
| [Material pipeline parameters are lost on WebGL](deck-material-pipeline-parameters.md) | WebGL | `deck-material-pipeline-parameters` (AlphaBlendModeTest), `-cull-mode` (NegativeScaleTest), `-depth-bias` | 0.057, 0.038, 0.130 |
| [A model's own depth bias is overwritten on WebGPU](deck-webgpu-depth-bias.md) | WebGPU | `deck-webgpu-depth-bias` (two coplanar copies of TextureTransformTest) | 0.141 |
| [A model's own depth state is overwritten on WebGPU](deck-webgpu-model-depth-state.md) | WebGPU | `deck-webgpu-model-depth-state` (AlphaBlendModeTest) | 0.052 |

This blocks item 2 above on WebGL. deck.gl drops the clockwise front face before each draw, so
the luma.gl fix alone changes nothing there. In `luma-mirrored-node-front-face` the WebGL RMSE is
0. The reverse also holds. On NegativeScaleTest the WebGL parameter fix alone turns one passing
cell into a failing one, because it exposes the winding bug.

### B. Where the environment's up axis is decided (deck.gl or luma.gl)

The issue drafts are [GLSL](deck-ibl-up-axis.md) and [WGSL](deck-ibl-up-axis-wgsl.md). In a map
view, which is Z up, image-based lighting is sampled as if Y were up. The patches fix that, with
an RMSE of 0.094 on each backend. In a Y-up orbit view master is already right, and the same
patches turn the environment the wrong way. The case `deck-ibl-up-axis-orbit-view` has an RMSE of
0.092. The up axis has to come from the view, or be an input to luma.gl's lighting module. The
open pull request [deck.gl#11367](https://github.com/visgl/deck.gl/pull/11367) gives
`ScenegraphLayer` a `PBRLightingEnvironment` with a `rotation`, in the same file as these
patches. Decide the up axis together with it.

The fix [`deck-ibl-up-axis-from-view`](../patches/deck.gl/deck-ibl-up-axis-from-view.patch) takes
the up axis from the view: Y in an `OrbitView` with `orbitAxis: 'Y'` and Z in every other view, for
GLSL and WGSL in one commit. Before against after, the RMSE is 0.0935 on WebGL and 0.0940 on WebGPU
in the map view, 0 on both in the Y-up orbit view, and 0.0951 and 0.0957 in a Z-up orbit view. It
converts the directions before #11367's `rotation` is applied, so that rotation turns the
environment about the vertical in every view. With a sun on the eastern horizon and a quarter turn,
master moves the sun to the nadir and the fix moves it to the northern horizon, in
`deck-ibl-up-axis-from-view-sun-rotated`. The two branches merge with no conflict in the source and
a conflict in the test file that keeping both sides resolves, and the mesh-layers tests pass on the
merge. The animation in [deck-ibl-up-axis-check](deck-ibl-up-axis-check/) shows a full turn of the
bearing.

### C. Antialiasing for WebGPU canvases (luma.gl)

The issue draft is [luma-webgpu-msaa.md](luma-webgpu-msaa.md). A WebGPU canvas context has no
multisampling. The patch adds an opt-in `samples` to the canvas context props. With `samples: 4`
the difference from WebGL at an edge falls from 0.031 to 0.010. The open question is whether to
use per-canvas `samples` or a device-level antialias option like WebGL's.

### D. Exposure and tone mapping in ScenegraphLayer (deck.gl)

The issue draft is [deck-scenegraph-tone-mapping.md](deck-scenegraph-tone-mapping.md). There is
no exposure or tone curve, so bright light clips, as `deck-scenegraph-tone-mapping-bright-light`
shows. There is no patch. Any default changes how existing scenes look. This belongs under
[deck.gl#11146](https://github.com/visgl/deck.gl/issues/11146), titled "Tracker: HDR color
support". That issue already lists a final scene-to-output pass with exposure and a tone mapper,
and an audit of PBR lighting.

### E. Which library applies `KHR_texture_transform` (loaders.gl or luma.gl)

The issue draft is [loaders-texture-transform.md](loaders-texture-transform.md). Both libraries
implement the extension, and neither result matches the Khronos screenshots on either backend:

- loaders.gl's default bakes each transform into a new texture coordinate set, `TEXCOORD_2` and
  up. luma.gl binds only sets 0 and 1 and skips the rest with a warning. The panels of
  TextureTransformTest and TextureTransformMultiTest therefore draw blank in the cases
  `loaders-texture-transform` and `loaders-texture-transform-multi`.
- With `excludeExtensions: ['KHR_texture_transform']` luma.gl applies the transform in the shader.
  Offset and scale match the screenshot. Rotation is drawn in the opposite direction, in the cases
  `loaders-texture-transform-excluded` and `-multi-excluded`. The cause is now known, and item 7
  in section 1 fixes it.
- deck.gl's `ScenegraphLayer` shaders set the second texture coordinate to zero, so `TEXCOORD_1`
  never works whichever library owns the extension. Item 8 in section 1 fixes this.

Upstream has already stated the direction. luma.gl's glTF tracker,
[luma.gl#3621](https://github.com/visgl/luma.gl/issues/3621), says per-slot transforms are
applied at runtime and to "avoid duplicate legacy loader-side baking". The baking is recent.
[loaders.gl#3611](https://github.com/visgl/loaders.gl/pull/3611), merged on 2026-08-20, made it
one coordinate set per distinct transform. That pull request fixed
[loaders.gl#2929](https://github.com/visgl/loaders.gl/issues/2929). What is left to decide is the
default in loaders.gl.

### F. Skipping uniform uploads that did not change (luma.gl)

The issue draft is [luma-upload-changed-uniforms.md](luma-upload-changed-uniforms.md). Every
`Model.draw()` flattens and compares every shader module's uniforms. The patch uploads only the
modules whose values were replaced with `setProps`. The cases are `luma-upload-changed-uniforms`
with CarConcept and 109 draws, `-many-draws` with 981 draws, `-node-performance` with
NodePerformanceTest and 10,000 draws on WebGL, and `-shared-mesh` with NegativeScaleTest and
values changed after settling. The picture is the same. The difference is 0 on WebGL and at most
0.0002 on WebGPU. The table gives main-thread time per frame, with master and the fix interleaved
over five rounds:

| Scene | Draws | Backend | master | fix | fix / master |
| --- | ---: | --- | ---: | ---: | ---: |
| CarConcept | 109 | WebGL | 11.2 ms | 5.3 ms | 0.47 |
| CarConcept | 109 | WebGPU | 11.9 ms | 6.1 ms | 0.51 |
| CarConcept, nine layers | 981 | WebGL | 100.7 ms | 45.7 ms | 0.45 |
| CarConcept, nine layers | 981 | WebGPU | 108.1 ms | 55.4 ms | 0.51 |
| NodePerformanceTest | 10,000 | WebGL | 1091 ms | 500.5 ms | 0.46 |

The round medians of master and fix do not overlap in any row. The machine was loaded during the
rounds, with a 1-minute load average of 6 to 13 on 10 cores. Read the ratios, not the absolute
times.
NodePerformanceTest did not finish loading on WebGPU within 120 s on either branch.

This is a decision, not a ready fix, because the same idea was already turned down once.
[luma.gl#3421](https://github.com/visgl/luma.gl/pull/3421), an open pull request, first added
per-module revision tracking. In review on 2026-10-12 it was cut back to an allocation-only
change, because a value changed in place in the object `getUniformValues()` returns would no
longer reach the GPU. The
review left revision tracking to be judged separately "if the remaining gain warrants the extra
state and a changed mutation contract". The patch here changes that same contract. Values written
straight into `moduleUniforms` without `setProps` are not picked up. #3421 measures 3 to 17 % less
frame time on its scenes. The figures above are what the skipped uploads add on glTF scenes.

I measured the patch on top of #3421 on 2026-11-30. #3421 at `601faafa3` applies onto the pinned
commit without conflicts, and the patch applies on top of it without conflicts. Each ratio comes
from its own interleaved pair of five rounds:

| Scene | Draws | Backend | #3421 / master | #3421 with the fix / #3421 |
| --- | ---: | --- | ---: | ---: |
| CarConcept | 109 | WebGL | 0.92 | 0.45 |
| CarConcept | 109 | WebGPU | 0.93 | 0.47 |
| CarConcept, nine layers | 981 | WebGL | 0.91 | 0.42 |
| CarConcept, nine layers | 981 | WebGPU | 0.91 | 0.46 |

#3421 alone takes 7 to 9 % off the frame time on these scenes, and the fix then removes 53 to 58 %
of what remains. The picture is the same in every pair. The cases are
`luma-upload-changed-uniforms-pr-3421`, `-on-pr-3421` and their `-many-draws` variants. The gain
left after #3421 is the argument for raising revision tracking there again. Nothing is posted
on #3421 yet. If the fix goes ahead, it needs a unit test that checks that a module changed with
`setProps` uploads on the next draw. The branch's commit message says "on WebGPU", but the change
applies to both backends.

The first commit of #3421, `3cafbab9f` from 2026-10-11, had revision tracking. Applied onto the
pinned commit, it takes 40 to 46 % off the frame time against master on the same scenes, where the
current #3421 takes 7 to 9 %. Its ratios against master are 0.57 and 0.60 on CarConcept and 0.54
and 0.59 on nine layers, for WebGL and WebGPU. The cases are
`luma-upload-changed-uniforms-pr-3421-first-version` and its `-many-draws` variant.

### G. Depth writes and draw order for `BLEND` materials (luma.gl and deck.gl)

The issue draft is [luma-blend-depth-write.md](luma-blend-depth-write.md), filed as
[visgl/luma.gl#4143](https://github.com/visgl/luma.gl/issues/4143). luma.gl leaves depth writes
on for plain `BLEND` materials, and `ScenegraphLayer` draws in scene order. The glTF
specification leaves both to the implementation. The Khronos sample renderer and three.js turn
depth writes off for `BLEND` and draw blended primitives after opaque ones, sorted back to front.

A three-line luma.gl patch turns depth writes off, but on AlphaBlendModeTest the patch alone makes
the result worse. In scene order the whole Blend panel disappears under the wall drawn after it.
With deck.gl's 2A patches underneath, the RMSE is 0.057 on WebGL and 0.052 on WebGPU. Without them
the patch changes nothing. With blended primitives drawn last, the result matches the Khronos
screenshot with or without the patch. With two overlapping blended panels, each setting is wrong
in a different place, and only a back-to-front sort gets both right. The cases
`luma-blend-depth-write-*-blended-last-overlap` show this. The decision is where the ordering
lives: in `ScenegraphLayer`, in luma.gl, or nowhere, with near-zero alpha discarded instead.
luma.gl already has `traverseDepthSorted()`, and nothing calls it.

## 3. Reproduced with an issue draft, no fix yet

- luma.gl: [where a frame's CPU time goes after the fix in section 2F](luma-draw-cost.md). On CarConcept a frame
  still costs 5.3 ms on WebGL and 6.1 ms on WebGPU, about 0.05 ms per draw. In a CPU profile of
  the time inside `Deck.redraw`, `UniformStore.setUniforms` takes 38 % on WebGL and 33 % on
  WebGPU, and `ShaderInputs.setProps` takes 22 % and 20 %. deck.gl sets the same layer-wide props
  on all 109 models every frame, and luma.gl merges, flattens and compares them per model. On
  WebGPU, `getBindGroups` takes 20.5 %. Bind groups 0 to 2 are created again on every draw, and
  only the material's group has a cache key.
- luma.gl: [diffuse environment light is blotchy when the environment has small bright
  lights](luma-prefilter-sample-count.md). At the default 64 samples rough white spheres come out
  near black with saturated speckles. At the maximum of 1024 they are still mottled. The
  difference from the same power spread over large lights is 0.149 at 64 samples and 0.033 at
  1024. The specular term is smooth.
- loaders.gl: [from a source checkout, Draco decoding reaches for CDNs by
  default](loaders-draco-from-source.md). With no build to inject a version, the worker URL is
  `unpkg.com/@loaders.gl/scene@beta/dist/draco-worker.js`. With workers off, the decoder comes
  from gstatic. The runner blocks both requests, so whether they would succeed was not tested.
  With the worker request blocked, the load sometimes never settles, in 2 of 5 WebGL runs.

## 4. Found while building the cases, not yet investigated

Three earlier entries moved after the second pass: `BLEND` depth writes and draw order to 2G,
the shadow-pass state to item 10 and ClearCoatCarPaint to item 9.


- deck.gl: `ShadowMapEffect` draws no proper shadow in an `OrbitView`, even without the validation
  errors. The case is `luma-pipeline-depth-format-orbit-view`.
- The `OPAQUE` material in AlphaBlendModeTest is blended on both backends. The cause is read from
  the source, and there is no fix. luma.gl's PBR shaders output the base color's alpha in every
  alpha mode, and deck.gl blends every draw. Turning blending off is not enough. The shader has to
  write alpha 1 for `OPAQUE`, as [luma-blend-depth-write.md](luma-blend-depth-write.md) details.
- deck.gl, WebGPU: in a map view at coordinates that are not exact in 32-bit floats, the render
  sits a few pixels away from the WebGL render.
- luma.gl: `parsePBRMaterial` uploads a material's textures again for every primitive that uses it.
- luma.gl: a clearcoat material without a `clearcoatNormalTexture` gives the coat the base
  layer's mapped normal. The extension says the coat gets no normal mapping in that case. In
  ClearCoatCarPaint the flake grain breaks up the coat's sharp highlight.
- luma.gl, WebGPU: building the scene for NodePerformanceTest, which has 10,000 meshes, takes
  more than 120 s with the main thread busy. WebGL takes about a minute.
- WebGL logs a debug message, "uniform block reflection failed for projectUniforms ...
  wrapLongitude".

## 5. Not verified

- The libraries' own unit tests, lint and type checks were not run for any patch. The project
  uses partial clones without the test folders.
- Only one machine was tested. It ran headless Chrome 158 on an Apple M1 Max, with Metal under
  both WebGPU and WebGL through ANGLE.
- `GlobeView` was not tested, and neither were the up-axis fixes combined with the view-vector fix
  at zoom 12 and above.
- The memory cost of the per-node mesh copies in item 1 was not measured.
- Section 2F's timings were not measured on an idle machine or on WebGPU at 10,000 draws.
- Items 7 to 10 had no library unit tests, lint or type checks. loaders.gl's baked rotation was
  checked in numbers, not rendered. Item 9's 0 / 0 is read from the source, not read back from
  the GPU. Item 10's leak into picking, mask and terrain passes is read from the code only.

## 6. Existing upstream issues and pull requests

The check on 2026-11-30 covered visgl/deck.gl, visgl/luma.gl and visgl/loaders.gl. It read the
titles of every open issue and open pull request and the 150 most recently merged pull requests
per repository, and it ran keyword searches over open and closed items. Bodies were read only for
the items below, so an issue that describes one of these bugs under an unrelated title could have
been missed.

No open issue or pull request was found for the shared mesh on WebGPU in item 1, front faces
under mirrored nodes in item 2, back faces in WGSL in item 3, the PBR view vector in item 4, the
map-enabled flags in item 5, model parameter ownership in 2A, WebGPU canvas antialiasing in 2C,
the prefilter sample count, bind groups created per draw, `TEXCOORD_1` in `ScenegraphLayer`, or
anything in section 4.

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

Since the commits in `versions.json`, upstream master has gained 3 commits in deck.gl, 9 in
luma.gl and 0 in loaders.gl. None touches the files these patches change.

